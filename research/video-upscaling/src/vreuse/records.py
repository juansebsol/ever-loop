"""Experiment records and the experiment ledger in research memory.

The record format is defined by EverLoop's `experimentRecordSchema`
(src/experiments/schema.ts, exported as schemas/experiment.schema.json).
Records are written to `<memory>/experiments/EXP-NNNN.json`:

  - `propose` writes a record with status "proposed" and freezes the
    success criteria (`criteria_sha256`).
  - `complete` writes the finished record. If the criteria in the
    definition no longer hash to the proposed value, `criteria_intact`
    is false and the verdict cannot be "supported".
  - A completed record is never overwritten.
  - Running a definition whose fingerprint matches an existing record is
    refused unless a reason for repeating it is given.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import resource
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from . import __version__

RECORD_RE = re.compile(r"^EXP-(\d{4,})\.json$")
MAX_MEMORY_BYTES = 100_000
INDEX_HEADER = "| Id | Date | Status | Evidence | Verdict | Question | Key result |"

DEFAULT_LIMITATIONS = [
    "Proxy upscaler: SRVGGNetCompact structure and receptive field with seeded random weights; quality numbers describe error propagation, not real model quality.",
    "CPU execution in numpy; time fractions describe this implementation on this CPU and do not transfer to GPU inference.",
    "Synthetic luma-only scenes; chroma-only changes and real camera content are not represented.",
]


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def canonical(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def code_sha256() -> str:
    pkg = Path(__file__).parent
    h = hashlib.sha256()
    for p in sorted(pkg.rglob("*.py")):
        h.update(p.relative_to(pkg).as_posix().encode())
        h.update(p.read_bytes())
    return h.hexdigest()


def criteria_sha256(criteria: list[dict]) -> str:
    return sha256(canonical(criteria))


def fingerprint(defn: dict, code_hash: str) -> str:
    """Hash of everything that defines what is measured (not ids, not results)."""
    keys = ["research_question", "hypothesis", "success_criteria", "baseline", "dataset", "seed", "model", "tiling", "strategies", "evidence_level"]
    return sha256(canonical({"definition": {k: defn.get(k) for k in keys}, "harness": __version__, "code": code_hash}))


def environment() -> dict:
    cpu = platform.processor() or platform.machine()
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    except OSError:
        if sys.platform == "darwin":
            try:
                cpu = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True, timeout=5).stdout.strip() or cpu
            except (OSError, subprocess.SubprocessError):
                pass
    try:
        ram_gb = round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30, 1)
    except (ValueError, OSError, AttributeError):
        ram_gb = None
    return {
        "platform": platform.platform(),
        "hardware": {"kind": "cpu", "cpu_model": cpu or None, "logical_cpus": os.cpu_count(), "ram_gb": ram_gb, "gpu_model": None, "vram_gb": None},
        "software": {"python": platform.python_version(), "numpy": np.__version__, "vreuse": __version__},
    }


def peak_rss_mb() -> float:
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return round(rss / 2**20 if sys.platform == "darwin" else rss / 2**10, 1)


# --------------------------------------------------------------------------- ledger


class Ledger:
    def __init__(self, memory_dir: Path):
        self.root = Path(memory_dir)
        self.dir = self.root / "experiments"

    def records(self) -> list[dict]:
        out = []
        if not self.dir.exists():
            return out
        for p in sorted(self.dir.iterdir()):
            if RECORD_RE.match(p.name):
                try:
                    out.append(json.loads(p.read_text()))
                except (OSError, json.JSONDecodeError):
                    continue
        return out

    def get(self, exp_id: str) -> dict | None:
        p = self.dir / f"{exp_id}.json"
        return json.loads(p.read_text()) if p.exists() else None

    def next_id(self) -> str:
        nums = [int(m.group(1)) for p in (self.dir.iterdir() if self.dir.exists() else []) if (m := RECORD_RE.match(p.name))]
        return f"EXP-{(max(nums) + 1) if nums else 1:04d}"

    def find_fingerprint(self, fp: str) -> dict | None:
        for r in self.records():
            if r.get("fingerprint") == fp and r.get("status") != "proposed":
                return r
        return None

    def write(self, record: dict) -> Path:
        text = json.dumps(record, indent=1, ensure_ascii=False) + "\n"
        if len(text.encode()) > MAX_MEMORY_BYTES:
            raise ValueError(f"{record['id']} is {len(text.encode())} bytes; memory files are limited to {MAX_MEMORY_BYTES}")
        existing = self.get(record["id"])
        if existing and existing.get("status") not in (None, "proposed", "queued", "running"):
            raise ValueError(f"{record['id']} is already {existing['status']}; completed records are never rewritten")
        self.dir.mkdir(parents=True, exist_ok=True)
        path = self.dir / f"{record['id']}.json"
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(text)
        tmp.replace(path)
        self.update_index(record)
        return path

    def update_index(self, record: dict) -> None:
        path = self.dir / "index.md"
        text = path.read_text() if path.exists() else f"# Experiment index\n\n{INDEX_HEADER}\n|---|---|---|---|---|---|---|\n"
        if INDEX_HEADER not in text:
            text = text.rstrip("\n") + f"\n\n{INDEX_HEADER}\n|---|---|---|---|---|---|---|\n"

        def cell(s: str, n: int) -> str:
            s = re.sub(r"\s+", " ", str(s)).replace("|", "/").strip()
            return s if len(s) <= n else s[: n - 1] + "…"

        row = "| " + " | ".join(
            [
                record["id"],
                record["created_at"][:10],
                record["status"],
                record["evidence_level"],
                record["outcome"]["verdict"],
                cell(record["research_question"], 80),
                cell(record["outcome"]["summary"], 160),
            ]
        ) + " |"
        lines = text.splitlines()
        for i, line in enumerate(lines):
            if line.startswith(f"| {record['id']} |"):
                lines[i] = row
                break
        else:
            last = max(i for i, l in enumerate(lines) if l.startswith("|"))
            lines.insert(last + 1, row)
        path.write_text("\n".join(lines) + "\n")


# --------------------------------------------------------------------------- records


def base_record(defn: dict, exp_id: str, session_id: str, agent_id: str, novelty: dict, code_hash: str) -> dict:
    ds = defn["dataset"]
    labels = [s.get("label") or s.get("name") or s.get("module") for s in defn["strategies"]]
    ts = now_iso()
    return {
        "schema_version": 1,
        "id": exp_id,
        "project_id": defn.get("project", "video-upscaling"),
        "agent_id": agent_id,
        "session_id": session_id,
        "created_at": ts,
        "updated_at": ts,
        "status": "proposed",
        "research_question": defn["research_question"],
        "hypothesis": defn["hypothesis"],
        "success_criteria": [{"scope": "*", "rationale": "", **c} for c in defn["success_criteria"]],
        "criteria_sha256": criteria_sha256(defn["success_criteria"]),
        "baseline": defn["baseline"],
        "implementation": {
            "description": defn.get("description", "vreuse cross-frame tile reuse benchmark"),
            "entrypoint": f"python -m vreuse run experiments/{defn.get('id', exp_id)}.json",
            "strategies": labels,
            "parameters": {"model": defn["model"], "tiling": defn["tiling"], "strategies": defn["strategies"], **defn.get("parameters", {})},
        },
        "source_revision": {"harness_version": __version__, "code_sha256": code_hash, "git_commit": None},
        "fingerprint": fingerprint(defn, code_hash),
        "novelty": novelty,
        "environment": environment(),
        "dataset": {
            "name": ds.get("name", "vreuse-synthetic"),
            "scenarios": list(ds["scenarios"]),
            "frames": int(ds["frames"]),
            "lr_size": [int(ds["lr_size"][0]), int(ds["lr_size"][1])],
            "scale": int(ds.get("scale", 4)),
            "sources": list(ds.get("sources", [])),
        },
        "seed": defn.get("seed"),
        "evidence_level": defn.get("evidence_level", "cpu_proxy"),
        "measurements": {},
        "summary": {},
        "resources": {"wall_time_s": None, "peak_traced_mb": None, "peak_rss_mb": None, "peak_vram_mb": None},
        "cost": {"estimated_usd": None, "actual_usd": None, "notes": "CPU time inside the research session; included in session spend."},
        "outcome": {"verdict": "not_evaluated", "criteria_results": [], "criteria_intact": True, "summary": "Proposed; not yet run."},
        "conclusions": [],
        "limitations": list(defn.get("limitations", DEFAULT_LIMITATIONS)),
        "next_steps": list(defn.get("next_steps", [])),
        "artifacts": [],
    }


def verdict_for(criteria: list[dict], results: list[dict], intact: bool) -> tuple[str, str]:
    """Criteria whose id starts with 'sanity.' validate the harness itself: if
    one fails or cannot be measured, the experiment is inconclusive. Every
    other criterion tests the hypothesis."""
    by_id = {r["id"]: r for r in results}
    sanity = [c["id"] for c in criteria if c["id"].startswith("sanity.")]
    hyp = [c["id"] for c in criteria if not c["id"].startswith("sanity.")]
    passed = sum(1 for r in results if r["passed"])
    head = f"{passed} of {len(results)} criteria passed."
    failed = [r for r in results if r["passed"] is False]
    missing = [r for r in results if r["passed"] is None]

    crit = {c["id"]: c for c in criteria}

    def fmt(v: float | None) -> str:
        return "n/a" if v is None else f"{v:.4g}"

    def describe(rs: list[dict]) -> str:
        return "; ".join(f"{r['id']} observed {fmt(r['observed'])} (needs {crit[r['id']]['op']} {crit[r['id']]['threshold']})" for r in rs)

    if any(by_id[i]["passed"] is not True for i in sanity):
        bad = [by_id[i] for i in sanity if by_id[i]["passed"] is not True]
        return "inconclusive", f"{head} Harness sanity check failed, results not trusted: {describe(bad)}."
    if missing:
        return "inconclusive", f"{head} Could not measure: {describe(missing)}."
    if not intact:
        return "inconclusive", f"{head} Success criteria changed after the proposal, so no verdict is given."
    if all(by_id[i]["passed"] for i in hyp):
        return "supported", f"{head} All hypothesis criteria met."
    return "refuted", f"{head} Failed: {describe(failed)}."
