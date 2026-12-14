package main

import (
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWidgetRetriesLoadingTheSameAdImage(t *testing.T) {
	directory := t.TempDir()
	now := time.Unix(100, 0)
	var ad widgetAdImage
	if ad.refresh(directory, "testasset", now) || ad.bitmap != nil {
		t.Fatal("reported an image before the file was present")
	}
	file, err := os.Create(filepath.Join(directory, "ad-testasset.jpg"))
	if err != nil {
		t.Fatal(err)
	}
	encodeErr := jpeg.Encode(file, image.NewRGBA(image.Rect(0, 0, 531, 720)), nil)
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if encodeErr != nil {
		t.Fatal(encodeErr)
	}
	if ad.refresh(directory, "testasset", now.Add(time.Second)) {
		t.Fatal("did not respect the image retry interval")
	}
	if !ad.refresh(directory, "testasset", now.Add(3*time.Second)) || ad.bitmap == nil {
		t.Fatal("did not load the image when it became readable")
	}
	if ad.refresh(directory, "testasset", now.Add(4*time.Second)) {
		t.Fatal("requested a redraw for the same loaded image")
	}
	ad.refresh(directory, "", now.Add(5*time.Second))
	if ad.bitmap != nil {
		t.Fatal("kept an image when switching to a text-only ad")
	}
}
