package main

import (
	"encoding/json"
	"maps"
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

func TestMergePilotPublicProbePreservesExistingConfig(t *testing.T) {
	raw := []byte(`{"seat":"001","publicProbe":"","management":{"token":"fixture"},"updates":{"maintenanceHourLocal":7},"future":true}`)
	output, changed, err := mergePilotPublicProbe(raw)
	if err != nil || !changed {
		t.Fatalf("public probe not applied: %v", err)
	}
	var before, after map[string]json.RawMessage
	if json.Unmarshal(raw, &before) != nil || json.Unmarshal(output, &after) != nil {
		t.Fatal("configuration not readable")
	}
	var target string
	if json.Unmarshal(after["publicProbe"], &target) != nil || target != "doh.pub:443" {
		t.Fatalf("unexpected probe target %q", target)
	}
	delete(before, "publicProbe")
	delete(after, "publicProbe")
	if !maps.EqualFunc(before, after, func(left, right json.RawMessage) bool {
		var a, b any
		if json.Unmarshal(left, &a) != nil || json.Unmarshal(right, &b) != nil {
			return false
		}
		encodedA, _ := json.Marshal(a)
		encodedB, _ := json.Marshal(b)
		return string(encodedA) == string(encodedB)
	}) {
		t.Fatal("public probe setup changed unrelated configuration")
	}
	if _, changed, err := mergePilotPublicProbe(output); err != nil || changed {
		t.Fatalf("reapplying probe must be a no-op: %v", err)
	}
	if _, _, err := mergePilotPublicProbe([]byte(`{"publicProbe":"custom.example:443"}`)); err == nil {
		t.Fatal("an existing custom probe was overwritten")
	}
}
