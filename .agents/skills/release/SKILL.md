---
name: release
description: Prepare and ship a full DesignPod release across all distribution channels (R2 CDN, website designpod.cc redirect/API, Homebrew Cask & tap, Git tag, and GitHub Latest Release), then verify every channel is in sync. Use when asked to cut, prepare, verify, or ship a release or a new version.
---

# DesignPod Full-Channel Release Protocol

Every formal DesignPod release **MUST** bring **all distribution channels** into sync before the release can be called done. Never stop at pushing a Git tag without creating/updating the GitHub Latest Release and verifying live channels.

## Full Release Touchpoint Inventory (7 Channels)

| # | Channel / Artifact | Source of Truth & Sync Mechanism |
| :--- | :--- | :--- |
| 1 | `apps/desktop/package.json` (`version`) | Bump to `X.Y.Z` before running `release:mac:r2` |
| 2 | Cloudflare R2 CDN (`assets.bezier.top/releases/desktop/`) | Signed & notarized `.dmg`, `.zip`, `.blockmap`, and `latest-mac.yml` (uploaded last) + prune stale `hot-update-mac.json` |
| 3 | Official Website (`designpod.cc`) | Worker (`zhu482/designpod-site/worker/index.js`) dynamically reads `latest-mac.yml` (60s TTL) for `/download/mac` (302) and `/api/release`, falling back to GitHub `releases/latest` |
| 4 | Multi-language READMEs (`README*.md`, `docs/i18n/README.*.md`) | Point to `https://designpod.cc/download/mac` (never hardcode version numbers in READMEs) |
| 5 | Repo Cask (`Casks/designpod.rb`) & Homebrew Tap (`zhu482/homebrew-designpod`) | Auto-updated with new `version` + DMG `sha256` and pushed to `zhu482/homebrew-designpod` by `release:mac:r2` |
| 6 | Git Release Commit (`release: vX.Y.Z — ...`) & Tag (`vX.Y.Z`) | Committed and pushed to `origin/main` + tag `vX.Y.Z` by `release:mac:r2` |
| 7 | GitHub Release (`zhu482/designpod/releases/tag/vX.Y.Z`, marked **Latest**) | Created/updated as `Latest` with release notes + direct DMG link + `designpod.cc/download/mac` + `brew upgrade --cask designpod` by `release:mac:r2` |

## Standard One-Command Release Flow

1. **Commit and push all feature changes to `main` first** (keep working tree clean, verify CI green and no secrets/private data).
2. **Bump `apps/desktop/package.json`** to `"version": "X.Y.Z"`.
3. **Run the unified end-to-end release pipeline**:
   ```sh
   pnpm --filter @designpod/desktop release:mac:r2 -- --summary="<concise feature summary>"
   ```
   Optionally pass `--notes-file=<path>` for curated release notes (otherwise the script drafts notes automatically from commits since the previous GitHub Release).
4. **End-to-end channel audit** runs automatically at the end of `release:mac:r2`, and can be re-run anytime without side effects:
   ```sh
   pnpm --filter @designpod/desktop release:mac:r2 -- --verify-only
   ```
   A release is only complete when **every single check reports `[OK]`**:
   - Local `Casks/designpod.rb`
   - R2 CDN `latest-mac.yml`
   - R2 DMG `HEAD` (HTTP 200)
   - `https://designpod.cc/api/release`
   - `https://designpod.cc/download/mac` (HTTP 302 -> new DMG)
   - Homebrew Tap (`zhu482/homebrew-designpod`)
   - GitHub Latest Release (`zhu482/designpod`)
