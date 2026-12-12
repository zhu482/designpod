import { t } from "@lingui/core/macro";
import type { AppIcon } from "@designpod/contracts";

export function appIconLabel(icon: AppIcon): string {
  switch (icon) {
    case "default":
      return t`Original`;
  }
}
