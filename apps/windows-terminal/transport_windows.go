package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	queue := make([]devicePoint, 0, maxQueued)
	var lastError time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case p := <-u.in:
			if len(queue) == maxQueued {
				copy(queue, queue[1:])
				queue = queue[:maxQueued-1]
			}
			queue = append(queue, p)
		case <-ticker.C:
			count := min(batchSize, len(queue))
			batch := queue[:count]
			if count == 0 {
				batch = []devicePoint{}
			}
			status, err := u.send(ctx, client, cfg, device, batch)
			if err == nil || status == http.StatusBadRequest {
				clear(queue[:count])
				queue = queue[count:]
			}
			if err != nil && time.Since(lastError) >= time.Minute {
				logEvent(root, "management upload: "+err.Error())
				lastError = time.Now()
			}
			if len(queue) == 0 {
				queue = make([]devicePoint, 0, maxQueued)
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
