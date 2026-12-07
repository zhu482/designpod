# Desktop icons & DMG artwork

The single canonical brand icon source lives at
[`packages/ui-tokens/assets/app-icons/default.png`](../../../packages/ui-tokens/assets/app-icons/default.png).
See [`packages/ui-tokens/assets/README.md`](../../../packages/ui-tokens/assets/README.md) for the
full export pipeline.

- `icon.icns`: native macOS app bundle icon compiled from `icon-macos.png`.
- `icon-macos.png`: 1024×1024 macOS development Dock icon with standard macOS margins.
- `icon.png` / `icon.ico`: Linux and Windows desktop icons.
- `background.png` (`660×400`) and `background@2x.png` (`1320×800`): macOS DMG installer background.

Refresh all icon exports with:

```bash
pnpm --filter @opendesignbot/ui-tokens export:brand
pnpm --filter @opendesignbot/ui-tokens export:app-icons
```
