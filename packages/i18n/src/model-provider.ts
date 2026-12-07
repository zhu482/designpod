import { i18n } from "@lingui/core";
import type { CompatibleEndpointPreset, ModelCatalogEntry } from "@opendesignbot/contracts";
import { organizationModelProviders, providerDisplayName } from "@opendesignbot/contracts";
import { popularModelProvidersFirst } from "@opendesignbot/core";

export function localizeEndpointPreset<
  T extends Pick<
    CompatibleEndpointPreset,
    "name" | "nameEn" | "badge" | "badgeEn" | "description" | "descriptionEn"
  >,
>(preset: T, locale: string = i18n.locale): T {
  const isZh = locale.trim().toLowerCase().startsWith("zh");
  if (isZh) return preset;
  return {
    ...preset,
    name: preset.nameEn ?? preset.name,
    ...(preset.badgeEn !== undefined ? { badge: preset.badgeEn } : {}),
    ...(preset.descriptionEn !== undefined ? { description: preset.descriptionEn } : {}),
  };
}

export function localizeModelEntry<
  T extends Pick<ModelCatalogEntry, "provider" | "subscriptionName" | "subscriptionNameId">,
>(entry: T): T {
  return entry.subscriptionName
    ? {
        ...entry,
        subscriptionName: /* lingui-extract-ignore */ i18n._({
          id: entry.subscriptionNameId ?? entry.subscriptionName,
          message: entry.subscriptionName,
        }),
      }
    : entry;
}

/** The providers an organization admin can add a shared model for, popular ones first. */
export function organizationProviderChoices(catalog: readonly ModelCatalogEntry[]) {
  return organizationModelProviders(
    popularModelProvidersFirst(
      [...new Map(catalog.map((entry) => [entry.provider, entry])).values()].map((entry) => ({
        id: entry.provider,
        name: providerDisplayName(localizeModelEntry(entry)),
      })),
      (entry) => entry.id,
      (entry) => entry.name,
    ),
  );
}
