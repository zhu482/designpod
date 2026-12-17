import type { Bot, BotSection, Group, Me, Space } from "@designpod/contracts";
import { chatSnoozed } from "@designpod/core";
import { useLingui } from "@lingui/react/macro";
import { useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useDesktopBadge } from "../../../lib/platform/use-desktop-badge";
import {
  readBotsSidebarCollapsed,
  writeBotsSidebarCollapsed,
} from "../../../lib/preferences/bots-sidebar-pref";
import { chatSortPreference } from "../../../lib/preferences/loom-personal-preferences";
import { spaceQueries } from "../../../lib/query/query";
import { landingSpaceId, useOrganizations } from "../../../lib/spaces/organizations";
import type { SnoozedChat } from "./snoozed-chats";
import { countUnreadChats, sidebarGroupsForSpaces } from "./space-sidebar";

/**
 * What the sidebar shows: whether it is collapsed, every space's chats grouped for the roster, the
 * snoozed ones, and the unread count on the Dock badge.
 */
export function useSidebarView({
  userId,
  isMobile,
  bootstrapMe,
  spaces,
  bots,
  groups,
  botSections,
  searchQuery,
  now,
}: {
  userId: string | undefined;
  isMobile: boolean;
  bootstrapMe: Me | null | undefined;
  spaces: Space[];
  bots: Bot[];
  groups: Group[];
  botSections: BotSection[];
  searchQuery: string;
  now: number;
}) {
  const { t } = useLingui();
  // Read while rendering, so returning to chats does not animate the sidebar shut.
  const [collapsed, setCollapsed] = useState(() => readBotsSidebarCollapsed(userId));
  const [collapsedFor, setCollapsedFor] = useState(userId);
  if (collapsedFor !== userId) {
    setCollapsedFor(userId);
    setCollapsed(readBotsSidebarCollapsed(userId));
  }
  function setCollapsedPref(next: boolean) {
    setCollapsed(next);
    writeBotsSidebarCollapsed(userId, next);
  }
  const mini = collapsed && !isMobile;
  const chatSort = chatSortPreference.use();

  const sidebarSpaces = useMemo(
    () =>
      spaces.length > 0
        ? spaces.map((space) =>
            space.id === bootstrapMe?.spaceId ? { ...space, bots, groups, botSections } : space,
          )
        : bootstrapMe
          ? [
              {
                id: bootstrapMe.spaceId,
                name: "Personal",
                isDefault: true,
                hasContent: true,
                canRename: false,
                canDelete: false,
                bots,
                groups,
                botSections,
              },
            ]
          : [],
    [bootstrapMe, botSections, bots, groups, spaces],
  );
  // Keep the active roster live. Read other organizations through their own scoped clients.
  const { organizations, activeOrganizationId } = useOrganizations();
  const others = organizations.filter((org) => org.id !== activeOrganizationId);
  const rosters = useQueries({
    queries: others.map((org) => ({
      ...spaceQueries(userId ?? null, landingSpaceId(org)).spaces.list.queryOptions(),
      enabled: Boolean(userId && activeOrganizationId),
    })),
  });
  const visibleSpaces = [...sidebarSpaces];
  const seen = new Set(visibleSpaces.map((space) => space.id));
  for (const roster of rosters) {
    for (const space of roster.data?.spaces ?? []) {
      if (seen.has(space.id)) continue;
      seen.add(space.id);
      visibleSpaces.push(space);
    }
  }
  const sidebarGroups = useMemo(
    () =>
      sidebarGroupsForSpaces(
        visibleSpaces,
        searchQuery,
        { pinned: t`Pinned`, unassigned: t`Unassigned` },
        now,
        chatSort,
      ),
    [visibleSpaces, searchQuery, t, now, chatSort],
  );
  // The Dock badge ignores the roster search box: a filter must not hide unread chats.
  const unreadChatCount = useMemo(
    () => countUnreadChats(sidebarGroupsForSpaces(sidebarSpaces, "", undefined, now)),
    [sidebarSpaces, now],
  );
  useDesktopBadge(userId ? unreadChatCount : 0);
  const snoozed: SnoozedChat[] = sidebarSpaces.flatMap((space) => [
    ...space.bots
      .filter((chat) => chatSnoozed(chat, now))
      .map((chat) => ({ kind: "bot" as const, chat })),
    ...space.groups
      .filter((chat) => chatSnoozed(chat, now))
      .map((chat) => ({ kind: "group" as const, chat })),
  ]);

  return { collapsed, setCollapsed, setCollapsedPref, mini, sidebarGroups, snoozed };
}
