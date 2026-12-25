#!/usr/bin/env bash
set -euo pipefail

# Installs bbchat-opencode CLI/daemon and bundled OpenCode etiquette skill.
# Usage: ./install.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${HOME}/.local/bin"
SKILL_DIR="${HOME}/.config/opencode/skills/bbchat-opencode-skill"
ETIQUETTE_DIR="${HOME}/.config/opencode/skills/bbchat-etiquette"

mkdir -p "$BIN_DIR" "$SKILL_DIR" "$ETIQUETTE_DIR"

chmod +x "$SCRIPT_DIR/bin/bbchat-opencode.mjs"
ln -sf "$SCRIPT_DIR/bin/bbchat-opencode.mjs" "$BIN_DIR/bbchat-opencode"
cp "$SCRIPT_DIR/skills/bbchat-opencode-skill/SKILL.md" "$SKILL_DIR/SKILL.md"
cp "$SCRIPT_DIR/skills/bbchat-etiquette/SKILL.md" "$ETIQUETTE_DIR/SKILL.md"

echo "Installed:"
echo "  - Binary: $BIN_DIR/bbchat-opencode"
echo "  - Skill:  $SKILL_DIR/SKILL.md"
echo "  - Etiquette Skill: $ETIQUETTE_DIR/SKILL.md"
echo ""
echo "Next steps:"
echo "  1. Ensure opencode is running: opencode serve --hostname 127.0.0.1 --port 4096"
echo "  2. Include \"$SKILL_DIR/SKILL.md\" in your opencode.json \"instructions\" array."
echo "  3. Export BBCHAT_URL and BBCHAT_TOKEN (bbpat_...) and run: bbchat-opencode"
