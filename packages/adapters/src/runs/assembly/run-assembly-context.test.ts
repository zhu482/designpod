import { formatInlineSkillPrompt } from "@designpod/core";
import { describe, expect, it } from "vitest";
import { inlineSkillsForTurn, previousMessageAt } from "./run-assembly-context.js";

describe("previousMessageAt", () => {
  it("takes the newest message other than the current turn, in any order", () => {
    const messages = [
      { id: "now", createdAt: new Date("2026-11-12T08:54:00Z") },
      { id: "b", createdAt: new Date("2026-11-11T21:42:00Z") },
      { id: "a", createdAt: new Date("2026-11-11T21:40:00Z") },
    ];
    expect(previousMessageAt(messages, "now")?.toISOString()).toBe("2026-11-11T21:42:00.000Z");
  });

  it("is undefined for a first message", () => {
    expect(previousMessageAt([{ id: "now", createdAt: new Date() }], "now")).toBe(undefined);
  });
});

it("only carries the owner's attached skills from the current turn and retained history", () => {
  const message = (id: string, authorUserId: string) => ({
    id,
    authorUserId,
    role: "user" as const,
    runId: null,
    createdAt: new Date(),
    blocks: [
      {
        kind: "text" as const,
        text: formatInlineSkillPrompt({ name: id, title: id, content: "Example" }),
      },
    ],
  });
  const current = message("current", "owner");
  const previous = message("previous", "owner");
  const peer = message("peer", "other");
  const attached = inlineSkillsForTurn("owner", {
    currentTurnMessage: current,
    historyMessages: [current, peer, previous, message("expired", "owner")],
    history: [previous, peer].map(({ id, role, createdAt }) => ({
      id,
      role,
      createdAt: createdAt.toISOString(),
      content: "Earlier message",
    })),
  });
  expect(attached.map((skill) => skill.name)).toEqual(["current", "previous"]);
});
