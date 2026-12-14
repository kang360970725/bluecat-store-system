//go:build windows && pilotsetup

package main

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

//go:embed config.example.json
var setupDefaults []byte

//go:embed dist/pilot-windows-amd64/PresentMon.exe
var setupPresentMon []byte

//go:embed dist/pilot-windows-amd64/PresentMon-LICENSE.txt
var setupPresentMonLicense []byte

const pilotIngestURL = "https://store.lmsdclub.cn/api/v2/device-monitor/ingest"

func init() {
	interactiveInstall = launchSetup
}

func launchSetup() error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	input := bufio.NewReader(os.Stdin)
	if !windows.GetCurrentProcessToken().IsElevated() {
		file, err := windows.UTF16PtrFromString(self)
		if err != nil {
			return err
		}
		verb := windows.StringToUTF16Ptr("runas")
		if err := windows.ShellExecute(0, verb, file, nil, nil, windows.SW_SHOWNORMAL); err == nil {
			return nil
		} else {
			fmt.Printf("未获得管理员权限：%v\n", err)
			pauseSetup(input)
			return err
		}
	}

	fmt.Printf("蓝猫 Windows 终端 %s 安装\n\n", version)
	err = configureAndInstall(self, input)
	if err != nil {
		fmt.Printf("\n安装未完成：%v\n", err)
	} else {
		fmt.Println("\n终端服务已启动。请在设备运维后台查看此机位是否上线。")
	}
	pauseSetup(input)
	return err
}

func pauseSetup(input *bufio.Reader) {
	fmt.Print("\n按 Enter 关闭安装窗口。")
	_, _ = input.ReadString('\n')
}

func configureAndInstall(self string, input *bufio.Reader) error {
	manager, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("无法连接 Windows 服务管理器: %w", err)
	}
	defer manager.Disconnect()
	programFiles, err := windows.KnownFolderPath(windows.FOLDERID_ProgramFiles, windows.KF_FLAG_DEFAULT)
	if err != nil {
		return fmt.Errorf("无法找到 Program Files: %w", err)
	}
	root := filepath.Join(programFiles, "BlueCatWindowsTerminal")
	existing, err := manager.OpenService(serviceName)
	if err == nil {
		defer existing.Close()
		fmt.Println("检测到已安装的蓝猫终端，正在保留机位配置并升级…")
		return upgradeTerminal(existing, self, root)
	}
	if !errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
		return fmt.Errorf("无法检查现有服务: %w", err)
	}
	if _, err := os.Lstat(root); !errors.Is(err, os.ErrNotExist) {
		if err != nil {
			return err
		}
		return errors.New("安装目录已存在，请先由网管检查原有配置和日志")
	}

	fmt.Print("请输入后台登记的机位号：")
	line, err := input.ReadString('\n')
	if err != nil {
		return err
	}
	seat := strings.TrimSpace(line)
	if seat == "" || len(utf16.Encode([]rune(seat))) > 64 || strings.ContainsFunc(seat, unicode.IsControl) {
		return errors.New("请输入有效机位号，最多 64 个字符")
	}
	token, err := readSetupCredential(input)
	if err != nil {
		return err
	}
	var cfg config
	if err := json.Unmarshal(setupDefaults, &cfg); err != nil {
		return errors.New("安装包默认配置损坏")
	}
	cfg.Seat = seat
	cfg.Management.IngestURL, cfg.Management.Token = pilotIngestURL, token

	fmt.Println("正在安装服务并检查本地采样…")
	return installTerminal(manager, self, root, cfg)
}

func readSetupCredential(input *bufio.Reader) (string, error) {
	handle := windows.Handle(os.Stdin.Fd())
	var mode uint32
	if err := windows.GetConsoleMode(handle, &mode); err != nil {
		return "", errors.New("请在安装窗口输入配对凭证")
	}
	if err := windows.SetConsoleMode(handle, mode&^windows.ENABLE_ECHO_INPUT); err != nil {
		return "", fmt.Errorf("无法隐藏凭证输入: %w", err)
	}
	defer windows.SetConsoleMode(handle, mode)
	fmt.Print("请粘贴该机位的配对凭证（输入内容隐藏）：")
	line, err := input.ReadString('\n')
	fmt.Println()
	if err != nil {
		return "", err
	}
	token := strings.TrimSpace(line)
	if len(token) != 64 || strings.ToLower(token) != token {
		return "", errors.New("凭证格式错误，请检查复制内容")
	}
	if _, err := hex.DecodeString(token); err != nil {
		return "", errors.New("凭证格式错误，请检查复制内容")
	}
	return token, nil
}

func installTerminal(manager *mgr.Mgr, self, root string, cfg config) (result error) {
	// Protect the directory at creation so only Administrators and SYSTEM can
	// access the service binaries and its configuration.
	sd, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)")
	if err != nil {
		return err
	}
	path, err := windows.UTF16PtrFromString(root)
	if err != nil {
		return err
	}
	attributes := windows.SecurityAttributes{SecurityDescriptor: sd}
	attributes.Length = uint32(unsafe.Sizeof(attributes))
	if err := windows.CreateDirectory(path, &attributes); err != nil {
		return fmt.Errorf("无法创建受保护的安装目录: %w", err)
	}
	canClean := true
	defer func() {
		if result != nil && canClean {
			if err := os.RemoveAll(root); err != nil {
				result = errors.Join(result, fmt.Errorf("无法清理安装目录 %s: %w", root, err))
			}
		}
	}()

	binary := filepath.Join(root, "bluecat-terminal.exe")
	if err := copySetupExecutable(self, binary); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(root, "PresentMon.exe"), setupPresentMon, 0700); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(root, "PresentMon-LICENSE.txt"), setupPresentMonLicense, 0600); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(root, "config.json"), data, 0600); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := exec.CommandContext(ctx, binary, "once", root).Run(); err != nil {
		return fmt.Errorf("终端采样预检失败: %w", err)
	}
	service, err := manager.CreateService(serviceName, binary, mgr.Config{
		DisplayName: "BlueCat Windows Terminal",
		StartType:   mgr.StartAutomatic,
	}, "service", root)
	if err != nil {
		return fmt.Errorf("无法注册终端服务: %w", err)
	}
	defer service.Close()
	canClean = false
	defer func() {
		if result != nil {
			if err := removeFailedService(service); err != nil {
				result = errors.Join(result, fmt.Errorf("自动回退失败，请网管检查服务和目录 %s: %w", root, err))
			} else {
				canClean = true
			}
		}
	}()

	if err := service.Start(); err != nil {
		return fmt.Errorf("无法启动终端服务: %w", err)
	}
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(500 * time.Millisecond) {
		state, err := service.Query()
		if err != nil {
			return err
		}
		if state.State == svc.Stopped {
			return errors.New("终端服务启动后退出")
		}
		if state.State == svc.Running && hasSetupSample(root) {
			return nil
		}
	}
	return errors.New("等待终端输出首条本地采样超时")
}

func copySetupExecutable(source, destination string) error {
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.OpenFile(destination, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0700)
	if err != nil {
		return err
	}
	_, writeErr := io.Copy(output, input)
	return errors.Join(writeErr, output.Close())
}

func hasSetupSample(root string) bool {
	paths, _ := filepath.Glob(filepath.Join(root, "telemetry", "*.jsonl"))
	for _, path := range paths {
		if info, err := os.Stat(path); err == nil && info.Size() > 0 {
			return true
		}
	}
	return false
}

func removeFailedService(service *mgr.Service) error {
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(500 * time.Millisecond) {
		status, err := service.Query()
		if err != nil {
			return err
		}
		if status.State == svc.Stopped {
			return service.Delete()
		}
		if status.State == svc.Running {
			if _, err := service.Control(svc.Stop); err != nil && !errors.Is(err, windows.ERROR_SERVICE_CANNOT_ACCEPT_CTRL) {
				return err
			}
		}
	}
	return errors.New("终端服务未能在限时内停止")
}
