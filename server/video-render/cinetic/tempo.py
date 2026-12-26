"""Locate long quiet passages in a film (adapted from Cinetic, see NOTICE.txt).

Compares pictures 200 ms apart at ten reference times a second. Differences say where to look, not whether a shot is good.
"""
import math
from collections import deque

import numpy as np


def _nearest(times, t):
    j = int(np.searchsorted(times, t))
    if j == 0 or j == len(times):
        return min(j, len(times) - 1)
    return j - 1 if t - times[j - 1] <= times[j] - t else j


def _measure(one, two):
    # Work in decoded 8-bit RGB. Ignore small code-value changes due to grain.
    changed = np.max(np.abs(one.astype(np.int16) - two), axis=-1) > 16
    h, w = changed.shape
    inside = changed[h // 4:h - h // 4, w // 4:w - w // 4]
    outer = (changed.sum() - inside.sum()) / max(1, changed.size - inside.size)
    return [round(float(x), 5) for x in (changed.mean(), inside.mean(), outer)]


def samples(pictures, times, duration):
    """Stream pictures in PTS order. Return one pair every 100 ms."""
    times = np.asarray(times, dtype=float)
    if (times.ndim != 1 or len(times) < 2 or not np.isfinite(times).all()
            or times[0] != 0 or np.any(np.diff(times) <= 0)
            or not math.isfinite(duration) or duration <= times[-1]):
        raise ValueError("Use increasing, zero-based timestamps and the full duration.")
    instants = np.arange(0, duration - 1e-8, .10)
    take = [_nearest(times, t) for t in instants]
    history, result = deque(maxlen=3), []
    count = j = 0
    for i, pic in enumerate(pictures):
        count += 1
        while j < len(take) and i == take[j]:
            history.append((i, pic))
            if len(history) == 3:
                old, a = history[0]
                area, core, outer = _measure(a, pic)
                result.append(dict(t=round(float(instants[j]), 1), frame=i, previous=old,
                                   area=area, center=core, outside=outer))
            j += 1
    if count != len(times) or j != len(take):
        raise ValueError("Decoded picture count differs from the timestamp count.")
    return result


def summarize(rows, duration, *, tail=1.2, window=1.4):
    """Separate sparse movement from a wide change and find sustained lulls.

    A sustained pan may register as broad activity throughout. Inspect the
    selected pictures. Positions and area cannot tell a story for you.
    """
    if not (math.isfinite(duration) and duration > 0 and math.isfinite(tail)
            and 0 <= tail < duration and .4 <= window <= 30):
        raise ValueError("Use 0 <= tail < duration and a window from 0.4 to 30 seconds.")
    body = [r for r in rows if r["t"] < duration - tail - 1e-8]
    if not body:
        raise ValueError("Need more than 200 ms of picture after subtracting the tail.")
    area = np.array([r["area"] for r in body])
    center = np.array([r["center"] for r in body])
    outside = np.array([r["outside"] for r in body])
    n = len(area)

    def passage(lo, hi):
        # Samples describe [t-.2, t]. Include the reference frame at the start.
        return dict(start=round(body[lo]["t"] - .2, 1), end=body[hi - 1]["t"],
                    first=body[lo]["previous"], last=body[hi - 1]["frame"],
                    mean_area=round(float(area[lo:hi].mean()), 5),
                    peak_area=round(float(area[lo:hi].max()), 5))

    # Merge a single low excursion within an otherwise quiet passage only.
    quiet = (area < .035) & (center < .085)
    if n > 2:
        quiet[1:-1] |= quiet[:-2] & quiet[2:] & (area[1:-1] < .065)
    ends = np.flatnonzero(np.diff(np.r_[False, quiet, False]))
    spans = [(a, b) for a, b in ends.reshape(-1, 2) if b - a >= 9]
    lulls = [passage(a, b) for a, b in sorted(spans, key=lambda x: x[0] - x[1])]

    # Rank by the full window rather than its quietest sample. Non-overlap
    # keeps the suggested edits from all referring to the very same hold.
    width = min(n, max(1, round(10 * window) - 1))
    costs = np.convolve(.72 * area + .28 * center, np.ones(width) / width, "valid")
    edits = []
    for j in np.argsort(costs, kind="stable"):
        if all(abs(j - k) >= width + 1 for k in edits):
            edits.append(j)
        if len(edits) == 3:
            break

    def med(x):
        return round(float(np.median(x)), 5)

    return dict(body_seconds=round(duration - tail, 4), tail_ignored=tail,
                median_area=med(area), median_center=med(center), median_outside=med(outside),
                localized_fraction=round(float(np.mean(area < .01)), 5),
                broad_fraction=round(float(np.mean(area >= .08)), 5),
                quiet_runs=lulls, inspect=[passage(i, i + width) for i in edits],
                strongest=passage(int(costs.argmax()), int(costs.argmax()) + width))
