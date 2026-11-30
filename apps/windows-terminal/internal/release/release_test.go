package release

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"strings"
	"testing"
)

func TestVerifyReleaseAndBinary(t *testing.T) {
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	binary := []byte("pilot binary")
	digest := sha256.Sum256(binary)
	original := Manifest{Schema: 1, Channel: "pilot", Sequence: 2, Version: "0.1.1",
		SHA256: hex.EncodeToString(digest[:]), Size: int64(len(binary))}
	payload, err := json.Marshal(original)
	if err != nil {
		t.Fatal(err)
	}
	envelope := Envelope{Payload: payload, Signature: ed25519.Sign(private, payload)}
	signed, err := json.Marshal(envelope)
	if err != nil {
		t.Fatal(err)
	}
	verified, err := Verify(signed, public, "pilot")
	if err != nil || verified != original {
		t.Fatalf("manifest = %+v, %v", verified, err)
	}
	if err := CheckBinary(io.Discard, bytes.NewReader(binary), verified); err != nil {
		t.Fatal(err)
	}
	for _, changed := range [][]byte{[]byte("evil binary!"), binary[:len(binary)-1], append(bytes.Clone(binary), 0)} {
		if err := CheckBinary(io.Discard, bytes.NewReader(changed), verified); err == nil {
			t.Fatal("accepted modified binary")
		}
	}
	wrongKey, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Verify(signed, wrongKey, "pilot"); err == nil {
		t.Fatal("accepted wrong signing key")
	}
	if _, err := Verify(signed, public, "production"); err == nil {
		t.Fatal("accepted wrong release channel")
	}
	envelope.Payload = []byte(strings.Replace(string(payload), "0.1.1", "0.1.2", 1))
	tampered, err := json.Marshal(envelope)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Verify(tampered, public, "pilot"); err == nil {
		t.Fatal("accepted tampered payload")
	}
}

func TestValidHTTPS(t *testing.T) {
	for _, raw := range []string{"http://example.com/pilot.json", "https:///pilot.json", "https://admin@example.com/pilot.json", "https://example.com/pilot.json?q=1"} {
		if ValidHTTPS(raw) {
			t.Fatalf("accepted %q", raw)
		}
	}
	if !ValidHTTPS("https://example.com/pilot/pilot.json") {
		t.Fatal("rejected valid update URL")
	}
}
