package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

type widgetRect struct{ left, top, right, bottom int32 }
type widgetClass struct {
	style                              uint32
	proc                               uintptr
	classExtra, windowExtra            int32
	instance, icon, cursor, background uintptr
	menu, name                         *uint16
}
type widgetMessage struct {
	window         uintptr
	msg            uint32
	wparam, lparam uintptr
	time           uint32
	x, y           int32
	private        uint32
}
type widgetPaint struct {
	dc              uintptr
	erase           int32
	rect            widgetRect
	restore, update int32
	reserved        [32]byte
}

var widgetUser32 = windows.NewLazySystemDLL("user32.dll")
var widgetGDI = windows.NewLazySystemDLL("gdi32.dll")
var foregroundWindow = widgetUser32.NewProc("GetForegroundWindow")
var shellWindow = widgetUser32.NewProc("GetShellWindow")
var foregroundClass = widgetUser32.NewProc("GetClassNameW")
var positionWidget = widgetUser32.NewProc("SetWindowPos")
var widgetDrawText = widgetUser32.NewProc("DrawTextW")
var widgetSelect = widgetGDI.NewProc("SelectObject")
var widgetSetColor = widgetGDI.NewProc("SetTextColor")

func desktopIsForeground() bool {
	window, _, _ := foregroundWindow.Call()
	if window == 0 {
		return false
	}
	shell, _, _ := shellWindow.Call()
	if shell != 0 && window == shell {
		return true
	}
	var name [64]uint16
	foregroundClass.Call(window, uintptr(unsafe.Pointer(&name[0])), uintptr(len(name)))
	class := windows.UTF16ToString(name[:])
	return class == "Progman" || class == "WorkerW" && shell != 0
}

func showDesktopAnnouncements() error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	mutex, err := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr("BlueCatDesktopAnnouncements"))
	if mutex != 0 {
		defer windows.CloseHandle(mutex)
	}
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		return nil
	}
	if err != nil {
		return err
	}
	directory, err := desktopPath()
	if err != nil {
		return err
	}
	source := filepath.Join(directory, announcementFile)
	widgetUser32.NewProc("SetProcessDPIAware").Call()
	dpi := uintptr(96)
	if getter := widgetUser32.NewProc("GetDpiForSystem"); getter.Find() == nil {
		if value, _, _ := getter.Call(); value >= 96 {
			dpi = value
		}
	}
	pixel := func(size int32) int32 { return size * int32(dpi) / 96 }
	font := func(size int32, weight uintptr) uintptr {
		face := windows.StringToUTF16Ptr("Microsoft YaHei UI")
		handle, _, _ := widgetGDI.NewProc("CreateFontW").Call(uintptr(-pixel(size)), 0, 0, 0, weight, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(face)))
		runtime.KeepAlive(face)
		return handle
	}
	titleFont, bodyFont := font(19, 650), font(14, 400)
	bg, _, _ := widgetGDI.NewProc("CreateSolidBrush").Call(0x331d0d)
	deleteObject := widgetGDI.NewProc("DeleteObject")
	defer deleteObject.Call(titleFont)
	defer deleteObject.Call(bodyFont)
	defer deleteObject.Call(bg)
	defWindow := widgetUser32.NewProc("DefWindowProcW")
	beginPaint, endPaint := widgetUser32.NewProc("BeginPaint"), widgetUser32.NewProc("EndPaint")
	fillRect := widgetUser32.NewProc("FillRect")
	invalidate := widgetUser32.NewProc("InvalidateRect")
	setTimer, killTimer := widgetUser32.NewProc("SetTimer"), widgetUser32.NewProc("KillTimer")
	destroy := widgetUser32.NewProc("DestroyWindow")
	quit := widgetUser32.NewProc("PostQuitMessage")
	var shown bool
	var current desktopAnnouncement
	var content desktopAnnouncements
	var bitmap *widgetImage
	var rotationStart time.Time
	width, height := pixel(360), pixel(170)
	draw := func(dc, typ uintptr, text string, color uintptr, left, top, bottom int32, flags uintptr) {
		encoded, err := windows.UTF16FromString(text)
		if err != nil {
			return
		}
		box := widgetRect{pixel(left), pixel(top), width - pixel(17), pixel(bottom)}
		oldFont, _, _ := widgetSelect.Call(dc, typ)
		widgetSetColor.Call(dc, color)
		widgetDrawText.Call(dc, uintptr(unsafe.Pointer(&encoded[0])), uintptr(len(encoded)-1), uintptr(unsafe.Pointer(&box)), flags)
		widgetSelect.Call(dc, oldFont)
		runtime.KeepAlive(encoded)
	}
	refresh := func(window uintptr) {
		raw, err := os.ReadFile(source)
		var latest desktopAnnouncements
		if err == nil && len(raw) <= 8192 && json.Unmarshal(raw, &latest) == nil {
			content = latest
		}
		now := time.Now()
		active := content.active(now)
		if len(active) == 0 {
			destroy.Call(window)
			return
		}
		// First show only on the desktop. Once visible the card stays in the
		// background, so changing foreground applications never reopens it.
		if !shown {
			if !desktopIsForeground() {
				return
			}
			var work widgetRect
			if ok, _, _ := widgetUser32.NewProc("SystemParametersInfoW").Call(0x0030, 0, uintptr(unsafe.Pointer(&work)), 0); ok == 0 {
				return
			}
			const bottom, showWithoutActivation = 1, 0x0050
			ok, _, _ := positionWidget.Call(window, bottom, uintptr(work.right-width-pixel(20)), uintptr(work.top+pixel(20)), uintptr(width), uintptr(height), showWithoutActivation)
			shown = ok != 0
			if !shown {
				return
			}
			rotationStart = now
		}
		item := active[(now.Sub(rotationStart)/(10*time.Second))%time.Duration(len(active))]
		changed := current.Title != item.Title || current.Body != item.Body || current.ImageID != item.ImageID
		if item.ImageID != current.ImageID {
			bitmap = nil
			if adImageID.MatchString(item.ImageID) {
				bitmap = loadWidgetImage(filepath.Join(directory, "ad-"+item.ImageID+".jpg"))
			}
		}
		current = item
		if changed {
			invalidate.Call(window, 0, 0)
		}
	}
	createDC := widgetGDI.NewProc("CreateCompatibleDC")
	createBitmap := widgetGDI.NewProc("CreateCompatibleBitmap")
	deleteDC := widgetGDI.NewProc("DeleteDC")
	copyCanvas := widgetGDI.NewProc("BitBlt")
	setBackground := widgetGDI.NewProc("SetBkMode")
	paintCard := func(dc uintptr) {
		box := widgetRect{0, 0, width, height}
		fillRect.Call(dc, uintptr(unsafe.Pointer(&box)), bg)
		setBackground.Call(dc, 1)
		left := int32(17)
		if bitmap != nil {
			imageRight := width - pixel(8)
			if current.Title != "" || current.Body != "" {
				left, imageRight = 155, pixel(143)
			}
			bitmap.paint(dc, widgetRect{pixel(8), pixel(8), imageRight, height - pixel(8)})
		}
		if current.Title != "" || current.Body != "" {
			draw(dc, bodyFont, "门店活动", 0xffca9d, left, 13, 33, 0x0820)
			draw(dc, titleFont, current.Title, 0xfbf6f3, left, 39, 66, 0x8820)
			draw(dc, bodyFont, current.Body, 0xebe1d9, left, 74, 158, 0x0810|0x40000)
		}
	}
	windowProc := windows.NewCallback(func(window, message, wparam, lparam uintptr) uintptr {
		switch message {
		case 0x0002: // WM_DESTROY
			killTimer.Call(window, 1)
			quit.Call(0)
			return 0
		case 0x000f: // WM_PAINT
			var paint widgetPaint
			dc, _, _ := beginPaint.Call(window, uintptr(unsafe.Pointer(&paint)))
			mem, _, _ := createDC.Call(dc)
			buffer, _, _ := createBitmap.Call(dc, uintptr(width), uintptr(height))
			if mem != 0 && buffer != 0 {
				old, _, _ := widgetSelect.Call(mem, buffer)
				paintCard(mem)
				copyCanvas.Call(dc, 0, 0, uintptr(width), uintptr(height), mem, 0, 0, 0x00cc0020)
				widgetSelect.Call(mem, old)
			} else {
				paintCard(dc)
			}
			if buffer != 0 {
				deleteObject.Call(buffer)
			}
			if mem != 0 {
				deleteDC.Call(mem)
			}
			endPaint.Call(window, uintptr(unsafe.Pointer(&paint)))
			return 0
		case 0x0014: // WM_ERASEBKGND
			return 1
		case 0x0021: // WM_MOUSEACTIVATE
			return 4
		case 0x0084: // WM_NCHITTEST
			return ^uintptr(0)
		case 0x0113: // WM_TIMER
			refresh(window)
			return 0
		}
		ret, _, _ := defWindow.Call(window, message, wparam, lparam)
		return ret
	})
	instance, _, _ := windows.NewLazySystemDLL("kernel32.dll").NewProc("GetModuleHandleW").Call(0)
	name := windows.StringToUTF16Ptr("BlueCatDesktopAnnouncementCard")
	class := widgetClass{proc: windowProc, instance: instance, name: name}
	if ok, _, err := widgetUser32.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class))); ok == 0 {
		return err
	}
	window, _, err := widgetUser32.NewProc("CreateWindowExW").Call(0x08000080, uintptr(unsafe.Pointer(name)), 0,
		0x80000000, 0, 0, uintptr(width), uintptr(height), 0, 0, instance, 0)
	runtime.KeepAlive(name)
	if window == 0 {
		return err
	}
	if ok, _, err := setTimer.Call(window, 1, 1000, 0); ok == 0 {
		destroy.Call(window)
		return err
	}
	refresh(window)
	var message widgetMessage
	getMessage := widgetUser32.NewProc("GetMessageW")
	dispatch := widgetUser32.NewProc("DispatchMessageW")
	for {
		status, _, err := getMessage.Call(uintptr(unsafe.Pointer(&message)), 0, 0, 0)
		if int32(status) < 0 {
			return err
		}
		if status == 0 {
			return nil
		}
		dispatch.Call(uintptr(unsafe.Pointer(&message)))
	}
}
