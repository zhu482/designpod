#!/usr/bin/env node
import { resolve } from "node:path";
import { startLoomMcpStdioServer } from "./index.js";

function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

const argv = process.argv.slice(2);
const dataDir =
  readFlag(argv, "--data-dir") ??
  process.env.DESIGNPOD_DATA_DIR ??
  resolve(process.cwd(), "data");
const spaceId = readFlag(argv, "--space-id") ?? process.env.DESIGNPOD_SPACE_ID;
const agentId = readFlag(argv, "--agent-id") ?? process.env.DESIGNPOD_AGENT_ID;

startLoomMcpStdioServer({ dataDir, spaceId, agentId });
