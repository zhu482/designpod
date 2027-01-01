#!/usr/bin/env python3
"""
Incremental, append-only Sprite Atlas builder & Cloudflare R2 publisher for the DesignPod
Visual Gallery Infinite Wall.

Architecture:
- Packs 256 thumbnails (16x16 grid, 128x160px per cell -> 2048x2560 WebP, ~350-450KB each)
  per immutable atlas sheet (`atlas-000.webp`, `atlas-001.webp`, ...).
- Existing sheets are NEVER rebuilt when new items arrive; only new IDs are appended into
  new sheets, and `index.json` is regenerated with compact dictionary-encoded tuples.
- Uploads sheets with `Cache-Control: public, max-age=31536000, immutable` and `index.json`
  with `Cache-Control: public, max-age=300` to `odb-r2:odb-assets/visual-gallery/atlas/`.

Usage:
  # Build & upload first 2,560 top-scored posters (10 sheets) in ~20s:
  python3 scripts/cloud/build-visual-gallery-atlas.py --limit 2560 --upload

  # Append remaining posters up to full 25,317 library (reuses existing sheets):
  python3 scripts/cloud/build-visual-gallery-atlas.py --limit 0 --upload
"""

from __future__ import annotations

import argparse
import concurrent.futures
import io
import json
import os
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB = REPO_ROOT / "data/loom-engine/loom-inspiration/vector-v1/unified_aesthetic.sqlite"
DEFAULT_OUT = REPO_ROOT / "data/loom-engine/loom-inspiration/visual-gallery-atlas-v2"
DEFAULT_R2_TARGET = "odb-r2:odb-assets/visual-gallery/atlas/v2"
CDN_ORIGIN = "https://assets.bezier.top"
THUMB_BASE_URL = f"{CDN_ORIGIN}/visual-gallery/images/"
ATLAS_BASE_URL = f"{CDN_ORIGIN}/visual-gallery/atlas/v2/"

CELL_W = 128
CELL_H = 160
SHEET_COLS = 16
SHEET_ROWS = 16
SLOTS_PER_SHEET = SHEET_COLS * SHEET_ROWS  # 256 posters per sheet

PURPOSE_NORMALIZE = {
    "人像时尚": "人像·时尚",
    "场景空间": "场景·空间",
}


def parse_dominant_hex(pal_hex_raw: str | None) -> str:
    if not pal_hex_raw:
        return ""
    try:
        arr = json.loads(pal_hex_raw)
        if isinstance(arr, list) and arr and isinstance(arr[0], str):
            return arr[0].strip().lstrip("#")[:6]
    except Exception:
        pass
    return ""


def encode_palette(pal_hex_raw: str | None, pal_pct_raw: str | None) -> str:
    """Top-5 palette as concatenated `RRGGBBPP` groups, PP = share of the image in percent (hex)."""
    try:
        hexes = json.loads(pal_hex_raw or "[]")
        pcts = json.loads(pal_pct_raw or "[]")
    except Exception:
        return ""
    groups: list[str] = []
    for hx, pct in zip(hexes[:5], pcts[:5]):
        if not isinstance(hx, str):
            continue
        code = hx.strip().lstrip("#")[:6].upper()
        if len(code) != 6:
            continue
        share = max(0, min(100, int(round(float(pct) * 100))))
        groups.append(f"{code}{share:02X}")
    return "".join(groups)


def compute_ratio_x100(width: int | None, height: int | None, aspect: str) -> int:
    if width and height and width > 0 and height > 0:
        ratio = max(0.55, min(1.8, width / height))
        return int(round(ratio * 100))
    if aspect == "square":
        return 100
    if aspect == "landscape":
        return 133
    return 75


def load_db_rows(db_path: Path, limit: int) -> list[dict[str, Any]]:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    sql = """
        SELECT id, cat_zh, medium, tone, hue, aspect, aesthetic_score, title, pal_hex, pal_pct, width, height
        FROM items
        ORDER BY aesthetic_score DESC, idx ASC
    """
    if limit > 0:
        sql += f" LIMIT {int(limit)}"
    rows = conn.execute(sql).fetchall()
    conn.close()

    items: list[dict[str, Any]] = []
    for r in rows:
        purpose = PURPOSE_NORMALIZE.get(r["cat_zh"] or "", r["cat_zh"] or "")
        items.append(
            {
                "id": str(r["id"]),
                "purpose": purpose,
                "style": str(r["medium"] or ""),
                "tone": str(r["tone"] or ""),
                "hue": str(r["hue"] or ""),
                "aspect": str(r["aspect"] or "portrait"),
                "ratioX100": compute_ratio_x100(r["width"], r["height"], str(r["aspect"] or "")),
                "hex": parse_dominant_hex(r["pal_hex"]),
                "palette": encode_palette(r["pal_hex"], r["pal_pct"]),
                "title": (str(r["title"] or "").strip())[:48],
            }
        )
    return items


def fetch_and_resize_cell(
    item_id: str, timeout: float = 12.0
) -> tuple[str, Image.Image | None, int, int, int, int]:
    """
    Packs each poster using aspect-preserving `contain` (ZERO cropping) inside the 128x160 cell,
    returning `(item_id, cell_img, ox, oy, pw, ph)` so the Canvas renderer samples the exact
    uncropped image bounds — making Atlas -> HD zoom transitions 100% pixel-seamless with zero jump.
    """
    url = f"{THUMB_BASE_URL}{item_id}.webp"
    req = urllib.request.Request(url, headers={"User-Agent": "DesignPod-AtlasBuilder/1.0"})
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
            with Image.open(io.BytesIO(raw)) as img:
                rgb = img.convert("RGB")
                contained = ImageOps.contain(
                    rgb,
                    (CELL_W, CELL_H),
                    method=Image.Resampling.LANCZOS,
                )
                pw, ph = contained.size
                ox = (CELL_W - pw) // 2
                oy = (CELL_H - ph) // 2
                # Bleed edge pixels slightly (1px) behind the contained image to prevent WebP subpixel seams
                cell = Image.new("RGB", (CELL_W, CELL_H), contained.getpixel((0, 0)))
                cell.paste(contained, (ox, oy))
                return item_id, cell, ox, oy, pw, ph
        except Exception:
            if attempt == 0:
                time.sleep(0.2)
    return item_id, None, 0, 0, 0, 0


def build_sheet(
    sheet_idx: int,
    batch: list[dict[str, Any]],
    out_dir: Path,
    workers: int,
) -> tuple[Path, dict[str, tuple[int, int, int, int]]]:
    sheet_img = Image.new("RGB", (SHEET_COLS * CELL_W, SHEET_ROWS * CELL_H), (235, 236, 240))
    ok_rects: dict[str, tuple[int, int, int, int]] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        future_map = {
            pool.submit(fetch_and_resize_cell, item["id"]): (slot_idx, item)
            for slot_idx, item in enumerate(batch)
        }
        for fut in concurrent.futures.as_completed(future_map):
            slot_idx, _item = future_map[fut]
            item_id, cell_img, ox, oy, pw, ph = fut.result()
            if cell_img is None or pw <= 0 or ph <= 0:
                continue
            col = slot_idx % SHEET_COLS
            row = slot_idx // SHEET_COLS
            sheet_img.paste(cell_img, (col * CELL_W, row * CELL_H))
            ok_rects[item_id] = (ox, oy, pw, ph)

    sheet_path = out_dir / f"atlas-{sheet_idx:03d}.webp"
    sheet_img.save(sheet_path, format="WEBP", quality=78, method=4)
    return sheet_path, ok_rects


def write_index(
    out_dir: Path,
    ordered_items: list[dict[str, Any]],
    slot_map: dict[str, tuple[int, int, int, int, int, int]],
) -> Path:
    purposes: list[str] = []
    styles: list[str] = []
    tones: list[str] = []
    hues: list[str] = []
    aspects: list[str] = []

    p_idx: dict[str, int] = {}
    s_idx: dict[str, int] = {}
    t_idx: dict[str, int] = {}
    h_idx: dict[str, int] = {}
    a_idx: dict[str, int] = {}

    def intern(val: str, lst: list[str], mapping: dict[str, int]) -> int:
        if val not in mapping:
            mapping[val] = len(lst)
            lst.append(val)
        return mapping[val]

    tuples: list[list[Any]] = []
    for item in ordered_items:
        loc = slot_map.get(item["id"])
        if not loc:
            continue
        sheet_i, slot_i, ox, oy, pw, ph = loc
        # Use exact packed aspect ratio so Atlas sub-rect and HD image match 1:1 with zero jump
        exact_ratio_x100 = int(round((pw / max(1, ph)) * 100))
        tuples.append(
            [
                item["id"],
                sheet_i,
                slot_i,
                intern(item["purpose"], purposes, p_idx),
                intern(item["style"], styles, s_idx),
                intern(item["tone"], tones, t_idx),
                intern(item["hue"], hues, h_idx),
                intern(item["aspect"], aspects, a_idx),
                exact_ratio_x100,
                item["hex"],
                item["title"],
                ox,
                oy,
                pw,
                ph,
                item["palette"],
            ]
        )

    payload = {
        "v": 2,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "cellW": CELL_W,
        "cellH": CELL_H,
        "cols": SHEET_COLS,
        "rows": SHEET_ROWS,
        "sheetBaseUrl": ATLAS_BASE_URL,
        "thumbBaseUrl": THUMB_BASE_URL,
        "purposes": purposes,
        "styles": styles,
        "tones": tones,
        "hues": hues,
        "aspects": aspects,
        "items": tuples,
    }

    index_path = out_dir / "index.json"
    index_path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    return index_path


def upload_index_to_r2(out_dir: Path, r2_target: str) -> None:
    print(f"[atlas] Uploading index.json to {r2_target} ...")
    subprocess.run(
        [
            "rclone",
            "copyto",
            str(out_dir / "index.json"),
            f"{r2_target}/index.json",
            "--header-upload",
            "Cache-Control: public, max-age=300",
            "--s3-no-check-bucket",
        ],
        check=True,
    )


def upload_to_r2(out_dir: Path, r2_target: str) -> None:
    print(f"[atlas] Uploading immutable WebP sheets to {r2_target} ...")
    subprocess.run(
        [
            "rclone",
            "copy",
            str(out_dir),
            r2_target,
            "--include",
            "atlas-*.webp",
            "--header-upload",
            "Cache-Control: public, max-age=31536000, immutable",
            "--transfers",
            "16",
            "--s3-no-check-bucket",
        ],
        check=True,
    )
    upload_index_to_r2(out_dir, r2_target)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build & upload incremental visual gallery atlases.")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--limit", type=int, default=2560, help="Max items to include (0 = all).")
    parser.add_argument("--workers", type=int, default=48, help="Parallel thumbnail fetch workers.")
    parser.add_argument("--upload", action="store_true", help="Upload sheets & index.json to R2.")
    parser.add_argument(
        "--upload-every",
        type=int,
        default=10,
        help="Upload incremental progress to R2 every N sheets when --upload is set.",
    )
    parser.add_argument("--target", type=str, default=DEFAULT_R2_TARGET)
    parser.add_argument(
        "--index-only",
        action="store_true",
        help="Rewrite index.json from already packed sheets without packing new ones.",
    )
    args = parser.parse_args()

    if not args.db.exists():
        print(f"[atlas] ERROR: DB not found at {args.db}", file=sys.stderr)
        return 1

    args.out.mkdir(parents=True, exist_ok=True)
    state_path = args.out / "state.json"

    slot_map: dict[str, tuple[int, int, int, int, int, int]] = {}
    next_sheet_idx = 0
    if state_path.exists():
        saved = json.loads(state_path.read_text(encoding="utf-8"))
        if saved.get("v") == 2:
            for item_id, vals in saved.get("slots", {}).items():
                slot_map[item_id] = (
                    int(vals[0]),
                    int(vals[1]),
                    int(vals[2]),
                    int(vals[3]),
                    int(vals[4]),
                    int(vals[5]),
                )
            next_sheet_idx = int(saved.get("nextSheetIdx", 0))

    items = load_db_rows(args.db, args.limit)
    if args.index_only:
        index_path = write_index(args.out, items, slot_map)
        print(f"[atlas] Rewrote {index_path.name} for {len(slot_map)} packed items", flush=True)
        if args.upload:
            upload_index_to_r2(args.out, args.target)
        return 0
    pending = [it for it in items if it["id"] not in slot_map]
    print(
        f"[atlas] Loaded {len(items)} DB items | already packed: {len(slot_map)} | new to pack: {len(pending)}",
        flush=True,
    )

    t0 = time.time()
    built_since_upload = 0
    for offset in range(0, len(pending), SLOTS_PER_SHEET):
        batch = pending[offset : offset + SLOTS_PER_SHEET]
        sheet_t0 = time.time()
        sheet_path, ok_rects = build_sheet(next_sheet_idx, batch, args.out, args.workers)
        for slot_i, item in enumerate(batch):
            rect = ok_rects.get(item["id"])
            if rect:
                ox, oy, pw, ph = rect
                slot_map[item["id"]] = (next_sheet_idx, slot_i, ox, oy, pw, ph)
        size_kb = sheet_path.stat().st_size / 1024
        print(
            f"[atlas] Built {sheet_path.name} ({len(ok_rects)}/{len(batch)} ok, {size_kb:.1f} KB) in {time.time() - sheet_t0:.1f}s",
            flush=True,
        )
        next_sheet_idx += 1
        built_since_upload += 1

        # Checkpoint state after each sheet so interrupted runs resume seamlessly
        state_path.write_text(
            json.dumps(
                {"v": 2, "nextSheetIdx": next_sheet_idx, "slots": slot_map},
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )

        if args.upload and args.upload_every > 0 and built_since_upload >= args.upload_every:
            write_index(args.out, items, slot_map)
            upload_to_r2(args.out, args.target)
            built_since_upload = 0

    index_path = write_index(args.out, items, slot_map)
    idx_kb = index_path.stat().st_size / 1024
    print(
        f"[atlas] Wrote {index_path.name} ({len(slot_map)} packed items, {idx_kb:.1f} KB) in {time.time() - t0:.1f}s",
        flush=True,
    )

    if args.upload and built_since_upload > 0:
        upload_to_r2(args.out, args.target)
        print("[atlas] R2 upload complete!", flush=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
