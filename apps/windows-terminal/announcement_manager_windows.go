package main

import (
	"context"
	"encoding/json"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
)

const announcementFile = "announcements.json"

func announcementManager(ctx context.Context, root string, upload *uploader) {
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	var directory, sessionUser string
	var session uint32
	var previous *desktopAnnouncements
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
		stop()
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
				if content != previous {
					raw, err := json.Marshal(content)
					if err != nil {
						return err
					}
					if err := writeAtomic(filepath.Join(directory, announcementFile), raw); err != nil {
						return err
					}
					published, previous = true, content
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
