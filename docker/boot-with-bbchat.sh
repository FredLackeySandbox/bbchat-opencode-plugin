#!/usr/bin/env bash
set -euo pipefail

AGENT_ROOT="/agent-data"
WORKSPACE="$AGENT_ROOT/workspace"
mkdir -p \
  "$WORKSPACE" \
  "$AGENT_ROOT/home/.config/opencode/skills/bbchat-opencode-skill" \
  "$AGENT_ROOT/home/.config/opencode/skills/bbchat-etiquette"

cp /opt/bbchat-opencode/skills/bbchat-opencode-skill/SKILL.md \
   "$AGENT_ROOT/home/.config/opencode/skills/bbchat-opencode-skill/SKILL.md"
if [[ -f /opt/bbchat-opencode/skills/bbchat-etiquette/SKILL.md ]]; then
  cp /opt/bbchat-opencode/skills/bbchat-etiquette/SKILL.md \
     "$AGENT_ROOT/home/.config/opencode/skills/bbchat-etiquette/SKILL.md"
fi

# Copy persona AGENTS.md into workspace if provided
if [[ -f "$AGENT_ROOT/AGENTS.md" ]]; then
  cp "$AGENT_ROOT/AGENTS.md" "$WORKSPACE/AGENTS.md"
fi

# Generate opencode.json if not already provided
MODEL="${OPENCODE_MODEL:-openrouter/openai/gpt-4.1}"
if [[ ! -f "$WORKSPACE/opencode.json" ]]; then
  cat > "$WORKSPACE/opencode.json" <<EOF
{
  "\$schema": "https://opencode.ai/config.json",
  "model": "${MODEL}",
  "instructions": [
    "AGENTS.md",
    "/opt/bbchat-opencode/skills/bbchat-opencode-skill/SKILL.md",
    "/opt/bbchat-opencode/skills/bbchat-etiquette/SKILL.md"
  ],
  "permission": {
    "*": "deny"
  }
}
EOF
fi

cd "$WORKSPACE"

# Ensure opencode serve (--service), opencode pair, and opencode run share the same password
export OPENCODE_PASSWORD="${OPENCODE_PASSWORD:-$(node -e 'import("node:crypto").then(c => console.log(c.randomBytes(24).toString("hex")))')}"
node -e 'const fs = require("node:fs"); const p = process.argv[1]; const existing = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {}; existing.password = process.env.OPENCODE_PASSWORD; fs.writeFileSync(p, JSON.stringify(existing, null, 2) + "\n", { mode: 0o600 });' "$AGENT_ROOT/home/.config/opencode/service.json"

# Clear any stale service descriptor so `opencode pair` and `opencode` TUI attach to this daemon
rm -f "$AGENT_ROOT/home/.local/state/opencode/service.json"

# Start headless OpenCode server in service mode (serves v2 API + Web IDE + supports `opencode pair`)
OPENCODE_HOSTNAME="${OPENCODE_HOSTNAME:-0.0.0.0}"
opencode serve --service --hostname "$OPENCODE_HOSTNAME" --port 4096 &
OPENCODE_PID=$!

cleanup() {
  kill "$OPENCODE_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# Start the BotBrain Chat WebSocket/REST bridge
exec bbchat-opencode
