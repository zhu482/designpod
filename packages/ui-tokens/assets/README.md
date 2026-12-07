# App icon source

`packages/ui-tokens/assets/app-icons/default.png` is the single canonical 1024×1024 brand icon
source for Open DesignBot (Croodles-inspired hand-scribbled ink cat on crisp white).

Run the export scripts after updating `default.png`:

```bash
pnpm --filter @opendesignbot/ui-tokens export:brand
pnpm --filter @opendesignbot/ui-tokens export:app-icons
```

## Platform exports

- `apps/desktop/assets/icon.png`: 1024×1024 full-bleed square for Linux and generic desktop targets.
- `apps/desktop/assets/icon-macos.png`: 1024×1024 macOS Dock plate (824px rounded plate with inset
  margins and subtle rim/shadow) used for macOS development launches.
- `apps/desktop/assets/icon.icns`: native macOS icon bundle compiled from `icon-macos.png` via
  `iconutil` during `export:brand` on macOS.
- `apps/desktop/assets/icon.ico`: multi-size Windows icon (`16–256px`).
- `apps/desktop/assets/app-icons/default*.png` and `apps/web/public/app-icons/default.webp`:
  runtime Dock/taskbar and settings picker thumbnails.
- `apps/web/public/favicon*`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`: web browser
  favicons and PWA install icons.
