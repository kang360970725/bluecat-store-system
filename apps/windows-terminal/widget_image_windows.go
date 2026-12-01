package main

import (
	"image"
	"image/draw"
	"image/jpeg"
	"os"
	"runtime"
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

func (bitmap *widgetImage) paint(dc uintptr, box widgetRect) {
	x, y, width, height := box.left, box.top, box.right-box.left, box.bottom-box.top
	sourceWidth, sourceHeight := bitmap.info.width, -bitmap.info.height
	drawWidth := min(width, sourceWidth*height/sourceHeight)
	drawHeight := min(height, sourceHeight*width/sourceWidth)
	if drawWidth <= 0 || drawHeight <= 0 {
		return
	}
	x += (width - drawWidth) / 2
	y += (height - drawHeight) / 2
	widgetGDI.NewProc("SetStretchBltMode").Call(dc, 4)
	widgetGDI.NewProc("StretchDIBits").Call(dc, uintptr(x), uintptr(y), uintptr(drawWidth), uintptr(drawHeight),
		0, 0, uintptr(sourceWidth), uintptr(sourceHeight),
		uintptr(unsafe.Pointer(&bitmap.pixels[0])), uintptr(unsafe.Pointer(&bitmap.info)), 0, 0x00cc0020)
	runtime.KeepAlive(bitmap)
}
