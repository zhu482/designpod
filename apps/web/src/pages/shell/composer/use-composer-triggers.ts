import type { AgentSkillCatalogEntry } from "@opendesignbot/contracts";
import type {
  ComposerMention,
  ComposerMentionBinding,
  ComposerMentionQuery,
  ComposerMentionRange,
  SlashActionId,
} from "@opendesignbot/core";
import {
  bindComposerMention,
  clampMentionHighlightIndex,
  composerMentionQuery,
  composerSlashOptions,
  composerSlashQuery,
  filterComposerMentionTargets,
  mentionChipKey,
  removeComposerSlashQuery,
} from "@opendesignbot/core";
import type { RefObject } from "react";
import { useEffect, useId, useMemo, useState } from "react";
import { slashActionLabel } from "./composer-mentions";
import type { ComposerLoomCommand } from "./loom-composer-ecosystem";
import { filterLoomSlashCommands } from "./loom-composer-ecosystem";

type Composition = { text: string; bindings: ComposerMentionBinding[] };

export type MentionPickerCategory = "all" | "canvas" | "library" | "workflow" | "team";
export type SlashPickerCategory = "all" | "create" | "ecosystem" | "skills" | "actions";

function mentionKindCategory(kind: ComposerMention["kind"]): Exclude<MentionPickerCategory, "all"> {
  if (kind === "canvas_card") return "canvas";
  if (kind === "library_asset") return "library";
  if (kind === "workflow") return "workflow";
  return "team";
}

/**
 * What typing `@` or `/` opens in the composer: the mention list, the slash list of Loom
 * ecosystem commands, skills and actions, and the skill/command a slash pick attaches.
 */
export function useComposerTriggers({
  draft,
  mentionBindings,
  selectedMentions,
  mentionTargets,
  agentSkills,
  loomCommands,
  getField,
  pendingCaret,
  markEdited,
  commitComposition,
  onSlashOpen,
  onSlashAction,
  onLoomCommandAction,
}: {
  draft: string;
  mentionBindings: ComposerMentionBinding[];
  selectedMentions: ComposerMention[];
  mentionTargets?: ComposerMention[];
  agentSkills?: AgentSkillCatalogEntry[];
  loomCommands?: readonly ComposerLoomCommand[];
  /** Read when a mention is picked, for the caret it completes at. */
  getField: () => HTMLTextAreaElement | null;
  pendingCaret: RefObject<ComposerMentionRange | null>;
  markEdited: () => void;
  commitComposition: (next: Composition) => void;
  onSlashOpen?: () => void;
  onSlashAction?: (action: SlashActionId) => void;
  onLoomCommandAction?: (command: ComposerLoomCommand) => void;
}) {
  const [mentionQuery, setMentionQuery] = useState<string | null>(
    () =>
      composerMentionQuery(draft, draft.length, draft.length, mentionTargets, mentionBindings)
        ?.query ?? null,
  );
  const [mentionCategory, setMentionCategory] = useState<MentionPickerCategory>("all");
  const [mentionHighlightKey, setMentionHighlightKey] = useState<string | null>(null);
  // The range is kept, so a pick edits the query that opened the menu wherever the caret is now.
  const [slashQuery, setSlashQuery] = useState<ComposerMentionQuery | null>(() =>
    composerSlashQuery(draft, draft.length, draft.length, mentionBindings),
  );
  const [slashCategory, setSlashCategory] = useState<SlashPickerCategory>("all");
  const [selectedSkill, setSelectedSkill] = useState<AgentSkillCatalogEntry | null>(null);
  const [selectedLoomCommand, setSelectedLoomCommand] = useState<ComposerLoomCommand | null>(null);
  const mentionListboxId = useId();
  const slashListboxId = useId();

  const knownMentions = [...(mentionTargets ?? []), ...selectedMentions];

  function updatePickers(
    value: string,
    caret: number,
    end: number,
    bindings: ComposerMentionBinding[],
  ) {
    setMentionQuery(
      composerMentionQuery(value, caret, end, knownMentions, bindings)?.query ?? null,
    );
    updateSlashQuery(value, caret, end, bindings);
  }

  function updateSlashQuery(
    value: string,
    start: number,
    end: number,
    bindings: typeof mentionBindings,
  ) {
    // One skill or prompt command per message: picking one closes the menu.
    const next =
      selectedSkill || selectedLoomCommand ? null : composerSlashQuery(value, start, end, bindings);
    // Only a menu opened at the start refreshes skills, so a path typed mid-sentence never refetches.
    if (next?.start === 0 && slashQuery?.start !== 0) onSlashOpen?.();
    setSlashQuery(next);
  }

  function insertMention(mention: ComposerMention) {
    const field = getField();
    if (!field) return;
    const query = composerMentionQuery(
      draft,
      field.selectionStart,
      field.selectionEnd,
      knownMentions,
      mentionBindings,
    );
    if (!query || query.query !== mentionQuery) return;
    markEdited();
    const completion = bindComposerMention(draft, query, mention, mentionBindings);
    commitComposition({ text: completion.text, bindings: completion.bindings });
    setMentionQuery(null);
    setMentionHighlightKey(null);
    // Restore after React has committed the new controlled value.
    pendingCaret.current = { start: completion.caret, end: completion.caret };
  }

  /** Takes the `/query` out of the draft, keeping the words and mentions around it. */
  function removeSlashQuery(): boolean {
    if (!slashQuery) return false;
    markEdited();
    const removed = removeComposerSlashQuery(draft, slashQuery, mentionBindings);
    commitComposition({ text: removed.text, bindings: removed.bindings });
    setSlashQuery(null);
    pendingCaret.current = { start: removed.caret, end: removed.caret };
    return true;
  }

  function insertSkill(skill: AgentSkillCatalogEntry) {
    if (removeSlashQuery()) {
      setSelectedLoomCommand(null);
      setSelectedSkill(skill);
    }
  }

  function insertLoomCommand(command: ComposerLoomCommand) {
    if (!removeSlashQuery()) return;
    if (command.mode === "action") {
      onLoomCommandAction?.(command);
      return;
    }
    setSelectedSkill(null);
    setSelectedLoomCommand(command);
  }

  function runSlashAction(action: SlashActionId) {
    if (removeSlashQuery()) onSlashAction?.(action);
  }

  function reopenSlashIfTyped() {
    const field = getField();
    const query = composerSlashQuery(
      draft,
      field?.selectionStart ?? draft.length,
      field?.selectionEnd ?? draft.length,
      mentionBindings,
    );
    setSlashQuery(query);
    if (query?.start === 0) onSlashOpen?.();
  }

  function removeSkill() {
    markEdited();
    setSelectedSkill(null);
    reopenSlashIfTyped();
  }

  function removeLoomCommand() {
    markEdited();
    setSelectedLoomCommand(null);
    reopenSlashIfTyped();
  }

  const rawMentionOptions = useMemo(() => {
    if (mentionQuery === null || !mentionTargets?.length) return [];
    // Same matching as the mobile picker, so `everyone` also answers to @all and @所有人.
    return filterComposerMentionTargets(mentionTargets, mentionQuery);
  }, [mentionQuery, mentionTargets]);

  useEffect(() => {
    if (mentionQuery === null) setMentionCategory("all");
    setMentionHighlightKey(null);
  }, [mentionQuery]);

  const mentionCategories = useMemo<MentionPickerCategory[]>(() => {
    const present = new Set<Exclude<MentionPickerCategory, "all">>();
    for (const target of rawMentionOptions) present.add(mentionKindCategory(target.kind));
    if (present.size <= 1) return [];
    const ordered: Exclude<MentionPickerCategory, "all">[] = [
      "canvas",
      "library",
      "workflow",
      "team",
    ];
    return ["all", ...ordered.filter((cat) => present.has(cat))];
  }, [rawMentionOptions]);

  const activeMentionCategory: MentionPickerCategory =
    mentionCategory !== "all" && mentionCategories.includes(mentionCategory)
      ? mentionCategory
      : "all";

  const mentionOptions = useMemo(() => {
    const filtered =
      activeMentionCategory === "all"
        ? rawMentionOptions
        : rawMentionOptions.filter(
            (target) => mentionKindCategory(target.kind) === activeMentionCategory,
          );
    return filtered.slice(0, 14);
  }, [activeMentionCategory, rawMentionOptions]);

  const activeMentionIndex = clampMentionHighlightIndex(
    mentionOptions.findIndex((mention) => mentionChipKey(mention) === mentionHighlightKey),
    mentionOptions.length,
  );
  const mentionPickerOpen = mentionOptions.length > 0;
  const activeMentionOptionId = mentionPickerOpen
    ? `${mentionListboxId}-option-${activeMentionIndex}`
    : undefined;

  const hasLoomCommands = Boolean(loomCommands && loomCommands.length > 0);
  const { skills: rawSlashSkills, actions: rawSlashActions } = useMemo(() => {
    if (slashQuery === null) return { skills: [], actions: [] };
    const options = composerSlashOptions(slashQuery, agentSkills ?? [], (action) =>
      slashActionLabel(action.id),
    );
    return hasLoomCommands ? { skills: options.skills, actions: [] } : options;
  }, [agentSkills, hasLoomCommands, slashQuery]);

  const rawLoomCommands = useMemo(
    () => (slashQuery === null ? [] : filterLoomSlashCommands(slashQuery, loomCommands ?? [])),
    [loomCommands, slashQuery],
  );
  const rawCreateCommands = useMemo(
    () => rawLoomCommands.filter((cmd) => cmd.group === "create"),
    [rawLoomCommands],
  );
  const rawEcosystemCommands = useMemo(
    () => rawLoomCommands.filter((cmd) => cmd.group === "ecosystem"),
    [rawLoomCommands],
  );

  useEffect(() => {
    if (slashQuery === null) setSlashCategory("all");
  }, [slashQuery === null]);

  const slashCategories = useMemo<SlashPickerCategory[]>(() => {
    const groups: Exclude<SlashPickerCategory, "all">[] = [];
    if (rawCreateCommands.length > 0) groups.push("create");
    if (rawEcosystemCommands.length > 0) groups.push("ecosystem");
    if (rawSlashSkills.length > 0) groups.push("skills");
    if (rawSlashActions.length > 0) groups.push("actions");
    return groups.length > 1 ? ["all", ...groups] : [];
  }, [
    rawCreateCommands.length,
    rawEcosystemCommands.length,
    rawSlashSkills.length,
    rawSlashActions.length,
  ]);

  const activeCategory: SlashPickerCategory =
    slashCategory !== "all" && slashCategories.includes(slashCategory) ? slashCategory : "all";

  const slashCreateCommands =
    activeCategory === "all" || activeCategory === "create" ? rawCreateCommands : [];
  const slashEcosystemCommands =
    activeCategory === "all" || activeCategory === "ecosystem" ? rawEcosystemCommands : [];
  const slashSkillOptions =
    activeCategory === "all" || activeCategory === "skills" ? rawSlashSkills : [];
  const slashActionOptions =
    activeCategory === "all" || activeCategory === "actions" ? rawSlashActions : [];

  const showSlashPicker =
    slashQuery !== null &&
    mentionQuery === null &&
    (rawCreateCommands.length > 0 ||
      rawEcosystemCommands.length > 0 ||
      rawSlashSkills.length > 0 ||
      rawSlashActions.length > 0);
  const slashOptionKeys = showSlashPicker
    ? [
        ...slashCreateCommands.map((cmd) => `loom:${cmd.id}`),
        ...slashEcosystemCommands.map((cmd) => `loom:${cmd.id}`),
        ...slashSkillOptions.map((skill) => `skill:${skill.id}`),
        ...slashActionOptions.map((action) => `action:${action.id}`),
      ]
    : [];
  const [slashHighlightKey, setSlashHighlightKey] = useState<string | null>(null);
  useEffect(
    () => setSlashHighlightKey(null),
    [slashQuery?.start, slashQuery?.query, activeCategory],
  );
  const activeSlashIndex = clampMentionHighlightIndex(
    slashOptionKeys.indexOf(slashHighlightKey ?? ""),
    slashOptionKeys.length,
  );
  const activeOptionId = mentionPickerOpen
    ? activeMentionOptionId
    : showSlashPicker
      ? `${slashListboxId}-option-${activeSlashIndex}`
      : undefined;

  function pickSlashOption(index: number) {
    let cursor = index;
    if (cursor < slashCreateCommands.length) {
      const cmd = slashCreateCommands[cursor];
      if (cmd) insertLoomCommand(cmd);
      return;
    }
    cursor -= slashCreateCommands.length;
    if (cursor < slashEcosystemCommands.length) {
      const cmd = slashEcosystemCommands[cursor];
      if (cmd) insertLoomCommand(cmd);
      return;
    }
    cursor -= slashEcosystemCommands.length;
    if (cursor < slashSkillOptions.length) {
      const skill = slashSkillOptions[cursor];
      if (skill) insertSkill(skill);
      return;
    }
    cursor -= slashSkillOptions.length;
    const action = slashActionOptions[cursor];
    if (action) runSlashAction(action.id);
  }

  return {
    knownMentions,
    setMentionQuery,
    setMentionHighlightKey,
    setSlashQuery,
    selectedSkill,
    setSelectedSkill,
    selectedLoomCommand,
    setSelectedLoomCommand,
    updatePickers,
    updateSlashQuery,
    insertMention,
    insertSkill,
    insertLoomCommand,
    runSlashAction,
    removeSkill,
    removeLoomCommand,
    mentionListboxId,
    slashListboxId,
    mentionOptions,
    mentionCategories,
    mentionCategory: activeMentionCategory,
    setMentionCategory,
    activeMentionIndex,
    mentionPickerOpen,
    activeMentionOptionId,
    slashCreateCommands,
    slashEcosystemCommands,
    slashSkillOptions,
    slashActionOptions,
    slashHasBothGroups: slashCategories.length > 1,
    slashCategories,
    slashCategory: activeCategory,
    setSlashCategory,
    showSlashPicker,
    slashOptionKeys,
    setSlashHighlightKey,
    activeSlashIndex,
    activeOptionId,
    pickSlashOption,
  };
}
