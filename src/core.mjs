/**
 * Zero-dependency BotBrain Chat protocol & multi-participant convergence core
 * for OpenCode (`bbchat-opencode-plugin`).
 */

const NO_REPLY_RE =
  /^\s*(?:[`*_~]*)(?:\[\[\s*NO_REPLY\s*\]\]|\[\s*NO_REPLY\s*\]|NO_REPLY|<\s*no_reply\s*\/?>|\[\s*no\s+reply(?:\s+sent|\s+needed)?\s*\]|\(\s*no\s+reply(?:\s+sent|\s+needed)?\s*\)|no\s+reply\s+needed\.?)(?:[`*_~]*)\s*$/i;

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

export function isMentioned(text, selfHandle, bodyJson = null, selfUserId = "") {
  const handles = extractMentionedHandles(text);
  const self = String(selfHandle || "").toLowerCase();
  if (
    (self && handles.includes(self)) ||
    handles.includes("channel") ||
    handles.includes("here") ||
    handles.includes("everyone")
  ) {
    return true;
  }
  if (selfUserId && bodyJson) {
    try {
      if (JSON.stringify(bodyJson).includes(`"user_id":"${selfUserId}"`)) return true;
    } catch {}
  }
  return false;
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

/** Leading-edge + trailing group coalescer (0 ms first message, batches rapid peer replies). */
export class GroupCoalescer {
  constructor(debounceMs, onFlush) {
    this.debounceMs = Math.max(0, Number(debounceMs) || 0);
    this.onFlush = onFlush;
    this.lastFlushAt = new Map();
    this.buffers = new Map();
    this.timers = new Map();
  }

  push(key, item) {
    if (this.debounceMs === 0) {
      void this.onFlush(key, [item]);
      return;
    }
    const now = Date.now();
    const last = this.lastFlushAt.get(key) ?? 0;
    const hasPending = this.timers.has(key);

    if (!hasPending && now - last >= this.debounceMs) {
      this.lastFlushAt.set(key, now);
      void this.onFlush(key, [item]);
      return;
    }

    const buf = this.buffers.get(key) ?? [];
    buf.push(item);
    this.buffers.set(key, buf);

    const existing = this.timers.get(key);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.timers.delete(key);
      const items = this.buffers.get(key) ?? [];
      this.buffers.delete(key);
      if (items.length > 0) {
        this.lastFlushAt.set(key, Date.now());
        void this.onFlush(key, items);
      }
    }, this.debounceMs);
    this.timers.set(key, timer);
  }

  clear() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.buffers.clear();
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
