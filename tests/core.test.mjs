import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BurstGuard,
  GroupCoalescer,
  cleanReplyText,
  extractMentionedHandles,
  extractOpenCodeReply,
  formatRoomContext,
  isInternalNotice,
  isMentioned,
  isSilentNoReply,
  markdownToRichText,
  parseOpenCodeNdjson,
} from "../src/core.mjs";

describe("bbchat-opencode core", () => {
  it("suppresses NO_REPLY variants and strips <think> tags", () => {
    assert.equal(isSilentNoReply("NO_REPLY"), true);
    assert.equal(isSilentNoReply("[[NO_REPLY]]"), true);
    assert.equal(isSilentNoReply("  `NO_REPLY`  "), true);
    assert.equal(isSilentNoReply("<think>nothing to add</think>\nNO_REPLY"), true);
    assert.equal(isSilentNoReply("   "), true);
    assert.equal(isSilentNoReply("Hello Alice!"), false);
    assert.equal(cleanReplyText("<think>plan</think>Hello!"), "Hello!");
  });

  it("suppresses compaction, health, and provider error notices without false positives", () => {
    assert.equal(isInternalNotice("Compressing context..."), true);
    assert.equal(isInternalNotice("Compressing context...\n\nContext compacted."), true);
    assert.equal(isInternalNotice("Unable to compact context."), true);
    assert.equal(
      isInternalNotice("⚠️ Error: Cannot reach the model provider at https://openrouter.ai/api/v1/chat/completions.\nDetail"),
      true,
    );
    assert.equal(
      isInternalNotice("The model request failed. Check the provider configuration or service status and try again."),
      true,
    );
    assert.equal(isInternalNotice("Compressing context in distributed kernels is tricky."), false);
    assert.equal(isInternalNotice("Good afternoon, team!"), false);
  });

  it("extracts text parts from OpenCode message responses", () => {
    assert.equal(
      extractOpenCodeReply({
        info: { id: "msg_1", role: "assistant" },
        parts: [
          { type: "step-start" },
          { type: "reasoning", text: "hidden thought" },
          { type: "text", text: "Hello from OpenCode!" },
        ],
      }),
      "Hello from OpenCode!",
    );
    const nd = parseOpenCodeNdjson(
      '{"type":"step_start","sessionID":"ses_123"}\n{"type":"text","sessionID":"ses_123","part":{"type":"text","text":"Hi from OpenCode v2!"}}\n{"type":"step_finish","sessionID":"ses_123"}\n',
    );
    assert.equal(nd.sessionId, "ses_123");
    assert.equal(nd.reply, "Hi from OpenCode v2!");
    assert.equal(nd.error, "");
  });

  it("builds BotBrain RichText AST and detects mentions", () => {
    const doc = markdownToRichText("*Bold* `code` _italic_\n- item 1");
    assert.equal(doc.blocks.length, 2);
    assert.deepEqual(extractMentionedHandles("Hey @Linus and @dennis"), ["linus", "dennis"]);
    assert.equal(isMentioned("Ping @linus", "linus"), true);
    assert.equal(isMentioned("Ping @dennis", "linus"), false);
  });

  it("formats compact session-init + delta room context and coalesces bursts cleanly", async () => {
    const initCtx = formatRoomContext({
      selfName: "Linus Torvalds",
      selfHandle: "linus",
      channelId: "01a2a281-d198-73ac-94c5-63023ea12a16",
      channelKind: "group_direct",
      channelName: "Linus Torvalds, Dennis Ritchie",
      participants: ["Alice (@alice)", "Linus Torvalds (@linus)", "Dennis Ritchie (@dennis)"],
      senderLabel: "Alice (@alice)",
      mentionedHandles: [],
      threadRootId: null,
      body: "Hi team!",
      isSessionInit: true,
    });
    assert.match(initCtx, /^\[bbchat session: you=Linus Torvalds \(@linus\) \| room=group_dm id=01a2a281-d198-73ac-94c5-63023ea12a16 \| members=Alice \(@alice\), Dennis Ritchie \(@dennis\), Linus Torvalds \(@linus\)\]\nAlice \(@alice\): Hi team!$/);
    assert.doesNotMatch(initCtx, /"Linus Torvalds, Dennis Ritchie"/);

    const deltaCtx = formatRoomContext({
      selfName: "Linus Torvalds",
      selfHandle: "linus",
      channelId: "01a2a281-d198-73ac-94c5-63023ea12a16",
      channelKind: "group_direct",
      participants: ["Alice (@alice)", "Linus Torvalds (@linus)", "Dennis Ritchie (@dennis)"],
      senderLabel: "Dennis Ritchie (@dennis)",
      mentionedHandles: [],
      body: "Good morning!",
      isSessionInit: false,
      membersUpdated: false,
    });
    assert.equal(deltaCtx, "Dennis Ritchie (@dennis): Good morning!");

    const largeRoom = formatRoomContext({
      selfName: "Linus Torvalds",
      selfHandle: "linus",
      channelId: "01a2a281-0000-0000-0000-000000000001",
      channelKind: "public",
      channelName: "general",
      participants: Array.from({ length: 25 }, (_, i) => `User ${i} (@user${i})`),
      senderLabel: "Alice (@alice)",
      mentionedHandles: ["linus"],
      body: "@linus thoughts?",
      isSessionInit: true,
    });
    assert.match(largeRoom, /room=#general id=01a2a281-0000-0000-0000-000000000001 \| members=25 members\]/);
    assert.match(largeRoom, /\[mentions: @linus\]/);

    const batches = [];
    const coalescer = new GroupCoalescer(50, (_k, items) => batches.push(items));
    coalescer.push("r1", "m1");
    assert.equal(batches.length, 1);
    coalescer.push("r1", "m2");
    coalescer.push("r1", "m3");
    await new Promise((r) => setTimeout(r, 85));
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[1], ["m2", "m3"]);
    coalescer.clear();

    const guard = new BurstGuard(2, 10_000);
    assert.equal(guard.allow("r1", 1000), true);
    assert.equal(guard.allow("r1", 2000), true);
    assert.equal(guard.allow("r1", 3000), false);
  });
});
