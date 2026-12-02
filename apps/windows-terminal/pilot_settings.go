package main

import (
	"encoding/json"
	"errors"
)

type pilotUpdateSettings struct {
	ManifestURL     string `json:"manifestUrl"`
	PublicKey       string `json:"publicKey"`
	MaintenanceHour int    `json:"maintenanceHourLocal"`
}

const pilotPublicProbe = "doh.pub:443"

func mergePilotPublicProbe(raw []byte) ([]byte, bool, error) {
	var document map[string]json.RawMessage
	if err := json.Unmarshal(raw, &document); err != nil || document == nil {
		return nil, false, errors.New("无法读取原终端配置")
	}
	var current string
	if old := document["publicProbe"]; old != nil {
		if err := json.Unmarshal(old, &current); err != nil {
			return nil, false, errors.New("无法读取现有公网探测配置")
		}
	}
	if current == pilotPublicProbe {
		return raw, false, nil
	}
	if current != "" {
		return nil, false, errors.New("终端已配置其他公网探测地址，请联系网管")
	}
	document["publicProbe"], _ = json.Marshal(pilotPublicProbe)
	data, err := json.MarshalIndent(document, "", "  ")
	return data, true, err
}

func mergePilotUpdateSettings(raw []byte, settings pilotUpdateSettings) ([]byte, bool, error) {
	var document map[string]json.RawMessage
	if err := json.Unmarshal(raw, &document); err != nil || document == nil {
		return nil, false, errors.New("无法读取原终端配置")
	}
	var current pilotUpdateSettings
	if old := document["updates"]; old != nil {
		if err := json.Unmarshal(old, &current); err != nil {
			return nil, false, errors.New("无法读取现有自动更新配置")
		}
	}
	if (current.ManifestURL != "" && current.ManifestURL != settings.ManifestURL) ||
		(current.PublicKey != "" && current.PublicKey != settings.PublicKey) {
		return nil, false, errors.New("终端已配置不同的更新渠道，请联系网管")
	}
	if current == settings {
		return raw, false, nil
	}
	document["updates"], _ = json.Marshal(settings)
	data, err := json.MarshalIndent(document, "", "  ")
	return data, true, err
}
