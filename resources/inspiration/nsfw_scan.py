#!/usr/bin/env python3
"""Offline NSFW image scoring for prompt-gallery thumbnails.

Optional layer: requires `onnxruntime numpy pillow`. Model (ViT, int8 ONNX, ~87 MB,
onnx-community/nsfw_image_detection-ONNX, Apache-2.0) is downloaded once into
<data>/prompt-gallery/models/ and then runs fully offline.

Scores items whose nsfw_score IS NULL (or --rescan), writes score in [0,1].
Exit code 3 + `@nsfw unavailable <reason>` when deps are missing (daemon then
relies on the keyword layer only).
"""
import argparse, io, json, os, sqlite3, sys, time, urllib.request

MODEL_URL = 'https://huggingface.co/onnx-community/nsfw_image_detection-ONNX/resolve/main/onnx/model_quantized.onnx'
MODEL_NAME = 'nsfw_vit_int8.onnx'
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'


def say(*a):
    print(*a, flush=True)


def ensure_column(db):
    cols = {r[1] for r in db.execute('PRAGMA table_info(items)')}
    if 'nsfw_score' not in cols:
        try:
            db.execute('ALTER TABLE items ADD COLUMN nsfw_score REAL')
            db.commit()
        except sqlite3.OperationalError:
            pass  # concurrent add


def ensure_model(models_dir):
    os.makedirs(models_dir, exist_ok=True)
    path = os.path.join(models_dir, MODEL_NAME)
    if os.path.exists(path) and os.path.getsize(path) > 10_000_000:
        return path
    tmp = path + '.part'
    say('@nsfw downloading model')
    req = urllib.request.Request(MODEL_URL, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, 'wb') as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    os.replace(tmp, path)
    return path


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'image/*'})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read(8 << 20)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--db', required=True)
    ap.add_argument('--models', required=True)
    ap.add_argument('--limit', type=int, default=400)
    ap.add_argument('--rescan', action='store_true')
    a = ap.parse_args()
    try:
        import numpy as np
        import onnxruntime as ort
        from PIL import Image
    except Exception as e:  # noqa: BLE001
        say(f'@nsfw unavailable missing deps: {e}')
        return 3
    try:
        model = ensure_model(a.models)
    except Exception as e:  # noqa: BLE001
        say(f'@nsfw unavailable model download failed: {e}')
        return 3
    sess = ort.InferenceSession(model, providers=['CPUExecutionProvider'])
    inp = sess.get_inputs()[0].name
    db = sqlite3.connect(a.db, timeout=30)
    db.execute('PRAGMA busy_timeout=30000')
    ensure_column(db)
    where = '' if a.rescan else 'WHERE nsfw_score IS NULL'
    rows = db.execute(f"SELECT id, thumbnail_url FROM items {where} ORDER BY fetched_at DESC LIMIT ?", (a.limit,)).fetchall()
    done = flagged = 0
    for iid, url in rows:
        score = -1.0  # -1 = could not score (no/broken thumb); not retried every run
        if url and url.startswith('https://'):
            try:
                img = Image.open(io.BytesIO(fetch(url))).convert('RGB').resize((224, 224), Image.BILINEAR)
                x = (np.asarray(img, dtype=np.float32) / 255.0 - 0.5) / 0.5
                x = x.transpose(2, 0, 1)[None]
                logits = sess.run(None, {inp: x})[0][0]
                e = np.exp(logits - logits.max())
                score = float(e[1] / e.sum())
            except Exception as ex:  # noqa: BLE001
                say(f'@nsfw skip {iid} {type(ex).__name__}')
        db.execute('UPDATE items SET nsfw_score = ? WHERE id = ?', (score, iid))
        db.commit()
        done += 1
        flagged += score >= 0.5
        if done % 25 == 0:
            say(f'@nsfw progress {done}/{len(rows)} flagged={flagged}')
    say(f'@nsfw done {done} flagged={flagged}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
