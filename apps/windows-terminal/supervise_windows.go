package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"bluecat/windows-terminal/internal/release"
)

type updateState struct {
	Active   uint64 `json:"active"`
	Previous uint64 `json:"previous"`
	Seen     uint64 `json:"seen"`
}

type worker struct {
	cancel context.CancelFunc
	done   chan error
	pulse  <-chan struct{}
}

type readiness struct {
	ready       chan struct{}
	buffer      []byte
	discardLine bool
}

func (r *readiness) Write(data []byte) (int, error) {
	size := len(data)
	for len(data) != 0 {
		line, rest, complete := bytes.Cut(data, []byte{'\n'})
		if len(r.buffer)+len(line) > 128 {
			r.discardLine = true
		}
		if !r.discardLine {
			r.buffer = append(r.buffer, line...)
		}
		if !complete {
			break
		}
		if !r.discardLine && strings.TrimSpace(string(r.buffer)) == "BLUECAT_READY" {
			select {
			case r.ready <- struct{}{}:
			default:
			}
		}
		r.buffer, r.discardLine = r.buffer[:0], false
		data = rest
	}
	return size, nil
}

func startWorker(ctx context.Context, root, path string, probation time.Duration) (*worker, error) {
	child, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(child, path, "worker", root)
	ready := make(chan struct{}, 1)
	cmd.Stdout = &readiness{ready: ready}
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	w := &worker{cancel, done, ready}
	timeout := time.NewTimer(15 * time.Second)
	defer timeout.Stop()
	select {
	case <-ready:
	case err := <-done:
		cancel()
		return nil, fmt.Errorf("worker exited before readiness (%v)", err)
	case <-timeout.C:
		w.stop()
		return nil, errors.New("worker readiness timed out")
	case <-ctx.Done():
		w.stop()
		return nil, ctx.Err()
	}
	if probation == 0 {
		return w, nil
	}
	timer := time.NewTimer(probation)
	defer timer.Stop()
	select {
	case err := <-done:
		cancel()
		return nil, fmt.Errorf("worker exited during probation (%v)", err)
	case <-ctx.Done():
		w.stop()
		return nil, ctx.Err()
	case <-ready:
		return w, nil
	case <-timer.C:
		w.stop()
		return nil, errors.New("worker did not write a second sample")
	}
}

func (w *worker) stop() {
	w.cancel()
	<-w.done
}

func supervise(ctx context.Context, root string, cfg config) error {
	path := filepath.Join(root, "update-state.json")
	var state updateState
	if data, err := os.ReadFile(path); err == nil {
		if json.Unmarshal(data, &state) != nil || state.Active > state.Seen ||
			state.Previous >= state.Active && state.Previous != 0 {
			logEvent(root, "invalid update state; restarting baseline; updates paused")
			state = updateState{}
			cfg.Updates.ManifestURL = ""
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		logEvent(root, "update state could not be read; updates paused")
		cfg.Updates.ManifestURL = ""
	}
	key, _ := base64.StdEncoding.DecodeString(cfg.Updates.PublicKey)
	activate := func(sequence uint64, probation time.Duration) (*worker, error) {
		binary, err := workerPath(root, key, sequence)
		if err != nil {
			return nil, err
		}
		return startWorker(ctx, root, binary, probation)
	}
	rollback := func() {
		state.Active, state.Previous = state.Previous, 0
		if err := saveState(path, state); err != nil {
			cfg.Updates.ManifestURL = ""
			logEvent(root, "rollback state write failed; updates paused for this service session")
		}
	}
	startKnown := func() (*worker, error) {
		for {
			w, err := activate(state.Active, 0)
			if err == nil {
				return w, nil
			}
			if state.Active == 0 || ctx.Err() != nil {
				return nil, err
			}
			logEvent(root, fmt.Sprintf("worker %d failed startup; rolling back: %v", state.Active, err))
			rollback()
		}
	}
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	var w *worker
	type pollResult struct {
		manifest release.Manifest
		err      error
	}
	var pending <-chan pollResult
	var candidateManifest release.Manifest
	var lastPoll, lastSample time.Time
	nextPoll := time.Now().Add(time.Duration(crc32.ChecksumIEEE([]byte(cfg.Seat))%180) * time.Second)
	var deferredSequence, lastStagedSequence uint64
	maxSilence := time.Duration(2*cfg.SampleSeconds+15) * time.Second
	for ctx.Err() == nil {
		if w == nil {
			var err error
			w, err = startKnown()
			if err != nil {
				if ctx.Err() != nil {
					return nil
				}
				logEvent(root, "collector startup failed: "+err.Error())
				return err
			}
			lastSample = time.Now()
		}
		select {
		case <-ctx.Done():
			w.stop()
			return nil
		case err := <-w.done:
			w.cancel()
			w = nil
			logEvent(root, fmt.Sprintf("worker %d exited (%v)", state.Active, err))
			if state.Active != 0 {
				rollback()
			}
			timer := time.NewTimer(5 * time.Second)
			select {
			case <-ctx.Done():
				timer.Stop()
			case <-timer.C:
			}
		case result := <-pending:
			pending = nil
			candidateManifest = result.manifest
			if result.err != nil && ctx.Err() == nil {
				logEvent(root, "update download or verification failed: "+result.err.Error())
			} else if result.manifest.Sequence != 0 && result.manifest.Sequence != lastStagedSequence {
				lastStagedSequence = result.manifest.Sequence
				logEvent(root, fmt.Sprintf("update %d (%s) verified and ready for maintenance", result.manifest.Sequence, result.manifest.Version))
			}
		case <-w.pulse:
			lastSample = time.Now()
		case now := <-ticker.C:
			if now.Sub(lastSample) > maxSilence {
				// Also check for a sample emitted concurrently with this tick.
				select {
				case <-w.pulse:
					lastSample = time.Now()
				default:
					logEvent(root, fmt.Sprintf("worker %d stopped reporting samples", state.Active))
					w.stop()
					w = nil
					if state.Active != 0 {
						rollback()
					}
				}
				continue
			}
			if cfg.Updates.ManifestURL == "" || pending != nil {
				continue
			}
			maintenance := now.Hour() == cfg.Updates.MaintenanceHour
			if !now.Before(nextPoll) || (maintenance && !lastPoll.IsZero() && now.Sub(lastPoll) >= 5*time.Minute) {
				lastPoll = now
				nextPoll = now.Add(30 * time.Minute)
				if maintenance {
					nextPoll = now.Add(5 * time.Minute)
				}
				results := make(chan pollResult, 1)
				pending = results
				go func(address string, seen uint64) {
					manifest, err := stageRelease(ctx, root, address, key, seen)
					results <- pollResult{manifest, err}
				}(cfg.Updates.ManifestURL, state.Seen)
				continue
			}
			manifest := candidateManifest
			if !maintenance || manifest.Sequence == 0 || ctx.Err() != nil {
				continue
			}
			runningGames := games(cfg.Games)
			if !updateCanActivate(now, cfg.Updates.MaintenanceHour, runningGames) {
				if deferredSequence != manifest.Sequence {
					logEvent(root, fmt.Sprintf("update %d deferred until no configured game is running", manifest.Sequence))
					deferredSequence = manifest.Sequence
				}
				continue
			}
			candidateManifest = release.Manifest{}
			// Record the attempted sequence before restarting. A power loss keeps
			// the last known good release and prevents repeated trial of this build.
			state.Seen = manifest.Sequence
			if err := saveState(path, state); err != nil {
				logEvent(root, "update state write failed: "+err.Error())
				continue
			}
			w.stop()
			w = nil
			candidate, err := activate(manifest.Sequence, time.Duration(cfg.SampleSeconds+8)*time.Second)
			if err != nil {
				logEvent(root, fmt.Sprintf("update %d failed health check; retaining previous worker: %v", manifest.Sequence, err))
				pruneReleases(root, state)
				continue
			}
			next := updateState{Active: manifest.Sequence, Previous: state.Active, Seen: state.Seen}
			if err := saveState(path, next); err != nil {
				candidate.stop()
				logEvent(root, "update activation write failed; retaining previous worker: "+err.Error())
				continue
			}
			state, w = next, candidate
			lastSample = time.Now()
			logEvent(root, fmt.Sprintf("activated update %d (%s)", manifest.Sequence, manifest.Version))
			pruneReleases(root, state)
		}
	}
	if w != nil {
		w.stop()
	}
	return nil
}

func saveState(path string, state updateState) error {
	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	return writeAtomic(path, raw)
}

func workerPath(root string, key ed25519.PublicKey, sequence uint64) (string, error) {
	if sequence == 0 {
		return filepath.Join(root, "bluecat-terminal.exe"), nil
	}
	binary := filepath.Join(root, "releases", fmt.Sprintf("worker-%d.exe", sequence))
	data, err := os.ReadFile(binary + ".json")
	if err != nil {
		return "", err
	}
	manifest, err := release.Verify(data, key, "pilot")
	if err != nil || manifest.Sequence != sequence {
		return "", errors.New("cached release manifest invalid")
	}
	file, err := os.Open(binary)
	if err != nil {
		return "", err
	}
	defer file.Close()
	if err := release.CheckBinary(io.Discard, file, manifest); err != nil {
		return "", err
	}
	return binary, nil
}

func stageRelease(ctx context.Context, root, manifestURL string, key ed25519.PublicKey, seen uint64) (release.Manifest, error) {
	var none release.Manifest
	client := &http.Client{
		Timeout:       30 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
	}
	request, err := http.NewRequestWithContext(ctx, "GET", manifestURL, nil)
	if err != nil {
		return none, err
	}
	resp, err := client.Do(request)
	if err != nil {
		return none, err
	}
	data, err := release.ReadResponse(resp, release.MaxManifest)
	if err != nil {
		return none, err
	}
	manifest, err := release.Verify(data, key, "pilot")
	if err != nil {
		return none, err
	}
	if manifest.Sequence <= 1 || manifest.Sequence <= seen {
		return none, nil
	}
	name := fmt.Sprintf("worker-%d.exe", manifest.Sequence)
	if cached, err := workerPath(root, key, manifest.Sequence); err == nil {
		current, err := os.ReadFile(cached + ".json")
		if err == nil && bytes.Equal(current, data) {
			return manifest, nil
		}
	}
	binaryURL := request.URL.ResolveReference(&url.URL{Path: name})
	download, err := http.NewRequestWithContext(ctx, "GET", binaryURL.String(), nil)
	if err != nil {
		return none, err
	}
	resp, err = client.Do(download)
	if err != nil {
		return none, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return none, fmt.Errorf("binary HTTP status %d", resp.StatusCode)
	}
	dir := filepath.Join(root, "releases")
	if err := os.MkdirAll(dir, 0750); err != nil {
		return none, err
	}
	tmp, err := os.CreateTemp(dir, ".download-*")
	if err != nil {
		return none, err
	}
	defer os.Remove(tmp.Name())
	err = release.CheckBinary(tmp, resp.Body, manifest)
	err = errors.Join(err, tmp.Sync(), tmp.Close())
	if err != nil {
		return none, err
	}
	binary := filepath.Join(dir, name)
	if err := os.Rename(tmp.Name(), binary); err != nil {
		return none, err
	}
	if err := writeAtomic(binary+".json", data); err != nil {
		_ = os.Remove(binary)
		return none, err
	}
	return manifest, nil
}

func pruneReleases(root string, state updateState) {
	dir := filepath.Join(root, "releases")
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasPrefix(name, "worker-") {
			continue
		}
		binary := strings.TrimSuffix(name, ".json")
		if binary == fmt.Sprintf("worker-%d.exe", state.Active) ||
			binary == fmt.Sprintf("worker-%d.exe", state.Previous) {
			continue
		}
		_ = os.Remove(filepath.Join(dir, name))
	}
}
