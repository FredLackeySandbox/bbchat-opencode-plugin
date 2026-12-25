import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { CLIENT_ID } from "../src/bridge.mjs";
import {
  BurstGuard,
  GroupCoalescer,
  buildWsHelloFrame,
  cleanReplyText,
  computeStaggerDelayMs,
  createInstallationIdStore,
  extractMentionedHandles,
  extractOpenCodeReply,
  extractReactionDirective,
  formatRoomContext,
  generateInstallationId,
  isDirectMention,
  isInternalNotice,
  isMentioned,
  isSilentNoReply,
  markdownToRichText,
  normalizeInstallationId,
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

  it("builds BotBrain RichText AST, extracts reaction directives, and distinguishes direct vs broadcast mentions", () => {
    const doc = markdownToRichText("*Bold* `code` _italic_\n- item 1");
    assert.equal(doc.blocks.length, 2);
    assert.deepEqual(extractMentionedHandles("Hey @Linus and @dennis"), ["linus", "dennis"]);
    assert.equal(isDirectMention("Ping @linus", "linus"), true);
    assert.equal(isDirectMention("Ping", "linus", { user_id: "u-7" }, "u-7"), true);
    assert.equal(isDirectMention("Ping @here", "linus"), false);
    assert.equal(isDirectMention("Ping @channel", "linus"), false);
    assert.equal(isDirectMention("Ping @everyone", "linus"), false);
    assert.equal(isMentioned("Ping @linus", "linus"), true);
    assert.equal(isMentioned("Ping @here", "linus"), true);
    assert.equal(isMentioned("Ping @dennis", "linus"), false);

    const rx = extractReactionDirective("[[REACT:👍]]");
    assert.deepEqual(rx.reaction, { emoji: "👍", shortcode: "thumbsup" });
    assert.equal(rx.remainingText, "");
  });

  it("computes stagger delays and renders Read-the-Room roomUpdateLines & activeTypers", () => {
    assert.equal(computeStaggerDelayMs({ isDirect: true, isDirectMention: false }), 0);
    assert.equal(computeStaggerDelayMs({ isDirect: false, isDirectMention: true }), 0);
    assert.equal(
      computeStaggerDelayMs({ isDirect: false, isDirectMention: false, recentlyParticipated: true, random: () => 0 }),
      1200,
    );
    assert.equal(
      computeStaggerDelayMs({ isDirect: false, isDirectMention: false, recentlyParticipated: true, random: () => 1 }),
      3500,
    );
    assert.equal(
      computeStaggerDelayMs({ isDirect: false, isDirectMention: false, recentlyParticipated: false, random: () => 0.5 }),
      6000,
    );

    const updatedCtx = formatRoomContext({
      selfName: "Linus Torvalds",
      selfHandle: "linus",
      channelId: "ch-1",
      channelKind: "group_direct",
      senderLabel: "Alice (@alice)",
      body: "Hello team!",
      roomUpdateLines: ["- Dennis Ritchie (@dennis): Hello Alice!"],
      activeTypers: ["Ken Thompson (@ken)"],
      isSessionInit: false,
    });
    assert.match(updatedCtx, /\[room activity while you waited\]/);
    assert.match(updatedCtx, /- Dennis Ritchie \(@dennis\): Hello Alice!/);
    assert.match(updatedCtx, /\[etiquette check: if a teammate already covered this, react with \[\[REACT:👍\]\] or output NO_REPLY instead of repeating them\.\]/);
    assert.match(updatedCtx, /\[currently typing: Ken Thompson \(@ken\)\]/);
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
    let peerTyping = true;
    const coalescer = new GroupCoalescer(50, (_k, items) => batches.push(items), {
      typingHoldMaxMs: 250,
      typingStepMs: 30,
      isPeerTyping: async () => peerTyping,
    });
    coalescer.push("r1", "m1", { urgent: true, delayMs: 0 });
    assert.equal(batches.length, 1);
    coalescer.push("r2", "m2", { urgent: false, delayMs: 40 });
    coalescer.push("r2", "m3", { urgent: false, delayMs: 40 });
    assert.equal(batches.length, 1);
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(batches.length, 1);
    peerTyping = false;
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[1], ["m2", "m3"]);
    coalescer.clear();

    const guard = new BurstGuard(2, 10_000);
    assert.equal(guard.allow("r1", 1000), true);
    assert.equal(guard.allow("r1", 2000), true);
    assert.equal(guard.allow("r1", 3000), false);
  });

  it("supports client identification and persistent installation IDs", () => {
    assert.equal(CLIENT_ID, "bbchat-opencode/0.1.0");
    assert.equal(normalizeInstallationId(" k7m9p2x4qr "), "K7M9P2X4QR");
    assert.equal(normalizeInstallationId("bad"), null);
    assert.match(generateInstallationId(10), /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{10}$/);
    assert.deepEqual(buildWsHelloFrame(CLIENT_ID, null), { type: "hello", client: "bbchat-opencode/0.1.0" });
    assert.deepEqual(buildWsHelloFrame(CLIENT_ID, "k7m9p2x4qr"), {
      type: "hello",
      client: "bbchat-opencode/0.1.0",
      installation_id: "K7M9P2X4QR",
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bbchat-opencode-id-"));
    const idFile = path.join(dir, ".bbchat-installation-id");
    try {
      const store1 = createInstallationIdStore({ filePath: idFile, env: {} });
      assert.equal(store1.get(), null);
      const captured = store1.captureFromResponse(
        new Response("{}", { status: 200, headers: { "X-BBChat-Installation-Id": "a2b3c4d5e6" } }),
        {},
      );
      assert.equal(captured, "A2B3C4D5E6");
      assert.equal(fs.readFileSync(idFile, "utf8").trim(), "A2B3C4D5E6");

      const store2 = createInstallationIdStore({ filePath: idFile, env: {} });
      assert.equal(store2.get(), "A2B3C4D5E6");

      const storeEnv = createInstallationIdStore({
        filePath: idFile,
        env: { BBCHAT_INSTALLATION_ID: "envoverride1" },
      });
      assert.equal(storeEnv.get(), "ENVOVERRIDE1");

      const fallbackFile = path.join(dir, "fallback-id");
      const storeFallback = createInstallationIdStore({ filePath: fallbackFile, env: {} });
      const gen = storeFallback.captureFromResponse(new Response("{}", { status: 200 }), {});
      assert.match(gen || "", /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{10}$/);
      assert.equal(fs.readFileSync(fallbackFile, "utf8").trim(), gen);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
