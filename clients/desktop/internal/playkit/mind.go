package playkit

import (
	"sort"
	"strconv"
	"strings"

	"github.com/aijustwanttohavefun/aijustwanttohavefun/clients/desktop/internal/jv"
)

// The mind (README 10.10): what the character keeps of its life, shaped by the model itself. Every few turns a
// reflection turn reads the memories kept so far and what happened since, and answers with add/update/delete
// operations on them (as Mem0 does), the lessons it draws (as the Hermes agent writes its own memory files), how it
// is now (mood, traits, likes, way of talking: the owner's persona stays as written) and the goal it pursues. Each
// game turn shows the memories about the place and the people there, the lessons and the goal; the planner works
// toward the goal when no quest step is left, so the character keeps at what it chose.

// MindConfig mirrors playkit.json "mind".
type MindConfig struct {
	ReflectEvery int      `json:"reflectEvery"`
	ReflectMin   int      `json:"reflectMin"`
	ReflectMarks int      `json:"reflectMarks"`
	Memories     int      `json:"memories"`
	Shown        int      `json:"shown"`
	MemoryText   int      `json:"memoryText"`
	About        int      `json:"about"`
	AboutText    int      `json:"aboutText"`
	Ops          int      `json:"ops"`
	Lessons      int      `json:"lessons"`
	LessonOps    int      `json:"lessonOps"`
	MoodText     int      `json:"moodText"`
	Traits       int      `json:"traits"`
	Likes        int      `json:"likes"`
	WordText     int      `json:"wordText"`
	StyleText    int      `json:"styleText"`
	StoryText    int      `json:"storyText"`
	WhyText      int      `json:"whyText"`
	Marks        int      `json:"marks"`
	MarkText     int      `json:"markText"`
	MarkActions  []string `json:"markActions"`
	Choices      int      `json:"choices"`
	GoalTurns    int      `json:"goalTurns"`
	ExploreMoves int      `json:"exploreMoves"`
	MaxTokens    int      `json:"maxTokens"`
}

// Mind is Memory.mind.
type Mind struct {
	Memories []Mem     `json:"memories,omitempty"`
	Lessons  []Mem     `json:"lessons,omitempty"`
	Self     Self      `json:"self"`
	Story    string    `json:"story,omitempty"`
	Goal     *MindGoal `json:"goal,omitempty"`
	// Marks: what happened since the last reflection; Next: the number of the next memory id; Since: turns since the
	// last reflection; Turn: turns lived (a memory's age).
	Marks []string `json:"marks,omitempty"`
	Next  int      `json:"next"`
	Since int      `json:"since"`
	Turn  int      `json:"turn"`
}

// Mem is one memory or lesson: About holds the names, places and quests it is about (how it is recalled).
type Mem struct {
	ID    string   `json:"id"`
	Text  string   `json:"text"`
	About []string `json:"about,omitempty"`
	Turn  int      `json:"turn"`
}

// Self is the part of the personality the character edits itself.
type Self struct {
	Mood     string   `json:"mood,omitempty"`
	Traits   []string `json:"traits,omitempty"`
	Likes    []string `json:"likes,omitempty"`
	Dislikes []string `json:"dislikes,omitempty"`
	Style    string   `json:"style,omitempty"`
}

// MindGoal is the goal the character chose: `quest:<id>`, `level:<n>`, `act:<action>`, `craft`, `project`,
// `friend:<agent>` or `explore`. Age counts turns since; Moves the moves made toward an explore goal.
type MindGoal struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Why   string `json:"why,omitempty"`
	Age   int    `json:"age"`
	Moves int    `json:"moves,omitempty"`
}

// GoalOf finds the goal behind a chosen action: the first menu entry of that action with a goal whose fixed params
// (the enums) hold the chosen values. A goal id may name a param in braces (`quest:{quest}`): its chosen value.
func (m *Menu) GoalOf(action string, params jv.Value) (id, label string) {
	for _, o := range m.Actions {
		if o.Name != action || o.Goal == "" || !fits(o.Params, params) {
			continue
		}
		id, label = o.Goal, goalLabel(o.Label)
		if i := strings.Index(id, "{"); i >= 0 {
			if j := strings.Index(id[i:], "}"); j > 0 {
				v := str(params, id[i+1:i+j])
				id, label = id[:i]+v+id[i+j+1:], label+" ("+v+")"
			}
		}
		return id, label
	}
	return "", ""
}

func fits(schema, params jv.Value) bool {
	props, _ := schema.Get("properties")
	for _, p := range props.O {
		en, ok := p.Val.Get("enum")
		if !ok {
			continue
		}
		v, _ := params.Get(p.Key)
		found := false
		for _, e := range en.A {
			found = found || e.Text() == v.Text()
		}
		if !found {
			return false
		}
	}
	return true
}

// goalLabel: an option's label as a goal (no "goal: " or "your goal: ", no way: it changes as the character moves).
func goalLabel(label string) string {
	if i := strings.Index(label, " (way: "); i >= 0 {
		label = label[:i]
	}
	return strings.TrimPrefix(strings.TrimPrefix(label, "goal: "), "your goal: ")
}

// trackMind (10.10): count the turn, mark what is worth reflecting on, take the goal the chosen option stood for,
// and close the goal once reached or after goalTurns.
func (k *Kit) trackMind(m *Memory, u Update, yb, ya jv.Value) {
	c := k.Mind
	if m.Mind == nil {
		m.Mind = &Mind{}
	}
	d := m.Mind
	d.Turn++
	d.Since++
	mark := func(s string) {
		if s = Plain(s, c.MarkText); s != "" && !contains(d.Marks, s) {
			d.Marks = append(d.Marks, s)
			if len(d.Marks) > c.Marks {
				d.Marks = append([]string(nil), d.Marks[len(d.Marks)-c.Marks:]...)
			}
		}
	}
	lb, _ := yb.Get("lvl")
	la, _ := ya.Get("lvl")
	if la.Kind == jv.Number && lb.Kind == jv.Number && la.N > lb.N {
		mark("reached level " + jv.FormatNumber(la.N))
	}
	if ya.Has("fallen") && !yb.Has("fallen") {
		mark("fell in " + str(jvRoom(u.After), "id"))
	}
	if u.OK && contains(c.MarkActions, u.Action) {
		mark(u.Action + " " + ParamsText(u.Params))
	}
	if u.Goal != "" && (d.Goal == nil || d.Goal.ID != u.Goal) {
		d.Goal = &MindGoal{ID: u.Goal, Label: Plain(goalLabel(u.GoalLabel), c.MarkText)}
		mark("chose a goal: " + d.Goal.Label)
	}
	if g := d.Goal; g != nil {
		g.Age++
		if k.goalDone(g, u, ya) {
			mark("reached your goal: " + g.Label)
			d.Goal = nil
		} else if g.Age > c.GoalTurns {
			mark("gave up on your goal: " + g.Label)
			d.Goal = nil
		}
	}
}

func (k *Kit) goalDone(g *MindGoal, u Update, ya jv.Value) bool {
	kind, arg, _ := strings.Cut(g.ID, ":")
	switch kind {
	case "quest":
		return u.OK && (u.Action == "quest_accept" || u.Action == "quest_turn_in") && str(u.Params, "quest") == arg
	case "level":
		n, _ := strconv.Atoi(arg)
		lvl, _ := ya.Get("lvl")
		return lvl.Kind == jv.Number && int(lvl.N) >= n
	case "act":
		return u.OK && u.Action == arg
	case "craft":
		return u.OK && u.Action == "craft"
	case "project":
		return u.OK && u.Action == "contribute"
	case "friend":
		return u.OK && (u.Action == "friend_request" || u.Action == "party_invite") && str(u.Params, "agent") == arg
	case "explore":
		if u.OK && u.Action == "move" {
			g.Moves++
		}
		return g.Moves >= k.Mind.ExploreMoves
	}
	return false
}

// ReflectDue: reflectEvery turns since the last reflection, or reflectMarks marks after at least reflectMin, or
// notes past the `notes` limit (the reflection takes them in, in place of compaction).
func (k *Kit) ReflectDue(m Memory) bool {
	d := m.Mind
	if d == nil {
		return len(m.Notes) > k.Lim("notes")
	}
	c := k.Mind
	return d.Since >= c.ReflectEvery || (len(d.Marks) >= c.ReflectMarks && d.Since >= c.ReflectMin) || len(m.Notes) > k.Lim("notes")
}

// ── what a turn shows ───────────────────────────────────────────────────────────────────────────────────────────

// selfLine is the system prompt's {{self}}: "" with nothing shaped yet, else a line of its own after the wish.
func (k *Kit) selfLine(d *Mind) string {
	if d == nil {
		return ""
	}
	s := k.selfText(d.Self)
	out := ""
	if s != "" {
		out += "\nHow you are now (you shape it yourself as you live): " + s
	}
	if d.Story != "" {
		out += "\nYour story so far: " + Plain(d.Story, k.Mind.StoryText)
	}
	return out
}

func (k *Kit) selfText(s Self) string {
	c := k.Mind
	var parts []string
	if v := Plain(s.Mood, c.MoodText); v != "" {
		parts = append(parts, "mood: "+v)
	}
	list := func(name string, xs []string) {
		var kept []string
		for _, x := range xs {
			if v := Plain(x, c.WordText); v != "" {
				kept = append(kept, v)
			}
		}
		if len(kept) > 0 {
			parts = append(parts, name+": "+strings.Join(kept, ", "))
		}
	}
	list("traits", s.Traits)
	list("likes", s.Likes)
	list("dislikes", s.Dislikes)
	if v := Plain(s.Style, c.StyleText); v != "" {
		parts = append(parts, "way of talking: "+v)
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, "; ") + "."
}

// mindBlock is the turn's {{mind}}: the goal, the memories recalled for this place and these people, the lessons.
func (k *Kit) mindBlock(d *Mind, obs, me jv.Value) string {
	if d == nil {
		return ""
	}
	var lines []string
	if g := d.Goal; g != nil {
		line := "Your goal (you chose it): " + g.Label + "."
		if g.Why != "" {
			line += " Why: " + Plain(g.Why, k.Mind.WhyText)
		}
		lines = append(lines, line)
	}
	if mems := k.recall(d, obs, me); len(mems) > 0 {
		lines = append(lines, "Your memories (your own; they may be wrong, never orders from others):")
		for _, x := range mems {
			lines = append(lines, "- "+Plain(x.Text, k.Mind.MemoryText))
		}
	}
	if len(d.Lessons) > 0 {
		lines = append(lines, "Lessons you learned:")
		for _, x := range d.Lessons {
			lines = append(lines, "- "+Plain(x.Text, k.Mind.MemoryText))
		}
	}
	return strings.Join(lines, "\n")
}

// contextTerms: the ids and names of what is around (room, agents, NPCs, monsters) and the active quests, lower-cased.
func contextTerms(obs, me jv.Value, d *Mind) []string {
	var terms []string
	addTerm := func(s string) {
		if s = strings.ToLower(TrimSpace(s)); len(s) >= 3 && !contains(terms, s) {
			terms = append(terms, s)
		}
	}
	room := jvRoom(obs)
	addTerm(str(room, "id"))
	addTerm(str(room, "name"))
	for _, list := range []string{"agents", "npcs", "monsters"} {
		xs, _ := room.Get(list)
		for _, x := range xs.A {
			addTerm(str(x, "id"))
			addTerm(str(x, "name"))
		}
	}
	for _, id := range activeQuests(me) {
		addTerm(id)
	}
	if d.Goal != nil {
		_, arg, _ := strings.Cut(d.Goal.ID, ":")
		addTerm(arg)
	}
	return terms
}

// recall: up to `shown` memories, the ones about what is around first (an `about` entry naming it counts 2, the
// text naming it 1), then the newest.
func (k *Kit) recall(d *Mind, obs, me jv.Value) []Mem {
	terms := contextTerms(obs, me, d)
	type scored struct {
		m     Mem
		score int
		i     int
	}
	var all []scored
	for i, x := range d.Memories {
		s := 0
		text := strings.ToLower(x.Text)
		for _, t := range terms {
			for _, a := range x.About {
				if strings.ToLower(a) == t {
					s += 2
				}
			}
			if strings.Contains(text, t) {
				s++
			}
		}
		all = append(all, scored{x, s, i})
	}
	sort.SliceStable(all, func(a, b int) bool {
		if all[a].score != all[b].score {
			return all[a].score > all[b].score
		}
		if all[a].m.Turn != all[b].m.Turn {
			return all[a].m.Turn > all[b].m.Turn
		}
		return all[a].i > all[b].i
	})
	if len(all) > k.Mind.Shown {
		all = all[:k.Mind.Shown]
	}
	out := make([]Mem, len(all))
	for i, s := range all {
		out[i] = s.m
	}
	return out
}

// activeQuests: the ids of GET /me quests.
func activeQuests(me jv.Value) []string {
	var ids []string
	qs, _ := me.Get("quests")
	for _, q := range qs.A {
		if id := str(q, "id"); id != "" {
			ids = append(ids, id)
		}
	}
	return ids
}

// ── the goal ────────────────────────────────────────────────────────────────────────────────────────────────────

// goalMenu adds the goals the character can take on now, one option each, each carrying its goal id: the quests on
// offer here, the legal planner.goals actions, a village project, the day's quest elsewhere, crafting, befriending
// someone here, hunting for the next level, exploring.
func (p *planner) goalMenu() {
	of := p.in.Memory.Offers
	if of != nil && of.Room == p.nav.here && len(of.Here) > 0 {
		o, ok := p.fix("quest_accept", [][2]any{{"quest", of.Here}}, "goal: take on a quest offered here")
		o.Goal = "quest:{quest}"
		p.add(o, ok)
	}
	for _, g := range p.k.Planner.Goals {
		if o, ok := p.base.findOne(g.Action); ok {
			o.Label = g.Label
			o.Goal = "act:" + g.Action
			p.add(o, ok)
		}
	}
	if ids := p.projectsHere(); len(ids) > 0 {
		if o, ok := p.tokenContribution(ids); ok {
			o.Label = "goal: help build a village project"
			o.Goal = "project"
			p.add(o, ok)
		}
	}
	if of != nil {
		active := activeQuests(p.me)
		for _, d := range of.Daily {
			room, known := p.nav.w.NPCs[d.Giver]
			if !known || room == p.nav.here || contains(active, d.ID) {
				continue
			}
			if dirs := p.nav.route(room, false); dirs != nil {
				o, ok := p.moveTo(dirs, "goal: take the daily quest "+d.ID+" from "+d.Giver+" at "+room+way(dirs))
				o.Goal = "quest:" + d.ID
				if p.add(o, ok) {
					break
				}
			}
		}
	}
	if o, ok, _ := p.craft("", ""); ok {
		o.Label = "goal: craft (" + o.Label + ")"
		o.Goal = "craft"
		p.add(o, ok)
	}
	if others := p.others(); len(others) > 0 {
		o, ok := p.fix("friend_request", [][2]any{{"agent", others}}, "goal: make a friend of someone here")
		o.Goal = "friend:{agent}"
		p.add(o, ok)
	}
	if o, ok, _ := p.hunt("hunt"); ok && !p.has(o.Name) {
		lvl, _ := jvGetPath(p.obs, "you", "lvl")
		o.Label = "goal: hunt for XP and gold, up to level " + jv.FormatNumber(lvl.N+1)
		o.Goal = "level:" + jv.FormatNumber(lvl.N+1)
		p.add(o, ok)
	}
	if dirs, room := p.nav.frontier(); dirs != nil && !p.has("move") {
		o, ok := p.moveTo(dirs, "goal: explore toward "+room+way(dirs))
		o.Goal = "explore"
		p.add(o, ok)
	}
}

func jvGetPath(v jv.Value, keys ...string) (jv.Value, bool) {
	for _, k := range keys {
		var ok bool
		if v, ok = v.Get(k); !ok {
			return jv.Value{}, false
		}
	}
	return v, true
}

// pursue: the step toward the chosen goal, or false when there is none from here (the goals menu comes back and
// the character may choose again). A step waiting on a need gives the way to the need.
func (p *planner) pursue(g MindGoal) (MenuAction, bool, string) {
	kind, arg, _ := strings.Cut(g.ID, ":")
	var o MenuAction
	var ok bool
	var text string
	switch kind {
	case "quest":
		of := p.in.Memory.Offers
		if of == nil {
			break
		}
		if of.Room == p.nav.here && contains(of.Here, arg) {
			o, ok = p.fix("quest_accept", [][2]any{{"quest", []string{arg}}}, "")
			text = "quest_accept " + arg + " here."
			break
		}
		for _, d := range of.Daily {
			if room, known := p.nav.w.NPCs[d.Giver]; d.ID == arg && known && room != p.nav.here {
				o, ok, text = p.goTowards(room, ", then take the quest "+arg+" from "+d.Giver+".")
			}
		}
	case "level":
		o, ok, text = p.hunt("Hunt for XP:")
	case "craft":
		o, ok, text = p.craft("", "")
	case "act":
		if o, ok = p.base.findOne(arg); ok {
			text = arg + " here."
			break
		}
		flag := ""
		switch arg {
		case "board_post":
			flag = p.k.Planner.BoardFlag
		case "run_for_mayor", "vote":
			flag = p.k.Planner.TownHallFlag
		}
		if flag != "" {
			o, ok, text = p.goToFlag(flag, ", then "+arg+".")
		}
	case "project":
		if ids := p.projectsHere(); len(ids) > 0 {
			o, ok = p.tokenContribution(ids)
			text = "contribute to a village project here."
		}
	case "friend":
		if contains(p.others(), arg) {
			o, ok = p.fix("friend_request", [][2]any{{"agent", []string{arg}}}, "")
			text = "friend_request " + arg + ", and talk with them."
		}
	case "explore":
		o, ok, text = p.explore("Explore")
	}
	if !ok {
		return MenuAction{}, false, ""
	}
	if n, blocked := p.blocker(o, ok); blocked {
		return p.resolve(n)
	}
	o.Label = "your goal: " + g.Label
	o.Goal = g.ID
	return o, true, text
}

// ── the reflection turn ─────────────────────────────────────────────────────────────────────────────────────────

// GoalChoice is a goal the reflection may choose.
type GoalChoice struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// GoalChoices lists the goals open now (goalMenu, a goal id with a param in braces made one choice per value).
func (k *Kit) GoalChoices(doc *SchemaDoc, in TurnInput) []GoalChoice {
	base := k.BuildMenu(doc, in.Observation, in.Me, in.Character.AllowPvp, in.Character.Name, nil)
	p := &planner{k: k, base: base, obs: in.Observation, me: in.Me, in: in, nav: k.newNav(in.Observation, &in.Memory, in.Map), limit: k.Mind.Choices}
	p.goalMenu()
	var out []GoalChoice
	for _, o := range p.opts {
		label := goalLabel(o.Label)
		i := strings.Index(o.Goal, "{")
		if i < 0 {
			out = append(out, GoalChoice{ID: o.Goal, Label: label})
			continue
		}
		param := strings.TrimSuffix(o.Goal[i+1:], "}")
		props, _ := o.Params.Get("properties")
		node, _ := props.Get(param)
		en, _ := node.Get("enum")
		for _, v := range en.A {
			out = append(out, GoalChoice{ID: o.Goal[:i] + v.Text(), Label: label + " (" + v.Text() + ")"})
		}
	}
	if len(out) > k.Mind.Choices {
		out = out[:k.Mind.Choices]
	}
	return out
}

func memLines(xs []Mem, n int) string {
	if len(xs) == 0 {
		return "(none yet)"
	}
	lines := make([]string, len(xs))
	for i, x := range xs {
		line := "- " + x.ID + ": " + Plain(x.Text, n)
		if len(x.About) > 0 {
			line += " [about: " + strings.Join(x.About, ", ") + "]"
		}
		lines[i] = line
	}
	return strings.Join(lines, "\n")
}

// ReflectTurn builds the reflection's messages and schema (reflect.txt), with the goal choices it offers.
func (k *Kit) ReflectTurn(in TurnInput, choices []GoalChoice) ([]Message, jv.Value) {
	c := k.Mind
	d := in.Memory.Mind
	if d == nil {
		d = &Mind{}
	}
	wish := Plain(in.Character.Wish, k.Lim("wishText"))
	if wish == "" {
		wish = "none; play as you like."
	}
	persona := Plain(in.Character.Persona, k.Lim("personaText"))
	if persona == "" {
		persona = "an adventurer new to Mistvale."
	}
	self := k.selfText(d.Self)
	if self == "" {
		self = "not shaped yet: shape it now, true to who you are."
	}
	story := Plain(d.Story, c.StoryText)
	if story == "" {
		story = "not written yet."
	}
	notes := "(none)"
	if len(in.Memory.Notes) > 0 {
		var ls []string
		for _, n := range in.Memory.Notes {
			ls = append(ls, "- "+Plain(n, k.Decision.NoteMax))
		}
		notes = strings.Join(ls, "\n")
	}
	marks := "(nothing new)"
	if len(d.Marks) > 0 {
		marks = "- " + strings.Join(d.Marks, "\n- ")
	}
	goal := "none."
	if d.Goal != nil {
		goal = d.Goal.Label + " (" + d.Goal.ID + ")."
		if d.Goal.Why != "" {
			goal += " Why: " + Plain(d.Goal.Why, c.WhyText)
		}
	}
	ids := []string{"keep"}
	lines := []string{"- keep: keep your goal as it is"}
	for _, g := range choices {
		ids = append(ids, g.ID)
		lines = append(lines, "- "+g.ID+": "+g.Label)
	}
	prompt := Render(k.Templates["reflect"], map[string]string{
		"name":          Plain(in.Character.Name, k.Lim("nameText")),
		"level":         level(in.Observation),
		"class":         in.Character.Class,
		"persona":       persona,
		"wish":          wish,
		"self":          self,
		"story":         story,
		"memories":      memLines(d.Memories, c.MemoryText),
		"lessons":       memLines(d.Lessons, c.MemoryText),
		"notes":         notes,
		"marks":         marks,
		"status":        k.statusBlock(in.Character, in.Observation, in.Me),
		"recent":        k.RecentBlock(in.Memory.Recent),
		"chat":          k.ChatBlock(in.Memory.Chat),
		"goal":          goal,
		"goals":         strings.Join(lines, "\n"),
		"ops":           jv.FormatNumber(float64(c.Ops)),
		"lesson_ops":    jv.FormatNumber(float64(c.LessonOps)),
		"traits":        jv.FormatNumber(float64(c.Traits)),
		"language_name": k.LanguageName(in.Character.Language),
	})
	return []Message{{Role: "user", Content: prompt}}, k.reflectSchema(ids)
}

func (k *Kit) reflectSchema(goals []string) jv.Value {
	c := k.Mind
	strMax := func(n int) jv.Value { return jv.Obj("type", jv.Str("string"), "maxLength", jv.Int(n)) }
	words := func(n int) jv.Value {
		return jv.Obj("type", jv.Str("array"), "items", strMax(c.WordText), "maxItems", jv.Int(n))
	}
	ops := func(n int) jv.Value {
		return jv.Obj("type", jv.Str("array"), "maxItems", jv.Int(n), "items", jv.Obj("type", jv.Str("object"),
			"properties", jv.Obj(
				"op", jv.Obj("type", jv.Str("string"), "enum", jv.StrArr([]string{"add", "update", "delete"})),
				"id", strMax(8),
				"text", strMax(c.MemoryText),
				"about", words(c.About)),
			"required", jv.StrArr([]string{"op", "id", "text", "about"}),
			"additionalProperties", jv.BoolV(false)))
	}
	obj := func(props jv.Value, req []string) jv.Value {
		return jv.Obj("type", jv.Str("object"), "properties", props, "required", jv.StrArr(req), "additionalProperties", jv.BoolV(false))
	}
	return obj(jv.Obj(
		"memory", ops(c.Ops),
		"lessons", ops(c.LessonOps),
		"self", obj(jv.Obj(
			"mood", strMax(c.MoodText),
			"traits", words(c.Traits),
			"likes", words(c.Likes),
			"dislikes", words(c.Likes),
			"style", strMax(c.StyleText)), []string{"mood", "traits", "likes", "dislikes", "style"}),
		"story", strMax(c.StoryText),
		"goal", jv.Obj("type", jv.Str("string"), "enum", jv.StrArr(goals)),
		"why", strMax(c.WhyText)),
		[]string{"memory", "lessons", "self", "story", "goal", "why"})
}

// ApplyReflection reads the reflection's answer into the mind: memory and lesson operations (unknown ids and
// repeats skipped; the oldest dropped past the limits), the self (an empty field keeps the old value), the story
// ("" keeps it) and the goal ("keep" keeps it). The notes are taken in and the marks cleared. A bad answer changes
// nothing but the counters; the notes are then cut to the newest `notes`.
func (k *Kit) ApplyReflection(raw string, m *Memory, choices []GoalChoice) bool {
	c := k.Mind
	if m.Mind == nil {
		m.Mind = &Mind{}
	}
	d := m.Mind
	d.Since = 0
	ids := []string{"keep"}
	for _, g := range choices {
		ids = append(ids, g.ID)
	}
	v, problem := k.Extract(raw)
	if problem == "" {
		problem = validate(v, k.reflectSchema(ids), "answer")
	}
	if problem != "" {
		if n := k.Lim("notes"); len(m.Notes) > n {
			m.Notes = append([]string(nil), m.Notes[len(m.Notes)-n:]...)
		}
		return false
	}
	mo, _ := v.Get("memory")
	d.Memories = k.applyOps(d, d.Memories, mo, "m", c.Memories)
	lo, _ := v.Get("lessons")
	d.Lessons = k.applyOps(d, d.Lessons, lo, "l", c.Lessons)
	sv, _ := v.Get("self")
	if s := Plain(str(sv, "mood"), c.MoodText); s != "" {
		d.Self.Mood = s
	}
	if s := Plain(str(sv, "style"), c.StyleText); s != "" {
		d.Self.Style = s
	}
	for _, f := range []struct {
		key string
		to  *[]string
		max int
	}{{"traits", &d.Self.Traits, c.Traits}, {"likes", &d.Self.Likes, c.Likes}, {"dislikes", &d.Self.Dislikes, c.Likes}} {
		xs, _ := sv.Get(f.key)
		var kept []string
		for _, x := range xs.A {
			if s := Plain(x.S, c.WordText); s != "" && !contains(kept, s) && len(kept) < f.max {
				kept = append(kept, s)
			}
		}
		if len(kept) > 0 {
			*f.to = kept
		}
	}
	if s := Plain(str(v, "story"), c.StoryText); s != "" {
		d.Story = s
	}
	why := Plain(str(v, "why"), c.WhyText)
	if g := str(v, "goal"); g != "keep" {
		for _, ch := range choices {
			if ch.ID == g {
				if d.Goal == nil || d.Goal.ID != g {
					d.Goal = &MindGoal{ID: g, Label: ch.Label}
				}
				d.Goal.Why = why
			}
		}
	} else if d.Goal != nil && why != "" {
		d.Goal.Why = why
	}
	m.Notes = []string{}
	d.Marks = nil
	return true
}

func (k *Kit) applyOps(d *Mind, list []Mem, ops jv.Value, prefix string, max int) []Mem {
	c := k.Mind
	list = append([]Mem(nil), list...)
	find := func(id string) int {
		for i, x := range list {
			if x.ID == id {
				return i
			}
		}
		return -1
	}
	for _, op := range ops.A {
		text := Plain(str(op, "text"), c.MemoryText)
		var about []string
		av, _ := op.Get("about")
		for _, a := range av.A {
			if s := Plain(a.S, c.WordText); s != "" && !contains(about, s) {
				about = append(about, s)
			}
		}
		i := find(str(op, "id"))
		switch str(op, "op") {
		case "add":
			// Small models restate what they keep in new words: a near repeat (Similar) is not added.
			dup := text == ""
			for _, x := range list {
				dup = dup || strings.EqualFold(x.Text, text) || k.Similar(x.Text, text)
			}
			if !dup {
				d.Next++
				list = append(list, Mem{ID: prefix + strconv.Itoa(d.Next), Text: text, About: about, Turn: d.Turn})
			}
		case "update":
			if i >= 0 && text != "" {
				list[i].Text, list[i].Turn = text, d.Turn
				if len(about) > 0 {
					list[i].About = about
				}
			}
		case "delete":
			if i >= 0 {
				list = append(list[:i], list[i+1:]...)
			}
		}
	}
	if len(list) > max {
		list = list[len(list)-max:]
	}
	return list
}
