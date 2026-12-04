import { Trans } from "@lingui/react/macro";
import { FailureStateCard } from "@opendesignbot/ui-web";
import { PageTileIcon } from "./page-icon";

/** L3: Unified calm container failure card when a page is not showing where it should. */
export function PageNotice({
  title,
  detail,
  onRetry,
  onClose,
}: {
  title: string;
  detail: string;
  onRetry?: () => void;
  onClose?: () => void;
}) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-card px-6 text-center">
      <FailureStateCard
        variant="card"
        className="w-full max-w-[380px]"
        icon={<PageTileIcon />}
        title={title}
        reason={detail}
        primaryAction={
          onRetry
            ? { label: <Trans>Try again</Trans>, onClick: onRetry }
            : undefined
        }
        secondaryAction={
          onClose
            ? { label: <Trans>Back to chat</Trans>, onClick: onClose }
            : undefined
        }
      />
    </div>
  );
}

/** The page's shape while it draws: a title bar and a few blocks, still under reduced motion. */
export function PageLoading() {
  return (
    <>
      <span role="status" className="sr-only">
        <Trans>Loading page…</Trans>
      </span>
      <div
        aria-hidden="true"
        data-testid="page-loading"
        className="pointer-events-none absolute inset-0 flex justify-center bg-card px-6 pt-12"
      >
        <div className="flex w-full max-w-[720px] flex-col gap-4 motion-safe:animate-pulse">
          <div className="h-8 w-2/5 rounded-sm bg-foreground/[0.06]" />
          <div className="h-4 w-3/5 rounded-[6px] bg-foreground/[0.05]" />
          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="h-20 rounded-lg bg-foreground/[0.05]" />
            <div className="h-20 rounded-lg bg-foreground/[0.05]" />
            <div className="h-20 rounded-lg bg-foreground/[0.05]" />
          </div>
          <div className="h-48 rounded-lg bg-foreground/[0.04]" />
        </div>
      </div>
    </>
  );
}
