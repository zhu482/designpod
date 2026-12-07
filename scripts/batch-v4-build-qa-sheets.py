#!/usr/bin/env python3
"""
Loom Design System v4 — 3x3 Numbered Contact Sheet Builder for Multimodal QA.

Builds 1440x870 JPEG grids (3x3 of 480x270 cover thumbnails, each with a crisp
20px dark header `#1 Name (id_short)` above the thumbnail) so Antigravity's
flash visual audit can review 9 covers at a time with zero ambiguity.

Usage:
  python3 scripts/batch-v4-build-qa-sheets.py
  python3 scripts/batch-v4-build-qa-sheets.py --ids id1,id2 --out-dir .../qa-sheets-recheck
"""

from __future__ import annotations

import argparse
import json
import os
from PIL import Image, ImageDraw, ImageFont

DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems"
STAGE2_STATE = os.path.join(DS_ROOT, "batch-v4-stage2", "batch-v4-stage2-state.json")
MEDIA_DIR = os.path.join(DS_ROOT, "batch-v4-stage2", "media")
DEFAULT_OUT_DIR = os.path.join(DS_ROOT, "batch-v4-stage3", "qa-sheets")

CELL_W = 480
HEADER_H = 20
THUMB_H = 270
CELL_H = HEADER_H + THUMB_H  # 290
COLS = 3
ROWS = 3
SHEET_W = CELL_W * COLS  # 1440
SHEET_H = CELL_H * ROWS  # 870


def load_font():
    candidates = [
        "/System/Library/Fonts/SFNSMono.ttf",
        "/System/Library/Fonts/Menlo.ttc",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, 13)
            except Exception:
                pass
    return ImageFont.load_default()


def build_sheets(
    items: list[dict],
    out_dir: str,
    prefix: str = "sheet",
    thumb_key: str = "coverFile",
) -> list[dict]:
    os.makedirs(out_dir, exist_ok=True)
    font = load_font()
    sheets = []
    per_sheet = COLS * ROWS

    for s_idx in range(0, len(items), per_sheet):
        chunk = items[s_idx : s_idx + per_sheet]
        sheet_num = s_idx // per_sheet + 1
        filename = f"{prefix}-{sheet_num:03d}.jpg"
        out_path = os.path.join(out_dir, filename)

        canvas = Image.new("RGB", (SHEET_W, SHEET_H), (18, 20, 24))
        draw = ImageDraw.Draw(canvas)
        slots = []

        for slot_idx, rec in enumerate(chunk):
            slot = slot_idx + 1
            col = slot_idx % COLS
            row = slot_idx // COLS
            x0 = col * CELL_W
            y0 = row * CELL_H

            # Dark header strip
            draw.rectangle([x0, y0, x0 + CELL_W - 1, y0 + HEADER_H - 1], fill=(22, 24, 30))
            short_id = rec["id"].split("-")[-1][:8]
            label = f"#{slot} {rec.get('name', rec['id'])[:34]} ({short_id})"
            draw.text((x0 + 8, y0 + 3), label, fill=(242, 244, 248), font=font)

            img_file = rec.get(thumb_key) or ""
            img_path = os.path.join(MEDIA_DIR, img_file)
            if img_file and os.path.exists(img_path):
                try:
                    with Image.open(img_path) as im:
                        rgb = im.convert("RGB")
                        # Crop top 16:9 area if tall fullpage passed, otherwise fit exact 480x270
                        if rgb.size[1] > rgb.size[0]:
                            target_crop_h = min(rgb.size[1], round(rgb.size[0] * 9 / 16))
                            rgb = rgb.crop((0, 0, rgb.size[0], target_crop_h))
                        thumb = rgb.resize((CELL_W, THUMB_H), Image.Resampling.LANCZOS)
                        canvas.paste(thumb, (x0, y0 + HEADER_H))
                except Exception:
                    draw.rectangle(
                        [x0, y0 + HEADER_H, x0 + CELL_W - 1, y0 + CELL_H - 1],
                        fill=(60, 20, 20),
                    )
            else:
                draw.rectangle(
                    [x0, y0 + HEADER_H, x0 + CELL_W - 1, y0 + CELL_H - 1],
                    fill=(40, 20, 20),
                )

            # Subtle grid border
            draw.rectangle(
                [x0, y0, x0 + CELL_W - 1, y0 + CELL_H - 1],
                outline=(58, 63, 75),
                width=1,
            )
            slots.append(
                {
                    "slot": slot,
                    "id": rec["id"],
                    "name": rec.get("name", rec["id"]),
                    "liveUrl": rec.get("liveUrl", ""),
                    "coverFile": rec.get("coverFile", ""),
                }
            )

        canvas.save(out_path, "JPEG", quality=85, optimize=True)
        sheets.append(
            {
                "sheet": filename,
                "path": out_path,
                "slots": slots,
            }
        )

    manifest_path = os.path.join(out_dir, "sheets-manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({"totalItems": len(items), "totalSheets": len(sheets), "sheets": sheets}, f, ensure_ascii=False, indent=2)
    return sheets


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ids", default="", help="Optional comma-separated site IDs")
    parser.add_argument("--out-dir", default=DEFAULT_OUT_DIR)
    parser.add_argument("--prefix", default="sheet")
    args = parser.parse_args()

    with open(STAGE2_STATE, "r", encoding="utf-8") as f:
        s2 = json.load(f)

    done_recs = [r for r in s2.get("records", []) if r.get("status") == "done"]
    if args.ids.strip():
        wanted = set(x.strip() for x in args.ids.split(",") if x.strip())
        by_id = {r["id"]: r for r in done_recs}
        items = [by_id[i] for i in args.ids.split(",") if i.strip() in by_id]
    else:
        items = done_recs

    sheets = build_sheets(items, args.out_dir, prefix=args.prefix)
    print(f"Built {len(sheets)} QA contact sheets for {len(items)} covers in {args.out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
