package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"bluecat/windows-terminal/internal/release"
)

type config struct {
	Seat          string            `json:"seat"`
	SampleSeconds int               `json:"sampleSeconds"`
	PublicProbe   string            `json:"publicProbe"`
	Games         map[string]string `json:"games"`
	Management    struct {
		IngestURL     string `json:"ingestUrl"`
		Token         string `json:"token"`
		UploadSeconds int    `json:"uploadSeconds"`
	} `json:"management"`
	Updates struct {
		ManifestURL     string `json:"manifestUrl"`
		PublicKey       string `json:"publicKey"`
		MaintenanceHour int    `json:"maintenanceHourLocal"`
	} `json:"updates"`
}

func loadConfig(root string) (config, error) {
	var cfg config
	data, err := os.ReadFile(filepath.Join(root, "config.json"))
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return cfg, err
	}
	if cfg.SampleSeconds < 5 || cfg.SampleSeconds > 60 {
		return cfg, errors.New("sampleSeconds must be between 5 and 60")
	}
	if cfg.PublicProbe != "" {
		host, port, err := net.SplitHostPort(cfg.PublicProbe)
		number, portErr := strconv.Atoi(port)
		if err != nil || portErr != nil || host == "" || number < 1 || number > 65535 {
			return cfg, errors.New("publicProbe must be host:port")
		}
	}
	if cfg.Updates.ManifestURL != "" {
		key, err := base64.StdEncoding.DecodeString(cfg.Updates.PublicKey)
		if !release.ValidHTTPS(cfg.Updates.ManifestURL) || err != nil ||
			len(key) != ed25519.PublicKeySize || cfg.Updates.MaintenanceHour < 0 ||
			cfg.Updates.MaintenanceHour > 23 {
			return cfg, errors.New("invalid update URL, public key, or maintenance hour")
		}
	}
	if cfg.Management.UploadSeconds == 0 {
		cfg.Management.UploadSeconds = 180
	}
	if cfg.Management.UploadSeconds < 15 || cfg.Management.UploadSeconds > 180 || cfg.Management.UploadSeconds%15 != 0 {
		return cfg, errors.New("management uploadSeconds must be a multiple of 15 between 15 and 180")
	}
	if cfg.Management.IngestURL != "" || cfg.Management.Token != "" {
		token, err := hex.DecodeString(cfg.Management.Token)
		if !release.ValidHTTPS(cfg.Management.IngestURL) || err != nil || len(token) != 32 ||
			cfg.Management.Token != strings.ToLower(cfg.Management.Token) {
			return cfg, errors.New("invalid management HTTPS URL or terminal credential")
		}
	}

	normalized := make(map[string]string, len(cfg.Games))
	for exe, name := range cfg.Games {
		exe = strings.ToLower(strings.TrimSpace(exe))
		if filepath.Base(exe) != exe || !strings.HasSuffix(exe, ".exe") || strings.TrimSpace(name) == "" {
			return cfg, fmt.Errorf("invalid game rule %q", exe)
		}
		normalized[exe] = name
	}
	cfg.Games = normalized
	return cfg, nil
}
