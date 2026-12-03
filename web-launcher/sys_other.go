//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
)

func openBrowser(u string, full bool) *exec.Cmd {
	c := exec.Command("xdg-open", u)
	if c.Start() != nil {
		fmt.Println("Buka:", u)
		return nil
	}
	return nil
}
func shiftHeld() bool      { return false }
func stayAwake()           {}
func setAutoStart(on bool) {}
func fatal(msg string)     { fmt.Fprintln(os.Stderr, msg); os.Exit(1) }
