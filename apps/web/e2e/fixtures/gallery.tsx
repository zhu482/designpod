import type { MessageBlock, ThreadMessage } from "@designpod/contracts";
import { BOT_COLOR_LIST } from "@designpod/contracts";
import { instructionUpdateDiff } from "@designpod/core";
import type {
  DesignPreflightPayload,
  OpenUiAuditComparePayload,
  OpenUiInspirationWallPayload,
  OpenUiOutlineEditorPayload,
  OpenUiQuickTweakPayload,
} from "@designpod/core/openui";
import {
  buildAuditCompareOpenUi,
  buildInspirationWallOpenUi,
  buildOutlineEditorOpenUi,
  buildQuickTweakOpenUi,
  buildWebpagePreflightOpenUi,
} from "@designpod/core/openui";
import type { GroupAvatarMember } from "@designpod/ui-web";
import { Button } from "@designpod/ui-web";
import { msg } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { LoomCanvasNavigationProvider } from "../../src/lib/loom/loom-canvas-navigation";
import type { ResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { queryClient } from "../../src/lib/query/query";
import "../../src/styles.css";
import { BOT, FixtureTranscript } from "./thread-fixture";

// Every chat surface over fake data, so consistency can be checked without a backend.
// State lives in the URL (?scenario=&theme=&width=&tools=) so any view can be linked.

const SCOUT = { botId: "bot-2", name: "Scout", color: botColor("green") };
const LEDGER = { botId: "bot-3", name: "Ledger", color: botColor("red") };
const INSTRUCTIONS_BEFORE = [
  "Reply in English.",
  "Sign off as the team, never by name.",
  "Draft replies; ask before sending.",
  "Flag invoices over 500.",
  "Summarize long threads in bullets.",
  "Skip newsletters.",
  "Archive receipts after filing them.",
  "Never share calendar details.",
].join("\n");
const INSTRUCTIONS_AFTER = INSTRUCTIONS_BEFORE.replace(
  "Summarize long threads in bullets.",
  "Keep summaries to one paragraph.",
);

function botColor(id: string) {
  return BOT_COLOR_LIST.find((color) => color.id === id)!.hex;
}

let seq = 0;
function message(
  role: ThreadMessage["role"],
  blocks: MessageBlock[],
  extra: Partial<ThreadMessage> = {},
): ThreadMessage {
  seq += 1;
  return {
    id: `message-${seq}`,
    threadId: "thread-1",
    seq,
    role,
    blocks,
    ...(role === "bot" ? { botId: BOT.botId } : {}),
    createdAt: new Date(Date.UTC(2026, 9, 26, 9, seq)).toISOString(),
    ...extra,
  };
}
const user = (text: string, extra?: Partial<ThreadMessage>) =>
  message("user", [{ kind: "text", text }], extra);
const bot = (blocks: MessageBlock[], extra?: Partial<ThreadMessage>) =>
  message("bot", blocks, extra);
const say = (text: string, extra?: Partial<ThreadMessage>) => bot([{ kind: "text", text }], extra);

type Scenario = {
  id: string;
  label: string;
  messages: ThreadMessage[];
  running?: boolean;
  bots?: GroupAvatarMember[];
  /** Asks that render as no longer active instead of taking an answer. */
  inactiveAsks?: string[];
};

const greeting = user("Can you get the Q3 report ready for Monday?");
const reply = say(
  "Sure. Here's the plan:\n\n1. Pull revenue and churn from the **finance sheet**\n2. Draft the summary\n3. Send it to you for review\n\nI'll use the [Q3 template](https://example.test/template) and `report.md` as the starting point.",
);
const conversation: Scenario = {
  id: "conversation",
  label: "Conversation",
  messages: [
    greeting,
    reply,
    user("Keep the summary short.", {
      replyToMessageId: reply.id,
      replyQuote: "Draft the summary",
      replyPreview: { role: "bot", botId: BOT.botId, text: "Draft the summary" },
    }),
    say("Got it, one paragraph."),
    bot([
      {
        kind: "card",
        lines: [
          { k: "Report", v: "Q3 summary" },
          { k: "Due", v: "Monday 9:00" },
          { k: "Reviewer", v: "You" },
        ],
      },
    ]),
    bot([{ kind: "meta", text: "Reminder set for Monday 8:30" }]),
    say(
      "| Metric | Q2 | Q3 |\n| --- | ---: | ---: |\n| Revenue | 1.2M | 1.4M |\n| Churn | 3.1% | 2.7% |\n\n```ts\nconst growth = (q3 - q2) / q2;\n```",
    ),
  ],
};

const options = bot([
  {
    kind: "ask",
    text: "Hi there! I'm Chief. What do you want me to help with?",
    status: "pending",
    actions: [
      { id: "lead", label: "Lead and coordinate my team's work" },
      { id: "research", label: "Research and summarize information" },
      { id: "plan", label: "Plan and track projects" },
      { id: "other", label: "Something else (I'll type it)" },
    ],
  },
]);
const stale = bot([
  {
    kind: "ask",
    text: "Which calendar should I use?",
    status: "pending",
    actions: [
      { id: "work", label: "Work" },
      { id: "personal", label: "Personal" },
    ],
  },
]);
const questions: Scenario = {
  id: "questions",
  label: "Questions",
  inactiveAsks: [stale.id],
  messages: [
    options,
    bot([
      {
        kind: "ask",
        text: "Which city should I use?",
        status: "answered",
        answer: "seoul",
        actions: [
          { id: "berlin", label: "Berlin" },
          { id: "seoul", label: "Seoul" },
        ],
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "Where should we meet?",
        status: "answered",
        answer: "Paris",
        actions: [
          { id: "berlin", label: "Berlin" },
          { id: "seoul", label: "Seoul" },
        ],
      },
    ]),
    user("Paris"),
    stale,
    bot([
      {
        kind: "ask",
        text: "Here's the reply I drafted. Send it?",
        detail: "Thanks Sam, Tuesday at 2 pm works for me.",
        detailFormat: "text",
        status: "pending",
      },
    ]),
    bot([
      {
        kind: "choice",
        question: "What do you want me on first?",
        options: [
          { id: "inbox", letter: "A", label: "Inbox & email" },
          { id: "calendar", letter: "B", label: "Calendar" },
          { id: "research", letter: "C", label: "Research" },
        ],
      },
    ]),
    bot([
      {
        kind: "choice",
        question: "How often should I check in?",
        options: [
          { id: "daily", letter: "A", label: "Daily" },
          { id: "weekly", letter: "B", label: "Weekly" },
        ],
        answerId: "weekly",
      },
    ]),
  ],
};

const approvalActions = [
  { id: "allow", label: "Allow once" },
  { id: "always", label: "Always allow this tool" },
  { id: "deny", label: "Deny" },
];
const batchedAppAction: Scenario = {
  id: "batched-app-action",
  label: "Batched app action",
  messages: [
    bot([
      {
        kind: "ask",
        approvalEffectId: "batch-effect",
        text: "Allow Googledrive create file, Gmail send email?",
        detail:
          "Googledrive create file\nFile name: Workshop notes.txt\n\nGmail send email\nTo email: sam@example.test\n\nGoogledrive create file\nText content: The workshop starts at ten on Friday. We will review the sample designs and choose two to prototype. Please bring a sketch and one question for the group. After the session, we will collect feedback and share the next steps.",
        status: "pending",
        actions: approvalActions,
      },
    ]),
  ],
};
const approvals: Scenario = {
  id: "approvals",
  label: "Approvals",
  messages: [
    bot(
      [
        {
          kind: "ask",
          text: "Gmail",
          approvalEffectId: "draft-effect",
          status: "pending",
          actions: [
            { id: "allow", label: "Send" },
            { id: "deny", label: "Discard" },
          ],
          outgoingDraft: {
            source: "Gmail",
            keys: { to: "recipient_email", subject: "subject", body: "body" },
            values: {
              kind: "email",
              to: "sam@example.test",
              subject: "Friday handoff",
              body: "Hi Sam,\n\nThe report is ready for review. Could you take a look before Friday?\n\nThanks!",
            },
          },
        },
      ],
      { runId: "draft-run" },
    ),
    // A tool's server asking mid-call; its text is the server's, so markdown stays literal.
    bot([
      {
        kind: "tool_question",
        question: {
          source: "Tool gateway",
          message: "Run **send_email** to sam@example.test?",
          fields: [
            { name: "approve", label: "Approve this call", required: true, type: "boolean" },
            {
              name: "reason",
              label: "Reason",
              description: "Shown in the audit log",
              required: false,
              type: "text",
              maxLength: 200,
            },
            {
              name: "scope",
              label: "Scope",
              required: true,
              type: "choice",
              options: [
                { value: "once", label: "This call" },
                { value: "session", label: "This session" },
              ],
            },
          ],
        },
        status: "pending",
        expiresAt: "2026-10-26T09:10:00.000Z",
        publicKey: "gallery-key",
      },
    ]),
    bot([
      {
        kind: "tool_question",
        question: { source: "Tool gateway", message: "Delete the draft?", fields: [] },
        status: "declined",
        expiresAt: "2026-10-26T09:10:00.000Z",
        publicKey: "gallery-key",
      },
    ]),
    bot([
      {
        kind: "ask",
        approvalEffectId: "effect-1",
        text: "Send this email from your inbox?",
        detail: "To: sam@example.test\nSubject: Re: Q3 report\n\nAttached is the draft.",
        status: "pending",
        actions: approvalActions,
      },
    ]),
    bot([
      {
        kind: "ask",
        approvalEffectId: "effect-2",
        text: "Open a page on example.test?",
        site: "example.test",
        status: "pending",
        actions: approvalActions,
      },
    ]),
    bot([
      {
        // As the adapters' purchase card words a pay click, with the order lines the page lists.
        kind: "ask",
        approvalEffectId: "effect-6",
        text: "Pay on freshcart.test?",
        detail: [
          'Button: "Place order"',
          "Bananas × 6: $3.00",
          "Oat milk 1L × 2: $8.40",
          "Delivery: $6.00",
          "Total on the page: $17.40",
          "The button label, items and total are read from the page. The bot has not checked them.",
        ].join("\n"),
        detailFormat: "text",
        receipt: {
          button: "Place order",
          items: [
            { name: "Bananas × 6", amount: "$3.00" },
            { name: "Oat milk 1L × 2", amount: "$8.40" },
            { name: "Delivery", amount: "$6.00" },
          ],
          amount: "$17.40",
          amountSource: "page",
        },
        status: "pending",
        actions: [
          { id: "allow", label: "Allow once" },
          { id: "deny", label: "Deny" },
        ],
      },
    ]),
    bot([
      {
        kind: "ask",
        approvalEffectId: "effect-3",
        text: "Create the space Marketing?",
        status: "pending",
        actions: [
          { id: "allow", label: "Create space", outcome: "created" },
          { id: "deny", label: "Cancel", outcome: "cancelled" },
        ],
      },
    ]),
    bot([
      {
        kind: "ask",
        approvalEffectId: "effect-5",
        text: "Update instructions?",
        status: "pending",
        instructionUpdate: {
          botId: BOT.botId,
          before: INSTRUCTIONS_BEFORE,
          after: INSTRUCTIONS_AFTER,
          reason: "You asked for shorter summaries.",
        },
        detail: instructionUpdateDiff(INSTRUCTIONS_BEFORE, INSTRUCTIONS_AFTER),
        detailFormat: "code",
        actions: [
          { id: "allow", label: "Apply" },
          { id: "deny", label: "Dismiss" },
        ],
      },
    ]),
    bot([
      {
        kind: "ask",
        approvalEffectId: "effect-6",
        text: "Update “Groceries”?",
        routineUpdate: {
          changes: [
            {
              field: "schedule",
              before: "Every Monday at 10:00 AM",
              after: "Every Monday at 11:00 AM",
            },
            {
              field: "prompt",
              before: "Order the usual groceries",
              after: "Order the usual groceries\nSkip cheddar when it is out of stock",
            },
          ],
        },
        status: "pending",
        actions: approvalActions,
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "Instructions updated",
        status: "answered",
        answer: "allow",
        instructionUpdate: {
          botId: BOT.botId,
          before: "Reply in English.",
          after: "Reply in English. Be brief.",
          reason: "You asked for brevity.",
          undoVersionId: "version-1",
        },
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "Settings updated",
        status: "answered",
        settingsUpdate: {
          botId: BOT.botId,
          before: { modelProvider: "anthropic", modelId: "claude-haiku-5.5", thinkingLevel: "low" },
          after: {
            modelProvider: "anthropic",
            modelId: "claude-sonnet-5.5",
            thinkingLevel: "high",
          },
        },
      },
    ]),
    bot([
      {
        kind: "ask",
        approvalEffectId: "effect-4",
        text: "Delete 12 archived files?",
        status: "answered",
        answer: "deny",
        actions: approvalActions,
      },
    ]),
  ],
};

const secrets: Scenario = {
  id: "secrets",
  label: "Secrets",
  messages: [
    bot([
      {
        kind: "ask",
        text: "Enter the code sent to your phone.",
        input: "secret",
        purpose: "otp",
        status: "pending",
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "Repository access token for example/project (needs permission to read issues, edit files, and open pull requests)",
        input: "secret",
        purpose: "api_key",
        credential: { name: "repo-token", origin: "", auth: { type: "command" } },
        status: "pending",
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "Sign in to the vendor portal.",
        input: "secret",
        purpose: "password",
        credential: {
          name: "vendor-portal",
          origin: "https://portal.example.test",
          auth: { type: "login" },
        },
        loginFields: ["ID number", "Phone number", "PIN"],
        status: "pending",
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "Enter the code sent to your phone.",
        input: "secret",
        purpose: "otp",
        status: "answered",
        answer: "",
      },
    ]),
  ],
};

const working: Scenario = {
  id: "working",
  label: "Working",
  running: true,
  messages: [
    user("Find time with Sam next week."),
    bot([
      {
        kind: "steps",
        steps: [
          { label: "Open calendar", count: 1 },
          { label: "Read events", count: 3 },
          { label: "Search inbox", count: 2 },
        ],
        durationMs: 8_200,
      },
    ]),
    bot([
      {
        kind: "subagent",
        agentId: "agent-1",
        name: "Researcher",
        task: "Compare three venues",
        status: "completed",
        result: "The Loft is cheapest and free on Tuesday.",
      },
    ]),
    bot([
      {
        kind: "subagent",
        agentId: "agent-2",
        name: "Writer",
        task: "Draft the invite",
        status: "running",
        progress: "Writing the second paragraph",
      },
    ]),
    bot([
      {
        kind: "subagent",
        agentId: "agent-3",
        name: "Booker",
        task: "Reserve the room",
        status: "failed",
        result: "The booking site timed out.",
      },
    ]),
    bot([
      {
        kind: "cloud_agent",
        agentId: "cloud-1",
        title: "Fix flaky calendar test",
        status: "running",
        url: "https://example.test/agents/cloud-1",
        branch: "fix/calendar-test",
      },
    ]),
    bot([
      {
        kind: "cloud_agent",
        agentId: "cloud-2",
        title: "Add CSV export",
        status: "finished",
        url: "https://example.test/agents/cloud-2",
        prUrl: "https://example.test/pull/42",
      },
    ]),
    bot(
      [
        {
          kind: "computer",
          state: "Needs you",
          text: "Sign in to Harbor Bookings, then hand it back.",
        },
      ],
      { runId: "run-sign-in" },
    ),
    bot([{ kind: "computer", state: "Working", text: "Filling in the booking form." }]),
    bot([
      { kind: "computer", state: "Done", text: "Sign in to the booking site, then hand it back." },
    ]),
    bot([{ kind: "progress", text: "Checking Sam's calendar…" }]),
  ],
};

const team: Scenario = {
  id: "team",
  label: "Team",
  bots: [BOT, SCOUT, LEDGER],
  messages: [
    user("Plan the offsite with the team."),
    bot([
      {
        kind: "bot_message_sent",
        toBotId: SCOUT.botId,
        toBotName: SCOUT.name,
        text: "Find three venues near the office.",
        intent: "request",
      },
    ]),
    message("user", [
      {
        kind: "bot_message_received",
        fromBotId: SCOUT.botId,
        fromBotName: SCOUT.name,
        text: "The Loft, Harbor Hall and Pine Room are free.",
        intent: "result",
      },
    ]),
    bot([
      {
        kind: "handoff",
        fromBotId: BOT.botId,
        toBotId: LEDGER.botId,
        text: "Budget check",
      },
    ]),
    say("The Loft fits the budget.", { botId: LEDGER.botId }),
    bot([
      {
        kind: "channel_message",
        provider: "telegram",
        channelId: "channel-1",
        fromAddress: "@sam",
        fromLabel: "Sam",
        text: "Tuesday works for me",
      },
    ]),
    bot([{ kind: "child_bot", botId: SCOUT.botId, name: SCOUT.name, status: "created" }]),
    bot([{ kind: "child_bot", botId: LEDGER.botId, name: LEDGER.name, status: "archived" }]),
  ],
};

const routine = (
  change: "created" | "updated" | "enabled" | "disabled" | "deleted",
  name: string,
) => message("system", [{ kind: "routine_event", change, name }]);
const routines: Scenario = {
  id: "routines",
  label: "Routine changes",
  messages: [
    user("Remind me to stretch every morning."),
    routine("created", "Morning stretch"),
    say("Done. I'll remind you at 8:00 every day."),
    routine("updated", "Morning stretch"),
    routine("updated", "Morning stretch"),
    routine("disabled", "Morning stretch"),
    routine("enabled", "Morning stretch"),
    say("Back on."),
    routine("deleted", "Morning stretch"),
  ],
};

const feedback: Scenario = {
  id: "feedback",
  label: "Feedback receipt",
  messages: [
    user("Send a bug report about the blank preview."),
    bot([
      {
        kind: "feedback_receipt",
        reportId: "example-report-1",
        reportKind: "bug",
        description: "The preview stayed blank after I opened a file.",
      },
    ]),
  ],
};

const rich: Scenario = {
  id: "rich",
  label: "Rich content",
  messages: [
    message("user", [
      { kind: "image", artifactId: "image-1", mimeType: "image/svg+xml", name: "whiteboard.svg" },
    ]),
    bot([
      {
        kind: "file",
        artifactId: "file-1",
        mimeType: "application/pdf",
        name: "q3-report.pdf",
        size: 184_320,
      },
    ]),
    bot([
      {
        kind: "chart",
        name: "Revenue by month",
        spec: { marks: [{ type: "barY", options: { x: "month", y: "revenue" } }] },
        data: [
          { month: "Jul", revenue: 410 },
          { month: "Aug", revenue: 465 },
          { month: "Sep", revenue: 520 },
        ],
      },
    ]),
    bot([
      {
        kind: "app_connect",
        provider: "notion",
        name: "Notion",
        description: "Read and update your pages",
        logo: null,
        status: "pending",
      },
    ]),
    bot([
      {
        kind: "app_connect",
        provider: "linear",
        name: "Linear",
        description: "Track issues",
        logo: null,
        status: "connected",
      },
    ]),
    bot([
      {
        kind: "mcp_approval",
        name: "Weather",
        serverId: "server-1",
        transport: "streamable_http",
        endpoint: "https://weather.example.test/mcp",
        needsOAuth: false,
        status: "pending",
      },
    ]),
    bot([
      {
        kind: "skill_draft",
        skillId: "skill-1",
        name: "Weekly report",
        goal: "Send a summary of the week every Friday",
        playbook: {
          whenToUse: "Fridays at 4 pm",
          inputs: ["Calendar", "Inbox"],
          steps: ["Collect the week's meetings", "Summarize decisions", "Email the summary"],
          howToCheck: "Every meeting is covered",
          whatToReturn: "A short email",
          approvalBoundaries: "Ask before sending",
          failureHandling: "Tell me what was missing",
        },
        status: "draft",
      },
    ]),
  ],
};

// Call messages carry their callId; the transcript groups a call's turns into one card.
const calls: Scenario = {
  id: "calls",
  label: "Calls",
  messages: [
    bot(
      [
        {
          kind: "voice_call",
          callId: "call-paginated",
          title: "Deploy check",
          farewell: "Bye",
          durationSeconds: 125,
        },
      ],
      { callId: "call-paginated", runId: "run-paginated" },
    ),
    say("Here is the deployment checklist.", { runId: "run-paginated" }),
    bot(
      [
        {
          kind: "call_request",
          callId: "call-1",
          reason: "The venue needs an answer today",
          opening: "Hi, quick question about the venue.",
          status: "ringing",
          expiresAt: "2099-01-01T00:00:00.000Z",
        },
      ],
      { callId: "call-1" },
    ),
    bot(
      [
        {
          kind: "call_request",
          callId: "call-2",
          reason: "Confirm the budget",
          opening: "Hi, about the budget.",
          status: "missed",
          expiresAt: "2026-10-26T09:30:00.000Z",
        },
      ],
      { callId: "call-2" },
    ),
    user("Can we go over the offsite?", { callId: "call-3", runId: "run-3" }),
    say("Sure. The Loft is booked for Tuesday.", { callId: "call-3", runId: "run-3" }),
    bot(
      [
        {
          kind: "voice_call",
          callId: "call-3",
          title: "Offsite planning",
          farewell: "Talk soon.",
          durationSeconds: 184,
        },
      ],
      { callId: "call-3" },
    ),
  ],
};

// Every markdown style a reply can use, so type and weight changes can be judged in one place.
const textStyles: Scenario = {
  id: "text-styles",
  label: "Text styles",
  messages: [
    user("Show me the text styles you can use."),
    say(
      [
        "# Heading 1",
        "## Heading 2",
        "### Heading 3",
        "A plain paragraph that runs long enough to wrap, so line height and measure show the way a real answer reads.",
        "**Bold**, *italic*, ***bold italic***, ~~strikethrough~~, `inline code` and a [link](https://example.test).",
        String.raw`The area of a circle with radius $r$ is $A = \pi r^2$. Its circumference is:`,
        String.raw`\[C = 2\pi r\]`,
        "> A blockquote that also runs long enough to wrap onto a second line.",
        "- A bullet\n- Another bullet\n  - A nested bullet",
        "1. **A bold lead-in:** then the rest of the item, long enough to wrap.\n2. A second item",
        "| Plan | Price |\n| --- | --- |\n| Free | $0 |\n| Pro | $20 |",
        '```\nconst greeting = "hello";\n```',
        "---",
        "A closing paragraph after a rule.",
      ].join("\n\n"),
    ),
  ],
};

function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const PREFLIGHT_COVER_MIST = encodeSvgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#F5F5F7"/><rect x="18" y="16" width="284" height="24" rx="12" fill="#FFFFFF" stroke="#E6E7EB"/><circle cx="32" cy="28" r="5" fill="#141518"/><rect x="44" y="25" width="46" height="6" rx="3" fill="#141518" opacity="0.75"/><rect x="246" y="21" width="46" height="14" rx="7" fill="#141518"/><rect x="18" y="52" width="166" height="130" rx="14" fill="#FFFFFF" stroke="#E6E7EB"/><rect x="34" y="72" width="110" height="12" rx="4" fill="#141518"/><rect x="34" y="92" width="132" height="7" rx="3.5" fill="#141518" opacity="0.28"/><rect x="34" y="106" width="98" height="7" rx="3.5" fill="#141518" opacity="0.2"/><rect x="34" y="138" width="70" height="24" rx="12" fill="#141518"/><rect x="196" y="52" width="106" height="130" rx="14" fill="#EAE7F2"/><circle cx="249" cy="112" r="34" fill="#C7BEDB" opacity="0.75"/><circle cx="268" cy="136" r="22" fill="#F0B699" opacity="0.65"/></svg>`,
);

const PREFLIGHT_COVER_OBSIDIAN = encodeSvgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#121316"/><rect x="18" y="16" width="284" height="24" rx="12" fill="#1A1C22" stroke="#2B2E38"/><circle cx="32" cy="28" r="5" fill="#F5F5F7"/><rect x="44" y="25" width="52" height="6" rx="3" fill="#F5F5F7" opacity="0.8"/><rect x="246" y="21" width="46" height="14" rx="7" fill="#F5F5F7"/><rect x="18" y="52" width="284" height="76" rx="14" fill="#1A1C22" stroke="#2B2E38"/><rect x="36" y="70" width="128" height="12" rx="4" fill="#F5F5F7"/><rect x="36" y="90" width="176" height="7" rx="3.5" fill="#9EA3B0" opacity="0.65"/><rect x="18" y="138" width="90" height="44" rx="10" fill="#1A1C22" stroke="#2B2E38"/><rect x="115" y="138" width="90" height="44" rx="10" fill="#1A1C22" stroke="#2B2E38"/><rect x="212" y="138" width="90" height="44" rx="10" fill="#232736" stroke="#3E4663"/></svg>`,
);

const PREFLIGHT_COVER_ATELIER = encodeSvgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#F6F1EA"/><rect x="24" y="22" width="84" height="8" rx="4" fill="#241E1A" opacity="0.7"/><line x1="24" y1="42" x2="296" y2="42" stroke="#DDD3C5"/><rect x="24" y="58" width="142" height="116" rx="12" fill="#E8DCCB"/><circle cx="95" cy="116" r="32" fill="#C98A63" opacity="0.72"/><rect x="182" y="64" width="96" height="11" rx="3" fill="#241E1A"/><rect x="182" y="84" width="110" height="6" rx="3" fill="#241E1A" opacity="0.35"/><rect x="182" y="96" width="88" height="6" rx="3" fill="#241E1A" opacity="0.25"/><rect x="182" y="138" width="76" height="24" rx="12" fill="#241E1A"/></svg>`,
);

const GALLERY_OPENUI_PREFLIGHT: DesignPreflightPayload = {
  schema: "designpod.preflight.v1",
  heading: "确认视觉方向后开始生成",
  channel: "website",
  defaultDirectionId: "preset-ethereal-mist-obsidian",
  defaultViewport: "desktop",
  defaultTone: "light",
  directions: [
    {
      id: "preset-ethereal-mist-obsidian",
      name: "极简雾感工作室",
      source: "official",
      subtitle: "无衬线 · 浅色",
      thumbnailUrl: PREFLIGHT_COVER_MIST,
      palette: ["#F5F5F7", "#FFFFFF", "#141518", "#C7BEDB"],
      tone: "light",
      recommended: true,
    },
    {
      id: "preset-obsidian-hardware",
      name: "黑曜石工业风",
      source: "official",
      subtitle: "几何字体 · 深色",
      thumbnailUrl: PREFLIGHT_COVER_OBSIDIAN,
      palette: ["#121316", "#1A1C22", "#F5F5F7", "#818CF8"],
      tone: "dark",
    },
    {
      id: "preset-warm-atelier",
      name: "暖纸社论画册",
      source: "custom",
      subtitle: "衬线排版 · 浅色",
      thumbnailUrl: PREFLIGHT_COVER_ATELIER,
      palette: ["#F6F1EA", "#E8DCCB", "#241E1A", "#C98A63"],
      tone: "light",
    },
  ],
  assets: [
    {
      id: "asset-brand-logo",
      title: "烘焙品牌 Logo.svg",
      kind: "image",
      selectedByDefault: true,
    },
    {
      id: "asset-hero-bean",
      title: "手冲主视觉实拍.png",
      kind: "image",
      selectedByDefault: false,
    },
  ],
  execution: {
    agentId: BOT.botId,
    projectId: "proj-gallery",
    outputPath: "outputs/pages/coffee-brand.html",
    prompt: "帮我给精品咖啡烘焙品牌做一个官网首页",
    title: "精品咖啡品牌官网",
    channel: "website",
  },
};

const GALLERY_OPENUI_PPT_PREFLIGHT: DesignPreflightPayload = {
  schema: "designpod.preflight.v1",
  heading: "确认演示风格与页数后开始生成",
  channel: "presentation",
  defaultDirectionId: "ppt-swiss",
  defaultViewport: "desktop",
  defaultTone: "light",
  defaultPptPace: "keynote",
  defaultPptSlides: 8,
  directions: [
    {
      id: "ppt-swiss",
      name: "瑞士网格画册",
      source: "official",
      subtitle: "社论排版 · 浅色",
      thumbnailUrl: PREFLIGHT_COVER_MIST,
      palette: ["#F7F7F5", "#FFFFFF", "#141518", "#D9483B"],
      tone: "light",
      recommended: true,
    },
    {
      id: "ppt-keynote",
      name: "科技发布会",
      source: "official",
      subtitle: "曜石暗底 · 焦点视觉",
      thumbnailUrl: PREFLIGHT_COVER_OBSIDIAN,
      palette: ["#111216", "#1B1D24", "#F5F5F7", "#60A5FA"],
      tone: "dark",
    },
    {
      id: "ppt-editorial",
      name: "暖调品牌画册",
      source: "custom",
      subtitle: "静奢留白 · 浅色",
      thumbnailUrl: PREFLIGHT_COVER_ATELIER,
      palette: ["#F6F1EA", "#E8DCCB", "#241E1A", "#C98A63"],
      tone: "light",
    },
  ],
  assets: [],
  execution: {
    agentId: BOT.botId,
    projectId: "proj-gallery",
    outputPath: "outputs/presentations/pitch-deck.html",
    prompt: "做一份 DesignPod 融前路演 PPT",
    title: "DesignPod 路演演示",
    channel: "presentation",
  },
};

const GALLERY_OPENUI_IMAGE_PREFLIGHT: DesignPreflightPayload = {
  schema: "designpod.preflight.v1",
  heading: "确认光影构图与画幅后出图",
  channel: "image",
  defaultDirectionId: "img-studio",
  defaultViewport: "desktop",
  defaultTone: "light",
  defaultImageAspect: "3:4",
  defaultImageCount: 2,
  directions: [
    {
      id: "img-studio",
      name: "棚拍柔光静物",
      source: "official",
      subtitle: "克制构图 · 质感主体",
      thumbnailUrl: PREFLIGHT_COVER_ATELIER,
      palette: ["#ECEAE6", "#FAF9F7", "#1E1C1A", "#C8A98E"],
      tone: "light",
      recommended: true,
    },
    {
      id: "img-noir",
      name: "先锋高对比海报",
      source: "official",
      subtitle: "暗调光影 · 强张力",
      thumbnailUrl: PREFLIGHT_COVER_OBSIDIAN,
      palette: ["#161618", "#242429", "#F8F8F8", "#F0B699"],
      tone: "dark",
    },
    {
      id: "img-daylight",
      name: "日光建筑空间",
      source: "custom",
      subtitle: "通透光影 · 留白呼吸",
      thumbnailUrl: PREFLIGHT_COVER_MIST,
      palette: ["#F2F4F7", "#FFFFFF", "#19212C", "#94A3B8"],
      tone: "light",
    },
  ],
  assets: [
    {
      id: "asset-product-bag",
      title: "咖啡豆礼盒实拍.png",
      kind: "image",
      selectedByDefault: true,
    },
  ],
  execution: {
    agentId: BOT.botId,
    projectId: "proj-gallery",
    outputPath: "outputs/pages/poster.html",
    prompt: "生成秋季精品咖啡新品主视觉海报",
    title: "秋季新品主视觉海报",
    channel: "image",
  },
};

const GALLERY_INSPIRATION_WALL: OpenUiInspirationWallPayload = {
  schema: "designpod.inspiration-wall.v1",
  heading: "勾选本次创作要参考的灵感与规范",
  agentId: BOT.botId,
  projectId: "proj-gallery",
  items: [
    {
      id: "ins-1",
      title: "极简雾感工作室",
      tag: "SaaS 官网",
      tone: "light",
      kind: "design-system",
      thumbnailUrl: PREFLIGHT_COVER_MIST,
      palette: ["#F5F5F7", "#FFFFFF", "#141518", "#C7BEDB"],
      selectedByDefault: true,
    },
    {
      id: "ins-2",
      title: "黑曜石硬件发布页",
      tag: "深色工业风",
      tone: "dark",
      kind: "inspiration",
      thumbnailUrl: PREFLIGHT_COVER_OBSIDIAN,
      palette: ["#121316", "#1A1C22", "#F5F5F7", "#818CF8"],
      selectedByDefault: false,
    },
    {
      id: "ins-3",
      title: "暖纸咖啡品牌画册",
      tag: "杂志社论风",
      tone: "light",
      kind: "inspiration",
      thumbnailUrl: PREFLIGHT_COVER_ATELIER,
      palette: ["#F6F1EA", "#E8DCCB", "#241E1A", "#C98A63"],
      selectedByDefault: true,
    },
    {
      id: "ins-4",
      title: "冷灰网格作品集",
      tag: "模块化网格",
      tone: "light",
      kind: "design-system",
      thumbnailUrl: PREFLIGHT_COVER_MIST,
      palette: ["#F3F5F8", "#FFFFFF", "#181B22", "#93C5FD"],
      selectedByDefault: false,
    },
  ],
};

const GALLERY_AUDIT_COMPARE: OpenUiAuditComparePayload = {
  schema: "designpod.audit-compare.v1",
  heading: "选定胜出版本并勾选需要局部修复的项",
  agentId: BOT.botId,
  projectId: "proj-gallery",
  cardId: "card-coffee-1",
  outputPath: "outputs/pages/coffee-brand.html",
  defaultWinnerId: "ver-b",
  versions: [
    {
      id: "ver-a",
      label: "版本 A · 暖调画册",
      score: 84,
      thumbnailUrl: PREFLIGHT_COVER_ATELIER,
    },
    {
      id: "ver-b",
      label: "版本 B · 极简雾感",
      score: 94,
      thumbnailUrl: PREFLIGHT_COVER_MIST,
      recommended: true,
    },
  ],
  issues: [
    {
      id: "fix-1",
      title: "副标题字色对比度偏低（3.1:1 提升至 5.2:1）",
      category: "可读性",
      severity: "high",
      selectedByDefault: true,
    },
    {
      id: "fix-2",
      title: "1280px 宽下第 3 列特性卡片轻微溢出 12px",
      category: "布局",
      severity: "high",
      selectedByDefault: true,
    },
    {
      id: "fix-3",
      title: "页脚底部安全留白偏紧（增加 16px 呼吸感）",
      category: "节奏",
      severity: "low",
      selectedByDefault: false,
    },
  ],
};

const GALLERY_QUICK_TWEAK: OpenUiQuickTweakPayload = {
  schema: "designpod.quick-tweak.v1",
  title: "精品咖啡品牌官网首页",
  kindLabel: "网页",
  agentId: BOT.botId,
  projectId: "proj-gallery",
  cardId: "card-coffee-1",
  outputPath: "outputs/pages/coffee-brand.html",
  prompt: "精品咖啡品牌官网首页",
  thumbnailUrl: PREFLIGHT_COVER_MIST,
  defaultTone: "light",
  defaultAccent: "#141518",
  accents: ["#141518", "#2563EB", "#059669", "#C2410C"],
  defaultRatio: "16:9",
  ratios: ["16:9", "9:16", "3:4"],
};

const GALLERY_QUICK_TWEAK_IMAGE: OpenUiQuickTweakPayload = {
  schema: "designpod.quick-tweak.v1",
  title: "手冲咖啡棚拍主视觉",
  kindLabel: "图片",
  agentId: BOT.botId,
  projectId: "proj-gallery",
  cardId: "canvas-img-1",
  outputPath: "outputs/images/coffee-hero.png",
  prompt: "手冲咖啡棚拍主视觉海报",
  thumbnailUrl: PREFLIGHT_COVER_ATELIER,
  defaultTone: "light",
  defaultAccent: "#C2410C",
  accents: ["#C2410C", "#141518", "#0F766E", "#7C3AED"],
  defaultRatio: "3:4",
  ratios: ["3:4", "1:1", "16:9"],
};

const GALLERY_OUTLINE_EDITOR: OpenUiOutlineEditorPayload = {
  schema: "designpod.outline-editor.v1",
  heading: "确认演示大纲骨架",
  format: "presentation",
  agentId: BOT.botId,
  projectId: "proj-gallery",
  outputPath: "outputs/presentations/pitch-deck.html",
  prompt: "制作 DesignPod 融前路演演示文稿",
  title: "DesignPod 路演 PPT",
  slides: [
    { id: "s1", title: "封面：DesignPod 一站式 AI 设计工作台", enabled: true },
    { id: "s2", title: "行业痛点：对话与画布割裂、盲抽返工率高", enabled: true },
    { id: "s3", title: "核心方案：OpenUI 前置锚定 + 画布五层引擎", enabled: true },
    { id: "s4", title: "商业定价与团队协作版规划", enabled: false },
    { id: "s5", title: "开源增长路线图与里程碑", enabled: true },
  ],
};

const DESIGN_BOT = [{ botId: BOT.botId, name: "设计总监", color: BOT.color }];

const openUiPreflight: Scenario = {
  id: "openui",
  label: "OpenUI Preflight",
  bots: DESIGN_BOT,
  messages: [
    user("帮我给精品咖啡烘焙品牌做一个官网首页。"),
    message("bot", [
      {
        kind: "text",
        text: "我已从规范库匹配了 3 个最贴题的视觉方向，并顺手找到了你个人库里的品牌素材。确认或切换方向后直接开跑：",
      },
      {
        kind: "openui",
        source: buildWebpagePreflightOpenUi(GALLERY_OPENUI_PREFLIGHT),
        data: GALLERY_OPENUI_PREFLIGHT as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
    user("再帮我做一份 DesignPod 路演 PPT，还有秋季咖啡海报。"),
    message("bot", [
      {
        kind: "openui",
        source: buildWebpagePreflightOpenUi(GALLERY_OPENUI_PPT_PREFLIGHT),
        data: GALLERY_OPENUI_PPT_PREFLIGHT as unknown as Record<string, unknown>,
        status: "pending",
      },
      {
        kind: "openui",
        source: buildWebpagePreflightOpenUi(GALLERY_OPENUI_IMAGE_PREFLIGHT),
        data: GALLERY_OPENUI_IMAGE_PREFLIGHT as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
    message("bot", [
      {
        kind: "openui",
        source: buildWebpagePreflightOpenUi(GALLERY_OPENUI_PREFLIGHT),
        data: GALLERY_OPENUI_PREFLIGHT as unknown as Record<string, unknown>,
        status: "submitted",
        summary: "极简雾感工作室 · 桌面端 · 浅色 · 1 项品牌素材",
        resultCardId: "card-coffee-1",
      },
    ]),
  ],
};

const openUiInspiration: Scenario = {
  id: "openui-inspiration",
  label: "OpenUI Inspiration",
  bots: DESIGN_BOT,
  messages: [
    user("帮我从灵感库和设计规范库挑几个极简风参考，我想选两张带进画布。"),
    message("bot", [
      {
        kind: "text",
        text: "已为你筛出 4 组高匹配参考，可以直接按明暗筛选、勾选后设为参考或一键推上画布：",
      },
      {
        kind: "openui",
        source: buildInspirationWallOpenUi(GALLERY_INSPIRATION_WALL),
        data: GALLERY_INSPIRATION_WALL as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
  ],
};

const openUiAudit: Scenario = {
  id: "openui-audit",
  label: "OpenUI Audit",
  bots: DESIGN_BOT,
  messages: [
    user("刚才两版官网首屏哪个更稳？顺便帮我做一次自动视觉体检。"),
    message("bot", [
      {
        kind: "text",
        text: "自动视觉审计已完成：版本 B 整体得分更高（94 分），勾选下面需要局部修复的瑕疵即可定向精修：",
      },
      {
        kind: "openui",
        source: buildAuditCompareOpenUi(GALLERY_AUDIT_COMPARE),
        data: GALLERY_AUDIT_COMPARE as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
  ],
};

const openUiTweak: Scenario = {
  id: "openui-tweak",
  label: "OpenUI Quick Tweak",
  bots: DESIGN_BOT,
  messages: [
    user("现在的画布预览卡和加上「底部轻调栏」之后有什么区别？"),
    message("bot", [
      {
        kind: "text",
        text: "**现状（现在的真实原生画布预览卡）**：只能点缩略图放大或点「画布 ↗」跳转，想改深色/换主色/换比例还得重新打字：\n\n[手冲咖啡棚拍主视觉](canvas:proj-gallery/canvas-img-1)",
      },
    ]),
    message("bot", [
      {
        kind: "text",
        text: "**加上 #3「底部轻调栏」之后（网页产物）**：完全沿用上面的原生画布卡，只用一根细分割线在底部接出常用微调项，不用打字直接点「出新变体」：",
      },
      {
        kind: "openui",
        source: buildQuickTweakOpenUi(GALLERY_QUICK_TWEAK),
        data: GALLERY_QUICK_TWEAK as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
    message("bot", [
      {
        kind: "text",
        text: "**加上 #3「底部轻调栏」之后（图片产物）**：同样贴在成品卡底下，顺手切比例、换光影氛围再来一版：",
      },
      {
        kind: "openui",
        source: buildQuickTweakOpenUi(GALLERY_QUICK_TWEAK_IMAGE),
        data: GALLERY_QUICK_TWEAK_IMAGE as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
  ],
};

const openUiOutline: Scenario = {
  id: "openui-outline",
  label: "OpenUI Outline",
  bots: DESIGN_BOT,
  messages: [
    user("先帮我排一份 5 页 DesignPod 路演 PPT 大纲，我想调一下顺序再出稿。"),
    message("bot", [
      {
        kind: "text",
        text: "大纲骨架已排好，你可以直接在行内改标题、开关页面或上下调序，定完一次性出全套：",
      },
      {
        kind: "openui",
        source: buildOutlineEditorOpenUi(GALLERY_OUTLINE_EDITOR),
        data: GALLERY_OUTLINE_EDITOR as unknown as Record<string, unknown>,
        status: "pending",
      },
    ]),
  ],
};

const multimodalAsk: Scenario = {
  id: "multimodal-ask",
  label: "Multimodal Ask",
  bots: DESIGN_BOT,
  messages: [
    user(
      "帮我做一套精品咖啡烘焙品牌的官网首屏，先给我几个方向选一下，我顺便把画布里的素材带进来。",
    ),
    bot([
      {
        kind: "ask",
        text: "请选 1–2 个偏好的视觉方向，也可以直接附带当前画布或个人素材库里的参考资产：",
        status: "pending",
        allowMultiple: true,
        allowCustomInput: true,
        assetPicker: {
          enabled: true,
          sources: ["canvas", "library", "upload"],
          kinds: ["all"],
          maxItems: 4,
          label: "附带参考素材（最多 4 项）",
        },
        actions: [
          {
            id: "dir-mist",
            label: "薄雾极简",
            description: "Inter · 浅色 · 呼吸感留白与细描边",
            imageUrl: PREFLIGHT_COVER_MIST,
            colors: ["#F5F5F7", "#FFFFFF", "#141518", "#5E6AD2"],
          },
          {
            id: "dir-obsidian",
            label: "曜石网格",
            description: "Space Grotesk · 深色 · 高对比科技质感",
            imageUrl: PREFLIGHT_COVER_OBSIDIAN,
            colors: ["#111216", "#1C1E26", "#F5F5F7", "#60A5FA"],
          },
          {
            id: "dir-atelier",
            label: "暖调画廊",
            description: "Fraunces · 浅色 · 烘豆手冲的温润纸感",
            imageUrl: PREFLIGHT_COVER_ATELIER,
            colors: ["#F6F1EA", "#E8DCCB", "#241E1A", "#C98A63"],
          },
        ],
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "辅助配色基调更偏向哪一组？（单选，下方也可展开附带素材或补充备注）",
        status: "pending",
        actions: [
          {
            id: "tone-linen",
            label: "原麻暖白",
            description: "低饱和米白底 + 深炭灰正文，适合长阅读与品牌叙事",
            colors: ["#FAF8F5", "#ECE6DC", "#262320", "#B5744B"],
          },
          {
            id: "tone-slate",
            label: "冷调石板",
            description: "中性灰白底 + 理性蓝灰强调，偏精品器具与工具感",
            colors: ["#F4F6F8", "#FFFFFF", "#111827", "#3B82F6"],
          },
        ],
      },
    ]),
    bot([
      {
        kind: "ask",
        text: "上一轮已提交的多模态提问回执（真实样式）：",
        status: "answered",
        allowMultiple: true,
        allowCustomInput: true,
        answer:
          "已选选项：暖调画廊 (dir-atelier)\n已选资产：\n- [画布 · 图片] 咖啡包装主视觉\n- [个人素材库 · 文档] 品牌视觉手册\n补充说明：首屏突出单品豆订阅入口，留白克制。",
        actions: [
          {
            id: "dir-mist",
            label: "薄雾极简",
            description: "Inter · 浅色",
            imageUrl: PREFLIGHT_COVER_MIST,
            colors: ["#F5F5F7", "#FFFFFF", "#141518"],
          },
          {
            id: "dir-atelier",
            label: "暖调画廊",
            description: "Fraunces · 浅色",
            imageUrl: PREFLIGHT_COVER_ATELIER,
            colors: ["#F6F1EA", "#E8DCCB", "#241E1A", "#C98A63"],
          },
        ],
      },
    ]),
  ],
};

const OPENUI_SCENARIOS: Scenario[] = [
  multimodalAsk,
  openUiPreflight,
  openUiInspiration,
  openUiAudit,
  openUiTweak,
  openUiOutline,
];

const SCENARIOS: Scenario[] = [
  conversation,
  textStyles,
  questions,
  approvals,
  batchedAppAction,
  secrets,
  working,
  team,
  routines,
  feedback,
  rich,
  calls,
  ...OPENUI_SCENARIOS,
];

const SCENARIO_LABELS_ZH: Readonly<Record<string, string>> = {
  "multimodal-ask": "0. 现有多模态提问卡",
  openui: "1. 前置确认卡",
  "openui-inspiration": "2. 灵感速选墙",
  "openui-audit": "3. 对比与视觉体检",
  "openui-tweak": "4. 产物轻调条",
  "openui-outline": "5. 大纲骨架编排",
  conversation: "常规对话",
  "text-styles": "文本排版",
  questions: "提问卡片",
  approvals: "审批确认",
  "batched-app-action": "批量应用操作",
  secrets: "密钥授权",
  working: "任务执行中",
  team: "多助手协作",
  routines: "定时任务变更",
  feedback: "反馈回执",
  rich: "图表与富内容",
  calls: "语音通话",
};

const IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#d4d4d4"/><circle cx="160" cy="150" r="70" fill="#a3a3a3"/><rect x="250" y="90" width="150" height="120" rx="12" fill="#737373"/></svg>`;

/** A browser on a sign-in page, as a computer card's still of the screen. */
const SCREEN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" font-family="Helvetica,Arial,sans-serif"><rect width="1280" height="800" fill="#f5f5f7"/><rect width="1280" height="40" fill="#dfe1e5"/><rect x="12" y="8" width="240" height="32" rx="8" fill="#fff"/><text x="28" y="29" font-size="14" fill="#333">Sign in - Harbor Bookings</text><rect y="40" width="1280" height="48" fill="#fff"/><rect x="96" y="50" width="1088" height="28" rx="14" fill="#f1f3f4"/><text x="116" y="69" font-size="14" fill="#444">bookings.example.test/login</text><rect x="450" y="210" width="380" height="380" rx="16" fill="#fff" stroke="#e3e3e8"/><text x="482" y="262" font-size="26" font-weight="700" fill="#111">Welcome back</text><text x="482" y="290" font-size="15" fill="#666">Sign in to manage your reservations.</text><text x="482" y="334" font-size="13" fill="#444">Email</text><rect x="482" y="344" width="316" height="40" rx="8" fill="#fff" stroke="#ccc"/><text x="482" y="414" font-size="13" fill="#444">Password</text><rect x="482" y="424" width="316" height="40" rx="8" fill="#fff" stroke="#ccc"/><rect x="482" y="500" width="316" height="44" rx="8" fill="#2457f5"/><text x="640" y="528" font-size="15" font-weight="700" fill="#fff" text-anchor="middle">Sign in</text><rect y="764" width="1280" height="36" fill="#1f2023"/><text x="1250" y="787" font-size="13" fill="#ccc" text-anchor="end">4:19 PM</text></svg>`;

// The page has no API; answer the few reads cards make on mount with fake data.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.pathname === "/rpc/artifacts/get")
    return Response.json({
      json: { contentBase64: btoa(IMAGE_SVG), mimeType: "image/svg+xml" },
    });
  if (url.pathname === "/rpc/computer/preview")
    return Response.json({ json: { image: `data:image/svg+xml;base64,${btoa(SCREEN_SVG)}` } });
  if (url.pathname.includes("/canvas/generate-artifact/jobs"))
    return Response.json({
      job: {
        id: "gallery-job-1",
        agentId: BOT.botId,
        cardId: "card-gallery-1",
        format: "html",
        outputPath: "outputs/pages/coffee-brand.html",
        status: "running",
      },
    });
  if (url.pathname.includes("/preflight/state"))
    return Response.json({ ok: true, persisted: true });
  if (url.pathname.includes("/canvas/state"))
    return Response.json({
      revision: 1,
      state: {
        workbenchImages: [
          {
            id: "canvas-img-1",
            title: "手冲咖啡包装主视觉",
            status: "ready",
            dataUrl: PREFLIGHT_COVER_ATELIER,
          },
          {
            id: "canvas-img-2",
            title: "极简品牌首屏参考",
            status: "ready",
            dataUrl: PREFLIGHT_COVER_MIST,
          },
          {
            id: "canvas-img-3",
            title: "暗色发布会质感参考",
            status: "ready",
            dataUrl: PREFLIGHT_COVER_OBSIDIAN,
          },
        ],
      },
    });
  if (url.pathname === "/api/loom/personal-assets")
    return Response.json({
      assets: [
        {
          id: "lib-doc-1",
          name: "精品咖啡品牌视觉手册.pdf",
          kind: "text",
          versions: [{ id: "v1", mime: "application/pdf", createdAt: "2026-12-01T00:00:00Z" }],
        },
        {
          id: "lib-web-1",
          name: "旧版官网结构参考",
          kind: "webpage",
          versions: [{ id: "v1", mime: "text/html", createdAt: "2026-12-02T00:00:00Z" }],
        },
        {
          id: "lib-ppt-1",
          name: "季度品牌提案模板",
          kind: "slides",
          versions: [{ id: "v1", mime: "text/html", createdAt: "2026-12-03T00:00:00Z" }],
        },
      ],
    });
  if (url.pathname.startsWith("/rpc/"))
    return Response.json({ json: { message: "Not available in the gallery" } }, { status: 503 });
  return realFetch(input, init);
};

type Width = "desktop" | "phone";
type GalleryLocale = "en" | "zh-CN";
type View = {
  scenario: string;
  theme: ResolvedAppearance;
  width: Width;
  tools: boolean;
  locale: GalleryLocale;
};

const params = new URLSearchParams(location.search);
/** The phone preview loads the page again in a 390px iframe, so breakpoints match a real phone. */
const embedded = params.has("embed");

function readView(): View {
  return {
    scenario: params.get("scenario") ?? SCENARIOS[0]!.id,
    theme: params.get("theme") === "light" ? "light" : "dark",
    width: params.get("width") === "phone" ? "phone" : "desktop",
    tools: params.get("tools") !== "off",
    locale: params.get("locale") === "zh-CN" ? "zh-CN" : "en",
  };
}

function viewQuery(view: View) {
  const next = new URLSearchParams({
    scenario: view.scenario,
    theme: view.theme,
    width: view.width,
    tools: view.tools ? "on" : "off",
  });
  if (view.locale !== "en") next.set("locale", view.locale);
  return next.toString();
}

function ScenarioTranscript({ view }: { view: View }) {
  const scenario = SCENARIOS.find((item) => item.id === view.scenario) ?? SCENARIOS[0]!;
  const answerable = new Set(
    scenario.messages
      .filter((item) => !scenario.inactiveAsks?.includes(item.id))
      .map((item) => item.id),
  );
  const transcript = (
    <FixtureTranscript
      key={scenario.id}
      messages={scenario.messages}
      running={scenario.running ?? false}
      showToolActivity={view.tools}
      answerableAskIds={answerable}
      bots={scenario.bots}
    />
  );
  if (scenario.id === "multimodal-ask" || scenario.id === "openui-tweak") {
    return (
      <LoomCanvasNavigationProvider
        agentId={BOT.botId}
        activeProjectId="proj-gallery"
        onOpenCanvasCard={() => undefined}
      >
        {transcript}
      </LoomCanvasNavigationProvider>
    );
  }
  return transcript;
}

function Gallery() {
  const [view, setView] = useState(readView);

  useEffect(() => {
    applyResolvedAppearance(view.theme);
    if (!embedded) history.replaceState(null, "", `?${viewQuery(view)}`);
  }, [view]);

  if (embedded) return <ScenarioTranscript view={view} />;

  const update = (next: Partial<View>) => setView((current) => ({ ...current, ...next }));
  const toggle = (label: string, pressed: boolean, onClick: () => void) => (
    <Button
      size="sm"
      variant={pressed ? "secondary" : "ghost"}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {label}
    </Button>
  );

  const isZh = view.locale === "zh-CN";
  const openUiIds = new Set(OPENUI_SCENARIOS.map((s) => s.id));
  const orderedScenarios = isZh
    ? [...OPENUI_SCENARIOS, ...SCENARIOS.filter((s) => !openUiIds.has(s.id))]
    : SCENARIOS;

  return (
    <div className="flex h-dvh bg-background text-foreground">
      <nav className="flex w-48 shrink-0 flex-col gap-0.5 border-r border-border p-2">
        {orderedScenarios.map((item) => (
          <Button
            key={item.id}
            variant={item.id === view.scenario ? "secondary" : "ghost"}
            className="justify-start"
            aria-current={item.id === view.scenario ? "page" : undefined}
            onClick={() => update({ scenario: item.id })}
          >
            {isZh ? (SCENARIO_LABELS_ZH[item.id] ?? item.label) : item.label}
          </Button>
        ))}
        <div className="mt-auto flex flex-col gap-0.5">
          {toggle(isZh ? "深色模式" : "Dark", view.theme === "dark", () =>
            update({ theme: view.theme === "dark" ? "light" : "dark" }),
          )}
          {toggle(isZh ? "手机宽度" : "Phone width", view.width === "phone", () =>
            update({ width: view.width === "phone" ? "desktop" : "phone" }),
          )}
          {toggle(isZh ? "工具轨迹" : "Tool activity", view.tools, () =>
            update({ tools: !view.tools }),
          )}
        </div>
      </nav>
      <div data-testid="gallery-frame" className="flex min-w-0 flex-1 justify-center">
        {view.width === "phone" ? (
          <iframe
            key={viewQuery(view)}
            title="Phone preview"
            src={`?${viewQuery(view)}&embed`}
            className="box-content h-full w-[390px] border-x border-border"
          />
        ) : (
          <div className="min-w-0 flex-1">
            <ScenarioTranscript view={view} />
          </div>
        )}
      </div>
    </div>
  );
}

const OPENUI_ZH_OVERLAY: Record<string, string> = {
  [msg`Canvas`.id]: "画布",
  [msg`Saved`.id]: "个人库",
  [msg`Preset`.id]: "官方规范",
  [msg`Recommended`.id]: "推荐",
  [msg`Webpage`.id]: "网页",
  [msg`App UI`.id]: "应用界面",
  [msg`Slides`.id]: "演示文稿",
  [msg`Image`.id]: "视觉生图",
  [msg`Pacing`.id]: "节奏",
  [msg`Deck pacing`.id]: "演示节奏",
  [msg`Keynote`.id]: "路演精简",
  [msg`Reading`.id]: "阅读详尽",
  [msg`Slide count`.id]: "页数",
  [msg`Pages`.id]: "页数",
  [msg`slides`.id]: "页",
  [msg`Aspect`.id]: "画幅",
  [msg`Aspect ratio`.id]: "画幅比例",
  [msg`Count`.id]: "张数",
  [msg`Image count`.id]: "生图张数",
  [msg`imgs`.id]: "张",
  [msg`Viewport`.id]: "端型",
  [msg`Target viewport`.id]: "目标端型",
  [msg`Desktop`.id]: "桌面端",
  [msg`Mobile`.id]: "手机端",
  [msg`Tone`.id]: "明暗",
  [msg`Color tone`.id]: "明暗模式",
  [msg`Light`.id]: "浅色",
  [msg`Dark`.id]: "深色",
  [msg`Matched brand assets`.id]: "已自动匹配品牌素材",
  [msg`Add note`.id]: "补充说明",
  [msg`Optional adjustment (for example: emphasize pricing or keep hero minimal)`.id]:
    "可选补充（例如：首屏突出定价，或保持极简留白）",
  [msg`Skip`.id]: "跳过",
  [msg`Generate with direction`.id]: "按此方向生成",
  [msg`Starting generation…`.id]: "正在启动生成…",
  [msg`Direction locked and generating`.id]: "已锁定方向并开始生成",
  [msg`Preflight skipped`.id]: "已跳过前置确认",
  [msg`Skipped preflight`.id]: "已跳过前置确认",
  [msg`View on canvas`.id]: "去画布查看",
  [msg`Interactive design card`.id]: "交互式设计卡片",
  [msg`All`.id]: "全部",
  [msg`Selected`.id]: "已选",
  [msg`Filter by tone`.id]: "按明暗筛选",
  [msg`Push to canvas`.id]: "推上画布",
  [msg`Use as reference`.id]: "设为本次参考",
  [msg`References locked`.id]: "已锁定参考素材",
  [msg`Visual audit`.id]: "自动视觉体检",
  [msg`pts`.id]: "分",
  [msg`Select issues to fix surgically`.id]: "勾选需要局部精修的瑕疵",
  [msg`Surgical patch only, keeps layout intact`.id]: "仅做局部手术精修，不重画整页",
  [msg`Applying fixes…`.id]: "正在局部精修…",
  [msg`Fix selected`.id]: "精修选中项",
  [msg`Surgical fixes dispatched`.id]: "已提交局部精修任务",
  [msg`Primary CTA`.id]: "立即体验",
  [msg`Accent color`.id]: "强调色",
  [msg`Generating…`.id]: "生成中…",
  [msg`New variant`.id]: "出新变体",
  [msg`Edit titles or reorder before generating`.id]: "支持行内改标题、开关页面与上下调序",
  [msg`Generate from outline`.id]: "按骨架生成全套",
  [msg`Outline locked and generating`.id]: "已锁定大纲并开始生成",
  [msg`Current canvas`.id]: "当前画布",
  [msg`Library`.id]: "个人素材库",
  [msg`Local upload`.id]: "本地上传",
  [msg`Document`.id]: "文档",
  [msg`Audio`.id]: "音频",
  [msg`File`.id]: "文件",
  [msg`Video`.id]: "视频",
  [msg`Multiple choices supported`.id]: "支持多选",
  [msg`Submit`.id]: "提交",
  [msg`Submitting…`.id]: "提交中…",
  [msg`Collapse options`.id]: "收起附加项",
  [msg`Attach canvas/library assets or add notes`.id]: "附带画布/素材库资产或写补充说明",
  [msg`Additional notes`.id]: "补充说明",
  [msg`Optional: add requirements, preferences, or revision notes…`.id]:
    "可选：补充具体需求、风格偏好或修改说明…",
  [msg`Loading canvas assets…`.id]: "正在加载画布资产…",
  [msg`No selectable assets on the current canvas. Switch to Library or Local upload.`.id]:
    "当前画布暂无可选资产，可切换至个人素材库或本地上传。",
  [msg`Search library assets…`.id]: "搜索个人素材库…",
  [msg`Loading personal library…`.id]: "正在加载个人素材库…",
  [msg`No matching assets in library`.id]: "素材库暂无匹配资产",
  [msg`Supports PNG / JPG / WebP / SVG / PDF / document assets`.id]:
    "支持 PNG / JPG / WebP / SVG / PDF 与常见文档素材",
  [msg`Choose file`.id]: "选择文件",
  [msg`Answered`.id]: "已回答",
  [msg`Expired`.id]: "已过期",
  [msg`Selected ${0}/${1}`.id]: "已选 {0}/{1}",
  [msg`Additional notes: ${0}`.id]: "补充说明：{0}",
  [msg`Variant queued on canvas`.id]: "已在画布排队生成新变体",
  [msg`Click to enlarge`.id]: "点击放大",
};

const initialLocale: GalleryLocale = params.get("locale") === "zh-CN" ? "zh-CN" : "en";
await bootstrapI18n(initialLocale);
if (initialLocale === "zh-CN") {
  i18n.load("zh-CN", {
    ...(i18n.messages as Record<string, string>),
    ...OPENUI_ZH_OVERLAY,
  });
  i18n.activate("zh-CN");
}
createRoot(document.getElementById("root")!).render(
  <I18nProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <Gallery />
    </QueryClientProvider>
  </I18nProvider>,
);
