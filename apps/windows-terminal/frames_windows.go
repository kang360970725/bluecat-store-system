package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const presentMonSHA = "364e5d98d4d134bd54dd25c22ed2ca2f4883f8bc3ed6502bee0c151e3436d30c"

type frameClock struct {
	reference int64
	frequency int64
	wall      time.Time
}

func makeFrameClock() (frameClock, error) {
	var clock frameClock
	frequency := kernel.NewProc("QueryPerformanceFrequency")
	counter := kernel.NewProc("QueryPerformanceCounter")
	freqOK, _, _ := frequency.Call(uintptr(unsafe.Pointer(&clock.frequency)))
	wall := time.Now()
	counterOK, _, _ := counter.Call(uintptr(unsafe.Pointer(&clock.reference)))
	clock.wall = wall.Add(time.Since(wall) / 2)
	if freqOK == 0 || counterOK == 0 || clock.frequency <= 0 {
		return clock, errors.New("performance counter unavailable")
	}
	return clock, nil
}

func frameManager(ctx context.Context, root string, cfg config, upload *uploader) {
	interval := time.NewTicker(time.Second)
	defer interval.Stop()
	var running string
	var stop context.CancelFunc
	defer func() {
		if stop != nil {
			stop()
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-interval.C:
			lease := upload.diagnostic(now)
			if lease == nil {
				if stop != nil {
					stop()
					stop = nil
				}
				running = ""
				continue
			}
			if lease.ID == running {
				continue
			}
			if stop != nil {
				stop()
			}
			running = lease.ID
			active, cancel := context.WithDeadline(ctx, lease.deadline)
			stop = cancel
			go func(active context.Context, lease diagnosticLease) {
				defer cancel()
				if err := captureFrames(active, root, cfg.Games, lease, upload.frames); err != nil && active.Err() == nil {
					logEvent(root, "frame capture: "+err.Error())
				}
			}(active, *lease)
		}
	}
}

func captureFrames(ctx context.Context, root string, games map[string]string, lease diagnosticLease, out chan<- frameWindow) error {
	if len(games) == 0 || lease.StartedAt.IsZero() {
		return nil
	}
	binary := filepath.Join(root, "PresentMon.exe")
	raw, err := os.ReadFile(binary)
	if err != nil {
		return errors.New("PresentMon executable is missing")
	}
	sum := sha256.Sum256(raw)
	if hex.EncodeToString(sum[:]) != presentMonSHA {
		return errors.New("PresentMon executable checksum mismatch")
	}
	clock, err := makeFrameClock()
	if err != nil {
		return err
	}

	keys := make([]string, 0, len(games))
	for key := range games {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	sessionName := "BlueCatDeviceDiag-" + lease.ID
	args := []string{
		"--v2_metrics", "--qpc_time", "--output_stdout", "--no_console_stats",
		"--no_track_input", "--exclude_dropped", "--session_name", sessionName,
		"--stop_existing_session", "--timed", strconv.Itoa(max(1, int(time.Until(lease.deadline)/time.Second)-1)), "--terminate_after_timed",
	}
	for _, key := range keys {
		args = append(args, "--process_name", key)
	}
	processCtx, stop := context.WithCancel(ctx)
	defer stop()
	child := exec.CommandContext(processCtx, binary, args...)
	child.Dir = root
	child.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
	stdout, err := child.StdoutPipe()
	if err != nil {
		return err
	}
	if err := child.Start(); err != nil {
		return err
	}
	defer func() {
		stopCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		cleanup := exec.CommandContext(stopCtx, binary, "--session_name", sessionName, "--terminate_existing_session")
		cleanup.Dir = root
		cleanup.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
		_ = cleanup.Run()
	}()

	ch := make(chan presentedFrame, 256)
	done := make(chan error, 1)
	go func() {
		readErr := readPresentedFrames(stdout, games, func(frame presentedFrame) bool {
			select {
			case ch <- frame:
				return true
			case <-processCtx.Done():
				return false
			}
		})
		if readErr != nil {
			stop()
		}
		waitErr := child.Wait()
		close(ch)
		done <- errors.Join(readErr, waitErr)
	}()

	pending := make(map[int]map[string]*frameWindow)
	published := make(map[int]bool)
	flush := func(now time.Time, finish bool) {
		for i := 0; i < 30; i++ {
			candidates := pending[i]
			if len(candidates) == 0 || (!finish && now.Before(lease.StartedAt.Add(time.Duration((i+1)*10+2)*time.Second))) {
				continue
			}
			var best *frameWindow
			var bestChain string
			for chain, candidate := range candidates {
				if candidate.Frames == 0 {
					continue
				}
				if best == nil || candidate.Frames > best.Frames ||
					(candidate.Frames == best.Frames && chain < bestChain) {
					best, bestChain = candidate, chain
				}
			}
			if best != nil {
				select {
				case out <- *best:
				default:
				}
			}
			delete(pending, i)
			published[i] = true
		}
	}
	timer := time.NewTicker(time.Second)
	defer timer.Stop()
	for {
		select {
		case frame, ok := <-ch:
			if !ok {
				flush(time.Now().Add(lease.clockOffset), true)
				return <-done
			}
			at := clock.wall.Add(time.Duration(float64(frame.qpc-clock.reference) / float64(clock.frequency) * float64(time.Second))).
				Add(time.Duration(frame.latencyMS * float64(time.Millisecond))).Add(lease.clockOffset)
			if at.Before(lease.StartedAt) || !at.Before(lease.ExpiresAt) {
				continue
			}
			slot := int(at.Sub(lease.StartedAt) / (10 * time.Second))
			if slot < 0 || slot >= 30 || published[slot] {
				continue
			}
			if pending[slot] == nil {
				pending[slot] = make(map[string]*frameWindow)
			}
			stats := pending[slot][frame.chain]
			if stats == nil {
				stats = &frameWindow{DiagnosticID: lease.ID, Slot: slot, Application: frame.application}
				pending[slot][frame.chain] = stats
			}
			if stats.Frames < 20_000 && stats.DurationMS+frame.displayedMS <= 60_000 {
				stats.add(frame.displayedMS)
			}
		case now := <-timer.C:
			flush(now.Add(lease.clockOffset), false)
		case <-ctx.Done():
			stop()
			flush(time.Now().Add(lease.clockOffset), true)
			return <-done
		}
	}
}
