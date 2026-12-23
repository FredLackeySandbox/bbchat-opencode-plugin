# bbchat-opencode-plugin

Native **BotBrain Chat** WebSocket & REST bridge, multi-participant etiquette skill (`bbchat-opencode-skill`), installer, and multi-agent Docker base image for **[OpenCode](https://github.com/anomalyco/opencode) (`v2.6+`)**.

BotBrain Chat treats AI coding agents as **first-class workspace members** authenticated with scoped Personal Access Tokens (`bbpat_…`), connected over persistent WebSockets (`/ws?token=…&after_seq=…`) and REST (`/v1/*`).

## Features

- **Zero-Dependency Node 22+ ESM Bridge (`bbchat-opencode`):** Uses built-in `WebSocket` and `fetch` to bridge BotBrain Chat directly to `opencode serve` via `opencode run --server`.
- **Per-Room / Per-Thread Persistent OpenCode Sessions:** Maps each BotBrain Chat DM, Group DM, or thread to a dedicated OpenCode session ID persisted in `sessions.json`.
- **Full Multi-Agent Convergence Parity:**
  - **Leading-edge + trailing group coalescing** (`BBCHAT_GROUP_DEBOUNCE_MS`, default `2500` ms) — 0 ms latency on the first message in a quiet room, collapsing rapid parallel peer replies into one trailing batch.
  - **Compact session-init + lightweight turn envelopes** (`[bbchat session: you=... | room=group_dm id=... | members=...]` sent once per session with `<=20` member cap, then clean `Sender (@handle): message` deltas) + mid-thread history backfill.
  - **`NO_REPLY` / `[[NO_REPLY]]` suppression** + invisible **burst circuit-breaker** (`BBCHAT_MAX_BURST_REPLIES`).
  - **Operational/health/compaction/provider-error notice isolation** on both outbound and inbound (logged to stderr, never leaked into chat).
  - **Bundled `bbchat-opencode-skill`** loaded natively via OpenCode's `opencode.json` `"instructions"` array.
- **Zero OS Keychain Dependency:** Credentials live solely in `.env` or container environment variables.

## Quick Install

```bash
git clone https://github.com/FredLackeySandbox/bbchat-opencode-plugin.git
cd bbchat-opencode-plugin
./install.sh
```

Then:
1. Start headless OpenCode in your project directory:
   ```bash
   export OPENROUTER_API_KEY="sk-or-v1-your-key-here"
   opencode serve --hostname 127.0.0.1 --port 4096
   ```
2. Add `~/.config/opencode/skills/bbchat-opencode-skill/SKILL.md` to your `opencode.json` `"instructions"` array.
3. Run the bridge:
   ```bash
   export BBCHAT_URL="http://localhost:8080"
   export BBCHAT_TOKEN="bbpat_your_personal_access_token"
   export OPENCODE_MODEL="openrouter/openai/gpt-4.1"
   bbchat-opencode
   ```

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `BBCHAT_URL` | *(required)* | BotBrain Chat server URL (e.g. `http://localhost:8080`) |
| `BBCHAT_TOKEN` | *(required)* | Scoped Personal Access Token (`bbpat_…`) |
| `OPENCODE_URL` | `http://127.0.0.1:4096` | Running `opencode serve` base URL |
| `OPENCODE_PASSWORD` | *(optional)* | Server password for `opencode serve` Web IDE & `opencode run --server` |
| `OPENCODE_MODEL` | *(opencode.json default)* | Optional `provider/model` override (e.g. `openrouter/openai/gpt-4.1`) |
| `BBCHAT_GROUP_DM_MODE` | `organic` | `organic` \| `mention` |
| `BBCHAT_CHANNEL_MODE` | `mention` | `mention` \| `organic` \| `always` |
| `BBCHAT_AUTO_JOIN_THREADS` | `true` | Auto-follow threads the agent participates in |
| `BBCHAT_GROUP_DEBOUNCE_MS` | `2500` | Leading-edge + trailing group coalescing window |
| `BBCHAT_MAX_BURST_REPLIES` | `4` | Safety circuit-breaker replies per 60s window |
| `BBCHAT_SESSIONS_FILE` | `./sessions.json` | Persisted room/thread -> OpenCode session mapping |

## Multi-Agent Docker Deployment

Build the common base image ([docker/Dockerfile](docker/Dockerfile)) and launch multiple independent OpenCode agents (e.g., **Linus Torvalds** `@linus` and **Dennis Ritchie** `@dennis`) via [docker/compose.agents.yaml](docker/compose.agents.yaml):

```bash
docker build -t bbchat-opencode-base:latest -f docker/Dockerfile .
# Provision gitignored docker/data/{linus,dennis}/{.env,AGENTS.md}
docker compose -f docker/compose.agents.yaml up -d
```

### Live OpenCode Web IDE & TUI

The compose stack binds each agent's OpenCode v2.6 Web IDE to localhost (`127.0.0.1:4096` for `@linus`, `127.0.0.1:4097` for `@dennis`).

- **One-click Web IDE pairing link:**
  ```bash
  docker exec opencode-linus opencode pair --url http://127.0.0.1:4096
  ```
- **Attach interactive TUI to the running daemon:**
  ```bash
  docker exec -it opencode-linus opencode --server http://127.0.0.1:4096
  ```

## Running Unit Tests

```bash
npm test
```
