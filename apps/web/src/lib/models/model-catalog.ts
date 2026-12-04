import type { ModelCatalogEntry, ModelCredential } from "@opendesignbot/contracts";
import type { ConnectedModelChoice } from "@opendesignbot/core";
import { connectedModelChoices } from "@opendesignbot/core";
import { localizeModelEntry } from "@opendesignbot/i18n/model-provider";

export { modelOptionKey, parseModelOptionKey } from "@opendesignbot/core";

/** The models the connected credentials can run, as one list for a picker. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ConnectedModelChoice[] {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry));
}
