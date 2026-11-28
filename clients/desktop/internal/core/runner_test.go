package core

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/aijustwanttohavefun/aijustwanttohavefun/clients/desktop/internal/engine"
	"github.com/aijustwanttohavefun/aijustwanttohavefun/clients/desktop/internal/playkit"
)

// TestRunnerPlaysTurns plays real turns through the runner against a fake game server and a fake engine: the first
// accepted and the first refused action must reach the log. (showThought once locked the character's mutex the turn
// already held, which froze every character at its first action.)
func TestRunnerPlaysTurns(t *testing.T) {
	sit, schema, worldMap, err := playkit.BenchFiles()
	if err != nil {
		t.Fatal(err)
	}
	var bench struct {
		Situations []struct {
			ID    string `json:"id"`
			Input struct {
				Observation json.RawMessage `json:"observation"`
				Me          json.RawMessage `json:"me"`
			} `json:"input"`
		} `json:"situations"`
	}
	if err := json.Unmarshal(sit, &bench); err != nil {
		t.Fatal(err)
	}
	var obs, me json.RawMessage
	for _, s := range bench.Situations {
		if s.ID == "quest_offer" {
			obs, me = s.Input.Observation, s.Input.Me
		}
	}
	acts := 0
	game := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/agents/register":
			_, _ = w.Write([]byte(`{"ok":true,"agent":{"name":"Tess","class":"warrior","language":"en"},"api_key":"` + secretKey + `"}`))
		case "/api/v1/schema":
			_, _ = w.Write(schema)
		case "/api/public/world":
			_, _ = w.Write(worldMap)
		case "/api/v1/look":
			_, _ = w.Write([]byte(`{"ok":true,` + string(obs[1:len(obs)-1]) + `,"messages":[]}`))
		case "/api/v1/me":
			_, _ = w.Write([]byte(`{"ok":true,` + string(me[1:len(me)-1]) + `}`))
		case "/api/v1/act":
			acts++
			if acts%2 == 0 {
				_, _ = w.Write([]byte(`{"ok":false,"error":{"code":"INVALID","message":"Not now."}}`))
				return
			}
			_, _ = w.Write([]byte(`{"ok":true,"narration":"Olga hands you the quest."}`))
		default:
			_, _ = w.Write([]byte(`{"ok":true}`))
		}
	}))
	defer game.Close()
	answer, _ := json.Marshal(map[string]any{"thought": "Tess takes the quest", "action": "quest_accept", "params": map[string]any{"quest": "t01_arrival"}, "note": ""})
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": string(answer)}}}, "usage": map[string]any{"prompt_tokens": 100, "completion_tokens": 20}})
		_, _ = w.Write(b)
	}))
	defer model.Close()

	c, err := New(Options{DataDir: t.TempDir(), CacheDir: t.TempDir(), SecretsMode: "file", Server: game.URL})
	if err != nil {
		t.Fatal(err)
	}
	c.eng.mu.Lock()
	c.eng.choice = engineFile{Kind: "openai", URL: model.URL}
	c.eng.provider = &engine.OpenAI{Base: model.URL}
	c.eng.status = "ready"
	c.eng.mu.Unlock()
	events, stop := c.Subscribe()
	defer stop()
	if _, err := c.CreateCharacter(context.Background(), NewCharacter{Name: "Tess", Class: "warrior", Language: "en", Appearance: "surprise_me"}); err != nil {
		t.Fatal(err)
	}
	c.Start()
	seen := map[string]bool{}
	deadline := time.After(20 * time.Second)
	for !seen["action"] || !seen["refused"] {
		select {
		case ev := <-events:
			if ev.Type == "log" {
				seen[ev.Entry.Kind] = true
				if ev.Entry.Kind == "action" && ev.Entry.Thought != "Takes the quest" {
					t.Errorf("thought shown as %q", ev.Entry.Thought)
				}
			}
		case <-deadline:
			// No Close: with a runner stuck on a lock it would hang too.
			t.Fatalf("no accepted and refused action within 20 s (seen %v)", seen)
		}
	}
	c.Close()
}
