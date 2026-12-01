//go:build windows && pilotenroll

package main

import (
	"bufio"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"bluecat/windows-terminal/internal/release"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const enrollmentManifest = "https://store.lmsdclub.cn/terminal-updates/store23/pilot.json"

var enrollmentPublicKey string

func init() {
	interactiveInstall = launchEnrollment
}

func launchEnrollment() error {
	if !windows.GetCurrentProcessToken().IsElevated() {
		self, err := os.Executable()
		if err != nil {
			return err
		}
		path, err := windows.UTF16PtrFromString(self)
		if err != nil {
			return err
		}
		return windows.ShellExecute(0, windows.StringToUTF16Ptr("runas"), path, nil, nil, windows.SW_SHOWNORMAL)
	}
	input := bufio.NewReader(os.Stdin)
	defer func() {
		fmt.Print("\n按 Enter 关闭窗口。")
		_, _ = input.ReadString('\n')
	}()
	fmt.Println("蓝猫 23 店终端 · 启用签名自动更新")
	fmt.Print("请输入维护时段的开始小时（0–23，直接回车使用 07:00）：")
	line, err := input.ReadString('\n')
	if err != nil {
		return err
	}
	hour := 7
	if text := strings.TrimSpace(line); text != "" {
		hour, err = strconv.Atoi(text)
		if err != nil || hour < 0 || hour > 23 {
			fmt.Println("请输入 0 到 23 之间的整数。")
			return nil
		}
	}
	if err := enrollPilotUpdates(hour); err != nil {
		fmt.Printf("\n未能启用自动更新：%v\n", err)
		return err
	}
	fmt.Printf("\n自动更新已启用。维护窗口为本机 %02d:00–%02d:59。\n", hour, hour)
	return nil
}

func enrollPilotUpdates(hour int) (result error) {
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
	data, changed, err := mergePilotUpdateSettings(raw, pilotUpdateSettings{enrollmentManifest, enrollmentPublicKey, hour})
	if err != nil {
		return err
	}
	if err := verifyEnrollmentManifest(); err != nil {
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
			return fmt.Errorf("无法保存更新设置: %w", err)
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

func verifyEnrollmentManifest() error {
	key, err := base64.StdEncoding.DecodeString(enrollmentPublicKey)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return errors.New("启用工具未带有效的试点公钥")
	}
	client := &http.Client{
		Timeout:       12 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	response, err := client.Get(enrollmentManifest)
	if err != nil {
		return errors.New("无法通过 HTTPS 访问 23 店更新渠道")
	}
	data, err := release.ReadResponse(response, release.MaxManifest)
	if err != nil {
		return fmt.Errorf("无法读取更新清单: %w", err)
	}
	if _, err := release.Verify(data, ed25519.PublicKey(key), "pilot"); err != nil {
		return errors.New("更新清单验签失败")
	}
	return nil
}
