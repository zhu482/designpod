import { createHmac, timingSafeEqual } from "node:crypto";
import type { LoomWorkflowApprovalQuestion } from "@designpod/canvas-contracts/workflow-graph";
import { normalizeWorkflowApprovalQuestions } from "@designpod/canvas-contracts/workflow-graph";
import { pickLoomText } from "../locale-utils.js";

export const REMOTE_APPROVAL_TOKEN_VERSION = "v1";
export const DEFAULT_REMOTE_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_REMOTE_APPROVAL_TTL_MS = 72 * 60 * 60 * 1000;

export interface RemoteApprovalTokenPayload {
  readonly spaceId: string;
  readonly runId: string;
  readonly nodeId: string;
  /** Optional originating user ID so multi-instance / post-restart resumes resolve user model creds. */
  readonly actorUserId?: string | undefined;
  /** Optional step startedAt timestamp binding the token to a single approval attempt (prevents loop replay). */
  readonly stepStartedAt?: number | undefined;
  /** Epoch milliseconds when this approval link expires. */
  readonly exp: number;
}

export type VerifyRemoteApprovalTokenResult =
  | { readonly ok: true; readonly payload: RemoteApprovalTokenPayload }
  | { readonly ok: false; readonly reason: "malformed" | "invalid_signature" | "expired" };

function deriveSigningKey(encryptionKey: string): Buffer {
  return createHmac("sha256", encryptionKey)
    .update("designpod-loom-workflow-remote-approval-v1")
    .digest();
}

function signPayloadSegment(signingKey: Buffer, payloadB64: string): string {
  return createHmac("sha256", signingKey)
    .update(`${REMOTE_APPROVAL_TOKEN_VERSION}.${payloadB64}`)
    .digest("base64url");
}

/**
 * Mints a tamper-proof, time-bounded URL-safe token scoped strictly to `(spaceId, runId, nodeId)`.
 */
export function createRemoteApprovalToken(
  encryptionKey: string,
  input: {
    readonly spaceId: string;
    readonly runId: string;
    readonly nodeId: string;
    readonly actorUserId?: string | undefined;
    readonly stepStartedAt?: number | undefined;
    readonly ttlMs?: number | undefined;
    readonly nowMs?: number | undefined;
  },
): string {
  const spaceId = input.spaceId.trim();
  const runId = input.runId.trim();
  const nodeId = input.nodeId.trim();
  const actorUserId = input.actorUserId?.trim() || undefined;
  const stepStartedAt =
    typeof input.stepStartedAt === "number" && Number.isFinite(input.stepStartedAt)
      ? Math.trunc(input.stepStartedAt)
      : undefined;
  if (!encryptionKey.trim() || !spaceId || !runId || !nodeId) {
    throw new Error("encryptionKey, spaceId, runId, and nodeId are required");
  }
  const now = input.nowMs ?? Date.now();
  const ttl = Math.max(
    60_000,
    Math.min(MAX_REMOTE_APPROVAL_TTL_MS, Math.trunc(input.ttlMs ?? DEFAULT_REMOTE_APPROVAL_TTL_MS)),
  );
  const payload: RemoteApprovalTokenPayload = {
    spaceId,
    runId,
    nodeId,
    ...(actorUserId ? { actorUserId } : {}),
    ...(stepStartedAt !== undefined ? { stepStartedAt } : {}),
    exp: now + ttl,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayloadSegment(deriveSigningKey(encryptionKey), payloadB64);
  return `${REMOTE_APPROVAL_TOKEN_VERSION}.${payloadB64}.${sig}`;
}

/**
 * Verifies signature (constant-time) and expiration of a remote approval token.
 */
export function verifyRemoteApprovalToken(
  encryptionKey: string,
  rawToken: string,
  nowMs = Date.now(),
): VerifyRemoteApprovalTokenResult {
  if (!encryptionKey.trim()) {
    return { ok: false, reason: "invalid_signature" };
  }
  const token = rawToken.trim();
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== REMOTE_APPROVAL_TOKEN_VERSION) {
    return { ok: false, reason: "malformed" };
  }
  const [, payloadB64, sigB64] = parts as [string, string, string];
  if (!payloadB64 || !sigB64 || payloadB64.length > 2048 || sigB64.length > 128) {
    return { ok: false, reason: "malformed" };
  }

  const expectedSig = signPayloadSegment(deriveSigningKey(encryptionKey), payloadB64);
  const actualBuf = Buffer.from(sigB64, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, reason: "invalid_signature" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "malformed" };
  }
  const obj = parsed as Record<string, unknown>;
  const spaceId = typeof obj.spaceId === "string" ? obj.spaceId.trim() : "";
  const runId = typeof obj.runId === "string" ? obj.runId.trim() : "";
  const nodeId = typeof obj.nodeId === "string" ? obj.nodeId.trim() : "";
  const actorUserId =
    typeof obj.actorUserId === "string" && obj.actorUserId.trim()
      ? obj.actorUserId.trim()
      : undefined;
  const stepStartedAt =
    typeof obj.stepStartedAt === "number" && Number.isFinite(obj.stepStartedAt)
      ? Math.trunc(obj.stepStartedAt)
      : undefined;
  const exp = typeof obj.exp === "number" && Number.isFinite(obj.exp) ? obj.exp : 0;
  if (!spaceId || !runId || !nodeId || exp <= 0) {
    return { ok: false, reason: "malformed" };
  }
  if (nowMs > exp) {
    return { ok: false, reason: "expired" };
  }

  return {
    ok: true,
    payload: {
      spaceId,
      runId,
      nodeId,
      ...(actorUserId ? { actorUserId } : {}),
      ...(stepStartedAt !== undefined ? { stepStartedAt } : {}),
      exp,
    },
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface RenderRemoteApprovalPageInput {
  readonly state:
    | "waiting"
    | "submitted"
    | "already_resolved"
    | "expired"
    | "invalid"
    | "not_found";
  readonly locale?: string | null | undefined;
  readonly workflowName?: string | undefined;
  readonly nodeTitle?: string | undefined;
  readonly questions?: readonly LoomWorkflowApprovalQuestion[] | undefined;
  readonly allowRegenerate?: boolean | undefined;
  readonly statusDetail?: string | undefined;
  readonly actionUrl?: string | undefined;
}

/**
 * Renders a minimal, monochrome, XSS-safe standalone HTML page for remote external-channel approvals.
 */
export function renderRemoteApprovalHtml(input: RenderRemoteApprovalPageInput): string {
  const locale = input.locale;
  const pageTitle = pickLoomText(
    locale,
    "工作流远程审批 · DesignPod",
    "Workflow Approval · DesignPod",
  );
  const wfTitle = escapeHtml(
    input.workflowName?.trim() || pickLoomText(locale, "工作流审批", "Workflow Approval"),
  );
  const stepTitle = escapeHtml(
    input.nodeTitle?.trim() || pickLoomText(locale, "人工确认", "Approval Step"),
  );

  let bodyHtml = "";

  if (input.state === "waiting") {
    const normalizedQuestions = normalizeWorkflowApprovalQuestions(input.questions, {
      maxQuestions: 12,
      maxOptions: 24,
    });
    const questions =
      normalizedQuestions.length > 0
        ? normalizedQuestions
        : [
            {
              id: "q-confirm",
              title:
                input.nodeTitle?.trim() ||
                pickLoomText(locale, "是否确认继续执行？", "Confirm to continue?"),
              type: "single" as const,
              options: pickLoomText(locale, ["确认继续", "微调后继续"], ["Approve", "Adjust"]),
            },
          ];
    const questionsHtml = questions
      .map((q, idx) => {
        const qId = escapeHtml(q.id || `q${idx + 1}`);
        const qTitle = escapeHtml(
          q.title || pickLoomText(locale, `问题 ${idx + 1}`, `Question ${idx + 1}`),
        );
        const isMulti = q.type === "multiple";
        const options = Array.isArray(q.options) ? q.options : [];

        if (options.length === 0 || q.type === "text") {
          return `<div class="q-block">
            <label class="q-title" for="q_${qId}">${qTitle}</label>
            <textarea class="q-input" id="q_${qId}" name="answer:${qId}" rows="3" placeholder="${escapeHtml(pickLoomText(locale, "请输入回复内容…", "Enter your response…"))}"></textarea>
          </div>`;
        }

        const optsHtml = options
          .map((opt, optIdx) => {
            const safeOpt = escapeHtml(opt);
            const checked = !isMulti && optIdx === 0 ? " checked" : "";
            const inputName = isMulti ? `multi:${qId}` : `answer:${qId}`;
            const inputType = isMulti ? "checkbox" : "radio";
            return `<label class="opt-row">
              <input type="${inputType}" name="${inputName}" value="${safeOpt}"${checked} />
              <span>${safeOpt}</span>
            </label>`;
          })
          .join("");

        return `<fieldset class="q-block">
          <legend class="q-title">${qTitle}</legend>
          <div class="opt-list">${optsHtml}</div>
        </fieldset>`;
      })
      .join("");

    const actionAttr = input.actionUrl ? ` action="${escapeHtml(input.actionUrl)}"` : "";
    const regenBtn =
      input.allowRegenerate !== false
        ? `<button type="submit" name="decision" value="regenerate" class="btn btn-secondary">${escapeHtml(pickLoomText(locale, "打回重做", "Regenerate"))}</button>`
        : "";

    bodyHtml = `
      <div class="badge">${escapeHtml(pickLoomText(locale, "等待你的确认", "Awaiting Approval"))}</div>
      <h1>${wfTitle}</h1>
      <p class="subtitle">${escapeHtml(pickLoomText(locale, "审批节点：", "Approval step: "))}${stepTitle}</p>
      <form method="POST"${actionAttr}>
        ${questionsHtml}
        <div class="q-block">
          <label class="q-title" for="customNote">${escapeHtml(pickLoomText(locale, "补充说明（可选）", "Additional note (optional)"))}</label>
          <textarea class="q-input" id="customNote" name="customNote" rows="2" placeholder="${escapeHtml(pickLoomText(locale, "可填写修改意见或备注…", "Optional feedback or instruction…"))}"></textarea>
        </div>
        <div class="actions">
          <button type="submit" name="decision" value="approve" class="btn btn-primary">${escapeHtml(pickLoomText(locale, "批准并继续运行", "Approve & Continue"))}</button>
          ${regenBtn}
          <button type="submit" name="decision" value="skip" class="btn btn-ghost">${escapeHtml(pickLoomText(locale, "跳过此步", "Skip"))}</button>
        </div>
      </form>`;
  } else if (input.state === "submitted") {
    bodyHtml = `
      <div class="badge badge-ok">${escapeHtml(pickLoomText(locale, "已提交审批", "Approval Submitted"))}</div>
      <h1>${wfTitle}</h1>
      <p class="subtitle">${escapeHtml(input.statusDetail || pickLoomText(locale, "你的拍板已生效，工作流已继续执行，站内对话、画布与日历将同步更新。", "Your decision has been recorded. The workflow has resumed and all in-app surfaces will update automatically."))}</p>`;
  } else if (input.state === "already_resolved") {
    bodyHtml = `
      <div class="badge badge-muted">${escapeHtml(pickLoomText(locale, "审批已处理", "Already Handled"))}</div>
      <h1>${wfTitle}</h1>
      <p class="subtitle">${escapeHtml(input.statusDetail || pickLoomText(locale, "该审批节点已被处理，无需重复提交。", "This approval step has already been resolved. No further action is needed."))}</p>`;
  } else if (input.state === "expired") {
    bodyHtml = `
      <div class="badge badge-warn">${escapeHtml(pickLoomText(locale, "链接已过期", "Link Expired"))}</div>
      <h1>${escapeHtml(pickLoomText(locale, "审批链接已失效", "Approval Link Expired"))}</h1>
      <p class="subtitle">${escapeHtml(pickLoomText(locale, "该远程审批链接已超出有效期，请在 DesignPod 应用内直接处理。", "This remote approval link has expired. Please review the workflow directly inside DesignPod."))}</p>`;
  } else if (input.state === "not_found") {
    bodyHtml = `
      <div class="badge badge-warn">${escapeHtml(pickLoomText(locale, "未找到记录", "Not Found"))}</div>
      <h1>${escapeHtml(pickLoomText(locale, "找不到对应的工作流运行", "Workflow Run Not Found"))}</h1>
      <p class="subtitle">${escapeHtml(pickLoomText(locale, "该运行记录可能已被清理或删除。", "This workflow run may have been deleted."))}</p>`;
  } else {
    bodyHtml = `
      <div class="badge badge-warn">${escapeHtml(pickLoomText(locale, "链接无效", "Invalid Link"))}</div>
      <h1>${escapeHtml(pickLoomText(locale, "审批凭证校验失败", "Invalid Approval Token"))}</h1>
      <p class="subtitle">${escapeHtml(pickLoomText(locale, "请检查链接是否完整，或回到 DesignPod 内完成审批。", "Please check the link or complete approval inside DesignPod."))}</p>`;
  }

  return `<!DOCTYPE html>
<html lang="${!locale || locale.toLowerCase().startsWith("zh") ? "zh-CN" : "en"}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: #f7f7f8;
      color: #141518;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      -webkit-font-smoothing: antialiased;
    }
    .card {
      width: 100%;
      max-width: 520px;
      background: #ffffff;
      border: 1px solid rgba(20, 21, 24, 0.1);
      border-radius: 18px;
      padding: 26px 26px 24px;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.06);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      font-size: 11.5px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 9999px;
      background: #f1f2f5;
      color: #141518;
      margin-bottom: 12px;
    }
    .badge-ok { background: #ecfdf5; color: #047857; }
    .badge-warn { background: #fef3c7; color: #92400e; }
    .badge-muted { background: #f3f4f6; color: #52555e; }
    h1 { margin: 0 0 6px; font-size: 19px; font-weight: 650; line-height: 1.35; }
    .subtitle { margin: 0 0 20px; font-size: 13.5px; color: #52555e; line-height: 1.55; }
    .q-block { border: 0; padding: 0; margin: 0 0 16px; }
    .q-title { display: block; font-size: 13px; font-weight: 600; color: #141518; margin-bottom: 8px; }
    .opt-list { display: flex; flex-direction: column; gap: 7px; }
    .opt-row {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 9px 12px;
      border: 1px solid rgba(20, 21, 24, 0.11);
      border-radius: 10px;
      font-size: 13px;
      cursor: pointer;
      transition: border-color 120ms ease, background 120ms ease;
    }
    .opt-row:hover { background: #fafafa; border-color: rgba(20, 21, 24, 0.24); }
    .opt-row input { margin-top: 2px; accent-color: #141518; }
    .q-input {
      width: 100%;
      padding: 9px 11px;
      border: 1px solid rgba(20, 21, 24, 0.14);
      border-radius: 10px;
      font: inherit;
      font-size: 13px;
      color: #141518;
      resize: vertical;
    }
    .q-input:focus { outline: none; border-color: #141518; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
    .btn {
      height: 38px;
      padding: 0 16px;
      border-radius: 9999px;
      border: 1px solid transparent;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-primary { background: #141518; color: #ffffff; }
    .btn-primary:hover { background: #2c2f36; }
    .btn-secondary { background: #f3f4f6; color: #141518; border-color: rgba(20, 21, 24, 0.1); }
    .btn-secondary:hover { background: #e5e7eb; }
    .btn-ghost { background: transparent; color: #52555e; }
    .btn-ghost:hover { background: #f3f4f6; color: #141518; }
  </style>
</head>
<body>
  <main class="card">${bodyHtml}</main>
</body>
</html>`;
}
