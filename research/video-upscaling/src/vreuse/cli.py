"""Command line: python -m vreuse <command>.

  scenarios                      list the synthetic scenarios
  check                          verify the invariants the experiment relies on
  propose DEF --memory DIR       pre-register an experiment (freezes its criteria)
  run DEF [--memory DIR] [--outputs DIR]
                                 run, evaluate against the frozen criteria, record
  demo --memory DIR --outputs DIR
                                 run EXP-0001 and write a journal entry (offline demo)
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .records import (
    Ledger,
    base_record,
    code_sha256,
    criteria_sha256,
    now_iso,
    peak_rss_mb,
    verdict_for,
)
from .runner import evaluate, quick_check, run_definition, validate_definition
from .scenes import SCENARIOS

HARNESS_ROOT = Path(__file__).resolve().parents[2]
EXIT_DUPLICATE = 3

# Metrics kept in the memory copy of a record (memory files are limited to
# 100 KB); the complete record goes to the session outputs.
MEMORY_METRICS = (
    "reuse_ratio",
    "work_saved_vs_tiled",
    "work_fraction_vs_full",
    "psnr_vs_full_db",
    "min_frame_psnr_vs_full_db",
    "max_abs_err_vs_full",
    "max_seam_excess_255",
    "ghost_mae_255",
    "temporal_err_255",
    "psnr_vs_gt_db",
    "time_fraction_vs_tiled",
)


def load_definition(path: str) -> dict:
    p = Path(path)
    if not p.exists() and not p.is_absolute():
        p = HARNESS_ROOT / path
    defn = json.loads(p.read_text())
    validate_definition(defn)
    return defn


def _compact(table: dict) -> dict:
    keep = set(MEMORY_METRICS) | {f"{a}:{k}" for k in MEMORY_METRICS for a in ("min", "max")}
    return {s: {g: {k: v for k, v in m.items() if k in keep} for g, m in by.items()} for s, by in table.items()}


def _fmt(v: float | None) -> str:
    return "n/a" if v is None else f"{v:.4g}"


def _session_id(args) -> str:
    return args.session_id or os.environ.get("EVERLOOP_SESSION_LABEL") or "unlabeled"


def _summary_markdown(record: dict) -> str:
    lines = [f"# {record['id']}: {record['research_question']}", "", f"Verdict: **{record['outcome']['verdict']}** ({record['evidence_level']}). {record['outcome']['summary']}", ""]
    lines += ["## Criteria (frozen at proposal)", "", "| Id | Scope | Metric | Required | Observed | Pass |", "|---|---|---|---|---|---|"]
    res = {r["id"]: r for r in record["outcome"]["criteria_results"]}
    for c in record["success_criteria"]:
        r = res.get(c["id"], {})
        obs = r.get("observed")
        lines.append(f"| {c['id']} | {c['scope']} | {c['metric']} | {c['op']} {c['threshold']} | {_fmt(obs)} | {r.get('passed')} |")
    keys = ["reuse_ratio", "work_saved_vs_tiled", "psnr_vs_full_db", "min:psnr_vs_full_db", "max:max_seam_excess_255", "ghost_mae_255", "time_fraction_vs_tiled"]
    for group in next(iter(record["summary"].values())).keys():
        lines += ["", f"## Group: {group}", "", "| Strategy | " + " | ".join(keys) + " |", "|---" * (len(keys) + 1) + "|"]
        for strat, by in record["summary"].items():
            m = by.get(group, {})
            lines.append(f"| {strat} | " + " | ".join(_fmt(m.get(k)) for k in keys) + " |")
    lines += ["", "## Limitations", ""] + [f"- {l}" for l in record["limitations"]]
    return "\n".join(lines) + "\n"


def run_experiment(args, defn: dict) -> tuple[int, dict | None]:
    code_hash = code_sha256()
    ledger = Ledger(Path(args.memory)) if args.memory else None
    novelty = defn.get("novelty", {"kind": "new", "related_experiments": [], "justification": ""})
    exp_id = defn.get("id")
    proposed = None
    if ledger:
        probe = base_record(defn, exp_id or "EXP-0000", "", "", novelty, code_hash)
        dup = ledger.find_fingerprint(probe["fingerprint"])
        if dup and not args.repeat_reason:
            print(
                f"Refused: this exact experiment was already run as {dup['id']} "
                f"(status {dup['status']}, verdict {dup['outcome']['verdict']}): {dup['outcome']['summary']}\n"
                "Read that record instead, or pass --repeat-reason to reproduce it deliberately.",
                file=sys.stderr,
            )
            return EXIT_DUPLICATE, dup
        if dup:
            novelty = {"kind": "reproduction", "related_experiments": [dup["id"]], "justification": args.repeat_reason}
        existing = ledger.get(exp_id) if exp_id else None
        if existing and existing["status"] == "proposed":
            proposed = existing
        elif existing:
            if novelty["kind"] == "reproduction":
                exp_id = ledger.next_id()
            else:
                print(f"{exp_id} is already {existing['status']} with a different definition. Copy the definition to a new id and state what changed (novelty).", file=sys.stderr)
                return 2, existing
        exp_id = exp_id or ledger.next_id()
    exp_id = exp_id or "EXP-0000"

    record = base_record(defn, exp_id, _session_id(args), args.agent_id, novelty, code_hash)
    intact = True
    if proposed:
        record["created_at"] = proposed["created_at"]
        intact = proposed["criteria_sha256"] == criteria_sha256(defn["success_criteria"])
        if not intact:
            print(f"warning: success criteria differ from those proposed for {exp_id}; no verdict will be given", file=sys.stderr)
    elif ledger:
        ledger.write(record)  # pre-register before running

    out_dir = Path(args.outputs) / exp_id if args.outputs else None
    print(f"{exp_id}: running {len(defn['dataset']['scenarios'])} scenarios x {len(defn['strategies'])} strategies, {defn['dataset']['frames']} frames each")
    try:
        result = run_definition(defn, out_dir)
    except Exception as e:  # record the failure honestly, then re-raise
        record.update(status="failed", updated_at=now_iso())
        record["outcome"].update(verdict="not_evaluated", criteria_intact=intact, summary=f"Run failed: {type(e).__name__}: {e}")
        if ledger:
            ledger.write(record)
        raise

    results = evaluate(defn["success_criteria"], result.summary, result.measurements)
    verdict, text = verdict_for(defn["success_criteria"], results, intact)
    if not result.timing_measured and record["evidence_level"] in ("cpu_proxy", "cpu_model"):
        record["evidence_level"] = "simulated"
    record.update(
        status="completed" if verdict in ("supported", "refuted") else "inconclusive",
        updated_at=now_iso(),
        measurements=result.measurements,
        summary=result.summary,
        resources={"wall_time_s": round(result.wall_time_s, 2), "peak_traced_mb": round(result.peak_traced_mb, 1), "peak_rss_mb": peak_rss_mb(), "peak_vram_mb": None},
        outcome={"verdict": verdict, "criteria_results": results, "criteria_intact": intact, "summary": text},
        conclusions=[
            f"{r['id']}: {c['scope']} {c['metric']} = {_fmt(r['observed'])} (required {c['op']} {c['threshold']}): "
            + ("pass" if r["passed"] else "fail" if r["passed"] is False else "not measured")
            for c, r in zip(defn["success_criteria"], results)
        ],
    )
    if out_dir:
        record["artifacts"] = [{"path": f"{exp_id}/{a['path']}", "description": a["description"]} for a in result.artifacts]
        record["artifacts"] += [
            {"path": f"{exp_id}/record-full.json", "description": "Complete record with every metric"},
            {"path": f"{exp_id}/summary.md", "description": "Readable summary"},
        ]
        (out_dir / "record-full.json").write_text(json.dumps(record, indent=1) + "\n")
        (out_dir / "summary.md").write_text(_summary_markdown(record))
    mem_record = copy.deepcopy(record)
    mem_record["measurements"] = _compact(record["measurements"])
    mem_record["summary"] = _compact(record["summary"])
    if ledger:
        path = ledger.write(mem_record)
        print(f"recorded {path}")
    print(f"{exp_id}: {verdict}. {text}")
    print(f"wall time {result.wall_time_s:.1f}s, peak traced memory {result.peak_traced_mb:.0f} MB")
    return 0, mem_record


def cmd_scenarios(_args) -> int:
    for s in SCENARIOS.values():
        print(f"{s.name:20s} {s.group:14s} {s.description}")
    return 0


def cmd_check(_args) -> int:
    problems = quick_check()
    for p in problems:
        print(f"FAIL {p}")
    if not problems:
        print("ok: tiled == full, small halo detected, exact reuse lossless")
    return 1 if problems else 0


def cmd_propose(args) -> int:
    defn = load_definition(args.definition)
    ledger = Ledger(Path(args.memory))
    exp_id = defn.get("id") or ledger.next_id()
    if ledger.get(exp_id):
        print(f"{exp_id} already exists in {ledger.dir}", file=sys.stderr)
        return 2
    novelty = defn.get("novelty", {"kind": "new", "related_experiments": [], "justification": ""})
    rec = base_record(defn, exp_id, _session_id(args), args.agent_id, novelty, code_sha256())
    print(f"proposed {ledger.write(rec)} (criteria sha256 {rec['criteria_sha256'][:12]})")
    return 0


def cmd_run(args) -> int:
    defn = load_definition(args.definition)
    if args.frames:
        defn["dataset"]["frames"] = args.frames
        defn.setdefault("parameters", {})["frames_override"] = args.frames
    code, _ = run_experiment(args, defn)
    return code


def cmd_demo(args) -> int:
    defn = load_definition("experiments/EXP-0001.json")
    if args.quick or args.frames:
        frames = args.frames or 8
        defn["dataset"]["frames"] = frames
        defn.setdefault("parameters", {})["frames_override"] = frames
        defn["limitations"] = defn.get("limitations", []) + [f"Shortened to {frames} frames per scenario for the offline demo."]
    args.agent_id = args.agent_id or "offline-demo"
    code, record = run_experiment(args, defn)
    if code == EXIT_DUPLICATE and record:
        print(f"\nMemory already holds {record['id']} for this definition, so it was not run again.")
        print(f"Its verdict: {record['outcome']['verdict']}. {record['outcome']['summary']}")
        return 0
    if code != 0 or record is None:
        return code
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    journal = Path(args.memory) / "journal" / f"{day}-{_session_id(args)}.md"
    journal.parent.mkdir(parents=True, exist_ok=True)
    journal.write_text(
        f"# Offline demo run, {day}\n\n"
        "Run on the owner's machine with `everloop demo`; no research agent was involved,\n"
        "so this entry contains measurements only, no interpretation.\n\n"
        f"- Experiment: {record['id']} ({record['evidence_level']}), verdict **{record['outcome']['verdict']}**\n"
        f"- {record['outcome']['summary']}\n"
        f"- Wall time: {record['resources']['wall_time_s']} s on {record['environment']['hardware']['cpu_model']}\n\n"
        "## Criteria\n\n" + "\n".join(f"- {c}" for c in record["conclusions"]) + "\n"
    )
    print(f"journal {journal}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="vreuse", description=f"vreuse {__version__}: cross-frame tile reuse benchmark")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("scenarios")
    sub.add_parser("check")

    def common(p):
        p.add_argument("--memory", help="research memory directory (e.g. /mnt/memory/<store>)")
        p.add_argument("--session-id", help="session label recorded in the experiment record")
        p.add_argument("--agent-id", default="unknown")

    p = sub.add_parser("propose")
    p.add_argument("definition")
    common(p)
    p.set_defaults(memory=None)
    p = sub.add_parser("run")
    p.add_argument("definition")
    p.add_argument("--outputs", help="directory for artifacts (e.g. /mnt/session/outputs)")
    p.add_argument("--repeat-reason", help="run an identical experiment again, stating why")
    p.add_argument("--frames", type=int, help="override frames per scenario (changes the fingerprint)")
    common(p)
    p = sub.add_parser("demo")
    p.add_argument("--outputs", required=True)
    p.add_argument("--quick", action="store_true", help="8 frames per scenario")
    p.add_argument("--frames", type=int)
    p.add_argument("--repeat-reason")
    common(p)
    args = ap.parse_args(argv)
    if args.cmd in ("propose", "demo") and not getattr(args, "memory", None):
        ap.error(f"{args.cmd} needs --memory")
    return {"scenarios": cmd_scenarios, "check": cmd_check, "propose": cmd_propose, "run": cmd_run, "demo": cmd_demo}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
