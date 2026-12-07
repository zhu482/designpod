#!/usr/bin/env python3
"""
Loom Design System v4 — Pixel Quality Audit Scanner.
Scans all `status === "done"` sites in batch-v4-stage2-state.json for:
- Uniform/blank or tiny 16:9 covers
- Half-blank or multi-band blank full-page screenshots

Usage:
  python3 scripts/batch-v4-quality-scan.py --out data/loom-engine/design-systems/batch-v4-stage3/quality-audit-pre.json
"""

from __future__ import annotations

import argparse
import collections
import json
import math
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageStat

DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems"
STAGE2_STATE = os.path.join(DS_ROOT, "batch-v4-stage2", "batch-v4-stage2-state.json")
MEDIA_DIR = os.path.join(DS_ROOT, "batch-v4-stage2", "media")


def analyze_region(rgb_img: Image.Image) -> tuple[float, float]:
    """Return (4-bit quantized dominant color ratio, grayscale stddev)."""
    w, h = rgb_img.size
    total = w * h
    if total == 0:
        return 1.0, 0.0
    quant = rgb_img.point(lambda v: v >> 4)
    cols = quant.getcolors(maxcolors=4096)
    dom_ratio = max(c[0] for c in cols) / total if cols else 1.0
    gray = rgb_img.convert("L")
    std = float(ImageStat.Stat(gray).stddev[0])
    return round(dom_ratio, 4), round(std, 2)


def downsample_width(img: Image.Image, target_w: int = 360) -> tuple[Image.Image, int, int]:
    orig_w, orig_h = img.size
    if orig_w <= 0 or orig_h <= 0:
        return img.convert("RGB"), orig_w, orig_h
    scale_h = max(1, round(orig_h * (target_w / orig_w)))
    resized = img.convert("RGB").resize((target_w, scale_h), Image.Resampling.BILINEAR)
    return resized, orig_w, orig_h


def scan_site(rec: dict) -> dict:
    sid = rec["id"]
    name = rec.get("name", sid)
    slug = rec.get("slug", "")
    cover_file = rec.get("coverFile") or f"v4-{slug}-cover.webp"
    full_file = rec.get("fullpageFile") or f"v4-{slug}-fullpage.webp"
    cover_path = os.path.join(MEDIA_DIR, cover_file)
    full_path = os.path.join(MEDIA_DIR, full_file)

    cover_bytes = os.path.getsize(cover_path) if os.path.exists(cover_path) else 0
    full_bytes = os.path.getsize(full_path) if os.path.exists(full_path) else 0

    # Cover analysis
    cover_dom = 1.0
    cover_std = 0.0
    cover_w = 0
    cover_h = 0
    cover_bad = True
    if os.path.exists(cover_path):
        try:
            with Image.open(cover_path) as im:
                small, cover_w, cover_h = downsample_width(im, 360)
                cover_dom, cover_std = analyze_region(small)
            cover_bad = bool(cover_dom >= 0.94 or cover_std < 8.0 or cover_bytes < 8192)
        except Exception as exc:
            cover_bad = True

    # Fullpage analysis
    full_w = 0
    full_h = 0
    n_bands = 0
    blank_bands = 0
    max_consec_blank = 0
    blank_ratio = 1.0
    full_bad = True
    band_details: list[dict] = []

    if os.path.exists(full_path):
        try:
            with Image.open(full_path) as im:
                small, full_w, full_h = downsample_width(im, 360)
            band_h = max(1, round(900 * (360 / max(1, full_w))))
            small_h = small.size[1]

            cur_consec = 0
            y = 0
            band_idx = 0
            while y < small_h:
                rem = small_h - y
                if rem < 100 and band_idx > 0:
                    break
                crop_h = min(band_h, rem)
                band = small.crop((0, y, 360, y + crop_h))
                dom, std = analyze_region(band)
                is_blank = bool(dom >= 0.95 or std < 7.0)
                band_details.append({"idx": band_idx, "dom": dom, "std": std, "blank": is_blank})
                n_bands += 1
                if is_blank:
                    blank_bands += 1
                    cur_consec += 1
                    if cur_consec > max_consec_blank:
                        max_consec_blank = cur_consec
                else:
                    cur_consec = 0
                y += band_h
                band_idx += 1

            blank_ratio = round(blank_bands / max(1, n_bands), 4)
            full_bad = bool(n_bands >= 3 and (blank_ratio >= 0.35 or max_consec_blank >= 2))
        except Exception:
            full_bad = True

    return {
        "id": sid,
        "name": name,
        "slug": slug,
        "liveUrl": rec.get("liveUrl", ""),
        "coverFile": cover_file,
        "coverBytes": cover_bytes,
        "coverKB": round(cover_bytes / 1024, 1),
        "coverWidth": cover_w,
        "coverHeight": cover_h,
        "coverDomRatio": cover_dom,
        "coverStd": cover_std,
        "coverBad": cover_bad,
        "fullpageFile": full_file,
        "fullpageBytes": full_bytes,
        "fullpageKB": round(full_bytes / 1024, 1),
        "fullOrigWidth": full_w,
        "fullOrigHeight": full_h,
        "nBands": n_bands,
        "blankBands": blank_bands,
        "maxConsecBlank": max_consec_blank,
        "blankRatio": blank_ratio,
        "fullBad": full_bad,
        "needsRescue": bool(cover_bad or full_bad),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="Output JSON path")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()

    with open(STAGE2_STATE, "r", encoding="utf-8") as f:
        s2 = json.load(f)

    done_recs = [r for r in s2.get("records", []) if r.get("status") == "done"]

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        results = list(pool.map(scan_site, done_recs))

    cover_bad_ids = [r["id"] for r in results if r["coverBad"]]
    full_bad_ids = [r["id"] for r in results if r["fullBad"]]
    needs_rescue_ids = [r["id"] for r in results if r["needsRescue"]]

    payload = {
        "summary": {
            "total": len(results),
            "coverBadCount": len(cover_bad_ids),
            "fullBadCount": len(full_bad_ids),
            "needsRescueCount": len(needs_rescue_ids),
            "cleanCount": len(results) - len(needs_rescue_ids),
        },
        "coverBadIds": cover_bad_ids,
        "fullBadIds": full_bad_ids,
        "needsRescueIds": needs_rescue_ids,
        "sites": {r["id"]: r for r in results},
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    tmp_out = args.out + ".tmp"
    with open(tmp_out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp_out, args.out)

    print(
        f"Pixel scan complete: total={len(results)}, coverBad={len(cover_bad_ids)}, "
        f"fullBad={len(full_bad_ids)}, needsRescue={len(needs_rescue_ids)}, "
        f"clean={len(results) - len(needs_rescue_ids)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
