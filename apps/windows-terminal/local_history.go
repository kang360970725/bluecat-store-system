package main

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"time"
)

const localActivityFile = "activity.jsonl"
const localActivityPrevious = "activity.previous.jsonl"

type localEvent struct {
	At       time.Time `json:"at"`
	Category string    `json:"category,omitempty"`
	Event    string    `json:"event"`
}

func recentLogRows[T any](path string, limit int) []T {
	if limit < 1 {
		return nil
	}
	file, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil {
		return nil
	}
	const budget = 256 << 10
	start := max(0, stat.Size()-budget)
	if _, err := file.Seek(start, io.SeekStart); err != nil {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(file, budget))
	if err != nil {
		return nil
	}
	if start > 0 {
		if _, rest, ok := bytes.Cut(raw, []byte{'\n'}); ok {
			raw = rest
		} else {
			return nil
		}
	}
	lines := bytes.Split(raw, []byte{'\n'})
	result := make([]T, 0, min(limit, len(lines)))
	for i := len(lines) - 1; i >= 0 && len(result) < limit; i-- {
		line := bytes.TrimSpace(lines[i])
		if len(line) == 0 || line[0] != '{' {
			continue
		}
		var item T
		if json.Unmarshal(line, &item) == nil {
			result = append(result, item)
		}
	}
	return result
}

func recentSamples(root string, limit int) []sample {
	paths, _ := filepath.Glob(filepath.Join(root, "telemetry", "????-??-??.jsonl"))
	slices.Sort(paths)
	slices.Reverse(paths)
	var result []sample
	for _, path := range paths {
		result = append(result, recentLogRows[sample](path, limit-len(result))...)
		if len(result) >= limit {
			break
		}
	}
	return result
}

func sameAdContent(before, after *desktopAnnouncements) bool {
	var a, b []desktopAnnouncement
	if before != nil {
		a = before.Entries
	}
	if after != nil {
		b = after.Entries
	}
	return slices.EqualFunc(a, b, func(x, y desktopAnnouncement) bool {
		return x.Title == y.Title && x.Body == y.Body && x.ImageID == y.ImageID
	})
}
