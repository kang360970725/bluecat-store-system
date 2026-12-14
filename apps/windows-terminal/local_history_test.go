package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRecentLogRowsSkipsPartialTailAndReadsNewest(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "test.jsonl")
	raw := strings.Repeat("x", 260<<10) + "\n" +
		"{\"event\":\"oldest\"}\n" +
		"{\"event\":\"previous\"}\n" +
		"invalid row\n" +
		"{\"event\":\"newest\"}\n" +
		"{\"event\":\"not fully written"
	if err := os.WriteFile(file, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	result := recentLogRows[localEvent](file, 2)
	if len(result) != 2 || result[0].Event != "newest" || result[1].Event != "previous" {
		t.Fatalf("unexpected event order: %+v", result)
	}
}

func TestRecentSamplesCrossesLogDates(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "telemetry")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ file, body string }{
		{"2026-11-30.jsonl", "{\"version\":\"0.5.1\"}\n"},
		{"2026-12-01.jsonl", "{\"version\":\"0.5.2\"}\n"},
	} {
		if err := os.WriteFile(filepath.Join(dir, row.file), []byte(row.body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	samples := recentSamples(root, 2)
	if len(samples) != 2 || samples[0].Version != "0.5.2" || samples[1].Version != "0.5.1" {
		t.Fatalf("unexpected samples: %+v", samples)
	}
}

func TestSameAdContentIgnoresLeaseRenewals(t *testing.T) {
	now := time.Now()
	a := makeDesktopAnnouncements(now, []announcementOffer{{Title: "Event", Body: "Today", RemainingMS: 5000}})
	b := makeDesktopAnnouncements(now.Add(time.Second), []announcementOffer{{Title: "Event", Body: "Today", RemainingMS: 5000}})
	if !sameAdContent(a, b) || sameAdContent(a, nil) || !sameAdContent(nil, &desktopAnnouncements{}) {
		t.Fatal("lease refresh was counted as a new push or withdrawal was missed")
	}
	b.Entries[0].Body = "Tomorrow"
	if sameAdContent(a, b) {
		t.Fatal("changed content was missed")
	}
}
