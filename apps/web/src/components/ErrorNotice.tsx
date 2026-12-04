import { Trans } from "@lingui/react/macro";
import { InlineFieldError } from "@opendesignbot/ui-web";
import type { ReactNode } from "react";
import type { ErrorDetails } from "../lib/query/user-error";

/** L2: Inline failures stay brief; documented recovery instructions open only on request. */
export function ErrorNotice({ error, children }: { error: ErrorDetails; children?: ReactNode }) {
  return (
    <InlineFieldError
      message={error.message}
      action={
        error.helpUrl || children ? (
          <>
            {error.helpUrl ? (
              <a
                href={error.helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                <Trans>Troubleshoot</Trans>
              </a>
            ) : null}
            {children}
          </>
        ) : undefined
      }
    />
  );
}
