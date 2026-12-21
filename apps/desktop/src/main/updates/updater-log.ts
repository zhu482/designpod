import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { UpdaterFailureLogEntry } from "./auto-update.js";

export const DEFAULT_UPDATER_LOG_MAX_BYTES = 512 * 1024;
const MAX_ERROR_TEXT_LENGTH = 2_000;

export interface UpdaterErrorLoggerOptions {
  maxBytes?: number;
  now?: () => string;
}

function collapseLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function formatErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    const record = error as Error & { code?: unknown; statusCode?: unknown };
    const meta: string[] = [];
    if (record.code !== undefined && record.code !== null && String(record.code).trim() !== "") {
      meta.push(`code=${collapseLine(String(record.code))}`);
    }
    if (typeof record.statusCode === "number" && Number.isFinite(record.statusCode)) {
      meta.push(`status=${record.statusCode}`);
    }
    const label = meta.length > 0 ? `${error.name}(${meta.join(" ")})` : error.name;
    const message = collapseLine(error.message);
    const firstStackFrame = error.stack
      ?.split(/\r?\n/)
      .slice(1)
      .find((line) => line.trim() !== "");
    const raw = firstStackFrame
      ? `${label}: ${message} | ${collapseLine(firstStackFrame)}`
      : `${label}: ${message}`;
    return raw.length > MAX_ERROR_TEXT_LENGTH ? `${raw.slice(0, MAX_ERROR_TEXT_LENGTH - 1)}…` : raw;
  }
  const raw = collapseLine(String(error));
  return raw.length > MAX_ERROR_TEXT_LENGTH ? `${raw.slice(0, MAX_ERROR_TEXT_LENGTH - 1)}…` : raw;
}

function rotateIfNeeded(logFilePath: string, maxBytes: number): void {
  if (!existsSync(logFilePath)) return;
  const info = statSync(logFilePath);
  if (info.size < maxBytes) return;
  const rotatedPath = `${logFilePath}.1`;
  rmSync(rotatedPath, { force: true });
  renameSync(logFilePath, rotatedPath);
}

/**
 * Writes compact single-line updater failure records to `logFilePath` (rotating at `maxBytes`)
 * so user-reported update errors can be diagnosed directly from disk without exposing raw details
 * in alerts.
 */
export function createUpdaterErrorLogger(
  logFilePath: string,
  currentVersion: () => string,
  options: UpdaterErrorLoggerOptions = {},
): (entry: UpdaterFailureLogEntry) => void {
  const maxBytes = options.maxBytes ?? DEFAULT_UPDATER_LOG_MAX_BYTES;
  const now = options.now ?? (() => new Date().toISOString());

  return (entry: UpdaterFailureLogEntry) => {
    try {
      const dir = path.dirname(logFilePath);
      mkdirSync(dir, { recursive: true });
      rotateIfNeeded(logFilePath, maxBytes);
      const version = collapseLine(currentVersion()) || "unknown";
      const line = `${now()} [kind=${entry.kind} phase=${entry.phase} user=${entry.userInitiated} install=${entry.installFailed} version=${version}] ${formatErrorSummary(entry.error)}\n`;
      appendFileSync(logFilePath, line, "utf8");
    } catch {
      // Never let local diagnostic logging interfere with updater execution.
    }
  };
}
