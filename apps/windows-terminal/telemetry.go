package main

import "time"

type sample struct {
	Schema          int                `json:"schema"`
	At              time.Time          `json:"at"`
	Device          string             `json:"device"`
	Seat            string             `json:"seat,omitempty"`
	Version         string             `json:"version"`
	Uptime          uint64             `json:"uptimeSeconds"`
	CPU             *float64           `json:"cpuPercent"`
	Memory          *float64           `json:"memoryPercent"`
	Network         *networkSample     `json:"network"`
	Games           []string           `json:"games"`
	GPUs            []gpuSample        `json:"gpus"`
	IntervalSeconds int                `json:"intervalSeconds,omitempty"`
	Peaks           map[string]float64 `json:"peaks,omitempty"`
	Minima          map[string]float64 `json:"minima,omitempty"`
	MetricCounts    map[string]int     `json:"metricCounts,omitempty"`
}

type networkSample struct {
	Interface                uint32   `json:"interfaceIndex"`
	ReceiveLink              uint64   `json:"receiveLinkBps"`
	TransmitLink             uint64   `json:"transmitLinkBps"`
	Download                 *float64 `json:"downloadBps"`
	Upload                   *float64 `json:"uploadBps"`
	Gateway                  string   `json:"gateway,omitempty"`
	GatewayRTT               *uint32  `json:"gatewayRttMs"`
	GatewayLoss              *float64 `json:"gatewayProbeLossPercent"`
	GatewayProbes            int      `json:"gatewayProbeCount"`
	GatewayFailures          int      `json:"gatewayConsecutiveFailures"`
	GatewaySentDelta         uint64   `json:"gatewaySentDelta,omitempty"`
	GatewayFailedDelta       uint64   `json:"gatewayFailedDelta"`
	probesSent, probesFailed uint64
	PublicTarget             string   `json:"publicProbeTarget,omitempty"`
	PublicRTT                *float64 `json:"publicTcpConnectMs"`
	PublicStatus             string   `json:"publicProbeStatus,omitempty"`
}

type gpuSample struct {
	Index       uint32   `json:"index"`
	Name        string   `json:"name,omitempty"`
	Usage       *uint32  `json:"usagePercent"`
	Temperature *uint32  `json:"temperatureC"`
	VRAMUsed    *uint64  `json:"vramUsedBytes"`
	VRAMTotal   *uint64  `json:"vramTotalBytes"`
	VRAMUsage   *float64 `json:"vramUsedPercent"`
	Fan         *uint32  `json:"fanPercent"`
	Power       *float64 `json:"powerWatts"`
	Clock       *uint32  `json:"graphicsClockMHz"`
}
