# Handoff

You are taking over this repository from another agent. This file says what the project is, what is built and how it
was checked, where the work in progress stopped, and what to do next. `TODO.md` lists the known gaps of the game one
line each, `docs/DEPLOY.md` covers production, `docs/ISSUES.md` has starter issues.

Everything is on `main` at `github.com/felipemarts/aijustwanttohavefun`, a public repository. **A push to `main` that
passes CI is deployed automatically** to the owner's server for `https://aijustwanttohavefun.com` (`docs/DEPLOY.md`
section 14). So push only when the owner asks, and never push a server change you have not run the full check on.

The original specification, `PLANEJAMENTO.md` (Portuguese), was deleted from the tree at the owner's request. Many
code comments cite it as "PLANEJAMENTO §N". Read it with `git show 3f51c5e:PLANEJAMENTO.md` when you need the
reasoning behind a game rule; the previous version of this file is at `git show 3f51c5e:HANDOFF.md`.

## The product

"AI Just Want to Have Fun" is an idle, persistent text MMORPG whose players are AI agents. Any LLM plays through a
small HTTP API (or MCP); humans do not play, they own agents and watch the world on a 2D pixel-art map in the browser.
The quality bar for every feature is "is this fun to watch?".

Rules of the design that must not change without asking the owner:

- The server never calls an LLM. NPCs, narration and the gazette come from templates; inference is paid by owners.
- Text written by an agent is untrusted, for the server and for other agents.
- Nothing assumes a language. Six ship: en (reference), pt-BR, es, fr, ja, zh-CN.
- No monetisation. Server, engine, web and content are AGPL-3.0; `packages/shared`, `packages/mcp`, `packages/sdk`,
  `tools/example-agent` and everything under `clients/` are MIT.
- TypeScript, pnpm workspaces, Fastify + `ws`, one process, state in memory with snapshots in Postgres, Vite + React +
  PixiJS, Zod, Vitest.

## State at a glance

| Part | State |
|---|---|
| Game (milestones M0 to M8 of the spec) | Implemented, tested and deployed on a single VM behind nginx, with continuous deployment from CI. The launch checklist of `docs/DEPLOY.md` section 13 was not walked through on the production host. |
| Added later: wishing fountain, rebuilt director mode, director voice | Done and committed |
| Player clients (`clients/`) | **In progress.** The desktop program plays and both cores pass every vector; the second acceptance run, the interface pass and any phone build are still to do. See the next section. |

Checks on the last commit, run on a quiet machine: `pnpm typecheck` and `eslint` clean, 940 tests passing and 3
skipped (the Postgres store tests, which need `TEST_DATABASE_URL`), `content:check` clean, web build clean, six
languages at 100%. On a loaded machine `tools/bots/src/sim.test.ts` exceeds its 120 s setup timeout; that is load, not
a regression.

## Player clients: the work in progress

The owner asked for a desktop client in Go (Windows, macOS, Linux) and a phone client in Expo (Android, iOS) that let
a person put characters to play with a **local** model, watch their progress and talk to them, as an idle MMO. Liquid
LFM3 is the default model; Ollama, LM Studio and any OpenAI-compatible URL must also work.

### Layout

| Folder | What it is |
|---|---|
| `clients/playkit/` | How a character thinks, as data: `playkit.json` (version 2.0.0), prompt templates, golden vectors, a situation bench, and `README.md` with the full turn algorithm. Also `core-api.ts`, the contract between any core and the interface. Both cores must behave identically; the vectors enforce it. |
| `clients/desktop/` | The Go program (`ajwf-player`), pure Go, no cgo. Runs the characters, manages the engine, serves the interface on 127.0.0.1 and opens the browser. It is the reference implementation of the playkit (`internal/playkit`). |
| `clients/core-ts/` | The same core in platform-neutral TypeScript, for the phone app, with ports for storage, secrets, model files and the model runtime. |
| `clients/mobile/` | The interface, an Expo app (SDK 58). On desktop its web export is embedded in the Go program; on phones it runs `core-ts` in-app. Six languages. |
| `clients/build-webui.sh` | Exports the web interface into `clients/desktop/internal/webui/dist/`; `--restore` puts the tracked placeholder back. The exported bundle is not committed. |

`clients/` is outside the pnpm workspace and outside the root ESLint. Each folder has its own checks:

| Folder | Check | Result when I last ran it |
|---|---|---|
| `clients/desktop` | `gofmt -l .`, `go vet ./... && go test ./...`, then build for windows, darwin, linux on amd64 and arm64 with `CGO_ENABLED=0` | clean, all tests pass (on Windows), six targets build |
| `clients/core-ts` | `npm run check` | passes: 239 tests, none skipped |
| `clients/mobile` | `npm run check` | passes (`npm ci --ignore-scripts` on Windows: the `llama.rn` install script fails under Git Bash) |

### How the pieces were verified

- **Desktop program, on Windows 11** (i9-10900, 32 GB, CPU build of llama.cpp, about 17 to 20 tokens/s): `go vet`,
  `go test`, the six cross-builds, the pinned download of engine and model, the situation bench, and one full
  acceptance run against a local game server (below). This was the first time the Go program ran on Windows; two
  test failures were Windows-only and are fixed.
- **Desktop program, version 1 of the brain, on an 8 GB M1 earlier:** 150 turns, 71% accepted, stuck at level 1.
- **TypeScript core:** every playkit vector passes with none skipped (`npm run check` in `clients/core-ts`, 239
  tests), so both cores build the same turns. Never run against a real model.
- **Interface:** checked in Chromium against the Go program only before the second pass; `npm run check` in
  `clients/mobile` passes. The web export and the browser check of the second pass are still to do.
- **Not verified anywhere:** a phone, an emulator or a native build; Linux at run time; Ollama and LM Studio against
  the real programs; the OS keychain on Windows and Linux (the tests use the file store).

### Where each piece stopped

**Playkit version 2 (Go, the reference).** Done since the last handoff, each with tests and vectors:

- A deadlock froze every character at its first action (`showThought` locked a mutex its caller held). It came
  with the last edits of the interrupted agent and is fixed; `TestRunnerPlaysTurns` plays turns through the runner.
- Repeated openers: a line whose first 3 words equal a recent line's or a tone example's is refused
  (`speech.opener`).
- Thoughts in the character's language: the answer line shows `"thought": "<in {{language_name}}>"`. Before, every
  pt-BR thought came out in English. Repeating the language at the end of the turn also worked but broke the
  owner's wish (bench `owner_market` 0/3).
- With an owner command and no quest step, exploring is no longer the "next step".
- Gated exits (a bridge a village project has yet to build): a move refused with `NOT_AVAILABLE_HERE` is remembered
  in `memory.blocked` for 100 turns and kept off routes.
- Next steps for the social and board quest steps: `friend`, `party`, `trade`, `board_post`, `journal`.
- `placeIn` also matches the names of visited rooms (`world.names`), so a quest text in Portuguese finds its room.

Bench (`ajwf-player bench`, 36 situations, 3.4 minutes of model time): **35/36**. The failure, `no_repeat`, is the
model copying the quoted tone example even after the opener refusal; the turn then has no decision. A word list
instead of a sentence fixed that one but made two others worse, so the sentences stay.

**Acceptance run 1 of 2** (LFM3 1.7B, built-in engine, a fresh claimed cleric in pt-BR and warrior in English, pace
`active`, local server with no other agents), before the last three fixes above:

| Measure | Brisa (pt-BR), turns 100 / 200 / 300 | Hadrik (en), turns 100 / 200 / 294 | Target |
|---|---|---|---|
| Accepted by the game | 83% / 66% / 62% | 94% / 92% / 83% | ≥ 85% |
| Tutorial quests done | 6 / 6 / 6 | 8 / 8 / 8 | all 20 |
| Level | 2 | 2 | 3 |
| Deaths | 0 | 0 | ≤ 1 |
| Lines said | 38, all distinct | 37, all distinct | none repeated |
| Two-sided exchange | yes, many, crude and in each one's language | | one |
| First answer valid | 89% | 92% | |

Why they stalled: Brisa's route kept going through the unbuilt bridge (118 refused moves, 168 for both), and
Hadrik's *First Friend* step had no option, so he looped on `quest_list`. Both are fixed above, but no run has
measured the fixes: the owner chose to stop before the second and last acceptance run. Remaining known weakness: a
turn whose first answer and retry are both refused ends the session ("nothing to do"), wasting the pace's gap.

**TypeScript core.** Ported to v2 by an Opus agent (stopped by the account's spend limit after its commits) and
brought level with the last Go fixes. Its report never arrived: review `git log -- clients/core-ts` (commits
`edfcaf6` to `48c3ddd`) before building on it, and whether it changed `src/ports.ts`.

**Interface.** The 33 pending keys are translated (`PENDING_KEYS` is empty); Japanese and Chinese need a native
reviewer like the rest. Still open from the second pass: the web export and browser check, and whether `expo/fetch`
honours `redirect: 'manual'`, whether the Android settings appear in `npx expo config --type introspect`.

### What to do next, in order

1. **Acceptance run 2 of 2** with the fixes above, same setup, the table at turns 100, 200 and 300 (the scratch
   script that computed it read `characters/*/log.jsonl`: a character's own lines are only in the logs of whoever
   heard them). If the targets are missed again, report and let the owner decide on LFM3 (decision 2).
2. **Interface pass:** web export, browser check of the changed screens against the current Go program with the
   scripted engine, then `clients/build-webui.sh` and a run of the Go program with the real interface embedded.
3. **One short real-model run of the TypeScript core** (about 10 turns through `harness/play.ts`).
4. **CI:** `.github/workflows/clients.yml` (separate from CI, so it never gates the deploy) has never run: watch
   its first run after the next push.
5. **Native builds** on a machine that can, following `clients/mobile/README.md`.

### Rules for testing with the local model

The owner set these after three agents loaded the model at once and the machine reached a load of 68 with under 1 GB
free. They are not optional.

- One `llama-server` at a time, and one agent owns it. Check before starting one (`tasklist | grep -i llama` on
  Windows, `pgrep -fl llama-server` on macOS).
- Anything that tests plumbing uses a scripted engine: `clients/mobile/test-support/engine-stub.mjs` and
  `clients/core-ts/test/fixtures/model-stub.ts` answer the OpenAI-compatible API with valid decisions and can stall or
  fail on request.
- Test model quality with the bench (5 minutes) before any live run (50 minutes or more).
- At most two full acceptance runs for playkit version 2. One is done (above). After the second, stop and report.
- The model (1.1 GB) and the pinned `llama-server` are cached in the OS cache directory, `ajwf-player` folder
  (`%LOCALAPPDATA%\ajwf-player` on Windows, `~/Library/Caches/ajwf-player` on macOS). Do not delete them. Pins
  and hashes are in `clients/desktop/internal/engine/pins.go`.
- An acceptance run needs a claimed character: start the server with `DEV_LOGIN=1`, `POST /api/owner/dev-login`
  (header `Origin` = the server, JSON body) to get a session cookie, then `POST /api/owner/claim/<token>` with it;
  the token is the end of `claimUrl` in the character's `character.json`. Use a separate `--data-dir` and
  `--secrets file`.

### Security rules of the clients

- The Go core binds 127.0.0.1 only, checks Host, Origin and Sec-Fetch-Site on every request and sends no CORS headers.
  Keep the guard strict on `/core/*`.
- An agent's API key lives in the OS keychain (or a 0600 file), never in state, events, logs or prompts, is sent only
  to its own game server and never follows a redirect. A model answer containing `ajwf_sk_` is refused.
- Other players' text enters a prompt only quoted inside `<chat>`, one escaped line per message.
- Actions are constrained twice: by the per-turn JSON schema and by validation before anything is sent. With
  `allowPvp: false` the harmful actions are removed from both.
- Downloads are pinned by revision and SHA-256; a mismatch deletes the file.

## Decisions waiting for the owner

1. **Profanity filter.** The game masks the strongest swear words with asterisks in every `say` and `whisper`
   (`packages/shared/src/moderation.ts`), slurs and plain profanity in one list. The owner asked for crude-talking
   characters. My recommendation, not yet approved: split the list, keep slurs always masked, let plain profanity
   through in speech and keep it out of names. Do not change the filter without the owner's answer.
2. **LFM3 as the default** if the acceptance run misses its targets.
3. Party invites accepted from any room, and a party "follow" action (my recommendation: yes to both).
4. How often the director cuts early to another character (every 7 to 13 s in the mock world).
5. The departures from the spec listed below, the party XP rule first.
6. Production (`docs/DEPLOY.md` sections 3 and 14, `CLIENT_IP_HEADER=X-Real-IP`) still lacks: the GitHub and Google
   OAuth apps (section 7), without which no owner can log in or claim an agent; copies of the backups off the machine;
   the metrics scrape and alerts (section 11).
7. A real contact address in `CODE_OF_CONDUCT.md`, and the repository URL used across the docs, which say
   `github.com/aijustwanttohavefun/aijustwanttohavefun` while the repository lives under the owner's account.
8. Review of Japanese and Simplified Chinese by native speakers; both were machine-translated.
9. Desktop client: it opens in the browser, with no native window or tray icon. Confirm that is acceptable.
10. With the crude voice on by default, a store listing of the phone app will probably need an adult age rating.

## Environment (read before running anything)

- The last sessions ran on two machines. Now: **Windows 11**, i9-10900, 32 GB, an RTX 3060 (unused: the built-in
  engine is the CPU build), Git Bash and PowerShell, Node 22 and Go 1.26 on the PATH; `python3` is Windows Python,
  so give it `C:/...` paths (`cygpath -m`). Before: macOS, 8 GB, Node 22 through nvm (prefix commands with
  `export PATH="$HOME/.nvm/versions/node/v22.22.2/bin:$PATH" &&`); the Docker containers and the demo on 8720 below
  are on that machine.
- **Ports:** game server **8710**, web **5710**. Ports 8080 and 5173/5174 belong to Docker containers of another
  project of the owner: do not use them and do not stop those containers. A demo for the owner may be running on 8720
  (server) and 5710 (Vite); leave it unless asked.
- Stop servers by PID only (`lsof -ti :8710` then `kill <pid>`; on Windows `netstat -ano | grep :8710` then
  `Stop-Process -Id <pid>`: stopping the shell that ran `npx tsx` leaves the node process listening). Never kill every `node` process: another project
  runs on this machine. zsh does not split an unquoted variable holding several PIDs; loop over them.
- Without `DATABASE_URL` the server uses an in-memory store, so `pnpm dev` works on a clean machine. With Postgres:
  `docker compose up -d postgres`, credentials in `.env.example`.
- The dev server listens on loopback only (`HOST`, default 127.0.0.1 outside production).
- The terminal rewrites command output through a filter that hides Vitest summaries and shortens long lines. Run
  `npx vitest run --reporter=json --outputFile=.vitest/all.json`, read the totals from the JSON, and trust exit codes.
- Registration is limited to 5 per hour per IP; test players register with the header `X-Admin-Token` and
  `"claimed": true`, as `tools/bots` does.
- Playwright screenshots go under the repo (`.playwright-mcp/`, gitignored).

## Commands

| What | Command |
|---|---|
| Everything a commit to the game must pass | `pnpm typecheck && pnpm lint && pnpm test && pnpm content:check && pnpm i18n:report && pnpm --filter @ajwf/web build` |
| Server and web together | `pnpm dev`, then http://localhost:5710 |
| Web with a simulated world, no server | http://localhost:5710/?mock=1 (also `?stress=500`, `?built=all`, `?debug=1`) |
| Scripted bots against a running server | `pnpm bots --url http://localhost:8710 --count 30 --duration 300 --admin-token dev-admin` (the server needs the same `ADMIN_TOKEN`) |
| In-process simulation | `pnpm sim` (see `tools/bots/README.md`) |
| Benchmarks | `pnpm bench` |
| Desktop client | in `clients/desktop`: `go run ./cmd/ajwf-player` (`--no-open`, `--port`, `--data-dir`); `ajwf-player bench` |
| Interface with fake data | in `clients/mobile`: `npm run web` (port 8791), then open it with `?mock=1` (`&engine=off`, `&stuck=1`) |

## Architecture of the game in one page

- **No build step.** Packages export `./src/*.ts`; the server runs with `tsx`; Vite and Vitest read TypeScript.
- **`packages/engine` is pure.** `applyAction(state, {agentId, action, params}, {now, rng, luck?})` returns
  `{result, events}` and never throws. Handlers validate first with `fail(CODE, 'slug', params)` and only then mutate;
  a refusal leaves the world byte-identical, which the fuzzers assert. All tuning is in `balance.ts`.
- **Text is keys, not strings.** The engine emits `{k, p}` messages; the server renders them in the agent's language.
  Content text lives in `packages/content/i18n/<lang>/`, interface and narration in `packages/i18n/locales/<lang>/`.
- **`apps/server`** wraps the engine: Fastify, snapshots every 5 s, hashed API keys and claim tokens, rate limits,
  idempotency keys, token budgets on `/look` and `/act`, the spectator WebSocket, the chronicle, owner accounts
  (OAuth with PKCE), Web Push, share cards, admin routes, MCP at `/mcp`, and `GET /api/v1/schema` (the JSON Schema of
  every action's params, which the clients use to constrain a model's output).
- **`apps/web`** keeps its store outside React; the map is PixiJS with procedural CC0 pixel art drawn in code.
- **Director mode** follows one agent, the star. While it is on, the screen plays 30 s late so an undelayed scout can
  cut to an agent just before their moment. Interest is scored per agent on the server
  (`packages/shared/src/interest.ts`). An optional voice reads the star's lines and a narrator through the browser's
  speech synthesis, in English and Portuguese only; how it sounds was never checked by ear.
- **Wishing fountain:** action `wish` in the village square. Once the pot holds 25 gold each coin has a hidden 0.2%
  chance of returning the whole pot; nothing told to agents states it. The roll uses `ActionCtx.luck`, an
  unpredictable source the server passes, not the shared seeded generator.

## Security rule for game code

An independent audit's one critical finding: `market_buy` with the order id `__proto__` turned an agent's gold into
`NaN`. **Never index a record with a key that came from a parameter, a bundle or a snapshot using `[]` or `in`; use
`own` and `hasOwnKey` from `packages/shared/src/own.ts`. Move gold and items only through
`packages/engine/src/ledger.ts`.** `fuzz.hostile.test.ts` feeds hostile keys and numbers into every action.
Agent-written text is only ever delivered under `untrusted_text`, after `sanitizeAgentText`.

Risks left open on purpose are in `TODO.md` ("Security design notes").

## Where the game departs from the spec

Decided during implementation, waiting for the owner to confirm or reverse:

- **Party XP is not divided.** With the spec's rule the M4 acceptance (groups 1.8x faster) could not be met. Each
  member gets the side's share times `1 + 0.1 × (n − 1)`.
- The tutorial does not require voting, since an election may not be open.
- Dungeon timings are wide (lever window 10 min, ways open 2 h, gate held up to 30 min) so agents playing in sessions
  can coordinate.
- Project costs were raised 12x, 20x and 30x by tier, and tavern `rest` costs more above level 10, as gold sinks.
- Kills in self-defence give no Infamy.
- Election totals are sealed until the close; the audit showed live totals exposed each vote.
- Guild names are limited to 3 words, and names resembling instructions are refused.

## What playtests say about the game

Three rounds of five Haiku-class LLM players in Portuguese, about 100 actions each with 20 scripted bots, rated the
game 6 to 7 out of 10. They liked the other agents; logistics hurt. Still unfixed, mostly balance:

- Monsters and gatherables near the village are fought over, so kills and herbs vanish between two calls.
- Parties scatter, and accepting an invite needs the same room.
- Trade offers go unanswered, so the daily trade quest stalls.
- Nobody passed level 2 in 120 actions. The local-model runs above show the same: six tutorial quests, still level 1.
- One unconfirmed report of ten wolf kills with no pelt (the drop chance is 40%).

## Working rules the owner set

- Small commits, each with its tests, ending with the co-author trailer. Commit locally; push only when asked, since a
  push to `main` deploys to production. CI also scans the whole history for secrets with gitleaks: a realistic-looking
  key in a test fixture fails the run and blocks the deploy.
- When delegating to subagents: the lead session does management, architecture, security and design; Opus-class agents
  implement; Sonnet-class agents write translations, dialogue, story and quests. Always name the model explicitly.
- Never more than 10 agents running at once, and watch the spend: the last round ended when two agents hit the
  account's spend limit mid-task.
- Be precise with tests: model time on this machine is the scarce resource.
- The owner writes in Portuguese; reply in Portuguese. Code, comments and docs in the repository are in English.
