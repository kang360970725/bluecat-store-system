//go:build windows && pilotenroll

package main

import (
	"bufio"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"bluecat/windows-terminal/internal/release"
	"golang.org/x/sys/windows"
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

func enrollPilotUpdates(hour int) error {
	return applyPilotConfig(func(raw []byte) ([]byte, bool, error) {
		data, changed, err := mergePilotUpdateSettings(raw, pilotUpdateSettings{enrollmentManifest, enrollmentPublicKey, hour})
		if err != nil {
			return nil, false, err
		}
		if err := verifyEnrollmentManifest(); err != nil {
			return nil, false, err
		}
		return data, changed, nil
	})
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
