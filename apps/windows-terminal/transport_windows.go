package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"net/http"
	"sync/atomic"
	"time"

	"bluecat/windows-terminal/internal/release"
)

const batchSize = 32
const maxQueued = 512

type diagnosticLease struct {
	ID          string    `json:"id"`
	StartedAt   time.Time `json:"startedAt"`
	ExpiresAt   time.Time `json:"expiresAt"`
	deadline    time.Time
	clockOffset time.Duration
}

type uploader struct {
	in            chan devicePoint
	frames        chan frameWindow
	wallpaper     atomic.Pointer[wallpaperLease]
	announcements atomic.Pointer[desktopAnnouncements]
	control       atomic.Pointer[diagnosticLease]
}

func startUploader(ctx context.Context, root string, cfg config, device string) *uploader {
	if cfg.Management.IngestURL == "" {
		return nil
	}
	u := &uploader{in: make(chan devicePoint, maxQueued), frames: make(chan frameWindow, 64)}
	go frameManager(ctx, root, cfg, u)
	go wallpaperManager(ctx, root, cfg, device, u)
	go announcementManager(ctx, root, cfg, device, u)
	go u.run(ctx, root, cfg, device)
	return u
}

func (u *uploader) enqueue(point devicePoint) {
	if u == nil {
		return
	}
	select {
	case u.in <- point:
	default:
		// Local logs remain the evidence source after the bounded upload queue fills.
	}
}

func (u *uploader) diagnostic(now time.Time) *diagnosticLease {
	if u == nil {
		return nil
	}
	if lease := u.control.Load(); lease != nil && now.Before(lease.deadline) {
		return lease
	}
	return nil
}

func (u *uploader) run(ctx context.Context, root string, cfg config, device string) {
	client := &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	started := time.Now()
	phase := time.Duration(crc32.ChecksumIEEE([]byte(device))%30_000) * time.Millisecond
	timer := time.NewTimer(phase)
	defer timer.Stop()
	var clock <-chan time.Time = timer.C
	var ticker *time.Ticker
	defer func() {
		if ticker != nil {
			ticker.Stop()
		}
	}()
	normal := make([]devicePoint, 0, maxQueued)
	captures := make([]devicePoint, 0, maxQueued)
	var frameQueue []frameWindow
	normalInterval := time.Duration(cfg.Management.UploadSeconds) * time.Second
	heartbeatInterval := 30 * time.Second
	phaseSlots := uint32(max(1, normalInterval/heartbeatInterval))
	normalPhase := time.Duration(1+crc32.ChecksumIEEE([]byte("normal:"+device))%phaseSlots) * heartbeatInterval
	nextNormal := started.Add(phase + normalPhase)
	var nextHeartbeat, lastError time.Time
	connected := false
	for {
		select {
		case <-ctx.Done():
			return
		case frame := <-u.frames:
			if len(frameQueue) >= 60 {
				frameQueue = frameQueue[1:]
			}
			frameQueue = append(frameQueue, frame)
		case p := <-u.in:
			queue := &normal
			if p.Kind != "normal" {
				queue = &captures
			}
			if len(*queue) == maxQueued {
				copy(*queue, (*queue)[1:])
				*queue = (*queue)[:maxQueued-1]
			}
			*queue = append(*queue, p)
		case now := <-clock:
			if ticker == nil {
				ticker = time.NewTicker(10 * time.Second)
				clock = ticker.C
			}
			urgent := len(captures) != 0 || len(frameQueue) != 0 || u.diagnostic(now) != nil
			normalDue := !now.Before(nextNormal) && len(normal) != 0
			if !urgent && !normalDue && now.Before(nextHeartbeat) {
				continue
			}
			if !now.Before(nextHeartbeat) {
				nextHeartbeat = now.Add(heartbeatInterval - 500*time.Millisecond)
			}
			captureCount := min(batchSize, len(captures))
			batch := make([]devicePoint, 0, batchSize)
			batch = append(batch, captures[:captureCount]...)
			normalCount := 0
			if !now.Before(nextNormal) {
				normalCount = min(batchSize-len(batch), len(normal))
				batch = append(batch, normal[:normalCount]...)
			}
			frameCount := min(len(frameQueue), 6)
			status, err := u.send(ctx, client, root, cfg, device, batch, frameQueue[:frameCount])
			if err == nil && !connected {
				logActivity(root, "通信", "后台已确认终端上报")
			} else if err != nil && connected {
				logActivity(root, "通信", "终端上报失败，等待重试")
			}
			connected = err == nil
			if err == nil || status == http.StatusBadRequest {
				if normalCount > 0 && normalCount == len(normal) {
					nextNormal = now.Add(normalInterval - 500*time.Millisecond)
				}
				captureRemaining := copy(captures, captures[captureCount:])
				clear(captures[captureRemaining:])
				captures = captures[:captureRemaining]
				normalRemaining := copy(normal, normal[normalCount:])
				clear(normal[normalRemaining:])
				frameQueue = frameQueue[frameCount:]
				normal = normal[:normalRemaining]
			}
			if err != nil && time.Since(lastError) >= time.Minute {
				logEvent(root, "management upload: "+err.Error())
				lastError = time.Now()
			}
		}
	}
}

func (u *uploader) send(ctx context.Context, client *http.Client, root string, cfg config, device string, points []devicePoint, frames []frameWindow) (int, error) {
	body, err := json.Marshal(struct {
		Schema        int           `json:"schema"`
		Device        string        `json:"device"`
		Version       string        `json:"version"`
		Points        []devicePoint `json:"points"`
		Frames        []frameWindow `json:"frames,omitempty"`
		Desktop       bool          `json:"desktop"`
		DesktopImages bool          `json:"desktopImages"`
	}{1, device, version, points, frames, true, true})
	if err != nil {
		return 0, err
	}
	request, err := http.NewRequestWithContext(ctx, "POST", cfg.Management.IngestURL, bytes.NewReader(body))
	if err != nil {
		return 0, fmt.Errorf("could not construct report request")
	}
	request.Header.Set("Authorization", "Bearer "+cfg.Management.Token)
	request.Header.Set("Content-Type", "application/json")
	started := time.Now()
	response, err := client.Do(request)
	if err != nil {
		return 0, fmt.Errorf("management service unavailable")
	}
	status := response.StatusCode
	if status == http.StatusUnauthorized || status == http.StatusConflict {
		u.control.Store(nil)
		u.wallpaper.Store(nil)
		u.announcements.Store(nil)
	}
	data, err := release.ReadResponse(response, 8192)
	if err != nil {
		return status, err
	}
	var result struct {
		Code int `json:"code"`
		Data *struct {
			ServerAt      time.Time           `json:"serverAt"`
			Diagnostic    *diagnosticLease    `json:"diagnostic"`
			Wallpaper     *wallpaperLease     `json:"wallpaper"`
			Announcements []announcementOffer `json:"announcements"`
		} `json:"data"`
	}
	if json.Unmarshal(data, &result) != nil || result.Code != 0 || result.Data == nil {
		return status, fmt.Errorf("invalid management response")
	}
	lease := result.Data.Diagnostic
	if lease != nil && !result.Data.ServerAt.IsZero() {
		remaining := min(5*time.Minute, lease.ExpiresAt.Sub(result.Data.ServerAt))
		lease.deadline = started.Add(remaining)
		lease.clockOffset = result.Data.ServerAt.Sub(started.UTC().Add(time.Since(started) / 2))
	} else {
		lease = nil
	}
	previousDiagnostic := u.control.Swap(lease)
	if lease != nil && (previousDiagnostic == nil || previousDiagnostic.ID != lease.ID) {
		logActivity(root, "诊断", "收到远程诊断指令")
	} else if lease == nil && previousDiagnostic != nil {
		logActivity(root, "诊断", "远程诊断已结束")
	}
	wallpaper := result.Data.Wallpaper
	previousWallpaper := u.wallpaper.Swap(wallpaper)
	if wallpaper != nil && (previousWallpaper == nil || previousWallpaper.Revision != wallpaper.Revision) {
		message := "收到更换壁纸指令"
		if wallpaper.AssetID == nil {
			message = "收到恢复壁纸指令"
		}
		logActivity(root, "壁纸", message)
	}
	if result.Data.Announcements != nil {
		ads := makeDesktopAnnouncements(started, result.Data.Announcements)
		previous := u.announcements.Swap(ads)
		if !sameAdContent(previous, ads) {
			if len(ads.Entries) == 0 {
				logActivity(root, "桌面广告", "当前桌面投放已撤回或到期")
			} else {
				logActivity(root, "桌面广告", fmt.Sprintf("收到桌面广告，共 %d 条", len(ads.Entries)))
			}
		}
	}
	return status, nil
}
