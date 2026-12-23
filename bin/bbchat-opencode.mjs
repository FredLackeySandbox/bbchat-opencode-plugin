#!/usr/bin/env node
import { loadConfigFromEnv, startBridge } from "../src/bridge.mjs";

const cfg = loadConfigFromEnv(process.env);
await startBridge(cfg);
