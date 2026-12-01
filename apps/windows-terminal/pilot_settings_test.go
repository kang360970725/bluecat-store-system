package main

import (
	"encoding/json"
	"testing"
)

func TestMergePilotUpdateSettingsPreservesMachineConfig(t *testing.T) {
	input := []byte(`{"seat":"001","management":{"token":"paired-fixture","ingestUrl":"https://fixture.local/ingest"},"future":42,"updates":{"manifestUrl":"","publicKey":"","maintenanceHourLocal":7}}`)
	settings := pilotUpdateSettings{"https://store.lmsdclub.cn/terminal-updates/store23/pilot.json", "public-key-fixture", 23}
	output, changed, err := mergePilotUpdateSettings(input, settings)
	if err != nil || !changed {
		t.Fatalf("configuration not applied: %v", err)
	}
	var before, after map[string]json.RawMessage
	if json.Unmarshal(input, &before) != nil || json.Unmarshal(output, &after) != nil {
		t.Fatal("configuration not readable")
	}
	for _, field := range []string{"seat", "management", "future"} {
		var left, right any
		if json.Unmarshal(before[field], &left) != nil || json.Unmarshal(after[field], &right) != nil {
			t.Fatalf("field %s lost", field)
		}
		a, _ := json.Marshal(left)
		b, _ := json.Marshal(right)
		if string(a) != string(b) {
			t.Fatalf("field %s changed", field)
		}
	}
	var updates pilotUpdateSettings
	if json.Unmarshal(after["updates"], &updates) != nil || updates != settings {
		t.Fatal("update settings did not round-trip")
	}
	if _, changed, err := mergePilotUpdateSettings(output, settings); changed || err != nil {
		t.Fatalf("reapplying configuration was not idempotent: %v", err)
	}
	settings.PublicKey = "different-key"
	if _, _, err := mergePilotUpdateSettings(output, settings); err == nil {
		t.Fatal("a different trust key was accepted")
	}
}
