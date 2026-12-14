package release

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
)

const MaxBinary = 32 << 20
const MaxManifest = 16 << 10

type Manifest struct {
	Schema   int    `json:"schema"`
	Channel  string `json:"channel"`
	Sequence uint64 `json:"sequence"`
	Version  string `json:"version"`
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size"`
}

type Envelope struct {
	Payload   []byte `json:"payload"`
	Signature []byte `json:"signature"`
}

func Verify(data []byte, key ed25519.PublicKey, channel string) (Manifest, error) {
	var envelope Envelope
	var manifest Manifest
	if len(key) != ed25519.PublicKeySize || json.Unmarshal(data, &envelope) != nil ||
		!ed25519.Verify(key, envelope.Payload, envelope.Signature) {
		return manifest, errors.New("invalid release signature")
	}
	if err := json.Unmarshal(envelope.Payload, &manifest); err != nil {
		return manifest, err
	}
	digest, err := hex.DecodeString(manifest.SHA256)
	if manifest.Schema != 1 || manifest.Channel != channel || manifest.Sequence == 0 ||
		manifest.Version == "" || manifest.Size <= 0 || manifest.Size > MaxBinary ||
		err != nil || len(digest) != sha256.Size {
		return manifest, errors.New("invalid release metadata")
	}
	return manifest, nil
}

func CheckBinary(dst io.Writer, src io.Reader, manifest Manifest) error {
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(dst, hash), io.LimitReader(src, manifest.Size+1))
	if err != nil {
		return err
	}
	if size != manifest.Size || hex.EncodeToString(hash.Sum(nil)) != manifest.SHA256 {
		return errors.New("release binary size or SHA-256 mismatch")
	}
	return nil
}

func ValidHTTPS(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" &&
		u.User == nil && u.RawQuery == "" && u.Fragment == ""
}

func ReadResponse(resp *http.Response, max int64) ([]byte, error) {
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if err == nil && int64(len(data)) > max {
		err = errors.New("response too large")
	}
	return data, err
}
