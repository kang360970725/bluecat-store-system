package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestSetupUpgrade(t *testing.T) {
	for _, mode := range []string{"success", "health check failed", "file replacement failed"} {
		t.Run(mode, func(t *testing.T) {
			root := t.TempDir()
			stage := filepath.Join(root, "stage")
			if err := os.Mkdir(stage, 0700); err != nil {
				t.Fatal(err)
			}
			write := func(dir, name, content string) {
				t.Helper()
				if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0600); err != nil {
					t.Fatal(err)
				}
			}
			assertFile := func(name, content string) {
				t.Helper()
				data, err := os.ReadFile(filepath.Join(root, name))
				if err != nil || string(data) != content {
					t.Fatalf("%s: %q, %v", name, data, err)
				}
			}
			write(root, "config.json", "original seat and settings")
			write(root, "device-id", "original ID")
			write(root, "bluecat-terminal.exe", "old")
			write(root, "update-state.json", "old sequence")
			write(stage, "bluecat-terminal.exe", "new")
			write(stage, "PresentMon.exe", "new component")
			if mode != "file replacement failed" {
				write(stage, "update-state.json", "new sequence state")
			}
			var starts, stops int
			upgradeErr, restoreErr := applySetupUpgrade(root, stage, []string{
				"PresentMon.exe", "bluecat-terminal.exe", "update-state.json",
			}, func() error {
				starts++
				assertFile("bluecat-terminal.exe", "new")
				assertFile("PresentMon.exe", "new component")
				if mode == "health check failed" {
					return errors.New("no fresh sample")
				}
				return nil
			}, func() error {
				stops++
				return nil
			})
			if (upgradeErr != nil) != (mode != "success") || restoreErr != nil {
				t.Fatalf("unexpected result: %v, %v", upgradeErr, restoreErr)
			}
			if mode == "success" {
				assertFile("bluecat-terminal.exe", "new")
				assertFile("update-state.json", "new sequence state")
				if starts != 1 || stops != 0 {
					t.Fatalf("unexpected service actions: %d starts, %d stops", starts, stops)
				}
			} else {
				assertFile("bluecat-terminal.exe", "old")
				assertFile("update-state.json", "old sequence")
				if _, err := os.Stat(filepath.Join(root, "PresentMon.exe")); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("new component survived rollback: %v", err)
				}
				if (mode == "health check failed" && (starts != 1 || stops != 1)) ||
					(mode == "file replacement failed" && (starts != 0 || stops != 0)) {
					t.Fatalf("unexpected service actions: %d starts, %d stops", starts, stops)
				}
			}
			assertFile("config.json", "original seat and settings")
			assertFile("device-id", "original ID")
		})
	}
}

func TestUpgradeVersionAndFreshSample(t *testing.T) {
	if !setupVersionOlder("0.4.1", "0.4.10") || setupVersionOlder("0.4.1", "0.3.0") || setupVersionOlder("0.4.1", "0.4.1") {
		t.Fatal("incorrect terminal version order")
	}
	before := map[string]int64{"2026-12-01.jsonl": 10}
	if setupSampleGrew(before, before) ||
		!setupSampleGrew(before, map[string]int64{"2026-12-01.jsonl": 12}) ||
		!setupSampleGrew(before, map[string]int64{"2026-12-02.jsonl": 2}) {
		t.Fatal("incorrect fresh-sample detection")
	}
}
