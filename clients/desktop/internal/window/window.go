// Package window is the program's small status window, for owners who never open a terminal: it says whether the
// program is on and since when, how many characters are playing, whether the AI and the game answer, and has a
// button to open the interface in the browser. Closing it (after a confirmation) turns the program off, so an open
// window always means the characters can play. Windows only (Win32 through golang.org/x/sys, no cgo); elsewhere Run
// returns false at once and the program keeps its terminal.
package window

import (
	"fmt"
	"strings"
	"time"
)

// Status is what the window shows, read again every refresh.
type Status struct {
	Playing, Total int
	// Engine: the core's EngineState.status (ready, downloading, starting, not_installed, unreachable, error).
	Engine   string
	ServerOK bool
}

// Options: Lang picks the texts (a BCP-47 tag; "" for the system's); Status is read every refresh; Open opens the
// interface in the browser.
type Options struct {
	Lang    string
	Started time.Time
	Status  func() Status
	Open    func()
}

type texts struct {
	title, onPlaying, onIdle, onEmpty, since, playing, open, off, hint, confirm string
	ago                                                                         func(time.Duration) string
	engine                                                                      map[string]string
	game, noGame                                                                string
}

var pt = texts{
	title:     "AI Just Want to Have Fun",
	onPlaying: "● Ligado: seus personagens estão jogando",
	onIdle:    "● Ligado: nenhum personagem jogando agora",
	onEmpty:   "● Ligado: crie seu primeiro personagem no navegador",
	since:     "Ligado desde %s (há %s)",
	playing:   "Personagens jogando: %d de %d",
	open:      "Abrir no navegador",
	off:       "Desligar",
	hint:      "Seus personagens jogam enquanto esta janela estiver aberta. Pode fechar o navegador: eles continuam.",
	confirm:   "Desligar agora? Seus personagens param de jogar até você abrir o programa de novo.",
	ago:       func(d time.Duration) string { return span(d, "min", "h", "dia", "dias") },
	engine: map[string]string{
		"ready":         "IA: pronta",
		"downloading":   "IA: baixando o modelo…",
		"starting":      "IA: iniciando…",
		"not_installed": "IA: não configurada (abra no navegador)",
		"unreachable":   "IA: não responde (o LM Studio ou o Ollama está aberto?)",
		"error":         "IA: com erro (abra no navegador)",
	},
	game:   "Jogo: conectado",
	noGame: "Jogo: sem conexão (confira a internet)",
}

var en = texts{
	title:     "AI Just Want to Have Fun",
	onPlaying: "● On: your characters are playing",
	onIdle:    "● On: no character is playing right now",
	onEmpty:   "● On: create your first character in the browser",
	since:     "On since %s (%s ago)",
	playing:   "Characters playing: %d of %d",
	open:      "Open in the browser",
	off:       "Turn off",
	hint:      "Your characters play while this window is open. You can close the browser: they keep playing.",
	confirm:   "Turn off now? Your characters stop playing until you open the program again.",
	ago:       func(d time.Duration) string { return span(d, "min", "h", "day", "days") },
	engine: map[string]string{
		"ready":         "AI: ready",
		"downloading":   "AI: downloading the model…",
		"starting":      "AI: starting…",
		"not_installed": "AI: not set up (open the browser)",
		"unreachable":   "AI: not answering (is LM Studio or Ollama open?)",
		"error":         "AI: error (open the browser)",
	},
	game:   "Game: connected",
	noGame: "Game: no connection (check the internet)",
}

func textsFor(lang string) texts {
	if strings.HasPrefix(strings.ToLower(lang), "pt") {
		return pt
	}
	return en
}

// span: "5 min", "2 h 05 min", "3 days 4 h".
func span(d time.Duration, min, h, day, days string) string {
	m := int(d.Minutes())
	switch {
	case m < 60:
		return fmt.Sprintf("%d %s", m, min)
	case m < 24*60:
		return fmt.Sprintf("%d %s %02d %s", m/60, h, m%60, min)
	}
	n := m / (24 * 60)
	unit := days
	if n == 1 {
		unit = day
	}
	return fmt.Sprintf("%d %s %d %s", n, unit, (m%(24*60))/60, h)
}

// lines renders a status: the headline (and whether it is the good kind), then the detail lines.
func (t texts) lines(s Status, started, now time.Time) (head string, good bool, detail []string) {
	switch {
	case s.Total == 0:
		head = t.onEmpty
	case s.Playing > 0:
		head, good = t.onPlaying, true
	default:
		head = t.onIdle
	}
	clock := started.Format("15:04")
	if started.YearDay() != now.YearDay() || started.Year() != now.Year() {
		clock = started.Format("02/01 15:04")
	}
	detail = append(detail, fmt.Sprintf(t.since, clock, t.ago(now.Sub(started))))
	if s.Total > 0 {
		detail = append(detail, fmt.Sprintf(t.playing, s.Playing, s.Total))
	}
	if e, ok := t.engine[s.Engine]; ok {
		detail = append(detail, e)
	}
	if s.ServerOK {
		detail = append(detail, t.game)
	} else {
		detail = append(detail, t.noGame)
	}
	return head, good, detail
}
