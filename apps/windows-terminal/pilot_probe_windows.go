//go:build windows && pilotprobe

package main

import (
	"bufio"
	"fmt"
	"os"

	"golang.org/x/sys/windows"
)

func init() {
	interactiveInstall = launchPilotProbe
}

func launchPilotProbe() error {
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
	fmt.Printf("蓝猫门店试点 · 启用公网 TCP 探测 %s\n", pilotPublicProbe)
	if err := applyPilotConfig(mergePilotPublicProbe); err != nil {
		fmt.Printf("\n未能启用公网探测：%v\n", err)
		return err
	}
	fmt.Println("\n公网探测已启用。请等待下一批监控数据上报，再查看设备详情。")
	return nil
}
