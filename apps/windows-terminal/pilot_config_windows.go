//go:build windows && (pilotenroll || pilotprobe)

package main

import (
	"context"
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

func applyPilotConfig(merge func([]byte) ([]byte, bool, error)) (result error) {
	mutex, err := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr(`Global\BlueCatWindowsTerminalSetup`))
	if mutex != 0 {
		defer windows.CloseHandle(mutex)
	}
	if err != nil {
		return fmt.Errorf("无法锁定终端，请关闭其他安装窗口: %w", err)
	}

	programFiles, err := windows.KnownFolderPath(windows.FOLDERID_ProgramFiles, windows.KF_FLAG_DEFAULT)
	if err != nil {
		return err
	}
	root := filepath.Join(programFiles, "BlueCatWindowsTerminal")
	binary, path := filepath.Join(root, "bluecat-terminal.exe"), filepath.Join(root, "config.json")
	for _, item := range []string{root, binary, path} {
		pointer, err := windows.UTF16PtrFromString(item)
		if err != nil {
			return err
		}
		attrs, err := windows.GetFileAttributes(pointer)
		if err != nil || attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
			return errors.New("没有找到标准的蓝猫终端安装，请先安装 0.5.1 终端")
		}
	}
	manager, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer manager.Disconnect()
	service, err := manager.OpenService(serviceName)
	if err != nil {
		return errors.New("没有找到蓝猫终端服务，请先安装 0.5.1 终端")
	}
	defer service.Close()
	serviceConfig, err := service.Config()
	if err != nil {
		return err
	}
	args, err := windows.DecomposeCommandLine(serviceConfig.BinaryPathName)
	if err != nil || len(args) != 3 || args[1] != "service" ||
		!strings.EqualFold(filepath.Clean(args[0]), binary) || !strings.EqualFold(filepath.Clean(args[2]), root) {
		return errors.New("终端服务使用非标准目录，请联系网管")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	output, err := exec.CommandContext(ctx, binary, "version").Output()
	cancel()
	var major, minor, patch int
	fields, _ := fmt.Sscanf(strings.TrimSpace(string(output)), "%d.%d.%d", &major, &minor, &patch)
	if err != nil || fields != 3 || (major == 0 && minor < 5) {
		return errors.New("请先用新版 EXE 将终端升级到 0.5 或以上")
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		return errors.New("无法读取原终端配置")
	}
	cfg, err := loadConfig(root)
	if err != nil || cfg.Seat == "" || cfg.Management.Token == "" || cfg.Management.IngestURL == "" {
		return errors.New("终端配置未就绪，请先确认机位已配对")
	}
	data, changed, err := merge(raw)
	if err != nil {
		return err
	}

	status, err := service.Query()
	if err != nil {
		return err
	}
	if status.State != svc.Running && status.State != svc.Stopped {
		return errors.New("终端服务正在切换状态，请稍后重试")
	}
	wasRunning := status.State == svc.Running
	if wasRunning && !changed {
		return nil
	}

	replaced := false
	defer func() {
		if result == nil {
			return
		}
		if replaced {
			if err := stopSetupService(service); err != nil {
				result = errors.Join(result, fmt.Errorf("未能停止服务以恢复原配置: %w", err))
				return
			}
			if err := writeAtomic(path, raw); err != nil {
				result = errors.Join(result, fmt.Errorf("未能恢复原配置: %w", err))
				return
			}
		}
		if wasRunning {
			state, err := service.Query()
			if err == nil && state.State == svc.Stopped {
				err = service.Start()
			}
			if err != nil {
				result = errors.Join(result, fmt.Errorf("旧服务未能重新启动: %w", err))
			}
		}
	}()
	if wasRunning {
		if err := stopSetupService(service); err != nil {
			return err
		}
	}
	if changed {
		if err := writeAtomic(path, data); err != nil {
			return fmt.Errorf("无法保存终端设置: %w", err)
		}
		replaced = true
	}
	before := setupSampleSizes(root)
	if err := service.Start(); err != nil {
		return err
	}
	for deadline := time.Now().Add(25 * time.Second); time.Now().Before(deadline); time.Sleep(500 * time.Millisecond) {
		state, err := service.Query()
		if err != nil {
			return err
		}
		if state.State == svc.Stopped {
			return errors.New("终端启动后退出，已尝试恢复原配置")
		}
		if state.State == svc.Running && setupSampleGrew(before, setupSampleSizes(root)) {
			return nil
		}
	}
	return errors.New("未收到服务的新采样，已尝试恢复原配置")
}
