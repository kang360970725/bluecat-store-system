package main

import (
	"strings"
	"time"
)

type announcementOffer struct {
	Title       string `json:"title"`
	Body        string `json:"body"`
	RemainingMS int    `json:"remainingMs"`
}

type desktopAnnouncement struct {
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type desktopAnnouncements struct {
	Entries []desktopAnnouncement `json:"entries"`
}

func makeDesktopAnnouncements(now time.Time, offers []announcementOffer) *desktopAnnouncements {
	result := &desktopAnnouncements{}
	for _, item := range offers[:min(4, len(offers))] {
		if strings.TrimSpace(item.Title) == "" || strings.TrimSpace(item.Body) == "" ||
			len([]rune(item.Title)) > 48 || len([]rune(item.Body)) > 120 || item.RemainingMS <= 0 {
			continue
		}
		result.Entries = append(result.Entries, desktopAnnouncement{
			Title: item.Title, Body: item.Body, ExpiresAt: now.Add(time.Duration(min(90_000, item.RemainingMS)) * time.Millisecond),
		})
	}
	return result
}

func (d *desktopAnnouncements) active(now time.Time) []desktopAnnouncement {
	if d == nil {
		return nil
	}
	var active []desktopAnnouncement
	for _, entry := range d.Entries[:min(4, len(d.Entries))] {
		if now.Before(entry.ExpiresAt) {
			active = append(active, entry)
		}
	}
	return active
}
