import { useLingui } from "@lingui/react/macro";
import { Button } from "@opendesignbot/ui-web";
import { ChevronRight, Plus } from "lucide-react";
import { SETTINGS_PILL_BUTTON } from "../../components/settings/SettingsRows";

/** Every Space this person can open, each by name, even when there is only one. */
export function SpacesSettingsPanel({
  spaces,
  onOpenSpace,
  onNewSpace,
}: {
  spaces: { id: string; name: string }[];
  onOpenSpace: (spaceId: string) => void;
  onNewSpace?: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="space-y-4" data-testid="settings-spaces">
      {onNewSpace ? (
        <div className="flex items-center justify-end">
          <Button
            variant="secondary"
            size="sm"
            className={SETTINGS_PILL_BUTTON}
            onClick={onNewSpace}
          >
            <Plus data-icon="inline-start" />
            {t`New private space`}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        {spaces.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-label={t`Manage ${option.name}`}
            className="flex min-h-[54px] w-full items-center justify-between gap-4 rounded-2xl border border-border/60 bg-card/95 px-4 py-3 text-start shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-colors hover:bg-card focus-visible:bg-card focus-visible:outline-none dark:bg-card dark:hover:bg-accent dark:shadow-none"
            onClick={() => onOpenSpace(option.id)}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="size-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
              <span className="min-w-0 break-words text-body font-semibold text-foreground">
                {option.name}
              </span>
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
            />
          </button>
        ))}
      </div>
    </div>
  );
}
