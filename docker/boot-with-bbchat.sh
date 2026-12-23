#!/usr/bin/env bash
set -euo pipefail

AGENT_ROOT="/agent-data"
WORKSPACE="$AGENT_ROOT/workspace"
mkdir -p "$WORKSPACE" "$AGENT_ROOT/home/.config/opencode"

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
    "/opt/bbchat-opencode/skills/bbchat-opencode-skill/SKILL.md"
  ],
  "permission": {
    "*": "deny"
  }
}
EOF
fi

cd "$WORKSPACE"

# Ensure opencode serve and opencode run share a known Basic-Auth password
export OPENCODE_PASSWORD="${OPENCODE_PASSWORD:-$(node -e 'import("node:crypto").then(c => console.log(c.randomBytes(24).toString("hex")))')}"

# Start headless OpenCode server in background (serves v2 API + Web IDE)
OPENCODE_HOSTNAME="${OPENCODE_HOSTNAME:-0.0.0.0}"
opencode serve --hostname "$OPENCODE_HOSTNAME" --port 4096 &
OPENCODE_PID=$!

cleanup() {
  kill "$OPENCODE_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# Start the BotBrain Chat WebSocket/REST bridge
exec bbchat-opencode
