package main

import (
	"testing"
	"time"
)

func TestDesktopAnnouncementLease(t *testing.T) {
	now := time.Now()
	items := makeDesktopAnnouncements(now, []announcementOffer{
		{Title: "Event", Body: "Ends shortly", RemainingMS: 10_000},
		{Title: "Store notice", Body: "Renewed by heartbeat", RemainingMS: 500_000},
		{Title: "Ended", Body: "Never shown", RemainingMS: 0},
	})
	if got := items.active(now); len(got) != 2 || got[1].ExpiresAt.Sub(now) != 90*time.Second {
		t.Fatalf("unexpected current entries: %+v", got)
	}
	if got := items.active(now.Add(10 * time.Second)); len(got) != 1 || got[0].Title != "Store notice" {
		t.Fatalf("entry did not expire: %+v", got)
	}
	if got := items.active(now.Add(90 * time.Second)); len(got) != 0 {
		t.Fatal("an expired heartbeat kept the desktop card visible")
	}
}

func TestUpdaterRequiresMaintenanceAndNoRunningGames(t *testing.T) {
	now := time.Date(2026, time.December, 1, 7, 15, 0, 0, time.Local)
	if !updateCanActivate(now, 7, []string{}) ||
		updateCanActivate(now, 8, []string{}) ||
		updateCanActivate(now, 7, []string{"CS2"}) ||
		updateCanActivate(now, 7, nil) {
		t.Fatal("automatic activation accepted an unsafe maintenance state")
	}
}
