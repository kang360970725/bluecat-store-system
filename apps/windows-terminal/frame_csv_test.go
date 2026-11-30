package main

import (
	"strings"
	"testing"
)

func TestReadDisplayedFrames(t *testing.T) {
	raw := "Application,ProcessID,SwapChainAddress,CPUStartQPC,DisplayLatency,DisplayedTime\n" +
		"cs2.exe,100,0x123,100000,3.4,16.4\n" +
		"cs2.exe,100,0x123,100100,7,NA\n" +
		"other.exe,10,0x321,100200,1,17.2\n" +
		"cs2.exe,100,0x123,100300,NA,275\n"
	stats := frameWindow{}
	err := readPresentedFrames(strings.NewReader(raw), map[string]string{"cs2.exe": "CS2"}, func(frame presentedFrame) bool {
		if frame.application != "CS2" || frame.chain != "cs2.exe:100:0x123" {
			t.Fatalf("bad frame identity: %+v", frame)
		}
		stats.add(frame.displayedMS)
		return true
	})
	if err != nil || stats.Frames != 2 || stats.Bins[17] != 1 || stats.Bins[250] != 1 || stats.MaxMS != 275 {
		t.Fatalf("bad frame result: %+v, %v", stats, err)
	}
	if err := readPresentedFrames(strings.NewReader("Name,Data\ncs2,17\n"), nil, func(presentedFrame) bool { return true }); err == nil {
		t.Fatal("accepted unknown PresentMon CSV schema")
	}
}
