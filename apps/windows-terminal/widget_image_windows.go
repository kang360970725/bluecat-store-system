package main

import (
	"runtime"
	"unsafe"
)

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
