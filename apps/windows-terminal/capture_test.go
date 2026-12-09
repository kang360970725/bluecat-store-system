package main

import (
	"testing"
	"time"
)

func TestCaptureKeepsPrecedingSamplesAndStops(t *testing.T) {
	var tracker captureTracker
	start := time.Now()
	link := &networkSample{Interface: 1, ReceiveLink: 1_000_000_000}
	for i := 0; i < 65; i++ {
		at := start.Add(time.Duration(i) * time.Second)
		if got := tracker.observe(sample{At: at.UTC(), Network: link}, at); len(got) != 0 {
			t.Fatal("captured a healthy device")
		}
	}
	lost := start.Add(65 * time.Second)
	points := tracker.observe(sample{At: lost.UTC()}, lost)
	if len(points) != ringSamples+1 || points[0].At.Sub(lost) != -time.Minute {
		t.Fatalf("unexpected capture size %d or start time", len(points))
	}
	if points[0].Trigger != "link_lost" || points[0].CaptureID == "" {
		t.Fatal("missing link loss trigger or capture ID")
	}
	later := lost.Add(120 * time.Second)
	if got := tracker.observe(sample{At: later.UTC()}, later); len(got) != 0 {
		t.Fatal("capture did not stop at expiry")
	}
}

func TestSummarizePreservesTransientPeak(t *testing.T) {
	idle, peak, temp1, temp2 := 10.0, 90.0, uint32(60), uint32(88)
	one := sample{CPU: &idle, GPUs: []gpuSample{{Temperature: &temp1}}}
	two := sample{CPU: &peak, GPUs: []gpuSample{{Temperature: &temp2}}}
	regular := summarize(two, []sample{one, two})
	if *regular.CPU != 50 || regular.Peaks["cpuPercent"] != 90 ||
		*regular.GPUs[0].Temperature != 74 || regular.Peaks["gpuTemperatureC"] != 88 ||
		*two.GPUs[0].Temperature != 88 {
		t.Fatal("summary did not preserve averages, peaks, and original high-frequency data")
	}
	if regular.Memory != nil {
		t.Fatal("missing measurements should remain unavailable")
	}
}
