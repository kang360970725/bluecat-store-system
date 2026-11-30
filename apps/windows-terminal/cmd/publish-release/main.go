// publish-release runs on the release operator's machine. The private key stays there.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"

	"bluecat/windows-terminal/internal/release"
)

func main() {
	keyPath := flag.String("key", "", "private key file path")
	generate := flag.Bool("generate-key", false, "generate a new key and print the public key")
	binary := flag.String("binary", "", "Windows worker executable")
	out := flag.String("out", "", "new release directory")
	sequence := flag.Uint64("sequence", 0, "strictly increasing build number")
	version := flag.String("version", "", "version displayed in pilot logs")
	flag.Parse()
	if *keyPath == "" {
		log.Fatal("-key is required")
	}
	if *generate {
		public, private, err := ed25519.GenerateKey(rand.Reader)
		check(err)
		check(writeNew(*keyPath, []byte(base64.StdEncoding.EncodeToString(private)), 0600))
		fmt.Println(base64.StdEncoding.EncodeToString(public))
		return
	}
	if *binary == "" || *out == "" || *sequence <= 1 || *version == "" {
		log.Fatal("-binary, -out, -sequence (>1) and -version are required")
	}
	rawKey, err := os.ReadFile(*keyPath)
	check(err)
	key, err := base64.StdEncoding.DecodeString(string(rawKey))
	check(err)
	if len(key) != ed25519.PrivateKeySize {
		log.Fatal("invalid release key")
	}
	file, err := os.Open(*binary)
	check(err)
	defer file.Close()
	info, err := file.Stat()
	check(err)
	if !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > release.MaxBinary {
		log.Fatal(errors.New("invalid executable size"))
	}
	data, err := io.ReadAll(io.LimitReader(file, release.MaxBinary+1))
	check(err)
	sum := sha256.Sum256(data)
	manifest, err := json.Marshal(release.Manifest{
		Schema: 1, Channel: "pilot", Sequence: *sequence, Version: *version,
		SHA256: hex.EncodeToString(sum[:]), Size: int64(len(data)),
	})
	check(err)
	signed, err := json.MarshalIndent(release.Envelope{
		Payload: manifest, Signature: ed25519.Sign(ed25519.PrivateKey(key), manifest),
	}, "", "  ")
	check(err)
	check(os.Mkdir(*out, 0755))
	check(writeNew(filepath.Join(*out, fmt.Sprintf("worker-%d.exe", *sequence)), data, 0644))
	check(writeNew(filepath.Join(*out, "pilot.json"), signed, 0644))
}

func writeNew(path string, data []byte, mode os.FileMode) error {
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(data)
	return errors.Join(writeErr, file.Close())
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
