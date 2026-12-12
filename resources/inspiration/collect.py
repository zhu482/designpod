#!/usr/bin/env python3
"""Loom prompt-gallery collector. Usage: ./collect.py --source <id>|all [--cap N] [--delay S]"""
import argparse, gzip, hashlib, html, json, os, re, sqlite3, sys, time, urllib.parse, urllib.request, urllib.robotparser
from datetime import datetime, timezone

UA = "LoomPromptGalleryCollector/0.1 (personal local-first design archive; low-rate; links back to originals)"
HERE = os.path.dirname(os.path.abspath(__file__))
SOURCES = ["sref-archive", "designhint", "kajimelo", "promptsgalleryai"]
BLOCKED_HOSTS = ("mjpro.ai", "midlibrary.io")
DESIGNHINT_FROZEN = 0  # 0 = no freeze; crawl until sitemap exhausted (resume via crawl_log)

def now(): return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def data_root():
    d = os.environ.get("DESIGNPOD_INSPIRATION_DIR")
    if d:
        return d
    return os.path.join(HERE, "data")

def db_path():
    return os.path.join(data_root(), "gallery.sqlite")
def item_id(source, url): return hashlib.sha1(f"{source}|{url}".encode()).hexdigest()[:16]

def open_db():
    p = db_path(); os.makedirs(os.path.dirname(p), exist_ok=True)
    con = sqlite3.connect(p, timeout=120); con.execute("PRAGMA busy_timeout=120000")
    # Sources run as parallel processes; on a brand-new DB the WAL switch/schema DDL can race -> retry briefly.
    for i in range(60):
        try: con.executescript(open(os.path.join(HERE, "schema.sql")).read()); return con
        except sqlite3.OperationalError as e:
            if "locked" not in str(e) or i == 59: raise
            time.sleep(0.25 + 0.05 * i)

class Fetcher:
    def __init__(self, delay): self.delay, self.last, self.robots = delay, 0.0, {}
    def robots_ok(self, url):
        u = urllib.parse.urlsplit(url)
        if any(u.netloc.endswith(h) for h in BLOCKED_HOSTS): return False
        base = f"{u.scheme}://{u.netloc}"
        if base not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                body = self._get(base + "/robots.txt", check=False)[1]
                txt = body.decode("utf-8", "ignore")
                rp.parse(txt.splitlines() if "user-agent" in txt.lower() else [])  # SPA html fallback => no rules
            except Exception: rp.parse([])
            self.robots[base] = rp
        rp = self.robots[base]
        if not rp.can_fetch(UA, url): return False
        # python robotparser ignores wildcards; enforce explicit query-string rule (promptsgalleryai: Disallow /*?* Allow /*?page=*)
        if u.netloc.endswith("promptsgalleryai.com") and u.query and not re.fullmatch(r"page=\d+", u.query): return False
        if u.netloc.endswith("designhint.com") and u.path.startswith("/api/"): return False
        return True
    def _get(self, url, check=True):
        if check and not self.robots_ok(url): raise PermissionError("robots/blocked: " + url)
        wait = self.delay - (time.time() - self.last)
        if wait > 0: time.sleep(wait)
        self.last = time.time()
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip", "Accept-Language": "en,zh;q=0.8"})
        with urllib.request.urlopen(req, timeout=30) as r:
            b = r.read()
            if r.headers.get("Content-Encoding") == "gzip": b = gzip.decompress(b)
            return r.status, b
    def text(self, url): s, b = self._get(url); return s, b.decode("utf-8", "ignore")

def upsert(con, it):
    it = dict(it); it.setdefault("fetched_at", now()); it["id"] = item_id(it["source"], it["url"])
    if isinstance(it.get("params"), dict):
        asp = derive_aspect(it["params"], it.get("prompt"), it.get("extra") if isinstance(it.get("extra"), dict) else None)
        it["params"] = {**it["params"], "aspect": asp}
    for k in ("params", "tags", "image_urls", "extra"):
        if k in it and not isinstance(it[k], str): it[k] = json.dumps(it[k], ensure_ascii=False)
    cols = ["id","source","url","title","prompt","model","params","tags","thumbnail_url","image_urls","author","description","published_at","extra","fetched_at"]
    con.execute(f"INSERT INTO items({','.join(cols)}) VALUES({','.join('?'*len(cols))}) "
                f"ON CONFLICT(id) DO UPDATE SET {','.join(f'{c}=excluded.{c}' for c in cols[3:])}", [it.get(c) for c in cols])

def log(con, source, url, status, http=None, note=None):
    con.execute("INSERT OR REPLACE INTO crawl_log VALUES(?,?,?,?,?,?)", (source, url, status, http, note, now()))
def done_urls(con, source):
    return {r[0] for r in con.execute("SELECT url FROM crawl_log WHERE source=? AND status IN ('ok','skip-noprompt')", (source,))}


CACHE_TTL = 6 * 3600  # sitemap cache 6h — avoid refetch every 12-item batch

def cache_dir():
    p = os.path.join(data_root(), "cache"); os.makedirs(p, exist_ok=True); return p

def cached_text(f, url, name, ttl=CACHE_TTL):
    """Fetch URL text with on-disk cache. Returns (status, text)."""
    path = os.path.join(cache_dir(), name)
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < ttl:
        return 200, open(path, encoding="utf-8", errors="ignore").read()
    status, body = f.text(url)
    open(path, "w", encoding="utf-8").write(body)
    return status, body

def frontier_path(source):
    return os.path.join(cache_dir(), f"frontier-{source}.json")

def load_frontier(source):
    try:
        return json.load(open(frontier_path(source)))
    except Exception:
        return {"queue": [], "visited": [], "total": None}

def save_frontier(source, fr):
    tmp = frontier_path(source) + ".tmp"
    json.dump(fr, open(tmp, "w"), ensure_ascii=False)
    os.replace(tmp, frontier_path(source))

def progress_ex(src, st, total=None, remaining=None):
    payload = {"source": src, "stored": st["stored"], "errors": st["errors"], "skipped": st["skipped"]}
    if total is not None: payload["total"] = total
    if remaining is not None: payload["remaining"] = remaining
    print("@progress " + json.dumps(payload), flush=True)

def progress(src, st):
    """Live counts for the daemon (one line per committed item; parsed by apps/daemon prompt-gallery collector)."""
    print("@progress " + json.dumps({"source": src, "stored": st["stored"], "errors": st["errors"], "skipped": st["skipped"]}), flush=True)

def clean(s): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
def meta(h, prop):
    """og/twitter meta lookup tolerant of attribute order (content before or after property/name)."""
    for m in re.finditer(r"<meta\b[^>]*>", h, re.I):
        tag = m.group(0)
        if not re.search(r'(?:property|name)="%s"' % re.escape(prop), tag):
            continue
        c = re.search(r'content="([^"]*)"', tag)
        if c: return html.unescape(c.group(1))
    return None
def sitemap_locs(xml): return [html.unescape(x) for x in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", xml)]
def norm_aspect(v):
    """Normalize '3:4', '3 : 4', '1.5', '1024x768' -> 'W:H' reduced by gcd; None if unknown."""
    if v is None: return None
    if isinstance(v, (list, tuple)) and len(v) == 2: w, h = v
    else:
        m = re.search(r"(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)", str(v))
        if not m: return None
        w, h = m.group(1), m.group(2)
    try: w, h = float(w), float(h)
    except (TypeError, ValueError): return None
    if w <= 0 or h <= 0: return None
    while w != int(w) or h != int(h): w, h = w * 10, h * 10
    w, h = int(w), int(h)
    if w <= 64 and h <= 64: return f"{w}:{h}"  # already a ratio (keep 21:9, not 7:3)
    from math import gcd
    g = gcd(w, h); w, h = w // g, h // g
    if w > 64 or h > 64:  # pixel dims that don't reduce nicely: approximate to common ratio
        r = w / h; best = min(COMMON_AR, key=lambda a: abs(a[0] / a[1] - r)); w, h = best
    return f"{w}:{h}"
COMMON_AR = [(1,1),(2,3),(3,2),(3,4),(4,3),(4,5),(5,4),(9,16),(16,9),(1,2),(2,1),(21,9),(9,21),(5,7),(7,5)]

def derive_aspect(params, prompt, extra=None):
    """params.ar > --ar in prompt/sample prompts > image dims in params/extra (width/height)."""
    params = params or {}; extra = extra or {}
    for cand in (params.get("ar"), params.get("aspect_ratio"), params.get("Aspect Ratio")):
        a = norm_aspect(cand)
        if a: return a
    for p in [prompt or ""] + list(params.get("sample_prompts") or []):
        m = re.search(r"(?:--|–|—)(?:ar|aspect)\s+(\d+(?:\.\d+)?\s*:\s*\d+(?:\.\d+)?)", p)
        if m: return norm_aspect(m.group(1))
    for d in (params, extra):
        w, h = d.get("width") or d.get("w"), d.get("height") or d.get("h")
        if isinstance(w, (int, float)) and isinstance(h, (int, float)): return norm_aspect((w, h))
    return None

def untitled_title(tags, codes=()):
    plain = [t for t in (tags or []) if not str(t).startswith("cat:")]
    return " · ".join(plain[:2]) if plain else ("sref " + " ".join(codes))

def parse_params(p):
    out = {}
    for k in ("sref","ar","v","style","stylize","s","chaos","weird","sw","p","niji"):
        m = re.search(r"(?:--|–|—)%s\s+([^\s–—-][^–—]*?)(?=\s+(?:--|–|—)|$)" % k, p or "")
        if m: out[k] = m.group(1).strip()
    return out

# ---------------- sources ----------------
def c_sref_archive(con, f, a, st):
    s, body = f.text("https://sref-archive.pages.dev/sref.json"); rows = json.loads(body)
    _, cb = f.text("https://sref-archive.pages.dev/concepts.json"); concepts = json.loads(cb)
    for name, c in concepts.items():
        con.execute("INSERT OR REPLACE INTO concepts VALUES(?,?,?,?,?)", ("sref-archive", name, json.dumps(c.get("patterns")), c.get("count"), now()))
    for r in rows:
        tags = r.get("tags") or []; low = " ".join(tags).lower()
        # Whole-word / boundary match so "bust" does not hit "robust", "art" does not hit "earth".
        cats = [n for n, c in concepts.items() if any(re.search(r"(?:^|[^a-z0-9])" + re.escape(p) + r"(?:[^a-z0-9]|$)", low) for p in c.get("patterns", []) if p)]
        codes = r.get("c") or []; media = r.get("m") or []
        url = r.get("u") or f"https://sref-archive.pages.dev/#{r.get('i')}"
        v = r.get("sv")
        upsert(con, dict(source="sref-archive", url=url,
            title=r.get("t") or untitled_title(tags, codes),
            prompt=" ".join(f"--sref {c}" for c in codes) + (f" --v {v}" if v else ""),
            model=f"midjourney v{v}" if v else "midjourney",
            params={"sref": codes, "version": v, "p": r.get("p")} , tags=tags + [f"cat:{c}" for c in cats],
            thumbnail_url=(media[0] + "?name=small") if media and "pbs.twimg.com" in media[0] else (media[0] if media else None),
            image_urls=media, author=r.get("a"), published_at=r.get("d"),
            extra={**{k: r.get(k) for k in ("i","ts","l","v")}, "untitled": not r.get("t")}))
        st["stored"] += 1
        if st["stored"] % 100 == 0: con.commit(); progress("sref-archive", st)  # incremental: readers see rows within ~a second
    st["notes"].append(f"{len(rows)} rows in sref.json, {len(concepts)} concepts")

def c_designhint(con, f, a, st):
    _, xml = cached_text(f, "https://designhint.com/sitemap-artworks.xml", "designhint-sitemap.xml")
    urls = [u for u in sitemap_locs(xml) if "/ai-prompts/" in u]; seen = done_urls(con, "designhint")
    have = con.execute("SELECT count(*) FROM items WHERE source='designhint'").fetchone()[0]
    # DESIGNHINT_FROZEN=0 means unlimited; legacy freeze still honourable via flag absence when >0
    if DESIGNHINT_FROZEN > 0 and not a.unfreeze_designhint:
        room = max(0, DESIGNHINT_FROZEN - have)
    else:
        room = a.cap or 150
    if a.cap: room = min(room, a.cap)
    pending = [u for u in urls if u not in seen]
    todo = pending[:room]
    total = len(urls)
    st["notes"].append(f"sitemap {total} artworks, {len(seen)} already done, fetching {len(todo)}")
    progress_ex("designhint", st, total=total, remaining=len(pending))
    for u in todo:
        try:
            s, h = f.text(u)
            ld = {}
            for m in re.finditer(r'<script[^>]*ld\+json[^>]*>(.*?)</script>', h, re.S):
                try:
                    j = json.loads(m.group(1))
                    for g in j.get("@graph", [j]):
                        if g.get("@type") == "VisualArtwork": ld = g
                except Exception: pass
            pm = re.search(r'<div class="[^"]*whitespace-pre-wrap[^"]*">(.*?)</div>', h, re.S)
            prompt = clean(pm.group(1)) if pm else None
            kv = dict(re.findall(r'text-muted-foreground">([^<]+)</p><p class="mt-1[^"]*">([^<]+)</p>', h))
            if not prompt: log(con, "designhint", u, "skip-noprompt", s); st["skipped"] += 1; continue
            cat = urllib.parse.urlsplit(u).path.split("/")[2]
            tags = [cat] + [t.strip() for t in (ld.get("keywords") or "").split(",") if t.strip() and t.strip() not in ("AI art","digital art")]
            # ld+json genre is often multi-valued ("poster,ecommerce"); keep it in params for taxonomy.
            genre = (ld.get("genre") or "").strip() or None
            if genre:
                for g in [x.strip() for x in genre.split(",") if x.strip()]:
                    if g not in tags: tags.append(g)
            title = re.sub(r"\s+Prompt$", "", ld.get("name") or (meta(h, "og:title") or "").split(" | ")[0])
            upsert(con, dict(source="designhint", url=u, title=title, prompt=prompt, model=kv.get("Model"),
                params={"ar": kv.get("Aspect Ratio"), **({"genre": genre} if genre else {}),
                        **{k: v for k, v in kv.items() if k not in ("Model","Aspect Ratio")}},
                tags=tags, thumbnail_url=ld.get("image") or meta(h, "og:image"), author=(ld.get("creator") or {}).get("name"),
                published_at=ld.get("dateCreated")))
            log(con, "designhint", u, "ok", s); st["stored"] += 1
        except Exception as e:
            log(con, "designhint", u, "error", getattr(e, "code", None), str(e)[:200]); st["errors"] += 1
        con.commit(); progress_ex("designhint", st, total=total, remaining=max(0, len(pending)-st["stored"]))

def c_kajimelo(con, f, a, st):
    _, xml = cached_text(f, "https://www.kajimelo.com/sitemap.xml", "kajimelo-sitemap.xml")
    urls = [u for u in sitemap_locs(xml) if re.search(r"/midjourney-sref-library/sref", u)]
    seen = done_urls(con, "kajimelo") if not a.refresh else set()
    pending = [u for u in urls if u not in seen]
    todo = pending[: a.cap or 1000]
    total = len(urls)
    st["notes"].append(f"sitemap {total} sref pages, fetching {len(todo)}")
    progress_ex("kajimelo", st, total=total, remaining=len(pending))
    for u in todo:
        try:
            s, h = f.text(u)
            body = re.sub(r"<script.*?</script>|<style.*?</style>|<header.*?</header>|<footer.*?</footer>|<nav.*?</nav>", "", h, flags=re.S)
            txt = html.unescape(re.sub(r"\n\s*\n+", "\n", re.sub(r"<[^>]+>", "\n", body)))
            lines = [l.strip() for l in txt.split("\n") if l.strip()]
            code = (re.search(r"--sref\s+([\w\- ]+?)\s*$", next((l for l in lines if l.startswith("--sref")), ""), re.M) or [None, None])[1]
            prompts = [lines[i+1] for i, l in enumerate(lines[:-1]) if l == "Prompt"]
            tags = [l[1:] for l in lines if re.fullmatch(r"#[\w][\w \-]{0,30}", l)]
            try:
                i0 = next(i for i, l in enumerate(lines) if l.startswith("What Does SREF") or l.startswith("What does"))
            except StopIteration: i0 = 0
            i1 = next((i for i, l in enumerate(lines) if l in ("PROMPT STUDIES", "Other samples of use")), len(lines))
            desc = "\n".join(lines[i0:i1]).strip() or meta(h, "description")
            title = (meta(h, "og:title") or "").split(" | ")[0].strip()
            date = next((l for l in lines if re.fullmatch(r"\d{4}-\d{2}-\d{2}", l)), None)
            cat = lines[lines.index(date) - 1] if date and lines.index(date) > 0 else None
            sref = code.strip() if code else re.sub(r"^sref", "", u.rsplit("/", 1)[1])
            upsert(con, dict(source="kajimelo", url=u, title=title, prompt=f"--sref {sref}",
                model="midjourney", params={"sref": [sref], "sample_prompts": prompts}, tags=([cat] if cat else []) + tags,
                thumbnail_url=meta(h, "og:image"), author="Kaji (kajimelo)", description=desc, published_at=date,
                extra={"summary": meta(h, "description")}))
            log(con, "kajimelo", u, "ok", s); st["stored"] += 1
        except Exception as e:
            log(con, "kajimelo", u, "error", getattr(e, "code", None), str(e)[:200]); st["errors"] += 1
        con.commit(); progress_ex("kajimelo", st, total=total, remaining=max(0, len(pending)-st["stored"]))


def pgai_parse_page(h, u):
    """Extract promptsgalleryai fields from HTML. Site SSR often 500s; this matches the observed JS shape."""
    ld = {}
    for m in re.finditer(r'<script[^>]*ld\+json[^>]*>(.*?)</script>', h, re.S):
        try:
            j = json.loads(m.group(1))
            for g in (j.get("@graph", [j]) if isinstance(j, dict) else j):
                if isinstance(g, dict) and g.get("@type") in ("CreativeWork", "ImageObject", "VisualArtwork", "Article"): ld = ld or g
        except Exception: pass
    pm = re.search(r'<(?:pre|code|p|div)[^>]*(?:prompt|whitespace-pre-wrap|font-mono)[^>]*>([^<]{40,})<', h)
    prompt = clean(pm.group(1)) if pm else (ld.get("text") or None)
    models = sorted(set(re.findall(r"(GPT Image 2(?:\.5 Flare)?|Flux 2 Pro|Nano Banana 2)", h)))
    tag_links = sorted(set(clean(t) for t in re.findall(r'href="/tags/[^"]+"[^>]*>([^<]+)<', h)))
    cats = sorted(set(clean(t) for t in re.findall(r'href="/category/([^"/]+)"', h)))
    # Also capture visible category label if present
    cats += [clean(t) for t in re.findall(r'href="/category/[^"]+"[^>]*>([^<]+)<', h) if clean(t)]
    cats = sorted(set(cats))
    styles = sorted(set(clean(t) for t in re.findall(r'href="/composition/[^"]+"[^>]*>([^<]+)<', h)))  # composition used as framing
    # style facet pages (when present)
    styles += [clean(t) for t in re.findall(r'data-style="([^"]+)"', h)]
    styles += [clean(t) for t in re.findall(r'href="/styles?/([^"/]+)"', h)]
    styles = sorted(set(x for x in styles if x))
    comps = sorted(set(clean(t) for t in re.findall(r'href="/composition/([^"/]+)"', h)))
    colors = sorted(set(clean(t) for t in re.findall(r'href="/colors?/([^"/]+)"', h)))
    colors += [clean(t) for t in re.findall(r'data-color="([^"]+)"', h)]
    colors = sorted(set(x for x in colors if x))
    tags = sorted(set(tag_links + [f"cat:{c}" for c in cats] + [f"style:{s}" for s in styles] + [f"comp:{c}" for c in comps]))
    params = {"ar": (re.search(r"\b(\d{1,2}:\d{1,2})\b", h) or [None, None])[1]}
    if cats: params["category"] = cats
    if styles: params["style"] = styles
    if comps: params["composition"] = comps
    if colors: params["dominant_colors"] = colors
    return dict(source="promptsgalleryai", url=u, title=(meta(h, "og:title") or "").split(" — ")[0].split(" | ")[0],
        prompt=prompt, model=", ".join(models) or None, params=params, tags=tags,
        thumbnail_url=meta(h, "og:image"), description=meta(h, "description"))

def c_promptsgalleryai(con, f, a, st):
    """Prefer sitemap (when available); else resume a persisted BFS frontier from listing pages."""
    base = "https://promptsgalleryai.com"; cap = a.cap or 150
    seen = done_urls(con, "promptsgalleryai")
    # Try sitemap(s) first — one request → many item URLs (avoids BFS burning budget on 500 listing pages).
    sm_urls = []
    for sm in ("/sitemap.xml", "/sitemap_index.xml", "/sitemap-0.xml"):
        try:
            _, xml = cached_text(f, base + sm, "pgai-" + sm.strip("/").replace("/", "_") + ".xml", ttl=CACHE_TTL)
            sm_urls += sitemap_locs(xml)
        except Exception as e:
            st["notes"].append(f"sitemap {sm}: {e}")
    itemish = [u for u in sm_urls if u.startswith(base) and not re.search(r"/(browse|tags|category|models|faq|legal|privacy|terms)(/|$)", urllib.parse.urlsplit(u).path)]
    nonitem = re.compile(r"^/(|browse|new|trends|category|tags|colors|composition|models|faq|reports|about|how-it-works|legal|privacy|terms|image-to-prompt-generator)(/|$)")
    if itemish:
        pending = [u for u in itemish if u not in seen]
        todo = pending[:cap]
        st["notes"].append(f"sitemap {len(itemish)} urls, {len(seen)} done, fetching {len(todo)}")
        progress_ex("promptsgalleryai", st, total=len(itemish), remaining=len(pending))
        for u in todo:
            if not f.robots_ok(u): st["skipped"] += 1; log(con, "promptsgalleryai", u, "robots-skip"); continue
            try:
                s, h = f.text(u)
            except Exception as e:
                log(con, "promptsgalleryai", u, "error", getattr(e, "code", None), str(e)[:200]); st["errors"] += 1; continue
            if "error code: 1016" in h or "This page didn't load" in h:
                log(con, "promptsgalleryai", u, "error", s, "site SSR error"); st["errors"] += 1; continue
            it = pgai_parse_page(h, u)
            if not it.get("prompt"): log(con, "promptsgalleryai", u, "skip-noprompt", s); st["skipped"] += 1; continue
            upsert(con, it)
            log(con, "promptsgalleryai", u, "ok", s); st["stored"] += 1; con.commit()
            progress_ex("promptsgalleryai", st, total=len(itemish), remaining=max(0, len(pending)-st["stored"]))
        return
    # Fallback BFS with persisted frontier (site often 500s on listing — keep state so resume works)
    seeds = [base + p for p in ("/", "/browse", "/new", "/trends", "/category", "/tags", "/colors", "/composition",
             "/models/gpt-image-2-5-flare", "/models/flux-2-pro", "/models/nano-banana-2")]
    fr = load_frontier("promptsgalleryai")
    queue = fr.get("queue") or list(seeds)
    visited = set(fr.get("visited") or [])
    pages = 0
    while queue and pages < cap * 3 and st["stored"] < cap:
        u = queue.pop(0)
        if u in visited: continue
        visited.add(u)
        if not f.robots_ok(u): st["skipped"] += 1; log(con, "promptsgalleryai", u, "robots-skip"); continue
        if u in seen and not nonitem.match(urllib.parse.urlsplit(u).path): continue
        try:
            s, h = f.text(u); pages += 1
            if pages % 5 == 0: save_frontier("promptsgalleryai", {"queue": queue[:500], "visited": list(visited)[-2000:], "total": None})
        except Exception as e:
            log(con, "promptsgalleryai", u, "error", getattr(e, "code", None), str(e)[:200]); st["errors"] += 1; continue
        if "error code: 1016" in h or "This page didn't load" in h:
            log(con, "promptsgalleryai", u, "error", s, "site SSR error (Cloudflare 1016 / page didn't load)"); st["errors"] += 1
        for href in re.findall(r'href="(/[^"#]*)"', h):
            if href.startswith(("/assets", "/~")) or href.endswith((".ico", ".css", ".js", ".png", ".webp")): continue
            nu = base + href
            if nu not in visited and f.robots_ok(nu): queue.append(nu)
        path = urllib.parse.urlsplit(u).path
        if nonitem.match(path): continue
        it = pgai_parse_page(h, u)
        if not it.get("prompt"): log(con, "promptsgalleryai", u, "skip-noprompt", s); st["skipped"] += 1; continue
        upsert(con, it)
        log(con, "promptsgalleryai", u, "ok", s); st["stored"] += 1; con.commit(); progress("promptsgalleryai", st)
    save_frontier("promptsgalleryai", {"queue": queue[:500], "visited": list(visited)[-2000:], "total": None}); st["notes"].append(f"visited {len(visited)} urls, fetched {pages} pages"); progress_ex("promptsgalleryai", st)

COLLECTORS = {"sref-archive": c_sref_archive, "designhint": c_designhint, "kajimelo": c_kajimelo,
              "promptsgalleryai": c_promptsgalleryai}

def rebuild_taxonomy(con):
    """Persist purpose/style/taxonomy_version on every row (daemon TAXONOMY_VERSION = 3)."""
    # Keep in sync with apps/daemon/src/prompt-gallery/taxonomy.ts TAXONOMY_VERSION.
    ver = 3
    cols = {r[1] for r in con.execute("PRAGMA table_info(items)")}
    if "purpose" not in cols: con.execute("ALTER TABLE items ADD COLUMN purpose TEXT")
    if "style" not in cols: con.execute("ALTER TABLE items ADD COLUMN style TEXT")
    if "taxonomy_version" not in cols: con.execute("ALTER TABLE items ADD COLUMN taxonomy_version INTEGER")
    con.execute("CREATE INDEX IF NOT EXISTS items_taxonomy ON items(purpose, style)")
    # Classification is done by the daemon TS rebuild (see tools/prompt-gallery/rebuild_taxonomy);
    # this only ensures columns exist so collectors/upserts do not fail.
    return ver

def rebuild_derived(con):
    """Re-derive title/prompt/aspect on stored rows without re-crawling."""
    n = 0
    rows = con.execute("SELECT id, source, title, prompt, params, tags, extra FROM items").fetchall()
    for id_, src, title, prompt, params, tags, extra in rows:
        P = json.loads(params or "{}") or {}; T = json.loads(tags or "[]") or []; X = json.loads(extra or "{}") or {}
        nt, np_ = title, prompt
        if src == "sref-archive":
            plain = [t for t in T if not t.startswith("cat:")]
            untitled = X.get("untitled")
            if untitled is None:  # legacy rows: old fallback was tags[0] or 'sref <codes>'
                untitled = (not title) or (bool(T) and title == T[0]) or title.startswith("sref ")
            if untitled and plain: nt = untitled_title(T, P.get("sref") or [])
        elif src == "kajimelo":
            codes = P.get("sref") or []
            if codes: np_ = f"--sref {codes[0]}"
        P["aspect"] = derive_aspect(P, np_, X)
        newp = json.dumps(P, ensure_ascii=False)
        if (nt, np_, newp) != (title, prompt, params):
            con.execute("UPDATE items SET title=?, prompt=?, params=? WHERE id=?", (nt, np_, newp, id_)); n += 1
    con.commit(); return n

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", choices=SOURCES + ["all"])
    ap.add_argument("--rebuild-derived", action="store_true", help="re-derive title/prompt/aspect on stored rows (no network)")
    ap.add_argument("--ensure-taxonomy-columns", action="store_true", help="ADD purpose/style/taxonomy_version columns if missing (no classify)")
    ap.add_argument("--unfreeze-designhint", action="store_true", help=f"allow designhint beyond {DESIGNHINT_FROZEN} items")
    ap.add_argument("--cap", type=int, default=0, help="max new pages per crawl source (default: designhint/pgai 150)")
    ap.add_argument("--delay", type=float, default=1.0, help="seconds between requests (min 1; robots have no crawl-delay)")
    ap.add_argument("--refresh", action="store_true", help="kajimelo: refetch already stored pages")
    a = ap.parse_args(); a.delay = max(1.0, a.delay)
    if not a.source and not a.rebuild_derived and not a.ensure_taxonomy_columns:
        ap.error("--source, --rebuild-derived, or --ensure-taxonomy-columns required")
    con = open_db(); f = Fetcher(a.delay); results = {}
    if a.ensure_taxonomy_columns and not a.source:
        print("taxonomy columns: version", rebuild_taxonomy(con)); con.commit(); print("db:", db_path()); return
    if a.rebuild_derived and not a.source:
        print("rebuild-derived: updated", rebuild_derived(con), "rows"); print("db:", db_path()); return
    for src in (SOURCES if a.source == "all" else [a.source]):
        st = {"stored": 0, "errors": 0, "skipped": 0, "notes": []}; t0 = time.time(); started = now()
        try: COLLECTORS[src](con, f, a, st)
        except Exception as e: st["errors"] += 1; st["notes"].append(f"fatal: {e!r}")
        con.commit(); st["seconds"] = round(time.time() - t0, 1)
        con.execute("INSERT INTO runs(source,started_at,finished_at,stored,errors,skipped,notes) VALUES(?,?,?,?,?,?,?)",
                    (src, started, now(), st["stored"], st["errors"], st["skipped"], json.dumps(st["notes"]))); con.commit()
        results[src] = st; print(src, json.dumps(st, ensure_ascii=False), flush=True)
    rebuild_taxonomy(con); con.commit()
    if a.rebuild_derived: print("rebuild-derived: updated", rebuild_derived(con), "rows")
    print("db:", db_path())

if __name__ == "__main__": main()
