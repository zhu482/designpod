"""Antigravity `run_workflow` batch orchestrator over the unified TS `scripts/v7-extract.ts` CLI.

Run via `run_workflow(ScriptPath=".../scripts/v7-batch-workflow.py", Args={"manifest": "...", "limit": 10})`
Uses 100% Antigravity subscription quota (subagents) — ZERO external API spend, ZERO duplicate Python logic.
"""

import json
import subprocess
from pathlib import Path

manifest_path = Path(args["manifest"]).resolve()
limit = int(args.get("limit", 10))
skip_existing = bool(args.get("skip_existing", True))
entries = json.loads(manifest_path.read_text(encoding="utf-8"))

pending = [
    e for e in entries
    if not (skip_existing and (Path(e["out"]) / "v7_design.md").exists())
][:limit]

if not pending:
    result = {"ok": True, "processed": 0, "message": "All manifest sites already have v7_design.md"}
else:
    phase(f"Capturing & preparing {len(pending)} sites via unified TS engine")
    batch_manifest = manifest_path.parent / "_v7_batch_pending.json"
    batch_manifest.write_text(json.dumps(pending, ensure_ascii=False, indent=2), encoding="utf-8")
    subprocess.run(
        [
            "npx",
            "tsx",
            "scripts/v7-extract.ts",
            "batch",
            "--manifest",
            str(batch_manifest),
            "--concurrency",
            "3",
            "--skip-existing",
        ],
        check=True,
    )

    ready = [e for e in pending if (Path(e["out"]) / "v7_distill_packet.json").exists()]
    phase(f"Distilling {len(ready)} sites in parallel on AGY quota")

    async def distill_and_verify(entry: dict) -> dict:
        out_dir = Path(entry["out"]).resolve()
        packet_path = out_dir / "v7_distill_packet.json"
        prompt_path = out_dir / "v7_distill_prompt.txt"
        md_path = out_dir / "v7_design.md"
        await agent(
            role=f"V7.7 Distiller ({entry.get('label', out_dir.name)})",
            prompt=(
                f"You are distilling a DesignPod V7.7 template capsule from `{packet_path}`.\n"
                f"SCOPE LOCK: Read ONLY `{packet_path}`, `{prompt_path}`, `contactSheet`, and `keyframePaths`. "
                "Do NOT explore other repo files. NEVER call any external paid API.\n"
                f"1. Read `{prompt_path}` and visually inspect `contactSheet` + keyframe images.\n"
                f"2. Write the complete, brand-free, code-first V7.7 Markdown starting on line 1 with `---` to `{md_path}` (Overwrite: true).\n"
                f"3. Run `npx tsx scripts/v7-extract.ts verify --dir {out_dir}` and fix every reported error until `ok: true`.\n"
                "4. Call `finish` with `{ok: true, mdPath}` once verified.\n"
            ),
            schema={"type": "object", "properties": {"ok": {"type": "boolean"}, "mdPath": {"type": "string"}}, "required": ["ok"]},
            type_name="self",
        )
        proc = subprocess.run(
            ["npx", "tsx", "scripts/v7-extract.ts", "verify", "--dir", str(out_dir)],
            capture_output=True,
            text=True,
        )
        return {"label": entry.get("label"), "out": str(out_dir), "ok": proc.returncode == 0}

    outcomes = await parallel(ready, distill_and_verify)
    result = {
        "ok": all(o["ok"] for o in outcomes),
        "processed": len(outcomes),
        "passed": sum(1 for o in outcomes if o["ok"]),
        "outcomes": outcomes,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
