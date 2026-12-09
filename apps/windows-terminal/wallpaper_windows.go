package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"bluecat/windows-terminal/internal/release"
)

type wallpaperLease struct {
	Revision string  `json:"revision"`
	AssetID  *string `json:"assetId"`
}

const desktopDir = "BlueCatStoreDesktop"
const wallpaperLimit = 2 << 20

var revisionFormat = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
var desktopSPI = windows.NewLazySystemDLL("user32.dll").NewProc("SystemParametersInfoW")

func wallpaperManager(ctx context.Context, root string, cfg config, device string, upload *uploader) {
	base, err := url.Parse(cfg.Management.IngestURL)
	if err != nil || filepath.Base(base.Path) != "ingest" {
		return
	}
	client := &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	var public, savedRevision, digest, appliedUser, appliedRevision, reported, logged string
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			task := upload.wallpaper.Load()
			if task == nil || !revisionFormat.MatchString(task.Revision) {
				continue
			}
			imageURL := base.JoinPath("../wallpapers/device", task.Revision)
			status := "waiting"
			var err error
			token, activeUser, ok := desktopUser()
			if ok {
				if appliedRevision == task.Revision && appliedUser == activeUser {
					status = "applied"
				} else {
					if public == "" {
						public, err = prepareDesktopHelper()
					}
					if err == nil && savedRevision != task.Revision {
						digest = "restore"
						if task.AssetID != nil {
							digest, err = fetchWallpaper(ctx, client, imageURL, public, cfg.Management.Token, device)
						}
						if err == nil {
							savedRevision = task.Revision
						}
					}
					if err == nil {
						err = runDesktopWallpaper(token, public, digest)
					}
					if err == nil {
						appliedUser, appliedRevision, status = activeUser, task.Revision, "applied"
						pruneWallpapers(public, digest)
					} else {
						status = "failed"
					}
				}
				token.Close()
			}
			if appliedRevision == task.Revision && status == "waiting" {
				continue
			}
			key := task.Revision + ":" + status
			if key != logged {
				stateText := map[string]string{"waiting": "等待桌面用户登录", "applied": "壁纸已在桌面应用", "failed": "壁纸应用失败，等待重试"}
				logActivity(root, "壁纸", stateText[status])
				logged = key
			}
			if key == reported {
				continue
			}
			if sendWallpaperStatus(ctx, client, imageURL.JoinPath("status"), cfg.Management.Token, device, status) == nil {
				reported = key
			} else {
				logEvent(root, "wallpaper: status report failed")
			}
		}
	}
}

func desktopUser() (windows.Token, string, bool) {
	session := windows.WTSGetActiveConsoleSessionId()
	if session == 0xffffffff {
		return 0, "", false
	}
	var token windows.Token
	if err := windows.WTSQueryUserToken(session, &token); err != nil {
		return 0, "", false
	}
	user, err := token.GetTokenUser()
	if err != nil {
		token.Close()
		return 0, "", false
	}
	return token, user.User.Sid.String(), true
}

func desktopPath() (string, error) {
	programFiles, err := windows.KnownFolderPath(windows.FOLDERID_ProgramFiles, windows.KF_FLAG_DEFAULT)
	if err != nil {
		return "", err
	}
	return filepath.Join(programFiles, desktopDir), nil
}

func prepareDesktopHelper() (string, error) {
	return prepareDesktopProgram("apply.exe")
}

func prepareDesktopProgram(name string) (string, error) {
	root, err := desktopPath()
	if err != nil {
		return "", err
	}
	path, err := windows.UTF16PtrFromString(root)
	if err != nil {
		return "", err
	}
	sd, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;GRGX;;;AU)")
	if err != nil {
		return "", err
	}
	attributes := windows.SecurityAttributes{SecurityDescriptor: sd}
	attributes.Length = uint32(unsafe.Sizeof(attributes))
	if err := windows.CreateDirectory(path, &attributes); err != nil && !errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		return "", err
	}
	flags, err := windows.GetFileAttributes(path)
	if err != nil || flags&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 || flags&windows.FILE_ATTRIBUTE_DIRECTORY == 0 {
		return "", errors.New("desktop helper directory is unsafe")
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return "", err
	}
	if err := windows.SetNamedSecurityInfo(root, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil); err != nil {
		return "", err
	}
	self, err := os.Executable()
	if err != nil {
		return "", err
	}
	body, err := os.ReadFile(self)
	if err != nil {
		return "", err
	}
	if err := writeAtomic(filepath.Join(root, name), body); err != nil {
		return "", err
	}
	return root, nil
}

func imageDigest(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func validDigest(raw string) bool {
	decoded, err := hex.DecodeString(raw)
	return err == nil && len(decoded) == sha256.Size && hex.EncodeToString(decoded) == raw
}

func wallpaperRequest(ctx context.Context, client *http.Client, method string, target *url.URL, token, device string, body io.Reader) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, method, target.String(), body)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("X-BlueCat-Device", device)
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	return client.Do(request)
}

func fetchDesktopImage(ctx context.Context, client *http.Client, target *url.URL, token, device string, limit int64) ([]byte, string, error) {
	response, err := wallpaperRequest(ctx, client, http.MethodGet, target, token, device, nil)
	if err != nil {
		return nil, "", err
	}
	digest := response.Header.Get("X-BlueCat-SHA256")
	body, err := release.ReadResponse(response, limit)
	if err != nil {
		return nil, "", err
	}
	if !validDigest(digest) || digest != imageDigest(body) {
		return nil, "", errors.New("desktop image checksum mismatch")
	}
	return body, digest, nil
}

func fetchWallpaper(ctx context.Context, client *http.Client, target *url.URL, root, token, device string) (string, error) {
	body, digest, err := fetchDesktopImage(ctx, client, target, token, device, wallpaperLimit)
	if err != nil {
		return "", err
	}
	if err := writeAtomic(filepath.Join(root, digest+".jpg"), body); err != nil {
		return "", err
	}
	return digest, nil
}

func sendWallpaperStatus(ctx context.Context, client *http.Client, target *url.URL, token, device, status string) error {
	body, err := json.Marshal(map[string]string{"status": status})
	if err != nil {
		return err
	}
	response, err := wallpaperRequest(ctx, client, http.MethodPost, target, token, device, bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 8192))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return errors.New("wallpaper status was rejected")
	}
	return nil
}

func startDesktopProgram(token windows.Token, root, name, mode string, arguments ...string) (windows.Handle, error) {
	exe := filepath.Join(root, name)
	app := windows.StringToUTF16Ptr(exe)
	args := windows.StringToUTF16Ptr(windows.ComposeCommandLine(append([]string{exe, mode}, arguments...)))
	var environment *uint16
	if err := windows.CreateEnvironmentBlock(&environment, token, false); err != nil {
		return 0, err
	}
	defer windows.DestroyEnvironmentBlock(environment)
	info := windows.StartupInfo{Desktop: windows.StringToUTF16Ptr("winsta0\\default")}
	info.Cb = uint32(unsafe.Sizeof(info))
	var proc windows.ProcessInformation
	if err := windows.CreateProcessAsUser(token, app, args, nil, nil, false,
		windows.CREATE_UNICODE_ENVIRONMENT|windows.CREATE_NO_WINDOW, environment,
		windows.StringToUTF16Ptr(root), &info, &proc); err != nil {
		return 0, err
	}
	windows.CloseHandle(proc.Thread)
	return proc.Process, nil
}

func runDesktopWallpaper(token windows.Token, root, digest string) error {
	handle, err := startDesktopProgram(token, root, "apply.exe", "desktop-wallpaper", digest)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(handle)
	waited, err := windows.WaitForSingleObject(handle, 8000)
	if err != nil || waited != windows.WAIT_OBJECT_0 {
		_ = windows.TerminateProcess(handle, 1)
		return errors.New("desktop wallpaper helper timeout")
	}
	var result uint32
	if err := windows.GetExitCodeProcess(handle, &result); err != nil {
		return err
	}
	if result != 0 {
		return errors.New("Windows did not apply the wallpaper")
	}
	return nil
}

func wallpaperSPI(code, count uintptr, data *uint16, flags uintptr) error {
	result, _, err := desktopSPI.Call(code, count, uintptr(unsafe.Pointer(data)), flags)
	runtime.KeepAlive(data)
	if result != 0 {
		return nil
	}
	return err
}

func desktopApplyWallpaper(digest string) error {
	hive, _, err := registry.CreateKey(registry.CURRENT_USER, `Software\BlueCatStore\Desktop`, registry.QUERY_VALUE|registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer hive.Close()
	original, _, originalErr := hive.GetStringValue("OriginalWallpaper")
	if originalErr != nil && !errors.Is(originalErr, registry.ErrNotExist) {
		return originalErr
	}
	var target string
	if digest == "restore" {
		if errors.Is(originalErr, registry.ErrNotExist) {
			return nil
		}
		target = original
	} else {
		if !validDigest(digest) {
			return errors.New("invalid wallpaper file name")
		}
		root, err := desktopPath()
		if err != nil {
			return err
		}
		target = filepath.Join(root, digest+".jpg")
		if errors.Is(originalErr, registry.ErrNotExist) {
			if err := rememberWallpaper(hive); err != nil {
				return err
			}
		}
	}
	path, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	return wallpaperSPI(0x0014, 0, path, 0x03)
}

func rememberWallpaper(hive registry.Key) error {
	var current [32768]uint16
	if err := wallpaperSPI(0x0073, uintptr(len(current)), &current[0], 0); err != nil {
		return err
	}
	path := windows.UTF16ToString(current[:])
	if path != "" {
		original, err := os.Open(path)
		if err != nil {
			return err
		}
		body, err := io.ReadAll(io.LimitReader(original, 20<<20+1))
		_ = original.Close()
		if err != nil || len(body) > 20<<20 {
			return errors.New("cannot back up the current wallpaper")
		}
		localAppData, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, windows.KF_FLAG_DEFAULT)
		if err != nil {
			return err
		}
		dir := filepath.Join(localAppData, "BlueCatStore")
		if err := os.MkdirAll(dir, 0700); err != nil {
			return err
		}
		path = filepath.Join(dir, "original-wallpaper"+filepath.Ext(path))
		if err := writeAtomic(path, body); err != nil {
			return err
		}
	}
	return hive.SetStringValue("OriginalWallpaper", path)
}

func pruneWallpapers(root, keep string) {
	entries, _ := filepath.Glob(filepath.Join(root, "*.jpg"))
	for _, path := range entries {
		name := filepath.Base(path)
		if len(name) == 68 && validDigest(name[:64]) && name != keep+".jpg" {
			_ = os.Remove(path)
		}
	}
}
