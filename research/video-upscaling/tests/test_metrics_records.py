import json

import numpy as np
import pytest

from vreuse.cli import main
from vreuse.metrics import PSNR_CAP_DB, boxmax_diff, psnr, seam_excess_255, ssim
from vreuse.records import Ledger, code_sha256, fingerprint, verdict_for
from vreuse.scenes import render


def test_psnr_and_ssim_identity():
    a = np.random.default_rng(0).random((32, 32), dtype=np.float32)
    assert psnr(a, a) == PSNR_CAP_DB
    assert ssim(a, a) == pytest.approx(1.0)
    assert psnr(a, np.clip(a + 1 / 255, 0, 1)) < 60


def test_seam_metric_detects_boundary_step():
    err = np.zeros((32, 32), np.float32)
    err[:, 16:] = 2 / 255
    assert seam_excess_255(err, [], [16]) > 1.5
    assert abs(seam_excess_255(np.zeros((32, 32), np.float32), [16], [16])) < 1e-9


def test_boxmax_ignores_isolated_pixel_but_not_blobs():
    a = np.zeros((20, 20), np.float32)
    b = a.copy()
    b[5, 5] = 9 / 255
    assert boxmax_diff(a, b) < 2 / 255
    b[10:14, 10:14] = 9 / 255
    assert boxmax_diff(a, b) > 2 / 255


def test_scenes_are_deterministic():
    a = [lr for lr, _ in render("face_proxy", 3, (64, 48), 4, 9)]
    b = [lr for lr, _ in render("face_proxy", 3, (64, 48), 4, 9)]
    assert all(np.array_equal(x, y) for x, y in zip(a, b))


def test_fingerprint_ignores_ids_but_not_criteria(tiny_definition):
    h = code_sha256()
    a = fingerprint(tiny_definition, h)
    tiny_definition["id"] = "EXP-0099"
    assert fingerprint(tiny_definition, h) == a
    tiny_definition["success_criteria"][2]["threshold"] = 0.4
    assert fingerprint(tiny_definition, h) != a


def test_verdicts():
    crit = [{"id": "sanity.x", "op": "<=", "threshold": 1}, {"id": "h1.y", "op": ">=", "threshold": 1}]
    ok = [{"id": "sanity.x", "observed": 0, "passed": True}, {"id": "h1.y", "observed": 2, "passed": True}]
    assert verdict_for(crit, ok, True)[0] == "supported"
    assert verdict_for(crit, ok, False)[0] == "inconclusive"
    bad_h = [ok[0], {"id": "h1.y", "observed": 0, "passed": False}]
    assert verdict_for(crit, bad_h, True)[0] == "refuted"
    bad_s = [{"id": "sanity.x", "observed": 5, "passed": False}, ok[1]]
    assert verdict_for(crit, bad_s, True)[0] == "inconclusive"


def test_run_records_refuses_duplicates_and_protects_completed(tmp_path, tiny_definition, capsys):
    d = tmp_path / "exp.json"
    d.write_text(json.dumps(tiny_definition))
    mem, out = tmp_path / "mem", tmp_path / "out"
    args = ["run", str(d), "--memory", str(mem), "--outputs", str(out), "--session-id", "t1"]
    assert main(args) == 0
    rec = json.loads((mem / "experiments" / "EXP-0001.json").read_text())
    assert rec["status"] in ("completed", "inconclusive") and rec["criteria_sha256"]
    assert len((mem / "experiments" / "EXP-0001.json").read_bytes()) < 100_000
    assert "| EXP-0001 |" in (mem / "experiments" / "index.md").read_text()
    assert (out / "EXP-0001" / "record-full.json").exists() and (out / "EXP-0001" / "per_frame.csv").exists()
    # identical definition again: refused
    assert main(args) == 3
    # deliberate reproduction gets a new id and says why
    assert main(args + ["--repeat-reason", "check run-to-run variance"]) == 0
    rep = json.loads((mem / "experiments" / "EXP-0002.json").read_text())
    assert rep["novelty"] == {"kind": "reproduction", "related_experiments": ["EXP-0001"], "justification": "check run-to-run variance"}
    with pytest.raises(ValueError):
        Ledger(mem).write(rec)


def test_changed_criteria_after_proposal_block_support(tmp_path, tiny_definition):
    d = tmp_path / "exp.json"
    d.write_text(json.dumps(tiny_definition))
    mem = tmp_path / "mem"
    assert main(["propose", str(d), "--memory", str(mem)]) == 0
    tiny_definition["success_criteria"][2]["threshold"] = 0.0  # moved the goalposts
    d.write_text(json.dumps(tiny_definition))
    assert main(["run", str(d), "--memory", str(mem)]) == 0
    rec = json.loads((mem / "experiments" / "EXP-0001.json").read_text())
    assert rec["outcome"]["criteria_intact"] is False
    assert rec["outcome"]["verdict"] != "supported"
