package window

import (
	"reflect"
	"testing"
	"time"
)

func TestLines(t *testing.T) {
	started := time.Date(2026, 11, 30, 20, 18, 0, 0, time.Local)
	now := started.Add(2*time.Hour + 5*time.Minute)
	head, good, detail := textsFor("pt-BR").lines(Status{Playing: 3, Total: 4, Engine: "ready", ServerOK: true}, started, now)
	if head != pt.onPlaying || !good {
		t.Errorf("head %q good %v", head, good)
	}
	want := []string{"Ligado desde 20:18 (há 2 h 05 min)", "Personagens jogando: 3 de 4", "IA: pronta", "Jogo: conectado"}
	if !reflect.DeepEqual(detail, want) {
		t.Errorf("detail %q", detail)
	}
	head, good, detail = textsFor("en").lines(Status{Engine: "unreachable"}, started, started.Add(26*time.Hour))
	if head != en.onEmpty || good {
		t.Errorf("head %q good %v", head, good)
	}
	want = []string{"On since 30/11 20:18 (1 day 2 h ago)", "AI: not answering (is LM Studio or Ollama open?)", "Game: no connection (check the internet)"}
	if !reflect.DeepEqual(detail, want) {
		t.Errorf("detail %q", detail)
	}
	if head, good, _ := textsFor("").lines(Status{Total: 2}, started, now); head != en.onIdle || good {
		t.Errorf("idle head %q good %v", head, good)
	}
	if s := span(4*time.Minute, "min", "h", "day", "days"); s != "4 min" {
		t.Errorf("span %q", s)
	}
}
