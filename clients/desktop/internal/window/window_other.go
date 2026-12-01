//go:build !windows

package window

import "context"

// Supported reports whether this system has the window.
const Supported = false

// Run shows the window until it is closed or ctx ends; false when this system has no window.
func Run(ctx context.Context, o Options) bool { return false }

// FocusExisting brings the window of a program already running to the front; false when there is none.
func FocusExisting() bool { return false }

// Alert shows an error to someone who has no terminal.
func Alert(lang, text string) {}

// HideOwnConsole hides the console window the system opened for this program alone (a double click).
func HideOwnConsole() {}
