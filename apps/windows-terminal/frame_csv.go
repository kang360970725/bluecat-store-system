package main

import (
	"encoding/csv"
	"errors"
	"io"
	"math"
	"strconv"
	"strings"
)

type presentedFrame struct {
	qpc                    int64
	application, chain     string
	displayedMS, latencyMS float64
}

type frameWindow struct {
	DiagnosticID string      `json:"diagnosticId"`
	Slot         int         `json:"slot"`
	Application  string      `json:"application"`
	Frames       int         `json:"frames"`
	DurationMS   float64     `json:"durationMs"`
	MaxMS        float64     `json:"maxMs"`
	Bins         map[int]int `json:"bins"`
}

func (f *frameWindow) add(ms float64) {
	if f.Bins == nil {
		f.Bins = make(map[int]int)
	}
	f.Frames++
	f.DurationMS += ms
	f.MaxMS = max(f.MaxMS, ms)
	f.Bins[min(250, max(1, int(math.Ceil(ms))))]++
}

func readPresentedFrames(source io.Reader, games map[string]string, yield func(presentedFrame) bool) error {
	reader := csv.NewReader(source)
	header, err := reader.Read()
	if err != nil {
		return err
	}
	columns := make(map[string]int, len(header))
	for index, column := range header {
		columns[strings.ToLower(strings.TrimSpace(strings.TrimPrefix(column, "\ufeff")))] = index + 1
	}
	if columns["application"] == 0 || columns["displayedtime"] == 0 || columns["cpustartqpc"] == 0 {
		return errors.New("PresentMon CSV is missing frame columns")
	}
	for {
		row, err := reader.Read()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		get := func(key string) string {
			if index := columns[key]; index > 0 {
				return strings.TrimSpace(row[index-1])
			}
			return ""
		}
		exe := strings.ToLower(get("application"))
		application := games[exe]
		if application == "" {
			continue
		}
		ms, err := strconv.ParseFloat(get("displayedtime"), 64)
		if err != nil || ms < 0.1 || ms > 10000 || math.IsNaN(ms) {
			continue
		}
		qpc, err := strconv.ParseInt(get("cpustartqpc"), 10, 64)
		if err != nil || qpc <= 0 {
			continue
		}
		latency, err := strconv.ParseFloat(get("displaylatency"), 64)
		if err != nil || latency < 0 || latency > 10000 || math.IsNaN(latency) {
			latency = 0
		}
		if !yield(presentedFrame{
			qpc: qpc, application: application,
			chain:       exe + ":" + get("processid") + ":" + get("swapchainaddress"),
			displayedMS: ms, latencyMS: latency,
		}) {
			return nil
		}
	}
}
