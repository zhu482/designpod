import type {
  LoomBotHabitsOverview,
  LoomHabitCertifiedImage,
  LoomHabitDecisionInput,
  LoomHabitSettingsInput,
  LoomHabitStyleRuleUpsertInput,
  LoomHabitSynthesizeInput,
  LoomHabitSynthesizeResult,
  LoomHabitToolboxActionInput,
  LoomHabitVisualBoardUpsertInput,
} from "@designpod/canvas-contracts/habits";
import { t } from "@lingui/core/macro";
import { clearSpaceSelection, selectedSpaceId, withSpaceHeaders } from "../query/rpc";

async function habitsFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let retriedWithoutSpace = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const spaceId = retriedWithoutSpace ? null : selectedSpaceId();
    const headers = withSpaceHeaders(init?.headers, spaceId);
    if (init?.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    const response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      ...init,
      headers,
    });
    if (response.status === 401 && spaceId && !retriedWithoutSpace) {
      retriedWithoutSpace = true;
      clearSpaceSelection();
      continue;
    }
    const text = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const status = response.status;
      const msg =
        parsed && typeof parsed.error === "string"
          ? parsed.error
          : t`Creative habits request failed (${status})`;
      throw new Error(msg);
    }
    return parsed as T;
  }
  throw new Error(t`Creative habits authentication failed`);
}

const enc = encodeURIComponent;

export async function getLoomBotHabits(botId: string): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits`,
  );
  return res.overview;
}

export async function listLoomBotHabitCertifiedImages(
  botId: string,
): Promise<LoomHabitCertifiedImage[]> {
  const res = await habitsFetch<{ images: LoomHabitCertifiedImage[] }>(
    `/api/loom/bots/${enc(botId)}/habits/certified-images`,
  );
  return res.images ?? [];
}

export async function updateLoomBotHabitSettings(
  botId: string,
  input: LoomHabitSettingsInput,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/settings`,
    { method: "PATCH", body: JSON.stringify(input) },
  );
  return res.overview;
}

export async function updateLoomBotHabitToolbox(
  botId: string,
  input: LoomHabitToolboxActionInput,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/toolbox`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return res.overview;
}

export async function upsertLoomBotHabitVisualBoard(
  botId: string,
  input: LoomHabitVisualBoardUpsertInput,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/visual-boards`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return res.overview;
}

export async function decideLoomBotHabitVisualBoard(
  botId: string,
  boardId: string,
  input: LoomHabitDecisionInput,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/visual-boards/${enc(boardId)}/decision`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return res.overview;
}

export async function deleteLoomBotHabitVisualBoard(
  botId: string,
  boardId: string,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/visual-boards/${enc(boardId)}`,
    { method: "DELETE" },
  );
  return res.overview;
}

export async function upsertLoomBotHabitStyleRule(
  botId: string,
  input: LoomHabitStyleRuleUpsertInput,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/style-rules`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return res.overview;
}

export async function decideLoomBotHabitStyleRule(
  botId: string,
  ruleId: string,
  input: LoomHabitDecisionInput,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/style-rules/${enc(ruleId)}/decision`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return res.overview;
}

export async function deleteLoomBotHabitStyleRule(
  botId: string,
  ruleId: string,
): Promise<LoomBotHabitsOverview> {
  const res = await habitsFetch<{ overview: LoomBotHabitsOverview }>(
    `/api/loom/bots/${enc(botId)}/habits/style-rules/${enc(ruleId)}`,
    { method: "DELETE" },
  );
  return res.overview;
}

export async function synthesizeLoomBotHabits(
  botId: string,
  input: LoomHabitSynthesizeInput = {},
): Promise<LoomHabitSynthesizeResult> {
  return habitsFetch<LoomHabitSynthesizeResult>(`/api/loom/bots/${enc(botId)}/habits/synthesize`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}
