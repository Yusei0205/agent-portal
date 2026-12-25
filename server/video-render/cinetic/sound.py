"""A small synthesizer for film scores and effects, so a Cinetic script never needs a recording. NumPy only."""
import math

import numpy as np


class Sound:
    """Place sounds at absolute seconds, then return finish() from audio()."""

    def __init__(self, seconds, rate, seed=7):
        self.rate, self.n = int(rate), int(seconds * rate)
        self.bus = np.zeros((self.n, 2), np.float32)
        self.rng = np.random.default_rng(seed)

    def add(self, at, mono, gain=1.0, pan=0.0):
        """Mix your own mono samples in at a time in seconds. Pan runs from -1 (left) to 1 (right)."""
        start, mono = int(at * self.rate), np.asarray(mono, np.float32)
        skip = max(0, -start)
        mono = mono[skip:skip + max(0, self.n - start - skip)]
        if len(mono):
            angle = (min(1.0, max(-1.0, pan)) + 1) * math.pi / 4
            sides = np.array([math.cos(angle), math.sin(angle)], np.float32) * (gain * math.sqrt(2))
            self.bus[start + skip:start + skip + len(mono)] += mono[:, None] * sides

    def _t(self, seconds):
        return np.arange(max(1, int(seconds * self.rate))) / self.rate

    def _soft(self, x, width):
        """Low-pass by a moving average; width in seconds."""
        k = max(1, int(width * self.rate))
        total = np.cumsum(np.pad(x, (k, 0)))
        return (total[k:] - total[:-k]) / k

    @staticmethod
    def _hz(midi):
        return 440 * 2 ** ((midi - 69) / 12)

    def pad(self, start, end, notes, gain=0.12):
        """A warm sustained chord of MIDI notes."""
        t = self._t(end - start + 0.6)
        shape = np.minimum(1, t / 0.25) * np.clip((t[-1] - t) / 0.6, 0, 1)
        for i, note in enumerate(notes):
            hz = self._hz(note)
            tone = sum(np.sin(2 * math.pi * hz * k * (1 + d) * t + i) / k ** 1.8 for k in (1, 2, 3) for d in (-0.0015, 0.0015))
            self.add(start, tone * shape / (2 * len(notes) ** 0.5), gain, (i / max(1, len(notes) - 1) - 0.5) * 0.9)

    def bass(self, at, note, length=0.4, gain=0.3):
        t = self._t(length)
        hz = self._hz(note)
        tone = np.sin(2 * math.pi * hz * t) + 0.35 * np.sin(4 * math.pi * hz * t)
        self.add(at, tone * np.minimum(1, t / 0.008) * np.clip((length - t) / 0.08, 0, 1), gain)

    def pluck(self, at, note, length=0.7, gain=0.16, pan=0.0):
        t = self._t(length)
        hz = self._hz(note)
        tone = sum(np.sin(2 * math.pi * hz * k * t) * np.exp(-t * (5 + 4 * k)) / k for k in (1, 2, 3, 4))
        self.add(at, tone * np.minimum(1, t / 0.003), gain, pan)

    def kick(self, at, gain=0.6):
        t = self._t(0.32)
        self.add(at, np.sin(2 * math.pi * (46 * t + 5.2 * (1 - np.exp(-t * 28)))) * np.exp(-t * 11), gain)

    def hat(self, at, gain=0.07, pan=0.2):
        t = self._t(0.06)
        noise = self.rng.normal(size=len(t))
        self.add(at, (noise - self._soft(noise, 0.0002)) * np.exp(-t * 90), gain, pan)

    def tick(self, at, gain=0.2, pan=0.0):
        """A dry interface click."""
        t = self._t(0.05)
        self.add(at, (np.sin(2 * math.pi * 2100 * t) + 0.5 * np.sin(2 * math.pi * 3300 * t)) * np.exp(-t * 120), gain, pan)

    def whoosh(self, at, length=0.35, gain=0.25, pan=(-0.6, 0.6)):
        """Air that peaks at `at` + 60% of its length. Start it before the cut it leads into."""
        t = self._t(length)
        p = t / length
        noise = self._soft(self.rng.normal(size=len(t)), 0.0004)
        air = noise * np.where(p < 0.6, (p / 0.6) ** 2, ((1 - p) / 0.4) ** 1.5) * 3
        cross = (1 - math.cos(math.pi * 0.5)) * p
        self.add(at, air * (1 - cross), gain, pan[0])
        self.add(at, air * cross, gain, pan[1])

    def hit(self, at, gain=0.5):
        """A soft low impact for the main landing."""
        t = self._t(0.9)
        body = np.sin(2 * math.pi * (52 * t + 3 * (1 - np.exp(-t * 14)))) * np.exp(-t * 5)
        self.add(at, body + 0.25 * self._soft(self.rng.normal(size=len(t)), 0.0006) * np.exp(-t * 16), gain)

    def finish(self, fade=0.4):
        """The stereo mix: leveled, softly limited and faded out at the end."""
        out = self.bus.copy()
        loud = float(np.sqrt(np.mean(out ** 2)))
        if loud > 1e-5:
            out *= 0.16 / loud
        out = np.tanh(out * 1.1) * 0.88
        tail = min(self.n, max(1, int(fade * self.rate)))
        out[-tail:] *= np.linspace(1, 0, tail)[:, None]
        return out
