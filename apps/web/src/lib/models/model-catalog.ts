import type { ModelCatalogEntry, ModelCredential } from "@designpod/contracts";
import type { ConnectedModelChoice } from "@designpod/core";
import { connectedModelChoices } from "@designpod/core";
import { localizeModelEntry } from "@designpod/i18n/model-provider";

export { modelOptionKey, parseModelOptionKey } from "@designpod/core";

/** The models the connected credentials can run, as one list for a picker. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ConnectedModelChoice[] {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry));
}
