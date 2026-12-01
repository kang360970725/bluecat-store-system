package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

func applySetupUpgrade(root, stage string, names []string, start, stop func() error) (upgradeErr, restoreErr error) {
	backup := filepath.Join(stage, "backup")
	if err := os.Mkdir(backup, 0700); err != nil {
		return err, nil
	}
	existed := make(map[string]bool, len(names))
	for _, name := range names {
		old := filepath.Join(root, name)
		info, err := os.Lstat(old)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err, nil
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("invalid terminal file: %s", name), nil
		}
		data, err := os.ReadFile(old)
		if err != nil {
			return err, nil
		}
		if err := os.WriteFile(filepath.Join(backup, name), data, 0600); err != nil {
			return err, nil
		}
		existed[name] = true
	}

	changed := make([]string, 0, len(names))
	defer func() {
		if upgradeErr == nil {
			return
		}
		for i := len(changed) - 1; i >= 0; i-- {
			name := changed[i]
			dest := filepath.Join(root, name)
			var err error
			if existed[name] {
				err = os.Rename(filepath.Join(backup, name), dest)
			} else {
				err = os.Remove(dest)
			}
			restoreErr = errors.Join(restoreErr, err)
		}
	}()
	for _, name := range names {
		if err := os.Rename(filepath.Join(stage, name), filepath.Join(root, name)); err != nil {
			return err, nil
		}
		changed = append(changed, name)
	}
	if err := start(); err != nil {
		if stopErr := stop(); stopErr != nil {
			changed = nil // A running service may still hold the files open.
			return err, stopErr
		}
		return err, nil
	}
	return nil, nil
}

func setupVersionOlder(candidate, installed string) bool {
	var a, b [3]int
	an, _ := fmt.Sscanf(candidate, "%d.%d.%d", &a[0], &a[1], &a[2])
	bn, _ := fmt.Sscanf(installed, "%d.%d.%d", &b[0], &b[1], &b[2])
	if an != 3 || bn != 3 {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

func setupSampleSizes(root string) map[string]int64 {
	paths, _ := filepath.Glob(filepath.Join(root, "telemetry", "*.jsonl"))
	sizes := make(map[string]int64, len(paths))
	for _, path := range paths {
		if info, err := os.Stat(path); err == nil {
			sizes[path] = info.Size()
		}
	}
	return sizes
}

func setupSampleGrew(before, after map[string]int64) bool {
	for path, size := range after {
		if size > before[path] {
			return true
		}
	}
	return false
}
