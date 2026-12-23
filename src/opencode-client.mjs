/**
 * Zero-dependency OpenCode v2 client driving `opencode run --server <url> --format json`.
 * Persists room/thread -> OpenCode `sessionID` mappings on disk so conversations stay
 * continuous across bridge restarts and container recycles.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { parseOpenCodeNdjson } from "./core.mjs";

export class OpenCodeClient {
  constructor({
    baseUrl = "http://127.0.0.1:4096",
    opencodeBin = "opencode",
    password = "",
    model = "",
    sessionsFile = "",
    cwd = process.cwd(),
    timeoutMs = 120_000,
  } = {}) {
    this.baseUrl = String(baseUrl).replace(/\/+$/, "");
    this.opencodeBin = opencodeBin;
    this.password = password;
    this.model = model;
    this.sessionsFile = sessionsFile;
    this.cwd = cwd;
    this.timeoutMs = timeoutMs;
    this.sessions = new Map();
    this._loadSessions();
  }

  _loadSessions() {
    if (!this.sessionsFile) return;
    try {
      if (fs.existsSync(this.sessionsFile)) {
        const raw = JSON.parse(fs.readFileSync(this.sessionsFile, "utf8"));
        if (raw && typeof raw === "object") {
          for (const [k, v] of Object.entries(raw)) {
            if (typeof v === "string" && v) this.sessions.set(k, v);
          }
        }
      }
    } catch {
      /* ignore corrupt cache */
    }
  }

  _saveSessions() {
    if (!this.sessionsFile) return;
    try {
      fs.mkdirSync(path.dirname(this.sessionsFile), { recursive: true });
      fs.writeFileSync(
        this.sessionsFile,
        JSON.stringify(Object.fromEntries(this.sessions.entries()), null, 2),
      );
    } catch {
      /* ignore */
    }
  }

  async waitForReady(maxAttempts = 60, delayMs = 500) {
    for (let i = 1; i <= maxAttempts; i++) {
      try {
        const res = await fetch(`${this.baseUrl}/`);
        if (res.status > 0) return true;
      } catch {
        /* keep waiting */
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
    throw new Error(`OpenCode server at ${this.baseUrl} did not become ready`);
  }

  _execRun({ sessionId, title, text }) {
    return new Promise((resolve, reject) => {
      const args = ["run", "--server", this.baseUrl, "--format", "json"];
      if (sessionId) {
        args.push("--session", sessionId);
      } else if (title) {
        args.push("--title", title);
      }
      if (this.model) {
        args.push("--model", this.model);
      }
      args.push("--", text);

      const env = { ...process.env };
      if (this.password) {
        env.OPENCODE_PASSWORD = this.password;
      }

      const child = spawn(this.opencodeBin, args, {
        cwd: this.cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill("SIGKILL");
          } catch {}
          reject(new Error(`opencode run timed out after ${this.timeoutMs}ms`));
        }
      }, this.timeoutMs);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const parsed = parseOpenCodeNdjson(stdout);
        if (parsed.error) {
          const err = new Error(`OpenCode error: ${parsed.error}`);
          err.code = code;
          reject(err);
          return;
        }
        if (code !== 0 && !parsed.reply) {
          reject(
            new Error(
              `opencode run exited with code ${code}: ${(stderr || stdout).trim().slice(0, 300)}`,
            ),
          );
          return;
        }
        resolve(parsed);
      });
    });
  }

  async promptRoom(roomKey, title, text) {
    const existingId = this.sessions.get(roomKey) || "";
    try {
      const res = await this._execRun({ sessionId: existingId, title, text });
      if (res.sessionId && res.sessionId !== existingId) {
        this.sessions.set(roomKey, res.sessionId);
        this._saveSessions();
      }
      return { sessionId: res.sessionId || existingId, reply: res.reply };
    } catch (err) {
      if (existingId && /not found|no such session|invalid session/i.test(String(err))) {
        this.sessions.delete(roomKey);
        const res = await this._execRun({ sessionId: "", title, text });
        if (res.sessionId) {
          this.sessions.set(roomKey, res.sessionId);
          this._saveSessions();
        }
        return { sessionId: res.sessionId, reply: res.reply };
      }
      throw err;
    }
  }
}
