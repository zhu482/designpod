import * as z from "zod";
import { Id } from "../ids.js";
import { MessageAuthorSchema } from "./thread-message.js";
import { threadTarget } from "./thread-send.js";

export const SharedComposerQueueMentionSchema = z.union([
  Id,
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("bot"), id: Id }),
    z.object({ kind: z.literal("group"), id: Id }),
    z.object({ kind: z.literal("routine"), id: Id }),
    z.object({ kind: z.literal("connector"), id: Id }),
  ]),
]);
export type SharedComposerQueueMention = z.infer<typeof SharedComposerQueueMentionSchema>;

export const SharedQueuedMessageSchema = z.object({
  id: Id,
  displayText: z.string(),
  payloadText: z.string(),
  mentions: z.array(SharedComposerQueueMentionSchema).default([]),
  clientNonce: z.string().min(1).max(200),
  imageHandling: z.enum(["confirm", "file"]).optional(),
  contextLabels: z.array(z.string()).default([]),
  artifactIds: z.array(Id).default([]),
  fileNames: z.array(z.string()).default([]),
  replyToMessageId: Id.optional(),
  replyQuote: z.string().optional(),
  author: MessageAuthorSchema,
  createdAt: z.number().int().nonnegative(),
});
export type SharedQueuedMessage = z.infer<typeof SharedQueuedMessageSchema>;

export const SharedComposerQueueSnapshotSchema = z.object({
  chatKey: z.string(),
  paused: z.boolean(),
  activeRunUserId: Id.nullable(),
  canManageAll: z.boolean(),
  items: z.array(SharedQueuedMessageSchema),
});
export type SharedComposerQueueSnapshot = z.infer<typeof SharedComposerQueueSnapshotSchema>;

export const EnqueueSharedComposerMessageInput = threadTarget.safeExtend({
  displayText: z.string().max(100_000).default(""),
  payloadText: z.string().max(100_000).default(""),
  mentions: z.array(SharedComposerQueueMentionSchema).max(64).default([]),
  clientNonce: z.string().min(1).max(200),
  imageHandling: z.enum(["confirm", "file"]).optional(),
  contextLabels: z.array(z.string()).max(32).default([]),
  artifactIds: z.array(Id).max(32).default([]),
  fileNames: z.array(z.string()).max(32).default([]),
  replyToMessageId: Id.optional(),
  replyQuote: z.string().max(10_000).optional(),
});
export type EnqueueSharedComposerMessageInput = z.infer<typeof EnqueueSharedComposerMessageInput>;

export const UpdateSharedComposerMessageInput = threadTarget.safeExtend({
  displayText: z.string().trim().min(1).max(100_000),
});

export const ReorderSharedComposerQueueInput = threadTarget.safeExtend({
  fromId: Id,
  toId: Id,
});

export const ClearSharedComposerQueueInput = threadTarget.safeExtend({
  scope: z.enum(["mine", "all"]).default("mine"),
});

export const SetSharedComposerQueuePausedInput = threadTarget.safeExtend({
  paused: z.boolean(),
});
