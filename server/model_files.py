"""The fitted models in server/models/: reading them, and evaluating them.

Shared by every module that ships a model: the linear projections (forecast,
forecast_pitching, playing_time, team_projection) and the two LightGBM models
walked in plain Python (outcome_model, stuff_model).
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path


def load_json(path: Path, tag: str) -> dict | None:
    """A model file, or None if it is missing or unreadable, said once on
    stderr under `tag` -- a missing model costs a section of the card, not
    the request."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        sys.stderr.write(f"[{tag}] no model at {path}: {exc}\n")
        return None


def linear(coef: dict, names, values) -> float:
    """A fitted linear model: the constant plus each named coefficient times
    its value."""
    return coef["const"] + sum(coef[n] * v for n, v in zip(names, values))


def leaf(tree: dict, x: list[float]) -> float:
    """Walk one exported LightGBM tree to its leaf value.

    Nodes are [feature, threshold, left, right, default_left, missing]; a
    child below zero is leaf ~child. Missing values follow LightGBM's own
    rule: NaN goes the default way on a node trained with NaNs, and counts as
    0.0 on any other. A categorical node's threshold is the frozenset of
    category indices that go left; anything else, including a missing value,
    goes right."""
    nodes, leaves = tree["n"], tree["v"]
    i = 0
    while i >= 0:
        feature, threshold, left, right, default_left, missing = nodes[i]
        value = x[feature]
        if isinstance(threshold, frozenset):
            i = left if not math.isnan(value) and int(value) in threshold else right
            continue
        if math.isnan(value) and missing != "NaN":
            value = 0.0
        if (missing == "NaN" and math.isnan(value)) or (missing == "Zero" and value == 0.0):
            i = left if default_left else right
        else:
            i = left if value <= threshold else right
    return leaves[~i]
