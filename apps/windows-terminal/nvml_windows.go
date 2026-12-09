package main

import (
	"path/filepath"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

type nvml struct {
	dll         *windows.LazyDLL
	count       *windows.LazyProc
	handle      *windows.LazyProc
	name        *windows.LazyProc
	usage       *windows.LazyProc
	memory      *windows.LazyProc
	temperature *windows.LazyProc
	fan         *windows.LazyProc
	power       *windows.LazyProc
	clock       *windows.LazyProc
}

func openNVML() *nvml {
	dir, err := windows.GetSystemDirectory()
	if err != nil {
		return nil
	}
	dll := windows.NewLazySystemDLL(filepath.Join(dir, "nvml.dll"))
	init := dll.NewProc("nvmlInit_v2")
	if init.Find() != nil {
		return nil
	}
	if code, _, _ := init.Call(); code != 0 {
		return nil
	}
	return &nvml{
		dll: dll, count: dll.NewProc("nvmlDeviceGetCount_v2"),
		handle: dll.NewProc("nvmlDeviceGetHandleByIndex_v2"),
		name:   dll.NewProc("nvmlDeviceGetName"), usage: dll.NewProc("nvmlDeviceGetUtilizationRates"),
		memory:      dll.NewProc("nvmlDeviceGetMemoryInfo"),
		temperature: dll.NewProc("nvmlDeviceGetTemperature"), fan: dll.NewProc("nvmlDeviceGetFanSpeed"),
		power: dll.NewProc("nvmlDeviceGetPowerUsage"), clock: dll.NewProc("nvmlDeviceGetClockInfo"),
	}
}

func (n *nvml) close() {
	if n == nil {
		return
	}
	if proc := n.dll.NewProc("nvmlShutdown"); proc.Find() == nil {
		proc.Call()
	}
}

func metric[T any](proc *windows.LazyProc, params ...uintptr) *T {
	if proc.Find() != nil {
		return nil
	}
	var value T
	// Keep the output address in stable heap storage through the variadic call.
	ptr := &value
	var pin runtime.Pinner
	pin.Pin(ptr)
	defer pin.Unpin()
	code, _, _ := proc.Call(append(params, uintptr(unsafe.Pointer(ptr)))...)
	runtime.KeepAlive(ptr)
	if code != 0 {
		return nil
	}
	return ptr
}

func (n *nvml) sample() []gpuSample {
	if n == nil {
		return nil
	}
	count := metric[uint32](n.count)
	if count == nil || *count > 32 {
		return nil
	}
	result := make([]gpuSample, 0, *count)
	for index := uint32(0); index < *count; index++ {
		gpu := gpuSample{Index: index}
		handle := metric[uintptr](n.handle, uintptr(index))
		if handle != nil {
			if n.name.Find() == nil {
				var name [128]byte
				code, _, _ := n.name.Call(*handle, uintptr(unsafe.Pointer(&name)), uintptr(len(name)))
				runtime.KeepAlive(&name)
				if code == 0 {
					gpu.Name = windows.ByteSliceToString(name[:])
				}
			}
			if usage := metric[[2]uint32](n.usage, *handle); usage != nil {
				gpu.Usage = &usage[0]
			}
			if mem := metric[[3]uint64](n.memory, *handle); mem != nil && mem[0] > 0 && mem[2] <= mem[0] {
				gpu.VRAMTotal, gpu.VRAMUsed = &mem[0], &mem[2]
				pct := 100 * float64(mem[2]) / float64(mem[0])
				gpu.VRAMUsage = &pct
			}
			gpu.Temperature = metric[uint32](n.temperature, *handle, 0)
			gpu.Fan = metric[uint32](n.fan, *handle)
			gpu.Clock = metric[uint32](n.clock, *handle, 0)
			if power := metric[uint32](n.power, *handle); power != nil {
				watts := float64(*power) / 1000
				gpu.Power = &watts
			}
		}
		result = append(result, gpu)
	}
	return result
}
