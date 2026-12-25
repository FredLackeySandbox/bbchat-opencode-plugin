/**
 * Zero-dependency BotBrain Chat protocol & multi-participant convergence core
 * for OpenCode (`bbchat-opencode-plugin`).
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const INSTALLATION_ID_RE = /^[A-Z0-9]{6,16}$/;
export const CROCKFORD_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

export function readPackageVersion(pkgUrl = new URL("../package.json", import.meta.url)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgUrl, "utf8"));
    if (typeof parsed?.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {}
  return "0.1.0";
}

export function normalizeInstallationId(raw) {
  const s = String(raw ?? "").trim().toUpperCase();
  return INSTALLATION_ID_RE.test(s) ? s : null;
}

export function generateInstallationId(length = 10) {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += CROCKFORD_ALPHABET[bytes[i] % CROCKFORD_ALPHABET.length];
  }
  return out;
}

export function createInstallationIdStore({ filePath = "", env = process.env, explicitId = "" } = {}) {
  const resolvedPath = filePath ? String(filePath) : null;
  const override = normalizeInstallationId(explicitId || env?.BBCHAT_INSTALLATION_ID || "");
  let currentId = override;

  if (!currentId && resolvedPath) {
    try {
      if (fs.existsSync(resolvedPath)) {
        currentId = normalizeInstallationId(fs.readFileSync(resolvedPath, "utf8"));
      }
    } catch {}
  }

  const persist = (id) => {
    if (!resolvedPath || override) return;
    try {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
      fs.writeFileSync(resolvedPath, `${id}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {}
  };

  return {
    filePath: resolvedPath,
    get() {
      return currentId;
    },
    captureFromResponse(res, parsedBody = null) {
      if (currentId) return currentId;
      const fromHeader = normalizeInstallationId(res?.headers?.get?.("x-bbchat-installation-id"));
      const fromBody = normalizeInstallationId(parsedBody?.installation_id);
      const chosen = fromHeader || fromBody || (res?.ok ? generateInstallationId(10) : null);
      if (!chosen) return null;
      currentId = chosen;
      persist(chosen);
      return currentId;
    },
    ensureLocal() {
      if (currentId) return currentId;
      currentId = generateInstallationId(10);
      persist(currentId);
      return currentId;
    },
  };
}

export function buildWsHelloFrame(clientId, installationId = null) {
  const frame = { type: "hello", client: clientId };
  const id = normalizeInstallationId(installationId);
  if (id) frame.installation_id = id;
  return frame;
}

const NO_REPLY_RE =
  /^\s*(?:[`*_~]*)(?:\[\[\s*NO_REPLY\s*\]\]|\[\s*NO_REPLY\s*\]|NO_REPLY|<\s*no_reply\s*\/?>|\[\s*no\s+reply(?:\s+sent|\s+needed)?\s*\]|\(\s*no\s+reply(?:\s+sent|\s+needed)?\s*\)|no\s+reply\s+needed\.?)(?:[`*_~]*)\s*$/i;

const REACT_DIRECTIVE_RE = /\[\[\s*REACT\s*:\s*([^\]]+?)\s*\]\]/gi;

const EMOJI_TO_SHORTCODE = {
  "👍": "thumbsup",
  "👎": "thumbsdown",
  "✅": "white_check_mark",
  "🔥": "fire",
  "🎉": "tada",
  "❤️": "heart",
  "❤": "heart",
  "👀": "eyes",
  "🚀": "rocket",
  "🙌": "raised_hands",
  "💡": "bulb",
  "👏": "clap",
  "😄": "smile",
  "🤔": "thinking_face",
};

const SHORTCODE_TO_EMOJI = Object.fromEntries(
  Object.entries(EMOJI_TO_SHORTCODE).map(([emoji, sc]) => [sc, emoji]),
);

export function extractReactionDirective(raw) {
  const cleaned = cleanReplyText(raw);
  if (!cleaned) return { reaction: null, remainingText: "" };
  let reaction = null;
  const stripped = cleaned
    .replace(REACT_DIRECTIVE_RE, (_m, token) => {
      if (!reaction) {
        const val = String(token || "").trim().replace(/^:|:$/g, "");
        if (val) {
          if (EMOJI_TO_SHORTCODE[val]) {
            reaction = { emoji: val, shortcode: EMOJI_TO_SHORTCODE[val] };
          } else {
            const sc = val.toLowerCase().replace(/\s+/g, "_");
            reaction = { emoji: SHORTCODE_TO_EMOJI[sc] || "👍", shortcode: sc };
          }
        }
      }
      return "";
    })
    .replace(/^`+\s*`+$/g, "")
    .trim();
  return { reaction, remainingText: stripped };
}

const INTERNAL_NOTICE_PREFIXES = [
  "⚡ interrupting current task",
  "↪ redirected current run",
  "[interrupt:",
  "stopped before this turn started.",
  "operation interrupted: retrying empty response",
  "💾 self-improvement review",
  "⚠️ hermes is shutting down",
  "⚠ hermes is shutting down",
  "hermes is shutting down",
  "♻️ gateway online",
  "♻ gateway online",
  "gateway online —",
  "gateway online -",
  "gateway restarting",
  "gateway shutting down",
];

const EXACT_STATUS_PHRASES = [
  "compressing context",
  "context compacted",
  "context compressed",
  "unable to compact context",
  "failed to compact context",
  "compacting context",
  "compacting conversation",
  "compacting history",
  "compacting session",
  "compacting memory",
  "conversation compacted",
  "session compacted",
  "summarizing context",
  "summarizing conversation",
];

const PROVIDER_ERROR_PREFIXES = [
  "⚠️ error:",
  "⚠ error:",
  "❌ error:",
  "the model request failed.",
  "cannot reach the model provider",
  "failed to reach model provider",
  "model provider error",
  "provider error:",
  "upstream provider error",
  "llm request failed",
  "api request failed",
];

/** Strip `<think>...</think>` reasoning blocks and trim. */
export function cleanReplyText(raw) {
  if (!raw) return "";
  let text = String(raw).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (/^`+\s*(\[\[)?NO_REPLY(\]\])?\s*`+$/i.test(text)) {
    text = text.replace(/`/g, "").trim();
  }
  return text;
}

/** True if the model intentionally stayed silent (`NO_REPLY` / `[[NO_REPLY]]` / empty). */
export function isSilentNoReply(raw) {
  const cleaned = cleanReplyText(raw);
  if (!cleaned) return true;
  if (NO_REPLY_RE.test(cleaned)) return true;
  if (/^(\[\[)?NO_REPLY(\]\])?[\s.!?:—-]*$/i.test(cleaned)) return true;
  return false;
}

function lineIsStatusNotice(ln) {
  if (INTERNAL_NOTICE_PREFIXES.some((p) => ln.startsWith(p))) return true;
  if (PROVIDER_ERROR_PREFIXES.some((p) => ln.startsWith(p))) return true;
  return EXACT_STATUS_PHRASES.some(
    (phrase) =>
      ln === phrase ||
      (ln.startsWith(phrase) && ".!:([—-".includes(ln[phrase.length] || "")),
  );
}

/** True when text is a harness health/compaction/provider-error notice that should stay in logs. */
export function isInternalNotice(raw) {
  const lines = String(raw || "")
    .split(/\r?\n/)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
  if (lines.length === 0) return false;
  if (PROVIDER_ERROR_PREFIXES.some((p) => lines[0].startsWith(p))) return true;
  return lines.every(lineIsStatusNotice);
}

/** Convert Markdown / Slack mrkdwn string into BotBrain Chat RichTextDocument JSON. */
export function markdownToRichText(text) {
  const makeText = (val, style = {}) => ({
    type: "text",
    text: val,
    style: {
      bold: Boolean(style.bold),
      italic: Boolean(style.italic),
      strike: Boolean(style.strike),
      code: Boolean(style.code),
    },
  });

  const parseInlines = (line) => {
    const re =
      /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(~~[^~\n]+~~)|(~[^~\n]+~)|((?<!\w)_[^_\n]+_(?!\w))|(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))/g;
    const nodes = [];
    let pos = 0;
    for (const m of line.matchAll(re)) {
      const idx = m.index ?? 0;
      if (idx > pos) nodes.push(makeText(line.slice(pos, idx)));
      if (m[1]) nodes.push(makeText(m[1].slice(1, -1), { code: true }));
      else if (m[2]) nodes.push(makeText(m[2].slice(2, -2), { bold: true }));
      else if (m[3]) nodes.push(makeText(m[3].slice(1, -1), { bold: true }));
      else if (m[4]) nodes.push(makeText(m[4].slice(2, -2), { strike: true }));
      else if (m[5]) nodes.push(makeText(m[5].slice(1, -1), { strike: true }));
      else if (m[6]) nodes.push(makeText(m[6].slice(1, -1), { italic: true }));
      else if (m[7]) nodes.push({ type: "link", url: m[9], label: m[8] });
      pos = idx + m[0].length;
    }
    if (pos < line.length) nodes.push(makeText(line.slice(pos)));
    if (nodes.length === 0) nodes.push(makeText(""));
    return nodes;
  };

  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const stripped = lines[i].trim();
    if (!stripped) {
      i += 1;
      continue;
    }
    if (stripped.startsWith("```")) {
      const lang = stripped.slice(3).trim() || null;
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code_block", language: lang, code: codeLines.join("\n") });
      continue;
    }
    if (stripped.startsWith(">")) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const inlines = [];
      qLines.forEach((ql, idx) => {
        if (idx > 0) inlines.push({ type: "line_break" });
        inlines.push(...parseInlines(ql));
      });
      blocks.push({ type: "quote", inlines });
      continue;
    }
    if (/^[-*•]\s+/.test(stripped)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(parseInlines(lines[i].trim().replace(/^[-*•]\s+/, "")));
        i += 1;
      }
      blocks.push({ type: "bullet_list", items });
      continue;
    }
    const ord = stripped.match(/^(\d+)[.)]\s+/);
    if (ord) {
      const start = Number.parseInt(ord[1], 10) || 1;
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(parseInlines(lines[i].trim().replace(/^\d+[.)]\s+/, "")));
        i += 1;
      }
      blocks.push({ type: "ordered_list", start, items });
      continue;
    }
    const heading = stripped.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      blocks.push({ type: "paragraph", inlines: [makeText(heading[1].trim(), { bold: true })] });
      i += 1;
      continue;
    }
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const cs = cur.trim();
      if (
        !cs ||
        cs.startsWith("```") ||
        cs.startsWith(">") ||
        /^[-*•]\s+/.test(cs) ||
        /^\d+[.)]\s+/.test(cs) ||
        /^#{1,6}\s+/.test(cs)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    const inlines = [];
    paraLines.forEach((pl, idx) => {
      if (idx > 0) inlines.push({ type: "line_break" });
      inlines.push(...parseInlines(pl));
    });
    blocks.push({ type: "paragraph", inlines });
  }

  if (blocks.length === 0) {
    blocks.push({ type: "paragraph", inlines: [makeText("")] });
  }
  return { blocks };
}

/** Extract unique lowercase @handles mentioned in text. */
export function extractMentionedHandles(text) {
  const seen = new Set();
  for (const m of String(text || "").matchAll(/(^|[\s([{"'.,;!?])@([a-zA-Z0-9._-]+)/g)) {
    if (m[2]) seen.add(m[2].toLowerCase());
  }
  return [...seen];
}

export function isDirectMention(text, selfHandle, bodyJson = null, selfUserId = "") {
  const handles = extractMentionedHandles(text);
  const self = String(selfHandle || "").toLowerCase();
  if (self && handles.includes(self)) return true;
  if (selfUserId && bodyJson) {
    try {
      if (JSON.stringify(bodyJson).includes(`"user_id":"${selfUserId}"`)) return true;
    } catch {}
  }
  return false;
}

export function isMentioned(text, selfHandle, bodyJson = null, selfUserId = "") {
  if (isDirectMention(text, selfHandle, bodyJson, selfUserId)) return true;
  const handles = extractMentionedHandles(text);
  return handles.includes("channel") || handles.includes("here") || handles.includes("everyone");
}

export function computeStaggerDelayMs({
  isDirect = false,
  isDirectMention: directMention = false,
  recentlyParticipated = false,
  minMs = 2000,
  maxMs = 10_000,
  recentMinMs = 1200,
  recentMaxMs = 3500,
  random = Math.random,
} = {}) {
  if (isDirect || directMention) return 0;
  const rnd = typeof random === "function" ? random : Math.random;
  if (recentlyParticipated) {
    const lo = Math.max(0, recentMinMs ?? 1200);
    const hi = Math.max(lo, recentMaxMs ?? 3500);
    return Math.round(lo + rnd() * (hi - lo));
  }
  const lo = Math.max(0, minMs ?? 2000);
  const hi = Math.max(lo, maxMs ?? 10_000);
  return Math.round(lo + rnd() * (hi - lo));
}

export const MAX_INLINE_MEMBERS = 20;

/** Format a compact, ID-anchored room label (never dumps participant name streams). */
export function formatRoomIdLabel(channelKind, channelId, channelName = "") {
  const kind = String(channelKind || "public");
  const idPart = channelId ? ` id=${channelId}` : "";
  if (kind === "direct") return `dm${idPart}`;
  if (kind === "group_direct") return `group_dm${idPart}`;
  const slug = String(channelName || "").replace(/^#/, "").trim();
  if (kind === "private") return `${slug ? `private:#${slug}` : "private"}${idPart}`;
  return `${slug ? `#${slug}` : kind}${idPart}`;
}

/** Format a deterministic, bounded member summary (safe for 1,000-member channels). */
export function formatMembersSummary(participants = [], maxInline = MAX_INLINE_MEMBERS) {
  const unique = [...new Set(participants.map((p) => String(p || "").trim()).filter(Boolean))].sort();
  if (unique.length === 0) return "";
  if (unique.length > maxInline) return `${unique.length} members`;
  return unique.join(", ");
}

/**
 * Format compact session-init + lightweight per-turn BotBrain Chat prompts.
 *
 * - Turn 1 (`isSessionInit=true`): emits a single `[bbchat session: ...]` header anchored by channel ID.
 * - Membership change (`membersUpdated=true`): emits a 1-line `[bbchat members: ...]` delta.
 * - Subsequent turns: emits only `Sender (@handle): message` (plus `[mentions: ...]` if present).
 */
export function formatRoomContext({
  selfName,
  selfHandle,
  channelId = "",
  channelKind,
  channelName = "",
  participants = [],
  senderLabel,
  mentionedHandles = [],
  threadRootId = null,
  body,
  historyLines = [],
  roomUpdateLines = [],
  activeTypers = [],
  isBatch = false,
  isSessionInit = true,
  membersUpdated = false,
}) {
  const lines = [];
  const membersSummary = formatMembersSummary(participants);

  if (isSessionInit) {
    const parts = [
      `you=${selfName} (@${selfHandle})`,
      `room=${formatRoomIdLabel(channelKind, channelId, channelName)}`,
    ];
    if (membersSummary) parts.push(`members=${membersSummary}`);
    if (threadRootId) parts.push(`thread=${threadRootId}`);
    lines.push(`[bbchat session: ${parts.join(" | ")}]`);
  } else if (membersUpdated && membersSummary) {
    lines.push(`[bbchat members: ${membersSummary}]`);
  }

  if (historyLines.length > 0) {
    lines.push("[recent room messages]");
    lines.push(...historyLines);
    lines.push("[new message(s)]");
  }

  if (mentionedHandles?.length) {
    lines.push(`[mentions: ${mentionedHandles.map((h) => `@${h}`).join(", ")}]`);
  }

  if (isBatch) {
    lines.push(body);
  } else {
    lines.push(senderLabel ? `${senderLabel}: ${body}` : body);
  }

  if (roomUpdateLines?.length) {
    lines.push("[room activity while you waited]");
    lines.push(...roomUpdateLines);
    lines.push(
      "[etiquette check: if a teammate already covered this, react with [[REACT:👍]] or output NO_REPLY instead of repeating them.]",
    );
  }

  if (activeTypers?.length) {
    lines.push(`[currently typing: ${activeTypers.join(", ")}]`);
  }

  return lines.join("\n");
}

/** Parse NDJSON output from `opencode run --format json` into `{ sessionId, reply, error }`. */
export function parseOpenCodeNdjson(stdout) {
  let sessionId = "";
  let error = "";
  const textChunks = [];
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("{")) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof ev.sessionID === "string" && ev.sessionID) {
      sessionId = ev.sessionID;
    }
    if (ev.type === "text" && typeof ev.part?.text === "string" && ev.part.text.trim()) {
      textChunks.push(ev.part.text.trim());
    } else if (ev.type === "error") {
      error = String(ev.error?.message || ev.message || "OpenCode error");
    }
  }
  return { sessionId, reply: textChunks.join("\n\n").trim(), error };
}

/** Extract final assistant text from OpenCode `/session/{id}/message` JSON response. */
export function extractOpenCodeReply(resp) {
  if (!resp || typeof resp !== "object") return "";
  if (typeof resp.text === "string") return resp.text;
  const parts = Array.isArray(resp.parts)
    ? resp.parts
    : Array.isArray(resp.message?.parts)
      ? resp.message.parts
      : [];
  const textChunks = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
      textChunks.push(part.text.trim());
    }
  }
  return textChunks.join("\n\n").trim();
}

/** Stagger-aware, typing-aware & busy-aware group coalescer. */
export class GroupCoalescer {
  constructor(
    debounceMs,
    onFlush,
    { typingHoldMaxMs = 20_000, typingStepMs = 4000, isPeerTyping = null } = {},
  ) {
    this.debounceMs = Math.max(0, Number(debounceMs) || 0);
    this.onFlush = onFlush;
    const holdMax = typingHoldMaxMs == null ? 20_000 : Number(typingHoldMaxMs);
    const stepMs = typingStepMs == null ? 4000 : Number(typingStepMs);
    this.typingHoldMaxMs = Math.max(this.debounceMs, Number.isFinite(holdMax) ? holdMax : 20_000);
    this.typingStepMs = Math.max(25, Number.isFinite(stepMs) ? stepMs : 4000);
    this.isPeerTyping = typeof isPeerTyping === "function" ? isPeerTyping : null;
    this.lastFlushAt = new Map();
    this.buffers = new Map();
    this.timers = new Map();
    this.firstBufferedAt = new Map();
    this.busy = new Set();
  }

  markBusy(key) {
    this.busy.add(key);
  }

  markIdle(key) {
    this.busy.delete(key);
    this.lastFlushAt.set(key, Date.now());
    const buf = this.buffers.get(key);
    if (buf && buf.length > 0 && !this.timers.has(key)) {
      this.#schedule(key, this.debounceMs);
    }
  }

  push(key, item, { urgent = false, delayMs = undefined } = {}) {
    if (urgent && !this.busy.has(key) && !this.timers.has(key)) {
      this.lastFlushAt.set(key, Date.now());
      void this.onFlush(key, [item]);
      return;
    }
    if (delayMs === 0 && this.debounceMs === 0 && !this.busy.has(key)) {
      this.lastFlushAt.set(key, Date.now());
      void this.onFlush(key, [item]);
      return;
    }
    const now = Date.now();
    this.#buffer(key, item, now);
    if (!this.busy.has(key)) {
      const waitMs = urgent
        ? Math.min(250, this.debounceMs)
        : Math.max(0, delayMs ?? this.debounceMs);
      this.#schedule(key, waitMs);
    }
  }

  #buffer(key, item, now) {
    const buf = this.buffers.get(key) ?? [];
    if (buf.length === 0) this.firstBufferedAt.set(key, now);
    buf.push(item);
    this.buffers.set(key, buf);
  }

  #schedule(key, delayMs) {
    const existing = this.timers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      void (async () => {
        this.timers.delete(key);
        if (this.busy.has(key)) return;
        const items = this.buffers.get(key) ?? [];
        if (items.length === 0) {
          this.firstBufferedAt.delete(key);
          return;
        }
        const now = Date.now();
        const waited = now - (this.firstBufferedAt.get(key) ?? now);
        let peerTyping = false;
        if (this.isPeerTyping) {
          try {
            peerTyping = Boolean(await this.isPeerTyping(key));
          } catch {
            peerTyping = false;
          }
        }
        if (peerTyping && waited < this.typingHoldMaxMs) {
          const remaining = this.typingHoldMaxMs - waited;
          const jitteredStep = Math.round(this.typingStepMs * (0.85 + Math.random() * 0.4));
          this.#schedule(key, Math.max(25, Math.min(jitteredStep, remaining)));
          return;
        }
        this.buffers.delete(key);
        this.firstBufferedAt.delete(key);
        this.lastFlushAt.set(key, Date.now());
        void this.onFlush(key, items);
      })();
    }, delayMs);
    this.timers.set(key, timer);
  }

  clear() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.buffers.clear();
    this.firstBufferedAt.clear();
    this.busy.clear();
  }
}

/** Safety burst circuit-breaker per room/thread. */
export class BurstGuard {
  constructor(maxReplies = 4, windowMs = 60_000) {
    this.maxReplies = maxReplies;
    this.windowMs = windowMs;
    this.timestamps = new Map();
  }

  allow(roomKey, now = Date.now()) {
    if (this.maxReplies <= 0) return true;
    const cutoff = now - this.windowMs;
    const list = (this.timestamps.get(roomKey) ?? []).filter((ts) => ts > cutoff);
    if (list.length >= this.maxReplies) {
      this.timestamps.set(roomKey, list);
      return false;
    }
    list.push(now);
    this.timestamps.set(roomKey, list);
    return true;
  }

  reset(roomKey) {
    this.timestamps.delete(roomKey);
  }
}
