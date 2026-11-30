package playkit

import (
	"math"

	"github.com/aijustwanttohavefun/aijustwanttohavefun/clients/desktop/internal/jv"
)

// Needs and goals (README 10.9). The game names what a refused action lacks (`error.need`); the character keeps it
// as a pending need, the action stays off the menu until the need is met, and a few generic ways meet any need (go
// somewhere, hunt, fetch an item, wait). With no quest step, the menu holds goals the character could make its own;
// what the game refuses on the way to one becomes a need in turn.

// Pending is a need the game named when it refused an action. N is absolute (gold or MP to hold, items to carry, the
// level, the party size) or, for a wait, the turns to wait. Param and Value: the refused action's main param
// (planner.needParams) and the value it had, so only that target waits ("" when the action has none).
type Pending struct {
	Kind   string  `json:"kind"`
	Key    string  `json:"key,omitempty"`
	N      float64 `json:"n,omitempty"`
	Action string  `json:"action"`
	Param  string  `json:"param,omitempty"`
	Value  string  `json:"value,omitempty"`
	Age    int     `json:"age"`
}

// Offers are the quests on offer where the character last listed them (quest_list data): Here, the room's; Daily,
// the day's quests not done yet, with their givers.
type Offers struct {
	Room  string   `json:"room"`
	Here  []string `json:"here,omitempty"`
	Daily []Daily  `json:"daily,omitempty"`
}

// Daily is one of the day's quests and who gives it.
type Daily struct {
	ID    string `json:"id"`
	Giver string `json:"giver"`
}

// Goal is an action the planner offers as a goal when it is legal here (playkit.json planner.goals).
type Goal struct {
	Action string `json:"action"`
	Label  string `json:"label"`
}

// needKey is the field of a `need` that names what is lacking, per kind.
var needKey = map[string]string{"item": "item", "flag": "flag", "room": "room", "station": "station", "monster": "monster", "resource": "item", "quest_done": "quest", "quest_active": "quest"}

// pendingOf turns one entry of a refusal's `need` into a pending need (false for a kind the playkit does not know).
func (k *Kit) pendingOf(need jv.Value, u Update) (Pending, bool) {
	kind := str(need, "kind")
	n := Pending{Kind: kind, Action: u.Action}
	if param := k.Planner.NeedParams[u.Action]; param != "" {
		n.Param, n.Value = param, str(u.Params, param)
	}
	you, _ := u.After.Get("you")
	more, _ := need.Get("more")
	switch kind {
	case "gold":
		g, _ := you.Get("gold")
		n.N = g.N + more.N
	case "mp":
		n.N = pair(you, "mp")[0] + more.N
	case "item":
		n.Key = str(need, "item")
		inv, _ := u.Me.Get("inventory")
		have, _ := inv.Get(n.Key)
		n.N = have.N + more.N
	case "level":
		l, _ := need.Get("level")
		n.N = l.N
	case "party":
		s, _ := need.Get("size")
		n.N = s.N
	case "wait":
		s, _ := need.Get("seconds")
		n.N = math.Max(1, math.Ceil(s.N/float64(k.Planner.WaitTurnSeconds)))
	case "flag", "room", "station", "monster", "resource", "quest_done", "quest_active":
		n.Key = str(need, needKey[kind])
	case "out_of_combat", "space":
	default:
		return Pending{}, false
	}
	return n, true
}

// life is how many turns a pending need is kept: a wait its own turns, gold and levels (long aims) goalTurns, the
// rest needTurns.
func (k *Kit) life(n Pending) int {
	switch n.Kind {
	case "wait":
		return int(n.N)
	case "gold", "level":
		return k.Planner.GoalTurns
	}
	return k.Planner.NeedTurns
}

// trackNeeds keeps the pending needs (README 10.9): each ages a turn and is dropped past its life or when its action
// succeeds (on the same target); a refusal adds its needs, replacing one of the same kind, key and action; over
// planner.needsMax the oldest short need is dropped. It also keeps the quests on offer from quest_list.
func (k *Kit) trackNeeds(m *Memory, u Update) {
	var kept []Pending
	for _, n := range m.Needs {
		n.Age++
		done := u.OK && u.Action == n.Action && (n.Param == "" || str(u.Params, n.Param) == n.Value)
		if n.Age <= k.life(n) && !done {
			kept = append(kept, n)
		}
	}
	if !u.OK {
		for _, x := range u.Need.A {
			n, ok := k.pendingOf(x, u)
			if !ok {
				continue
			}
			var rest []Pending
			for _, o := range kept {
				if !(o.Kind == n.Kind && o.Key == n.Key && o.Action == n.Action) {
					rest = append(rest, o)
				}
			}
			kept = append(rest, n)
		}
	}
	// Over needsMax, the oldest short need goes first: gold and levels are long aims.
	for len(kept) > k.Planner.NeedsMax {
		drop := 0
		for i, n := range kept {
			if k.life(n) < k.Planner.GoalTurns {
				drop = i
				break
			}
		}
		kept = append(kept[:drop:drop], kept[drop+1:]...)
	}
	m.Needs = kept
	if !u.OK {
		return
	}
	switch u.Action {
	case "quest_list":
		qs, _ := u.Data.Get("quests")
		of := &Offers{Room: str(jvRoom(u.After), "id")}
		here, _ := qs.Get("here")
		of.Here = strList(here)
		daily, _ := qs.Get("daily")
		for _, d := range daily.A {
			if done, _ := d.Get("done"); !(done.Kind == jv.Bool && done.B) {
				of.Daily = append(of.Daily, Daily{ID: str(d, "id"), Giver: str(d, "giver")})
			}
		}
		m.Offers = of
	case "quest_accept":
		if m.Offers != nil {
			id := str(u.Params, "quest")
			var here []string
			for _, q := range m.Offers.Here {
				if q != id {
					here = append(here, q)
				}
			}
			var daily []Daily
			for _, d := range m.Offers.Daily {
				if d.ID != id {
					daily = append(daily, d)
				}
			}
			m.Offers.Here, m.Offers.Daily = here, daily
		}
	}
}

// pair reads a [current, max] pair of `you` ([0, 0] when absent).
func pair(you jv.Value, key string) [2]float64 {
	g, _ := you.Get(key)
	if g.Kind != jv.Array || len(g.A) != 2 {
		return [2]float64{}
	}
	return [2]float64{g.A[0].N, g.A[1].N}
}

// met: what the pending need asks for is there now. A wait, a party and a quest to finish are never met: they last
// their life or until the action succeeds.
func (p *planner) met(n Pending) bool {
	you, _ := p.obs.Get("you")
	room := jvRoom(p.obs)
	switch n.Kind {
	case "gold":
		g, _ := you.Get("gold")
		return g.N >= n.N
	case "mp":
		return pair(you, "mp")[0] >= n.N
	case "item":
		inv, _ := p.me.Get("inventory")
		q, _ := inv.Get(n.Key)
		return q.N >= n.N
	case "level":
		l, _ := you.Get("lvl")
		return l.N >= n.N
	case "flag":
		return p.roomHas(n.Key)
	case "room":
		return p.nav.here == n.Key
	case "station":
		st, _ := room.Get("stations")
		return contains(strList(st), n.Key)
	case "monster":
		return inRoom(p.obs, "monsters", n.Key)
	case "resource":
		r, _ := room.Get("resources")
		q, _ := r.Get(n.Key)
		return q.N > 0
	case "quest_active":
		qs, _ := p.me.Get("quests")
		for _, q := range qs.A {
			if str(q, "id") == n.Key {
				return true
			}
		}
	case "out_of_combat":
		return str(you, "in_combat") == ""
	case "space":
		b := pair(you, "bag")
		return b[1] > 0 && b[0] < b[1]
	}
	return false
}

// waiting: an action the game refused for a need that is not met yet, for every target (no main param).
func (p *planner) waiting(action string) bool {
	for _, n := range p.in.Memory.Needs {
		if n.Action == action && n.Value == "" && !p.met(n) {
			return true
		}
	}
	return false
}

// unblocked drops from an option what waits on an unmet need: the refused target from its main param's enum, or the
// whole option when the action has no main param, the param has no enum, or nothing is left.
func (p *planner) unblocked(o MenuAction, ok bool) (MenuAction, bool) {
	if !ok {
		return o, false
	}
	for _, n := range p.in.Memory.Needs {
		if n.Action != o.Name || p.met(n) {
			continue
		}
		if n.Value == "" {
			return MenuAction{}, false
		}
		props, _ := o.Params.Get("properties")
		node, has := props.Get(n.Param)
		en, hasEnum := node.Get("enum")
		if !has || !hasEnum {
			return MenuAction{}, false
		}
		var vals []jv.Value
		for _, e := range en.A {
			if e.Text() != n.Value {
				vals = append(vals, e)
			}
		}
		if len(vals) == 0 {
			return MenuAction{}, false
		}
		if len(vals) < len(en.A) {
			o.Params = o.Params.Clone()
			props, _ = o.Params.Get("properties")
			node, _ = props.Get(n.Param)
			node.Set("enum", jv.Arr(vals...))
			props.Set(n.Param, node)
			o.Params.Set("properties", props)
			o.Signatures = []string{Signature(o.Name, o.Params)}
		}
	}
	return o, true
}

// blocker is the unmet need that keeps a step's option off the menu, if any.
func (p *planner) blocker(o MenuAction, ok bool) (Pending, bool) {
	if !ok {
		return Pending{}, false
	}
	if _, still := p.unblocked(o, ok); still {
		return Pending{}, false
	}
	for i := len(p.in.Memory.Needs) - 1; i >= 0; i-- {
		if n := p.in.Memory.Needs[i]; n.Action == o.Name && !p.met(n) {
			return n, true
		}
	}
	return Pending{}, false
}

// resolve is the step toward a pending need: once it is met, the refused action again (on the same target); else
// the generic way to meet it. No text when there is nothing to do about it here.
func (p *planner) resolve(n Pending) (MenuAction, bool, string) {
	why := " (" + n.Action + " needs it)."
	if n.Kind != "wait" && p.met(n) {
		var set [][2]any
		if n.Value != "" {
			set = [][2]any{{n.Param, []string{n.Value}}}
		}
		o, ok := p.fix(n.Action, set, "next step: "+n.Action+" now, you have what it needed")
		if !ok {
			return MenuAction{}, false, ""
		}
		return o, ok, n.Action + " again: you have what it needed now."
	}
	you, _ := p.obs.Get("you")
	switch n.Kind {
	case "gold":
		g, _ := you.Get("gold")
		return p.hunt("earn " + jv.FormatNumber(n.N-g.N) + " more gold" + why)
	case "level":
		return p.hunt("reach level " + jv.FormatNumber(n.N) + why)
	case "mp":
		return p.stay("your MP", why)
	case "item":
		return p.obtain(n.Key, why)
	case "flag":
		return p.goToFlag(n.Key, why)
	case "station":
		if room := p.nearest(func(r MapRoom) bool { return contains(r.Stations, n.Key) }); room != "" {
			return p.goTowards(room, ", a "+n.Key+" station"+why)
		}
	case "room":
		return p.goTowards(n.Key, why)
	case "monster":
		if room, ok := p.nav.w.Monsters[n.Key]; ok && room != p.nav.here {
			if o, ok, text := p.goTowards(room, ", where "+n.Key+" lives"+why); ok {
				return o, ok, text
			}
		}
		return p.explore("find " + n.Key + why)
	case "resource":
		return p.obtain(n.Key, why)
	case "wait":
		what := n.Value
		if what == "" {
			what = n.Action
		}
		return p.stay(what, " ("+n.Action+" again once it is back).")
	case "party":
		if others := p.others(); len(others) > 0 {
			if o, ok := p.fix("party_invite", [][2]any{{"agent", others}}, "next step: invite someone here to your party"); ok {
				return o, ok, "party_invite someone here" + why
			}
		}
		return p.meet("party_invite someone", why)
	case "quest_active":
		if o, ok := p.fix("quest_accept", [][2]any{{"quest", []string{n.Key}}}, "next step: accept "+n.Key); ok {
			return o, ok, "quest_accept " + n.Key + why
		}
	case "space":
		if shops, _ := Source("shops", p.obs, p.me); len(shops) > 0 {
			if o, ok := p.fix("shop_sell", [][2]any{{"npc", shops}}, "next step: sell something to free a bag slot"); ok {
				return o, ok, "shop_sell something to free a bag slot" + why
			}
		}
		return MenuAction{}, false, "free a bag slot: sell, use or drop something" + why
	}
	return MenuAction{}, false, ""
}

// topNeed is the newest pending need the planner can do something about.
func (p *planner) topNeed() (MenuAction, bool, string) {
	for i := len(p.in.Memory.Needs) - 1; i >= 0; i-- {
		if o, ok, text := p.resolve(p.in.Memory.Needs[i]); text != "" {
			return o, ok, text
		}
	}
	return MenuAction{}, false, ""
}

// hunt: fight a fair monster here, else go to the nearest room with monsters of the level, else explore.
func (p *planner) hunt(text string) (MenuAction, bool, string) {
	if fair, _ := Source("fair_monsters", p.obs, p.me); len(fair) > 0 {
		if o, ok := p.fix("attack", [][2]any{{"target", fair}}, "next step: fight here (XP and gold)"); ok {
			return o, ok, text + " Fight here."
		}
	}
	if room := p.nearestHunt(); room != "" && room != p.nav.here {
		if o, ok, way := p.goTowards(room, ", where monsters of your level are"); ok {
			return o, ok, text + " " + way + "."
		}
	}
	return p.explore(text)
}

// obtain: get an item. GET /me craft.sources says where (buy, gather, loot), the nearest first; else gather it here;
// else explore.
func (p *planner) obtain(item, why string) (MenuAction, bool, string) {
	cr, _ := p.me.Get("craft")
	sources, _ := cr.Get("sources")
	ways, _ := sources.Get(item)
	for _, w := range ways.A {
		room, how := str(w, "room"), str(w, "how")
		if room != p.nav.here {
			if o, ok, text := p.goTowards(room, ", then "+how+" "+item+why); ok {
				return o, ok, text
			}
			continue
		}
		switch how {
		case "buy":
			if o, ok := p.fix("shop_buy", [][2]any{{"npc", []string{str(w, "npc")}}, {"item", []string{item}}}, "next step: buy "+item); ok {
				return o, ok, "shop_buy " + item + why
			}
		case "gather":
			if o, ok := p.fix("gather", [][2]any{{"resource", []string{item}}}, "next step: gather "+item); ok {
				return o, ok, "gather " + item + why
			}
		case "drop":
			if o, ok := p.fix("attack", [][2]any{{"target", []string{str(w, "monster")}}}, "next step: fight "+str(w, "monster")+" (it drops "+item+")"); ok {
				return o, ok, "attack " + str(w, "monster") + " for its " + item + why
			}
		}
		return p.stay(item, why)
	}
	if o, ok := p.fix("gather", [][2]any{{"resource", []string{item}}}, "next step: gather "+item); ok {
		return o, ok, "gather " + item + why
	}
	return p.explore("find " + item + why)
}

// goToFlag: go to the nearest room with a public flag (or say it is here).
func (p *planner) goToFlag(flag, why string) (MenuAction, bool, string) {
	room := p.nearestFlag(flag)
	if room == "" || room == p.nav.here {
		return MenuAction{}, false, ""
	}
	return p.goTowards(room, why)
}

// explore: the way to the nearest room never visited; lost when there is none.
func (p *planner) explore(why string) (MenuAction, bool, string) {
	dirs, room := p.nav.frontier()
	if dirs == nil {
		p.lost = true
		return MenuAction{}, false, why + "; nowhere new to explore nearby"
	}
	o, ok := p.moveTo(dirs, "next step")
	return o, ok, why + ": explore toward " + room + way(dirs)
}

// goals fills the menu when no quest has a step to do (README 10.9): the quests on offer here, the day's quests
// elsewhere, the legal planner.goals actions, a village project, crafting, hunting and exploring, one option each.
// The model picks as its persona would. Returns the next-step text.
func (p *planner) goals() string {
	of := p.in.Memory.Offers
	if of != nil && of.Room == p.nav.here && len(of.Here) > 0 {
		p.add(p.fix("quest_accept", [][2]any{{"quest", of.Here}}, "goal: take on a quest offered here"))
	}
	for _, g := range p.k.Planner.Goals {
		if o, ok := p.base.findOne(g.Action); ok {
			o.Label = g.Label
			p.add(o, ok)
		}
	}
	if ids := p.projectsHere(); len(ids) > 0 {
		if o, ok := p.tokenContribution(ids); ok {
			o.Label = "goal: help build a village project"
			p.add(o, ok)
		}
	}
	if of != nil {
		for _, d := range of.Daily {
			room, known := p.nav.w.NPCs[d.Giver]
			if !known || room == p.nav.here {
				continue
			}
			if dirs := p.nav.route(room, false); dirs != nil {
				p.add(p.moveTo(dirs, "goal: take the daily quest "+d.ID+" from "+d.Giver+" at "+room+way(dirs)))
				break
			}
		}
	}
	if o, ok, _ := p.craft("", ""); ok {
		o.Label = "goal: craft (" + o.Label + ")"
		p.add(o, ok)
	}
	if o, ok, _ := p.hunt("hunt"); ok && !p.has(o.Name) {
		o.Label = "goal: hunt for XP and gold"
		p.add(o, ok)
	}
	if dirs, room := p.nav.frontier(); dirs != nil && !p.has("move") {
		p.add(p.moveTo(dirs, "goal: explore toward "+room+way(dirs)))
	}
	if len(p.opts) == 0 {
		p.lost = true
		return "no quest step and nothing new nearby"
	}
	p.lost = false
	return "no quest to follow: choose a goal of your own, as your persona would, and keep at it."
}
