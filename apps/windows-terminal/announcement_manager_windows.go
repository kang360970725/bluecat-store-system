package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

const announcementFile = "announcements.json"

func announcementManager(ctx context.Context, root string, cfg config, device string, upload *uploader) {
	base, err := url.Parse(cfg.Management.IngestURL)
	if err != nil || filepath.Base(base.Path) != "ingest" {
		return
	}
	client := &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	retry := make(map[string]time.Time)
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	var directory, sessionUser string
	var session uint32
	var previous []byte
	var preparedAds *desktopAnnouncements
	var process windows.Handle
	var published bool
	var nextLaunch time.Time
	stop := func() {
		if process != 0 {
			_ = windows.TerminateProcess(process, 0)
			_ = windows.CloseHandle(process)
			process = 0
		}
	}
	clear := func() {
		if published {
			if writeAtomic(filepath.Join(directory, announcementFile), []byte("{}")) == nil {
				published = false
			}
		}
		previous = nil
		preparedAds = nil
		stop()
		if directory != "" && len(retry) > 0 {
			pruneAdImages(directory, retry, nil)
		}
	}
	defer clear()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			content := upload.announcements.Load()
			if len(content.active(now)) == 0 {
				clear()
				continue
			}
			token, user, ok := desktopUser()
			if !ok {
				stop()
				continue
			}
			currentSession := windows.WTSGetActiveConsoleSessionId()
			if user != sessionUser || currentSession != session {
				stop()
				sessionUser, session = user, currentSession
				nextLaunch = time.Time{}
			}
			if err := func() error {
				defer token.Close()
				if process != 0 {
					if status, _ := windows.WaitForSingleObject(process, 0); status != uint32(windows.WAIT_TIMEOUT) {
						_ = windows.CloseHandle(process)
						process = 0
					}
				}
				if directory == "" {
					if now.Before(nextLaunch) {
						return nil
					}
					nextLaunch = now.Add(15 * time.Second)
					prepared, err := prepareDesktopProgram("widget.exe")
					if err != nil {
						return err
					}
					directory = prepared
					nextLaunch = time.Time{}
				}
				entries := content.active(now)
				keep := make(map[string]bool)
				display := &desktopAnnouncements{}
				for _, entry := range entries {
					if entry.ImageID != "" {
						id := entry.ImageID
						keep[id] = true
						if !cacheAdImage(ctx, client, base, directory, cfg.Management.Token, device, id, retry, now) {
							entry.ImageID = ""
							if entry.Title == "" || entry.Body == "" {
								continue
							}
						}
					}
					display.Entries = append(display.Entries, entry)
				}
				raw, err := json.Marshal(display)
				if err != nil {
					return err
				}
				if !bytes.Equal(raw, previous) {
					if err := writeAtomic(filepath.Join(directory, announcementFile), raw); err != nil {
						return err
					}
					published, previous = true, raw
					pruneAdImages(directory, retry, keep)
					if len(display.Entries) != 0 && !sameAdContent(preparedAds, display) {
						logActivity(root, "桌面广告", fmt.Sprintf("桌面广告素材已就绪，共 %d 条", len(display.Entries)))
					}
					preparedAds = display
				}
				if len(display.Entries) == 0 {
					return nil
				}
				if process == 0 && !now.Before(nextLaunch) {
					nextLaunch = now.Add(15 * time.Second)
					var err error
					process, err = startDesktopProgram(token, directory, "widget.exe", "desktop-announcements")
					return err
				}
				return nil
			}(); err != nil {
				logEvent(root, "desktop announcements: "+err.Error())
			}
		}
	}
}

func cacheAdImage(ctx context.Context, client *http.Client, base *url.URL, dir, token, device, id string, retry map[string]time.Time, now time.Time) bool {
	path := filepath.Join(dir, "ad-"+id+".jpg")
	if delay, known := retry[id]; known {
		if delay.IsZero() {
			return true
		}
		if now.Before(delay) {
			return false
		}
	}
	if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() && info.Size() > 0 {
		retry[id] = time.Time{}
		return true
	}
	retry[id] = now.Add(15 * time.Second)
	imageURL := base.JoinPath("../announcements/images", id, "device")
	body, _, err := fetchDesktopImage(ctx, client, imageURL, token, device, 512<<10)
	if err != nil || writeAtomic(path, body) != nil {
		return false
	}
	retry[id] = time.Time{}
	return true
}

func pruneAdImages(dir string, retry map[string]time.Time, keep map[string]bool) {
	for id := range retry {
		if !keep[id] {
			delete(retry, id)
		}
	}
	paths, _ := filepath.Glob(filepath.Join(dir, "ad-*.jpg"))
	for _, path := range paths {
		id := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(path), "ad-"), ".jpg")
		if adImageID.MatchString(id) && !keep[id] {
			_ = os.Remove(path)
		}
	}
}
