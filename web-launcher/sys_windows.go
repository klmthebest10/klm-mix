//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
)

func findBrowser() string {
	env := os.Getenv
	for _, c := range []string{
		filepath.Join(env("ProgramFiles(x86)"), `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(env("ProgramFiles"), `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(env("LocalAppData"), `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(env("ProgramFiles"), `Google\Chrome\Application\chrome.exe`),
		filepath.Join(env("ProgramFiles(x86)"), `Google\Chrome\Application\chrome.exe`),
		filepath.Join(env("LocalAppData"), `Google\Chrome\Application\chrome.exe`),
	} {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func openBrowser(u string, full bool) *exec.Cmd {
	b := findBrowser()
	if b == "" {
		exec.Command("rundll32", "url.dll,FileProtocolHandler", u).Start()
		return nil
	}
	prof := filepath.Join(os.Getenv("LocalAppData"), "KLM", "masjid-"+mode+"-browser")
	os.MkdirAll(prof, 0o755)
	args := []string{"--user-data-dir=" + prof, "--no-first-run", "--no-default-browser-check",
		"--autoplay-policy=no-user-gesture-required", "--disable-features=Translate,msEdgeSidebar,msUndersideButton",
		"--disable-session-crashed-bubble", "--hide-crash-restore-bubble"}
	if full {
		args = append(args, "--kiosk", u, "--edge-kiosk-type=fullscreen", "--start-fullscreen", "--disable-pinch", "--overscroll-history-navigation=0")
	} else {
		args = append(args, "--app="+u, "--window-size=1280,860")
	}
	cmd := exec.Command(b, args...)
	if err := cmd.Start(); err != nil {
		exec.Command("rundll32", "url.dll,FileProtocolHandler", u).Start()
		return nil
	}
	return cmd
}

// SHIFT ditahan saat aplikasi dibuka → halaman setup
func shiftHeld() bool {
	r, _, _ := user32.NewProc("GetAsyncKeyState").Call(0x10)
	return r&0x8000 != 0
}

// layar & PC tidak tidur selama layar TV tampil
func stayAwake() {
	kernel32.NewProc("SetThreadExecutionState").Call(uintptr(0x80000000 | 0x00000002 | 0x00000001))
}

func setAutoStart(on bool) {
	exe, _ := os.Executable()
	key := `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
	hide := &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	var c *exec.Cmd
	if on {
		c = exec.Command("reg", "add", key, "/v", appName, "/t", "REG_SZ", "/d", `"`+exe+`"`, "/f")
	} else {
		c = exec.Command("reg", "delete", key, "/v", appName, "/f")
	}
	c.SysProcAttr = hide
	c.Run()
}

func fatal(msg string) {
	t, _ := syscall.UTF16PtrFromString(appName)
	m, _ := syscall.UTF16PtrFromString(msg)
	user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x10)
	os.Exit(1)
}
