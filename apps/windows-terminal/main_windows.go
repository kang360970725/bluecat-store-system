package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/windows/svc"
)

var version = "0.5.3"

const serviceName = "BlueCatWindowsTerminal"

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

var interactiveInstall func() error

func run() error {
	if len(os.Args) == 2 && os.Args[1] == "desktop-announcements" {
		return showDesktopAnnouncements()
	}
	if len(os.Args) == 3 && os.Args[1] == "desktop-wallpaper" {
		return desktopApplyWallpaper(os.Args[2])
	}
	if len(os.Args) == 1 && interactiveInstall != nil {
		return interactiveInstall()
	}
	if len(os.Args) == 2 && os.Args[1] == "version" {
		fmt.Println(version)
		return nil
	}
	if len(os.Args) != 3 {
		return errors.New("usage: bluecat-terminal.exe service|worker|once <installation-directory>")
	}
	mode, root := os.Args[1], os.Args[2]
	if !filepath.IsAbs(root) {
		return errors.New("installation directory must be absolute")
	}
	cfg, err := loadConfig(root)
	if err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	switch mode {
	case "service":
		return svc.Run(serviceName, &terminalService{root, cfg})
	case "worker":
		return runWorker(ctx, root, cfg, false)
	case "once":
		return runWorker(ctx, root, cfg, true)
	default:
		return errors.New("unknown terminal mode")
	}
}

type terminalService struct {
	root string
	cfg  config
}

func (s *terminalService) Execute(_ []string, requests <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	active := svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	status <- active
	done := make(chan error, 1)
	go func() { done <- supervise(ctx, s.root, s.cfg) }()
	for {
		select {
		case err := <-done:
			if err != nil {
				return true, 1
			}
			return false, 0
		case request := <-requests:
			switch request.Cmd {
			case svc.Interrogate:
				status <- active
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending, WaitHint: 10000}
				cancel()
				<-done
				return false, 0
			}
		}
	}
}

func runWorker(ctx context.Context, root string, cfg config, once bool) error {
	id, err := readDeviceID(root)
	if err != nil {
		return err
	}
	reader := collector{cfg: cfg, id: id, gpu: openNVML()}
	defer reader.gpu.close()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var probes probeMonitor
	if once {
		reader.cpu()
		probes.gatewayProbe()()
		result := reader.collect()
		probes.apply(result.Network)
		result.Games = games(cfg.Games)
		if result.Memory == nil {
			return errors.New("Windows memory counters unavailable")
		}
		output := json.NewEncoder(os.Stdout)
		output.SetIndent("", "  ")
		return output.Encode(result)
	}
	probes.start(ctx, cfg.PublicProbe)
	upload := startUploader(ctx, root, cfg, id)
	var tracker captureTracker
	interval := time.Duration(cfg.SampleSeconds) * time.Second
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var activeGames []string
	var lastGameScan, lastWrite time.Time
	var sent, missed uint64
	window := make([]sample, 0, cfg.SampleSeconds)
	for {
		now := time.Now()
		value := reader.collect()
		probes.apply(value.Network)
		if now.Sub(lastGameScan) >= 5*time.Second || lastGameScan.IsZero() {
			activeGames, lastGameScan = games(cfg.Games), now
		}
		value.Games = activeGames
		if lastWrite.IsZero() && value.Memory == nil {
			return errors.New("Windows memory counters unavailable")
		}
		window = append(window, value)
		points := tracker.observe(value, now)
		if lease := upload.diagnostic(now); lease != nil {
			point := makePoint(value, "diagnostic", lease.ID, "")
			point.At = point.At.Add(lease.clockOffset)
			points = append(points, point)
		}
		if len(points) != 0 {
			if err := writeCapturePoints(root, value.At, points); err != nil {
				return err
			}
			for _, point := range points {
				upload.enqueue(point)
			}
		}
		if lastWrite.IsZero() || now.Sub(lastWrite) >= interval-time.Millisecond*100 || len(window) >= cfg.SampleSeconds {
			regular := summarize(value, window)
			regular.IntervalSeconds = cfg.SampleSeconds
			if regular.Network != nil {
				nextSent, nextMissed := probes.totals()
				netRecord := *regular.Network
				netRecord.GatewaySentDelta, netRecord.GatewayFailedDelta = nextSent-sent, nextMissed-missed
				sent, missed = nextSent, nextMissed
				regular.Network = &netRecord
			}
			if err := writeSample(root, regular); err != nil {
				return err
			}
			upload.enqueue(makePoint(regular, "normal", "", ""))
			lastWrite = now
			window = window[:0]
			fmt.Println("BLUECAT_READY")
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}

func writeCapturePoints(root string, at time.Time, points []devicePoint) error {
	dir := filepath.Join(root, "captures")
	if err := os.MkdirAll(dir, 0750); err != nil {
		return err
	}
	path := logPath(dir, at)
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0640)
	if err != nil {
		return err
	}
	var buffer strings.Builder
	enc := json.NewEncoder(&buffer)
	for _, point := range points {
		if err := enc.Encode(point); err != nil {
			_ = file.Close()
			return err
		}
	}
	_, err = file.WriteString(buffer.String())
	return errors.Join(err, file.Close())
}

func readDeviceID(root string) (string, error) {
	path := filepath.Join(root, "device-id")
	if data, err := os.ReadFile(path); err == nil {
		id := strings.TrimSpace(string(data))
		if raw, err := hex.DecodeString(id); err == nil && len(raw) == 16 {
			return id, nil
		}
		return "", errors.New("invalid device-id file")
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return "", err
	}
	id := hex.EncodeToString(token[:])
	return id, writeAtomic(path, []byte(id))
}

func writeSample(root string, value sample) error {
	logs := filepath.Join(root, "telemetry")
	if err := os.MkdirAll(logs, 0750); err != nil {
		return err
	}
	return appendJSON(logPath(logs, value.At), value)
}

func logPath(dir string, at time.Time) string {
	name := at.Format("2006-01-02") + ".jsonl"
	path := filepath.Join(dir, name)
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		removedBefore := at.AddDate(0, 0, -2).Format("2006-01-02") + ".jsonl"
		entries, _ := filepath.Glob(filepath.Join(dir, "????-??-??.jsonl"))
		for _, entry := range entries {
			name := filepath.Base(entry)
			if _, err := time.Parse("2006-01-02.jsonl", name); err == nil && name < removedBefore {
				_ = os.Remove(entry)
			}
		}
	}
	return path
}

func appendJSON(path string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0640)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(append(data, '\n'))
	return errors.Join(writeErr, file.Close())
}

var localLogMutex sync.Mutex

func logEvent(root, message string) {
	appendLocalEvent(root, "service.jsonl", "service.previous.jsonl", "", message)
}

func logActivity(root, category, message string) {
	appendLocalEvent(root, localActivityFile, localActivityPrevious, category, message)
}

func appendLocalEvent(root, name, previous, category, message string) {
	localLogMutex.Lock()
	defer localLogMutex.Unlock()
	path := filepath.Join(root, name)
	if info, err := os.Stat(path); err == nil && info.Size() >= 256<<10 {
		_ = os.Rename(path, filepath.Join(root, previous))
	}
	_ = appendJSON(path, localEvent{At: time.Now().UTC(), Category: category, Event: message})
}

func writeAtomic(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".bluecat-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	err = errors.Join(err, file.Sync(), file.Close())
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
