"""Easing helpers in absolute seconds (adapted from Cinetic's stage.py, see NOTICE.txt)."""
import itertools
import math


def phase(t, a, b):
    if b <= a:
        raise ValueError("End must follow start.")
    return min(1.0, max(0.0, (t - a) / (b - a)))


def travel(t, a, b, power=2.15):
    x = phase(t, a, b)
    return x**power / (x**power + (1 - x) ** power)


def arrive(t, a, b):
    return 1 - (1 - phase(t, a, b)) ** 4


def settle(t, a, b):
    """For soft mechanical landings. Unity and zero velocity at the end."""
    x = phase(t, a, b)
    return 1 - (1 - x) ** 3 * math.cos(5.1 * x)


def mix(start, end, p):
    return start + (end - start) * p


def zoom(start, end, p):
    if min(start, end) <= 0:
        raise ValueError("A focal scale must stay positive.")
    return start * (end / start) ** p


def track(t, keys):
    """Cubic Hermite through (seconds, value, velocity per second) triples in time order.
    Use the same nonzero velocity at a shared key to fly through it without a stop.
    For lenses, animate log(scale) and exponentiate. A high tangent can overshoot.
    """
    if not keys:
        raise ValueError("Provide at least one key.")
    if t < keys[0][0]:
        return keys[0][1]
    for (a, x, dx), (b, y, dy) in itertools.pairwise(keys):
        if t <= b:
            s = phase(t, a, b)
            return (
                x + (y - x) * s * s * (3 - 2 * s) + (b - a) * s * (1 - s) * ((1 - s) * dx - s * dy)
            )
    return keys[-1][1]
