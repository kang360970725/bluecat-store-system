package main

import (
	"regexp"
	"strings"
	"time"
)

var adImageID = regexp.MustCompile(`^[a-z0-9]{1,64}$`)

type announcementOffer struct {
	ImageID     string `json:"imageId"`
	Title       string `json:"title"`
	Body        string `json:"body"`
	RemainingMS int    `json:"remainingMs"`
}

type desktopAnnouncement struct {
	ImageID   string    `json:"imageId,omitempty"`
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
		if (item.ImageID != "" && !adImageID.MatchString(item.ImageID)) ||
			(item.ImageID == "" && (strings.TrimSpace(item.Title) == "" || strings.TrimSpace(item.Body) == "")) ||
			len([]rune(item.Title)) > 48 || len([]rune(item.Body)) > 120 || item.RemainingMS <= 0 {
			continue
		}
		result.Entries = append(result.Entries, desktopAnnouncement{
			ImageID: item.ImageID, Title: item.Title, Body: item.Body, ExpiresAt: now.Add(time.Duration(min(90_000, item.RemainingMS)) * time.Millisecond),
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
