//go:build windows

package window

import (
	"context"
	"runtime"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Supported reports whether this system has the window.
const Supported = true

const className = "AJWFPlayerWindow"

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	gdi32    = windows.NewLazySystemDLL("gdi32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")

	pRegisterClassExW         = user32.NewProc("RegisterClassExW")
	pCreateWindowExW          = user32.NewProc("CreateWindowExW")
	pDefWindowProcW           = user32.NewProc("DefWindowProcW")
	pGetMessageW              = user32.NewProc("GetMessageW")
	pTranslateMessage         = user32.NewProc("TranslateMessage")
	pDispatchMessageW         = user32.NewProc("DispatchMessageW")
	pPostQuitMessage          = user32.NewProc("PostQuitMessage")
	pPostMessageW             = user32.NewProc("PostMessageW")
	pSendMessageW             = user32.NewProc("SendMessageW")
	pSetWindowTextW           = user32.NewProc("SetWindowTextW")
	pSetTimer                 = user32.NewProc("SetTimer")
	pMessageBoxW              = user32.NewProc("MessageBoxW")
	pLoadCursorW              = user32.NewProc("LoadCursorW")
	pLoadIconW                = user32.NewProc("LoadIconW")
	pShowWindow               = user32.NewProc("ShowWindow")
	pUpdateWindow             = user32.NewProc("UpdateWindow")
	pDestroyWindow            = user32.NewProc("DestroyWindow")
	pFindWindowW              = user32.NewProc("FindWindowW")
	pSetForegroundWindow      = user32.NewProc("SetForegroundWindow")
	pGetSystemMetrics         = user32.NewProc("GetSystemMetrics")
	pAdjustWindowRect         = user32.NewProc("AdjustWindowRect")
	pSetProcessDPIAware       = user32.NewProc("SetProcessDPIAware")
	pGetDpiForSystem          = user32.NewProc("GetDpiForSystem")
	pGetSysColor              = user32.NewProc("GetSysColor")
	pGetSysColorBrush         = user32.NewProc("GetSysColorBrush")
	pCreateFontW              = gdi32.NewProc("CreateFontW")
	pSetTextColor             = gdi32.NewProc("SetTextColor")
	pSetBkColor               = gdi32.NewProc("SetBkColor")
	pGetConsoleWindow         = kernel32.NewProc("GetConsoleWindow")
	pGetConsoleProcessList    = kernel32.NewProc("GetConsoleProcessList")
	pGetUserDefaultLocaleName = kernel32.NewProc("GetUserDefaultLocaleName")
	pGetModuleHandleW         = kernel32.NewProc("GetModuleHandleW")
)

const (
	wsOverlapped  = 0x00000000
	wsCaption     = 0x00C00000
	wsSysMenu     = 0x00080000
	wsMinimizeBox = 0x00020000
	wsChild       = 0x40000000
	wsVisible     = 0x10000000
	wsTabStop     = 0x00010000
	bsPushButton  = 0x0
	bsDefPush     = 0x1
	ssLeft        = 0x0

	wmDestroy        = 0x0002
	wmClose          = 0x0010
	wmSetFont        = 0x0030
	wmCommand        = 0x0111
	wmTimer          = 0x0113
	wmCtlColorStatic = 0x0138
	wmQuitNow        = 0x8001 // WM_APP + 1: ctx ended, close without asking

	colorWindow    = 5
	colorGrayText  = 17
	swHide         = 0
	swShow         = 5
	swRestore      = 9
	mbYesNo        = 0x4
	mbIconQuestion = 0x20
	mbIconError    = 0x10
	idYes          = 6

	idOpen = 1
	idOff  = 2
)

type wndClassEx struct {
	size, style            uint32
	wndProc                uintptr
	clsExtra, wndExtra     int32
	instance, icon, cursor windows.Handle
	background             windows.Handle
	menuName, className    *uint16
	iconSm                 windows.Handle
}

type msgT struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	x, y    int32
	private uint32
}

type rect struct{ left, top, right, bottom int32 }

// One window per process: the window procedure reads these.
var (
	ui struct {
		t                      texts
		o                      Options
		main, head, hint, open uintptr
		detail                 [4]uintptr
		good                   bool
		font, bold             uintptr
		dpi                    int32
	}
)

func u16(s string) *uint16 {
	p, _ := windows.UTF16PtrFromString(s)
	return p
}

func call(p *windows.LazyProc, a ...uintptr) uintptr {
	r, _, _ := p.Call(a...)
	return r
}

func scale(v int32) int32 { return v * ui.dpi / 96 }

func systemLang() string {
	if pGetUserDefaultLocaleName.Find() != nil {
		return ""
	}
	buf := make([]uint16, 85)
	call(pGetUserDefaultLocaleName, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return windows.UTF16ToString(buf)
}

func font(size int32, weight int) uintptr {
	return call(pCreateFontW, uintptr(-size*ui.dpi/72), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(u16("Segoe UI"))))
}

func control(class, text string, style uintptr, id, x, y, w, h int32, f uintptr) uintptr {
	hw := call(pCreateWindowExW, 0, uintptr(unsafe.Pointer(u16(class))), uintptr(unsafe.Pointer(u16(text))),
		wsChild|wsVisible|style, uintptr(scale(x)), uintptr(scale(y)), uintptr(scale(w)), uintptr(scale(h)),
		ui.main, uintptr(id), 0, 0)
	call(pSendMessageW, hw, wmSetFont, f, 1)
	return hw
}

func setText(hw uintptr, s string) { call(pSetWindowTextW, hw, uintptr(unsafe.Pointer(u16(s)))) }

func refresh() {
	head, good, detail := ui.t.lines(ui.o.Status(), ui.o.Started, time.Now())
	ui.good = good
	setText(ui.head, head)
	for i, hw := range ui.detail {
		s := ""
		if i < len(detail) {
			s = detail[i]
		}
		setText(hw, s)
	}
}

func wndProc(hwnd, msg, wParam, lParam uintptr) uintptr {
	switch msg {
	case wmCommand:
		switch wParam & 0xffff {
		case idOpen:
			go ui.o.Open()
		case idOff:
			call(pPostMessageW, hwnd, wmClose, 0, 0)
		}
		return 0
	case wmTimer:
		refresh()
		return 0
	case wmCtlColorStatic:
		// Statics on the window's own background; the headline green when characters play, the hint grey.
		color := call(pGetSysColor, 8) // COLOR_WINDOWTEXT
		switch lParam {
		case ui.head:
			color = 0x00006AB0 // amber, as BGR
			if ui.good {
				color = 0x00308A1E // green, as BGR
			}
		case ui.hint:
			color = call(pGetSysColor, colorGrayText)
		}
		call(pSetTextColor, wParam, color)
		call(pSetBkColor, wParam, call(pGetSysColor, colorWindow))
		return call(pGetSysColorBrush, colorWindow)
	case wmClose:
		r := call(pMessageBoxW, hwnd, uintptr(unsafe.Pointer(u16(ui.t.confirm))), uintptr(unsafe.Pointer(u16(ui.t.title))), mbYesNo|mbIconQuestion)
		if r == idYes {
			call(pDestroyWindow, hwnd)
		}
		return 0
	case wmQuitNow:
		call(pDestroyWindow, hwnd)
		return 0
	case wmDestroy:
		call(pPostQuitMessage, 0)
		return 0
	}
	return call(pDefWindowProcW, hwnd, msg, wParam, lParam)
}

// Run shows the window until the owner turns the program off or ctx ends. It returns true when it was shown.
func Run(ctx context.Context, o Options) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if o.Lang == "" {
		o.Lang = systemLang()
	}
	ui.t, ui.o = textsFor(o.Lang), o
	call(pSetProcessDPIAware)
	ui.dpi = 96
	if pGetDpiForSystem.Find() == nil {
		if d := int32(call(pGetDpiForSystem)); d > 0 {
			ui.dpi = d
		}
	}
	inst := call(pGetModuleHandleW, 0)
	wc := wndClassEx{
		wndProc:    windows.NewCallback(wndProc),
		instance:   windows.Handle(inst),
		icon:       windows.Handle(call(pLoadIconW, 0, 32512)),   // IDI_APPLICATION
		cursor:     windows.Handle(call(pLoadCursorW, 0, 32512)), // IDC_ARROW
		background: windows.Handle(colorWindow + 1),
		className:  u16(className),
	}
	wc.size = uint32(unsafe.Sizeof(wc))
	wc.iconSm = wc.icon
	if call(pRegisterClassExW, uintptr(unsafe.Pointer(&wc))) == 0 {
		return false
	}
	const style = wsOverlapped | wsCaption | wsSysMenu | wsMinimizeBox
	r := rect{0, 0, scale(470), scale(286)}
	call(pAdjustWindowRect, uintptr(unsafe.Pointer(&r)), style, 0)
	w, h := r.right-r.left, r.bottom-r.top
	x := (int32(call(pGetSystemMetrics, 0)) - w) / 2
	y := (int32(call(pGetSystemMetrics, 1)) - h) / 2
	ui.main = call(pCreateWindowExW, 0, uintptr(unsafe.Pointer(u16(className))), uintptr(unsafe.Pointer(u16(ui.t.title))),
		style, uintptr(x), uintptr(y), uintptr(w), uintptr(h), 0, 0, uintptr(inst), 0)
	if ui.main == 0 {
		return false
	}
	ui.font, ui.bold = font(10, 400), font(13, 600)
	ui.head = control("STATIC", "", ssLeft, 0, 24, 20, 422, 30, ui.bold)
	for i := range ui.detail {
		ui.detail[i] = control("STATIC", "", ssLeft, 0, 24, 60+int32(i)*24, 422, 22, ui.font)
	}
	ui.open = control("BUTTON", ui.t.open, wsTabStop|bsDefPush, idOpen, 24, 166, 230, 38, ui.font)
	control("BUTTON", ui.t.off, wsTabStop|bsPushButton, idOff, 266, 166, 140, 38, ui.font)
	ui.hint = control("STATIC", ui.t.hint, ssLeft, 0, 24, 220, 422, 44, ui.font)
	refresh()
	call(pSetTimer, ui.main, 1, 2000, 0)
	call(pShowWindow, ui.main, swShow)
	call(pUpdateWindow, ui.main)
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			call(pPostMessageW, ui.main, wmQuitNow, 0, 0)
		case <-done:
		}
	}()
	var m msgT
	for {
		if r := int32(call(pGetMessageW, uintptr(unsafe.Pointer(&m)), 0, 0, 0)); r <= 0 {
			break
		}
		call(pTranslateMessage, uintptr(unsafe.Pointer(&m)))
		call(pDispatchMessageW, uintptr(unsafe.Pointer(&m)))
	}
	return true
}

// FocusExisting brings the window of a program already running to the front; false when there is none.
func FocusExisting() bool {
	hw := call(pFindWindowW, uintptr(unsafe.Pointer(u16(className))), 0)
	if hw == 0 {
		return false
	}
	call(pShowWindow, hw, swRestore)
	call(pSetForegroundWindow, hw)
	return true
}

// Alert shows an error to someone who has no terminal.
func Alert(lang, text string) {
	if lang == "" {
		lang = systemLang()
	}
	call(pMessageBoxW, 0, uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16(textsFor(lang).title))), mbIconError)
}

// HideOwnConsole hides the console window the system opened for this program alone (a double click on the program):
// the status window replaces it. A console shared with a terminal stays.
func HideOwnConsole() {
	var pids [2]uint32
	if n := call(pGetConsoleProcessList, uintptr(unsafe.Pointer(&pids[0])), 2); n != 1 {
		return
	}
	if hw := call(pGetConsoleWindow); hw != 0 {
		call(pShowWindow, hw, swHide)
	}
}
