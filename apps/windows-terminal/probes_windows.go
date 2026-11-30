package main

import (
	"context"
	"encoding/binary"
	"net"
	"sync/atomic"
	"time"
)

type probeMonitor struct {
	gateway atomic.Pointer[networkSample]
	public  atomic.Pointer[networkSample]
}

func (p *probeMonitor) start(ctx context.Context, target string) {
	go periodic(ctx, 3*time.Second, p.gatewayProbe())
	if target != "" {
		go periodic(ctx, 10*time.Second, func() {
			result := &networkSample{PublicTarget: target, PublicStatus: "failed"}
			start := time.Now()
			probe, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
			defer cancel()
			conn, err := (&net.Dialer{}).DialContext(probe, "tcp", target)
			if err == nil {
				_ = conn.Close()
				elapsed := float64(time.Since(start).Microseconds()) / 1000
				result.PublicStatus, result.PublicRTT = "ok", &elapsed
			}
			p.public.Store(result)
		})
	}
}

func periodic(ctx context.Context, interval time.Duration, work func()) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for ctx.Err() == nil {
		work()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (p *probeMonitor) gatewayProbe() func() {
	var previousAddress, previousIndex uint32
	var loss []bool
	var failures int
	var sent, missed uint64
	return func() {
		address, index := defaultRoute()
		if address != previousAddress || index != previousIndex {
			loss, failures = nil, 0
			previousAddress, previousIndex = address, index
		}
		result := &networkSample{Interface: index}
		if address != 0 {
			ip := make(net.IP, 4)
			binary.LittleEndian.PutUint32(ip, address)
			result.Gateway = ip.String()
			rtt, attempted := ping(address)
			if attempted {
				sent++
				if rtt == nil {
					missed++
				}
				result.GatewayRTT = rtt
				loss = append(loss, rtt == nil)
				if len(loss) > 12 {
					loss = loss[1:]
				}
				if rtt == nil {
					failures++
				} else {
					failures = 0
				}
			}
			if len(loss) != 0 {
				count := 0
				for _, lost := range loss {
					if lost {
						count++
					}
				}
				pct := 100 * float64(count) / float64(len(loss))
				result.GatewayLoss = &pct
			}
			result.GatewayProbes, result.GatewayFailures = len(loss), failures
		}
		result.probesSent, result.probesFailed = sent, missed
		p.gateway.Store(result)
	}
}

func (p *probeMonitor) apply(data *networkSample) {
	if result := p.gateway.Load(); result != nil && result.Interface == data.Interface {
		data.Gateway, data.GatewayRTT, data.GatewayLoss = result.Gateway, result.GatewayRTT, result.GatewayLoss
		data.GatewayProbes, data.GatewayFailures = result.GatewayProbes, result.GatewayFailures
	}
	if result := p.public.Load(); result != nil {
		data.PublicTarget, data.PublicStatus, data.PublicRTT = result.PublicTarget, result.PublicStatus, result.PublicRTT
	}
}

func (p *probeMonitor) totals() (uint64, uint64) {
	if result := p.gateway.Load(); result != nil {
		return result.probesSent, result.probesFailed
	}
	return 0, 0
}
