package main

import (
	"runtime"
	"sort"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel       = windows.NewLazySystemDLL("kernel32.dll")
	systemTimes  = kernel.NewProc("GetSystemTimes")
	memoryStatus = kernel.NewProc("GlobalMemoryStatusEx")
	tickCount    = kernel.NewProc("GetTickCount64")
	ipHelper     = windows.NewLazySystemDLL("iphlpapi.dll")
	bestRoute    = ipHelper.NewProc("GetBestRoute")
	ifEntry      = ipHelper.NewProc("GetIfEntry2")
	icmpCreate   = ipHelper.NewProc("IcmpCreateFile")
	icmpSend     = ipHelper.NewProc("IcmpSendEcho")
	icmpClose    = ipHelper.NewProc("IcmpCloseHandle")
)

type collector struct {
	cfg         config
	id          string
	previousCPU [3]uint64
	previousNIC netCounters
	gpu         *nvml
}

func (c *collector) collect() sample {
	now := time.Now()
	ticks, _, _ := tickCount.Call()
	return sample{
		Schema: 1, At: now.UTC(), Device: c.id, Seat: c.cfg.Seat, Version: version,
		Uptime: uint64(ticks) / 1000, CPU: c.cpu(), Memory: memory(),
		Network: c.network(now), GPUs: c.gpu.sample(),
	}
}

func (c *collector) cpu() *float64 {
	var current [3]uint64
	ok, _, _ := systemTimes.Call(uintptr(unsafe.Pointer(&current[0])),
		uintptr(unsafe.Pointer(&current[1])), uintptr(unsafe.Pointer(&current[2])))
	runtime.KeepAlive(&current)
	if ok == 0 {
		return nil
	}
	previous := c.previousCPU
	c.previousCPU = current
	if previous == [3]uint64{} || current[0] < previous[0] ||
		current[1] < previous[1] || current[2] < previous[2] {
		return nil
	}
	idle := current[0] - previous[0]
	total := current[1] - previous[1] + current[2] - previous[2]
	if total == 0 || idle > total {
		return nil
	}
	value := 100 * float64(total-idle) / float64(total)
	return &value
}

func memory() *float64 {
	// MEMORYSTATUSEX has two DWORDs followed by seven DWORDLONGs.
	var status [8]uint64
	*(*uint32)(unsafe.Pointer(&status)) = uint32(unsafe.Sizeof(status))
	ok, _, _ := memoryStatus.Call(uintptr(unsafe.Pointer(&status)))
	runtime.KeepAlive(&status)
	if ok == 0 || status[1] == 0 || status[2] > status[1] {
		return nil
	}
	value := 100 * float64(status[1]-status[2]) / float64(status[1])
	return &value
}

// Windows x64 MIB_IF_ROW2 layout. The counters start after NetworkGuid,
// ConnectionType and the alignment padding before TransmitLinkSpeed.
type interfaceRow struct {
	Luid                                      uint64
	Index                                     uint32
	Guid                                      windows.GUID
	Alias, Description                        [257]uint16
	PhysicalAddressLength                     uint32
	PhysicalAddress, PermanentPhysicalAddress [32]byte
	Properties                                [11]uint32
	NetworkGUID                               windows.GUID
	ConnectionType                            uint32
	TxSpeed, RxSpeed                          uint64
	Counters                                  [18]uint64
}

type netCounters struct {
	index          uint32
	at             time.Time
	received, sent uint64
}

func defaultRoute() (address, index uint32) {
	var route [14]uint32 // MIB_IPFORWARDROW, all DWORDs
	code, _, _ := bestRoute.Call(0, 0, uintptr(unsafe.Pointer(&route)))
	if code != 0 || route[1] != 0 {
		return 0, 0
	}
	return route[3], route[4]
}

func (c *collector) network(now time.Time) *networkSample {
	result := &networkSample{}
	_, index := defaultRoute()
	if index == 0 {
		c.previousNIC = netCounters{}
		return result
	}
	result.Interface = index
	row := interfaceRow{Index: index}
	code, _, _ := ifEntry.Call(uintptr(unsafe.Pointer(&row)))
	if code != 0 {
		c.previousNIC = netCounters{}
		return result
	}
	result.TransmitLink, result.ReceiveLink = row.TxSpeed, row.RxSpeed
	current := netCounters{row.Index, now, row.Counters[0], row.Counters[9]}
	previous := c.previousNIC
	c.previousNIC = current
	elapsed := now.Sub(previous.at).Seconds()
	if previous.index == current.index && elapsed > 0 &&
		current.received >= previous.received && current.sent >= previous.sent {
		download := 8 * float64(current.received-previous.received) / elapsed
		upload := 8 * float64(current.sent-previous.sent) / elapsed
		result.Download, result.Upload = &download, &upload
	}
	return result
}

func ping(address uint32) (*uint32, bool) {
	handle, _, _ := icmpCreate.Call()
	if handle == uintptr(windows.InvalidHandle) || handle == 0 {
		return nil, false
	}
	defer icmpClose.Call(handle)
	request := [8]byte{'B', 'l', 'u', 'e', 'C', 'a', 't', '1'}
	var reply [16]uint64
	count, _, _ := icmpSend.Call(handle, uintptr(address),
		uintptr(unsafe.Pointer(&request)), uintptr(len(request)), 0,
		uintptr(unsafe.Pointer(&reply)), unsafe.Sizeof(reply), 800)
	runtime.KeepAlive(&request)
	runtime.KeepAlive(&reply)
	if count == 0 || uint32(reply[0]>>32) != 0 {
		return nil, true
	}
	rtt := uint32(reply[1])
	return &rtt, true
}

func games(rules map[string]string) []string {
	if len(rules) == 0 {
		return []string{}
	}
	handle, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(handle)
	var process windows.ProcessEntry32
	process.Size = uint32(unsafe.Sizeof(process))
	found := make(map[string]bool)
	for err = windows.Process32First(handle, &process); err == nil; err = windows.Process32Next(handle, &process) {
		name := rules[strings.ToLower(windows.UTF16ToString(process.ExeFile[:]))]
		if name != "" {
			found[name] = true
		}
	}
	if err != windows.ERROR_NO_MORE_FILES {
		return nil
	}
	result := make([]string, 0, len(found))
	for name := range found {
		result = append(result, name)
	}
	sort.Strings(result)
	return result
}
