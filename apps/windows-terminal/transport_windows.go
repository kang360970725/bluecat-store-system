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
	ExpiresAt   time.Time `json:"expiresAt"`
	deadline    time.Time
	clockOffset time.Duration
}

type uploader struct {
	in      chan devicePoint
	control atomic.Pointer[diagnosticLease]
}

func startUploader(ctx context.Context, root string, cfg config, device string) *uploader {
	if cfg.Management.IngestURL == "" {
		return nil
	}
	u := &uploader{in: make(chan devicePoint, maxQueued)}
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
	phase := time.Duration(crc32.ChecksumIEEE([]byte(device))%15_000) * time.Millisecond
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
	var nextHeartbeat, nextNormal, lastError time.Time
	for {
		select {
		case <-ctx.Done():
			return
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
				ticker = time.NewTicker(5 * time.Second)
				clock = ticker.C
			}
			urgent := len(captures) != 0 || u.diagnostic(now) != nil
			if !urgent && now.Before(nextHeartbeat) {
				continue
			}
			nextHeartbeat = now.Add(15*time.Second - 500*time.Millisecond)
			captureCount := min(batchSize, len(captures))
			batch := make([]devicePoint, 0, batchSize)
			batch = append(batch, captures[:captureCount]...)
			normalCount := 0
			if !now.Before(nextNormal) {
				normalCount = min(batchSize-len(batch), len(normal))
				batch = append(batch, normal[:normalCount]...)
				if normalCount > 0 {
					nextNormal = now.Add(time.Duration(cfg.Management.UploadSeconds)*time.Second - 500*time.Millisecond)
				}
			}
			status, err := u.send(ctx, client, cfg, device, batch)
			if err == nil || status == http.StatusBadRequest {
				captureRemaining := copy(captures, captures[captureCount:])
				clear(captures[captureRemaining:])
				captures = captures[:captureRemaining]
				normalRemaining := copy(normal, normal[normalCount:])
				clear(normal[normalRemaining:])
				normal = normal[:normalRemaining]
			}
			if err != nil && time.Since(lastError) >= time.Minute {
				logEvent(root, "management upload: "+err.Error())
				lastError = time.Now()
			}
		}
	}
}

func (u *uploader) send(ctx context.Context, client *http.Client, cfg config, device string, points []devicePoint) (int, error) {
	body, err := json.Marshal(struct {
		Schema  int           `json:"schema"`
		Device  string        `json:"device"`
		Version string        `json:"version"`
		Points  []devicePoint `json:"points"`
	}{1, device, version, points})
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
	}
	data, err := release.ReadResponse(response, 8192)
	if err != nil {
		return status, err
	}
	var result struct {
		Code int `json:"code"`
		Data *struct {
			ServerAt   time.Time        `json:"serverAt"`
			Diagnostic *diagnosticLease `json:"diagnostic"`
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
	u.control.Store(lease)
	return status, nil
}
