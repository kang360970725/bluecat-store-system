package main

import (
	"image"
	"image/draw"
	"image/jpeg"
	"os"
	"path/filepath"
	"time"
	"unsafe"
)

type widgetDIB struct {
	size                     uint32
	width, height            int32
	planes, bits             uint16
	compression, sizeImage   uint32
	xResolution, yResolution int32
	colorsUsed, important    uint32
}

type widgetImage struct {
	info   widgetDIB
	pixels []byte
}

func loadWidgetImage(path string) *widgetImage {
	file, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer file.Close()
	cfg, err := jpeg.DecodeConfig(file)
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 1080 || cfg.Height > 720 {
		return nil
	}
	if _, err := file.Seek(0, 0); err != nil {
		return nil
	}
	decoded, err := jpeg.Decode(file)
	if err != nil {
		return nil
	}
	rect := decoded.Bounds()
	rgba := image.NewRGBA(rect)
	draw.Draw(rgba, rect, decoded, rect.Min, draw.Src)
	for offset := 0; offset < len(rgba.Pix); offset += 4 {
		rgba.Pix[offset], rgba.Pix[offset+2] = rgba.Pix[offset+2], rgba.Pix[offset]
	}
	return &widgetImage{
		info:   widgetDIB{size: uint32(unsafe.Sizeof(widgetDIB{})), width: int32(rect.Dx()), height: -int32(rect.Dy()), planes: 1, bits: 32},
		pixels: rgba.Pix,
	}
}

type widgetAdImage struct {
	id      string
	bitmap  *widgetImage
	retryAt time.Time
}

func (ad *widgetAdImage) refresh(directory, id string, now time.Time) bool {
	if ad.id != id {
		*ad = widgetAdImage{id: id}
	}
	if ad.bitmap != nil || now.Before(ad.retryAt) || !adImageID.MatchString(id) {
		return false
	}
	// A transient failure must not hide the image until its asset ID changes.
	ad.retryAt = now.Add(3 * time.Second)
	ad.bitmap = loadWidgetImage(filepath.Join(directory, "ad-"+id+".jpg"))
	return ad.bitmap != nil
}
