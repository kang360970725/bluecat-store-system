package main

import (
	"crypto/rand"
	"encoding/hex"
	"time"
)

const ringSamples = 60

type captureTracker struct {
	recent       [ringSamples]sample
	next, count  int
	automatic    string
	trigger      string
	until        time.Time
	cooldown     time.Time
	hotSeconds   int
	previousLink bool
	warmed       bool
}

type devicePoint struct {
	At        time.Time    `json:"at"`
	Kind      string       `json:"kind"`
	CaptureID string       `json:"captureId"`
	Trigger   string       `json:"trigger,omitempty"`
	Payload   pointPayload `json:"payload"`
}

type pointPayload struct {
	CPU             *float64           `json:"cpuPercent"`
	Memory          *float64           `json:"memoryPercent"`
	GPUUsage        *uint32            `json:"gpuUsagePercent"`
	GPUTemperature  *uint32            `json:"gpuTemperatureC"`
	VRAM            *float64           `json:"vramUsedPercent"`
	GPUPower        *float64           `json:"gpuPowerWatts"`
	GPU             *gpuSample         `json:"gpu"`
	IntervalSeconds int                `json:"intervalSeconds,omitempty"`
	Peaks           map[string]float64 `json:"peaks,omitempty"`
	Minima          map[string]float64 `json:"minima,omitempty"`
	MetricCounts    map[string]int     `json:"metricCounts,omitempty"`
	Uptime          uint64             `json:"uptimeSeconds"`
	Network         *networkSample     `json:"network"`
	Games           []string           `json:"games"`
}

func makePoint(value sample, kind, id, trigger string) devicePoint {
	data := pointPayload{
		CPU: value.CPU, Memory: value.Memory, Peaks: value.Peaks, Minima: value.Minima, MetricCounts: value.MetricCounts, IntervalSeconds: value.IntervalSeconds,
		Uptime: value.Uptime, Network: value.Network, Games: value.Games,
	}
	if len(value.GPUs) > 0 {
		gpu := &value.GPUs[0]
		data.GPU, data.GPUUsage, data.GPUTemperature = gpu, gpu.Usage, gpu.Temperature
		data.VRAM, data.GPUPower = gpu.VRAMUsage, gpu.Power
	}
	return devicePoint{value.At, kind, id, trigger, data}
}

func (c *captureTracker) observe(value sample, clock time.Time) []devicePoint {
	trigger := c.detect(value)
	var points []devicePoint
	if !clock.Before(c.until) {
		c.automatic = ""
	}
	if c.automatic == "" && trigger != "" && !clock.Before(c.cooldown) {
		var id [12]byte
		if _, err := rand.Read(id[:]); err == nil {
			c.automatic, c.trigger = hex.EncodeToString(id[:]), trigger
			c.until, c.cooldown = clock.Add(2*time.Minute), clock.Add(5*time.Minute)
			start := (c.next + ringSamples - c.count) % ringSamples
			for i := 0; i < c.count; i++ {
				cached := c.recent[(start+i)%ringSamples]
				if !cached.At.Before(value.At.Add(-time.Minute)) {
					points = append(points, makePoint(cached, "anomaly", c.automatic, c.trigger))
				}
			}
		}
	}
	c.recent[c.next] = value
	c.next = (c.next + 1) % ringSamples
	if c.count < ringSamples {
		c.count++
	}
	if c.automatic != "" {
		points = append(points, makePoint(value, "anomaly", c.automatic, c.trigger))
	}
	return points
}

func (c *captureTracker) detect(value sample) string {
	link := value.Network != nil && value.Network.Interface != 0 && value.Network.ReceiveLink > 0
	lostLink := c.warmed && c.previousLink && !link
	c.previousLink, c.warmed = link, true
	hot := false
	for _, gpu := range value.GPUs {
		if gpu.Temperature != nil && *gpu.Temperature >= 85 {
			hot = true
			break
		}
	}
	if hot {
		c.hotSeconds++
	} else {
		c.hotSeconds = 0
	}
	switch {
	case lostLink:
		return "link_lost"
	case value.Network != nil && value.Network.GatewayFailures >= 3:
		return "gateway_loss"
	case c.hotSeconds >= 3:
		return "gpu_hot"
	default:
		return ""
	}
}

type metricStat struct {
	total, peak, minimum float64
	count                int
}

func (s *metricStat) add(value float64) {
	s.total += value
	s.peak = max(s.peak, value)
	if s.count == 0 || value < s.minimum {
		s.minimum = value
	}
	s.count++
}
func (s metricStat) avg() *float64 {
	if s.count == 0 {
		return nil
	}
	value := s.total / float64(s.count)
	return &value
}
func (s metricStat) avgRounded() *uint32 {
	value := s.avg()
	if value == nil {
		return nil
	}
	rounded := uint32(*value + 0.5)
	return &rounded
}

func summarize(latest sample, recent []sample) sample {
	var stats [6]metricStat
	keys := [6]string{"cpuPercent", "memoryPercent", "gpuUsagePercent", "gpuTemperatureC", "vramUsedPercent", "gpuPowerWatts"}
	for _, value := range recent {
		p := makePoint(value, "", "", "").Payload
		for i, number := range []*float64{p.CPU, p.Memory, asFloat(p.GPUUsage), asFloat(p.GPUTemperature), p.VRAM, p.GPUPower} {
			if number != nil {
				stats[i].add(*number)
			}
		}
	}
	latest.Peaks = make(map[string]float64, len(keys))
	latest.Minima = make(map[string]float64, len(keys))
	latest.MetricCounts = make(map[string]int, len(keys))
	for i, stat := range stats {
		if stat.count > 0 {
			latest.Peaks[keys[i]] = stat.peak
			latest.Minima[keys[i]], latest.MetricCounts[keys[i]] = stat.minimum, stat.count
		}
	}
	latest.CPU, latest.Memory = stats[0].avg(), stats[1].avg()
	if len(latest.GPUs) > 0 {
		latest.GPUs = append([]gpuSample(nil), latest.GPUs...)
		gpu := &latest.GPUs[0]
		gpu.Usage, gpu.Temperature = stats[2].avgRounded(), stats[3].avgRounded()
		gpu.VRAMUsage, gpu.Power = stats[4].avg(), stats[5].avg()
	}
	return latest
}

func asFloat(number *uint32) *float64 {
	if number == nil {
		return nil
	}
	value := float64(*number)
	return &value
}
