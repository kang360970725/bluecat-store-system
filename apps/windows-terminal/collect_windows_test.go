package main

import (
	"testing"
	"unsafe"
)

func TestWindowsInterfaceLayout(t *testing.T) {
	var row interfaceRow
	if size, tx, counters := unsafe.Sizeof(row), unsafe.Offsetof(row.TxSpeed), unsafe.Offsetof(row.Counters); size != 1352 || tx != 1192 || counters != 1208 {
		t.Fatalf("MIB_IF_ROW2 size=%d txOffset=%d counterOffset=%d", size, tx, counters)
	}
}

func TestReadinessAcceptsFragmentedLine(t *testing.T) {
	channel := make(chan struct{}, 1)
	r := readiness{ready: channel}
	_, _ = r.Write([]byte("BLUECAT_"))
	select {
	case <-channel:
		t.Fatal("reported readiness before completing the line")
	default:
	}
	_, _ = r.Write([]byte("READY\r\n"))
	select {
	case <-channel:
	default:
		t.Fatal("did not report readiness")
	}
}
