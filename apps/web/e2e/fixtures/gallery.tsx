import { useTimeout } from "@designpod/chat-ui/hooks";
import type { MessageBlock, ThreadMessage } from "@designpod/contracts";
import { BOT_COLOR_LIST } from "@designpod/contracts";
import { instructionUpdateDiff } from "@designpod/core";
import type { GroupAvatarMember } from "@designpod/ui-web";
import { Button } from "@designpod/ui-web";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { TranslatedMarkdownCopy } from "../../src/components/messages/markdown-copy";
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

const STREAM_DIAGRAM_LINES: readonly string[] = [
  'Diagram("architecture", "DesignPod 对话与画布协同架构", "LR")',
  'Group("g1", "用户交互层")',
  'Group("g2", "流式结构化内核")',
  'Group("g3", "画布执行引擎")',
  'Node("n1", "用户输入需求", "g1", "网页 / PPT / 生图 / 图表")',
  'Node("n2", "意图识别与分流", "g1", "按需提问防打扰", "decision")',
  'Node("n3", "多模态与大纲提问卡", "g2", "选风格 + 调大纲 + 附素材", "focus")',
  'Node("n4", "流式结构图实时预览", "g2", "逐节点绘制 · 零重叠排版")',
  'Node("n5", "画布生成与白板同步", "g3", "一键送进白板二次精修", "focus")',
  'Edge("n1", "n2", "识别意图")',
  'Edge("n2", "n3", "需确认方向", "solid", "spine")',
  'Edge("n2", "n4", "架构与流程")',
  'Edge("n3", "n5", "确认开跑", "solid", "spine")',
  'Edge("n4", "n5", "白板编辑")',
];

const COMPLETED_FLOW_DIAGRAM = [
  "```diagram",
  'Diagram("flow", "订单支付风控主流程", "LR")',
  'Node("f1", "提交订单", "", "校验库存与优惠")',
  'Node("f2", "风控引擎判定", "", "黑名单与限额检查", "decision")',
  'Node("f3", "发起支付扣款", "", "锁单与通道路由", "focus")',
  'Node("f4", "异步对账履约", "", "通知发货与回执")',
  'Edge("f1", "f2", "提交")',
  'Edge("f2", "f3", "放行", "solid", "spine")',
  'Edge("f3", "f4", "成功")',
  "```",
].join("\n");

const DESIGN_BOT = [{ botId: BOT.botId, name: "设计总监", color: BOT.color }];

const streamingDiagram: Scenario = {
  id: "streaming-diagram",
  label: "Streaming Diagram",
  bots: DESIGN_BOT,
  messages: [
    user("画一张订单支付风控流程图，再实时流式画一张 DesignPod 对话与画布协同架构图。"),
    message("bot", [
      {
        kind: "text",
        text: `已完成的基础流程图（鼠标移入可一键「白板编辑」或导出 PNG）：\n\n${COMPLETED_FLOW_DIAGRAM}`,
      },
    ]),
    message("bot", [
      {
        kind: "text",
        text: `下面这张架构图使用流式行协议逐行实时绘制（左下角可随时点「重播流式绘制」）：\n\n\`\`\`diagram\n${STREAM_DIAGRAM_LINES.join("\n")}\n\`\`\``,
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

const DESIGN_SCENARIOS: Scenario[] = [multimodalAsk, streamingDiagram];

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
  ...DESIGN_SCENARIOS,
];

const SCENARIO_LABELS_ZH: Readonly<Record<string, string>> = {
  "multimodal-ask": "1. 多模态与大纲提问卡",
  "streaming-diagram": "2. 架构/流程图流式绘制",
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

function ScenarioTranscript({ view, replayToken }: { view: View; replayToken: number }) {
  const scenario = SCENARIOS.find((item) => item.id === view.scenario) ?? SCENARIOS[0]!;
  const isLiveDiagram = scenario.id === "streaming-diagram";
  const [streamStep, setStreamStep] = useState<number>(() => (isLiveDiagram ? 5 : 999));

  useEffect(() => {
    if (isLiveDiagram) {
      setStreamStep(5);
    } else {
      setStreamStep(999);
    }
  }, [isLiveDiagram, replayToken, scenario.id]);

  const diagramDone = !isLiveDiagram || streamStep > STREAM_DIAGRAM_LINES.length;
  const isStreamingStep = isLiveDiagram && !diagramDone;

  useTimeout(
    () => {
      setStreamStep((prev) => prev + 1);
    },
    isStreamingStep ? 320 : null,
    streamStep,
  );

  let messages = scenario.messages;
  if (isLiveDiagram && !diagramDone) {
    const partialLines = STREAM_DIAGRAM_LINES.slice(0, streamStep).join("\n");
    const streamingMsg: ThreadMessage = {
      ...scenario.messages[2]!,
      blocks: [
        {
          kind: "progress",
          text: `下面这张架构图正在使用流式行协议逐行实时绘制：\n\n\`\`\`diagram\n${partialLines}`,
        },
      ],
    };
    messages = [scenario.messages[0]!, scenario.messages[1]!, streamingMsg];
  }

  const answerable = new Set(
    messages.filter((item) => !scenario.inactiveAsks?.includes(item.id)).map((item) => item.id),
  );
  const transcript = (
    <FixtureTranscript
      key={scenario.id}
      messages={messages}
      running={(scenario.running ?? false) || isStreamingStep}
      showToolActivity={view.tools}
      answerableAskIds={answerable}
      bots={scenario.bots}
    />
  );
  if (scenario.id === "multimodal-ask" || scenario.id === "streaming-diagram") {
    return (
      <LoomCanvasNavigationProvider
        agentId={BOT.botId}
        activeProjectId="proj-gallery"
        onOpenCanvasCard={() => undefined}
        onSendToCanvas={async () => undefined}
      >
        {transcript}
      </LoomCanvasNavigationProvider>
    );
  }
  return transcript;
}

function Gallery() {
  const [view, setView] = useState(readView);
  const [replayToken, setReplayToken] = useState(0);

  useEffect(() => {
    applyResolvedAppearance(view.theme);
    if (!embedded) history.replaceState(null, "", `?${viewQuery(view)}`);
  }, [view]);

  if (embedded) return <ScenarioTranscript view={view} replayToken={replayToken} />;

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
  const featuredIds = new Set(DESIGN_SCENARIOS.map((s) => s.id));
  const orderedScenarios = isZh
    ? [...DESIGN_SCENARIOS, ...SCENARIOS.filter((s) => !featuredIds.has(s.id))]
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
          {view.scenario === "streaming-diagram" ? (
            <Button size="sm" variant="outline" onClick={() => setReplayToken((prev) => prev + 1)}>
              {isZh ? "重播流式绘制" : "Replay stream"}
            </Button>
          ) : null}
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
            key={`${viewQuery(view)}-${replayToken}`}
            title="Phone preview"
            src={`?${viewQuery(view)}&embed`}
            className="box-content h-full w-[390px] border-x border-border"
          />
        ) : (
          <div className="min-w-0 flex-1">
            <ScenarioTranscript view={view} replayToken={replayToken} />
          </div>
        )}
      </div>
    </div>
  );
}

const initialLocale: GalleryLocale = params.get("locale") === "zh-CN" ? "zh-CN" : "en";
await bootstrapI18n(initialLocale);
createRoot(document.getElementById("root")!).render(
  <I18nProvider i18n={i18n}>
    <TranslatedMarkdownCopy>
      <QueryClientProvider client={queryClient}>
        <Gallery />
      </QueryClientProvider>
    </TranslatedMarkdownCopy>
  </I18nProvider>,
);
