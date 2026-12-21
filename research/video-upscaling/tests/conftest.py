import copy
import json
from pathlib import Path

import pytest

HARNESS = Path(__file__).resolve().parents[1]


@pytest.fixture
def tiny_definition() -> dict:
    """EXP-0001 shrunk to run in about a second."""
    defn = json.loads((HARNESS / "experiments" / "EXP-0001.json").read_text())
    defn = copy.deepcopy(defn)
    defn["dataset"].update(scenarios=["static", "moving_foreground", "fast_pan", "lighting_change"], frames=5, lr_size=[64, 48])
    defn["model"].update(channels=4, body=4)
    defn["tiling"] = {"core": 16}
    return defn
