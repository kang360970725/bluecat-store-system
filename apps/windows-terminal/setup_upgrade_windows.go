//go:build windows && pilotsetup

package main

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

func upgradeTerminal(service *mgr.Service, self, root string) (result error) {
	settings, err := service.Config()
	if err != nil {
		return err
	}
	args, err := windows.DecomposeCommandLine(settings.BinaryPathName)
	binary := filepath.Join(root, "bluecat-terminal.exe")
	if err != nil || len(args) != 3 || args[1] != "service" ||
		!strings.EqualFold(filepath.Clean(args[0]), binary) || !strings.EqualFold(filepath.Clean(args[2]), root) {
		return errors.New("终端服务使用了非标准安装目录，请由网管升级")
	}
	attrs, err := windows.GetFileAttributes(windows.StringToUTF16Ptr(root))
	if err != nil || attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		return errors.New("无法验证原安装目录")
	}
	mutex, err := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr(`Global\BlueCatWindowsTerminalSetup`))
	if mutex != 0 {
		defer windows.CloseHandle(mutex)
	}
	if err != nil {
		return fmt.Errorf("无法锁定终端安装目录，请关闭其他安装窗口: %w", err)
	}

	cfg, err := loadConfig(root)
	if err != nil {
		return fmt.Errorf("无法读取现有终端配置: %w", err)
	}
	status, err := service.Query()
	if err != nil {
		return err
	}
	if status.State != svc.Running && status.State != svc.Stopped {
		return errors.New("终端服务正在切换状态，请稍后重新运行安装包")
	}
	stage, err := os.MkdirTemp(root, ".upgrade-")
	if err != nil {
		return err
	}
	keepBackup := false
	defer func() {
		if !keepBackup {
			_ = os.RemoveAll(stage)
		}
	}()
	stagedBinary := filepath.Join(stage, filepath.Base(binary))
	if err := copySetupExecutable(self, stagedBinary); err != nil {
		return err
	}
	for name, data := range map[string][]byte{
		"PresentMon.exe": setupPresentMon, "PresentMon-LICENSE.txt": setupPresentMonLicense,
	} {
		if err := os.WriteFile(filepath.Join(stage, name), data, 0600); err != nil {
			return err
		}
	}

	restartOld := status.State == svc.Running
	defer func() {
		if result != nil && restartOld && !keepBackup {
			current, err := service.Query()
			if err == nil && current.State == svc.Stopped {
				err = service.Start()
			}
			if err != nil {
				result = errors.Join(result, fmt.Errorf("旧版服务未能重新启动: %w", err))
			}
		}
	}()
	if err := stopSetupService(service); err != nil {
		return fmt.Errorf("无法停止终端服务: %w", err)
	}

	if err := checkSetupVersion(binary); err != nil {
		return err
	}
	names := []string{"PresentMon.exe", "PresentMon-LICENSE.txt", filepath.Base(binary), "update-state.json"}
	statePath := filepath.Join(root, "update-state.json")
	var state updateState
	if data, err := os.ReadFile(statePath); err == nil {
		if err := json.Unmarshal(data, &state); err != nil || state.Active > state.Seen ||
			(state.Previous != 0 && state.Previous >= state.Active) {
			return errors.New("原终端自动更新状态无法读取，请由网管检查")
		}
		if state.Active != 0 {
			key, _ := base64.StdEncoding.DecodeString(cfg.Updates.PublicKey)
			active, err := workerPath(root, ed25519.PublicKey(key), state.Active)
			if err != nil {
				return fmt.Errorf("无法验证当前在线更新版本: %w", err)
			}
			if err := checkSetupVersion(active); err != nil {
				return err
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	// Start the new baseline and retain the online release high-water mark.
	if err := saveState(filepath.Join(stage, "update-state.json"), updateState{Seen: state.Seen}); err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := exec.CommandContext(ctx, stagedBinary, "once", root).Run(); err != nil {
		return fmt.Errorf("新版终端采样预检失败: %w", err)
	}
	before := setupSampleSizes(root)
	changeErr, restoreErr := applySetupUpgrade(root, stage, names, func() error {
		if err := service.Start(); err != nil {
			return err
		}
		for deadline := time.Now().Add(25 * time.Second); time.Now().Before(deadline); time.Sleep(500 * time.Millisecond) {
			current, err := service.Query()
			if err != nil {
				return err
			}
			if current.State == svc.Stopped {
				return errors.New("新版终端服务启动后退出")
			}
			if current.State == svc.Running && setupSampleGrew(before, setupSampleSizes(root)) {
				return nil
			}
		}
		return errors.New("等候新版终端输出新采样超时")
	}, func() error { return stopSetupService(service) })
	if restoreErr != nil {
		keepBackup = true
		return errors.Join(changeErr, fmt.Errorf("自动恢复未完成，备份目录 %s: %w", stage, restoreErr))
	}
	return changeErr
}

func checkSetupVersion(binary string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	output, err := exec.CommandContext(ctx, binary, "version").Output()
	if err != nil {
		return fmt.Errorf("无法识别已安装终端版本: %w", err)
	}
	current := strings.TrimSpace(string(output))
	if setupVersionOlder(version, current) {
		return fmt.Errorf("当前版本 %s 高于安装包版本 %s", current, version)
	}
	return nil
}

func stopSetupService(service *mgr.Service) error {
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(500 * time.Millisecond) {
		status, err := service.Query()
		if err != nil {
			return err
		}
		switch status.State {
		case svc.Stopped:
			return nil
		case svc.Running, svc.Paused:
			if _, err := service.Control(svc.Stop); err != nil &&
				!errors.Is(err, windows.ERROR_SERVICE_CANNOT_ACCEPT_CTRL) && !errors.Is(err, windows.ERROR_SERVICE_NOT_ACTIVE) {
				return err
			}
		}
	}
	return errors.New("终端服务未能在限时内停止")
}
