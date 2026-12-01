//go:build windows && pilotlogs

package main

import (
	"bufio"
	"context"
	"encoding/json"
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

func init() { interactiveInstall = launchLocalLogs }

func launchLocalLogs() error {
	if !windows.GetCurrentProcessToken().IsElevated() {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		path, err := windows.UTF16PtrFromString(exe)
		if err != nil {
			return err
		}
		return windows.ShellExecute(0, windows.StringToUTF16Ptr("runas"), path, nil, nil, windows.SW_SHOWNORMAL)
	}
	programFiles, err := windows.KnownFolderPath(windows.FOLDERID_ProgramFiles, windows.KF_FLAG_DEFAULT)
	if err != nil {
		return err
	}
	root := filepath.Join(programFiles, "BlueCatWindowsTerminal")
	input := bufio.NewReader(os.Stdin)
	for {
		showLocalLogs(root)
		fmt.Print("\n按 Enter 刷新，输入 Q 后回车退出：")
		line, err := input.ReadString('\n')
		if err != nil || strings.EqualFold(strings.TrimSpace(line), "q") {
			return nil
		}
		fmt.Println()
	}
}

func showLocalLogs(root string) {
	cfg, cfgErr := loadConfig(root)
	samples := recentSamples(root, 12)
	state, stateName := localServiceStatus()
	fmt.Println("蓝猫终端 · 本地日志")
	fmt.Printf("服务状态：%s\n", stateName)
	if cfgErr == nil {
		fmt.Printf("机位：%s\n", cfg.Seat)
	}
	if len(samples) > 0 {
		latest := samples[0]
		if state == svc.Running && time.Since(latest.At) >= -time.Minute && time.Since(latest.At) <= time.Minute {
			fmt.Printf("当前采集版本：%s\n", latest.Version)
		} else {
			fmt.Printf("最近记录版本：%s（当前采集状态未确认）\n", latest.Version)
		}
		fmt.Printf("最近本地采样：%s\n", logTime(latest.At))
	}
	binary := filepath.Join(root, "bluecat-terminal.exe")
	ptr, err := windows.UTF16PtrFromString(binary)
	if err == nil {
		if attrs, err := windows.GetFileAttributes(ptr); err == nil && attrs&windows.FILE_ATTRIBUTE_REPARSE_POINT == 0 {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			if output, err := exec.CommandContext(ctx, binary, "version").Output(); err == nil {
				fmt.Printf("基础安装版本：%s\n", strings.TrimSpace(string(output)))
			}
			cancel()
		}
	}
	if cfgErr == nil {
		if cfg.Updates.ManifestURL == "" {
			fmt.Println("自动更新：关闭")
		} else {
			fmt.Printf("自动更新：已配置，维护窗口 %02d:00–%02d:59\n", cfg.Updates.MaintenanceHour, cfg.Updates.MaintenanceHour)
		}
	}
	var updates updateState
	if data, err := os.ReadFile(filepath.Join(root, "update-state.json")); err == nil && json.Unmarshal(data, &updates) == nil {
		fmt.Printf("更新序号：当前 %d，上一版 %d，已尝试 %d\n", updates.Active, updates.Previous, updates.Seen)
	}
	fmt.Printf("日志目录：%s\n", root)

	fmt.Println("\n最近监控记录")
	if len(samples) == 0 {
		fmt.Println("暂无采样。")
	}
	for _, row := range samples {
		gpu, temp, gateway := "–", "–", "–"
		if len(row.GPUs) != 0 {
			gpu = displayMetric(row.GPUs[0].Usage, "%")
			temp = displayMetric(row.GPUs[0].Temperature, "°C")
		}
		if row.Network != nil {
			gateway = displayMetric(row.Network.GatewayRTT, "ms")
		}
		fmt.Printf("%s  CPU %s  内存 %s  GPU %s %s  网关 %s\n",
			logTime(row.At), displayMetric(row.CPU, "%"), displayMetric(row.Memory, "%"), gpu, temp, gateway)
	}
	if len(samples) != 0 {
		s := samples[0]
		fmt.Printf("最近采样详情 · 开机 %s", (time.Duration(s.Uptime) * time.Second).Truncate(time.Minute))
		if len(s.Games) != 0 {
			fmt.Printf(" · 游戏 %s", strings.Join(s.Games, "、"))
		}
		fmt.Println()
		if n := s.Network; n != nil {
			fmt.Printf("  公网 %s  网关丢包 %s  上行 %s  下行 %s  网口 %.0f Mbps\n",
				displayMetric(n.PublicRTT, "ms"), displayMetric(n.GatewayLoss, "%"), displayMbps(n.Upload), displayMbps(n.Download), float64(n.ReceiveLink)/1e6)
		}
		for _, gpu := range s.GPUs {
			fmt.Printf("  %s  显存 %s  风扇 %s  功耗 %s  主频 %s\n", gpu.Name,
				displayMetric(gpu.VRAMUsage, "%"), displayMetric(gpu.Fan, "%"), displayMetric(gpu.Power, "W"), displayMetric(gpu.Clock, "MHz"))
		}
	}

	fmt.Println("\n最近更新记录")
	events := append(recentLogRows[localEvent](filepath.Join(root, "service.jsonl"), 100),
		recentLogRows[localEvent](filepath.Join(root, "service.previous.jsonl"), 100)...)
	shown := 0
	for _, event := range events {
		msg := strings.ToLower(event.Event)
		if strings.Contains(msg, "update") || strings.Contains(msg, "rolling back") {
			fmt.Printf("%s  %s\n", logTime(event.At), event.Event)
			shown++
			if shown == 12 {
				break
			}
		}
	}
	if shown == 0 {
		fmt.Println("暂无更新事件。")
	}

	fmt.Println("\n最近后台指令、推送及接收记录")
	activity := recentLogRows[localEvent](filepath.Join(root, localActivityFile), 15)
	if len(activity) < 15 {
		activity = append(activity, recentLogRows[localEvent](filepath.Join(root, localActivityPrevious), 15-len(activity))...)
	}
	if len(activity) == 0 {
		fmt.Println("暂无记录。接收记录由 0.5.2 及更新的终端生成。")
	}
	for _, event := range activity {
		fmt.Printf("%s  %s · %s\n", logTime(event.At), event.Category, event.Event)
	}
}

func logTime(t time.Time) string {
	if t.IsZero() {
		return "未记录时间"
	}
	return t.Local().Format("01-02 15:04:05")
}

func displayMetric[T uint32 | float64](value *T, unit string) string {
	if value == nil {
		return "–"
	}
	return fmt.Sprintf("%.1f%s", float64(*value), unit)
}

func displayMbps(value *float64) string {
	if value == nil {
		return "–"
	}
	return fmt.Sprintf("%.2f Mbps", *value/1e6)
}

func localServiceStatus() (svc.State, string) {
	manager, err := mgr.Connect()
	if err != nil {
		return 0, "无法连接服务管理器"
	}
	defer manager.Disconnect()
	service, err := manager.OpenService(serviceName)
	if err != nil {
		return 0, "未找到终端服务"
	}
	defer service.Close()
	status, err := service.Query()
	if err != nil {
		return 0, "无法查询终端服务"
	}
	switch status.State {
	case svc.Running:
		return status.State, "运行中"
	case svc.Stopped:
		return status.State, "已停止"
	default:
		return status.State, "状态切换中"
	}
}
