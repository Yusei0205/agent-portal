"""2D canvas for flat looks: pixel art (hard pixels on a small grid, scaled up with nearest neighbour) and flat vector art
(anime, cartoon, illustration: anti-aliased shapes with outlines). A canvas program is checked like a scene program (program.py):

    def frame(c, t):            # t = 0..1 across the shot; c.w x c.h are the drawing units, origin top-left
        c.sky("#7ec8ff", "#d8f1ff")
        c.ellipse(c.w * t, 100, 30, 14, "#ffffff", outline="#223", width=2)
"""
import math

import numpy as np

from program import ProgramError, _color

MAX_OPS = 6000
MAX_SPRITE = 128
MAX_POINTS = 256


def _rgb(c):
    c = _color(c)
    return (int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16))


class Canvas:
    """The `c` object a canvas program sees. Pixel mode draws without anti-aliasing; vector mode supersamples 2x."""

    def __init__(self, w, h, pixel):
        from PIL import Image, ImageDraw
        self._Image = Image
        self.w, self.h, self.pixel = int(w), int(h), bool(pixel)
        self._s = 1 if pixel else 2
        self._img = Image.new("RGB", (self.w * self._s, self.h * self._s), (0, 0, 0))
        self._d = ImageDraw.Draw(self._img)
        self._ops = 0
        self.pi = math.pi

    def _op(self, n=1):
        self._ops += n
        if self._ops > MAX_OPS:
            raise ProgramError(f"A frame may use at most {MAX_OPS} drawing calls.")

    def _xy(self, x, y):
        x, y = float(x), float(y)
        if not (math.isfinite(x) and math.isfinite(y)) or abs(x) > 1e5 or abs(y) > 1e5:
            raise ProgramError("Coordinates must be finite numbers.")
        return x * self._s, y * self._s

    def _pts(self, points):
        if not isinstance(points, (list, tuple)) or not 2 <= len(points) <= MAX_POINTS:
            raise ProgramError(f"A shape needs 2 to {MAX_POINTS} [x, y] points.")
        return [self._xy(p[0], p[1]) for p in points]

    def _wd(self, width):
        width = float(width)
        if not 0 <= width <= 200:
            raise ProgramError("Line widths are 0 to 200.")
        return max(1, int(round(width * self._s))) if width else 0

    def clear(self, color):
        self._op()
        self._d.rectangle([0, 0, self._img.width, self._img.height], fill=_rgb(color))

    def sky(self, top, bottom, steps=0):
        """Vertical gradient in flat bands (steps bands; default 8 for pixel art, 64 otherwise)."""
        self._op()
        n = int(steps) or (8 if self.pixel else 64)
        n = min(max(n, 2), 256)
        a, b = np.array(_rgb(top), dtype=float), np.array(_rgb(bottom), dtype=float)
        for i in range(n):
            y0, y1 = self._img.height * i // n, self._img.height * (i + 1) // n
            col = tuple(int(v) for v in a + (b - a) * (i / (n - 1)))
            self._d.rectangle([0, y0, self._img.width, y1], fill=col)

    def rect(self, x, y, w, h, color, outline=None, width=1):
        self._op()
        x0, y0 = self._xy(x, y)
        x1, y1 = self._xy(x + w, y + h)
        self._d.rectangle([x0, y0, x1 - 1, y1 - 1], fill=_rgb(color), outline=_rgb(outline) if outline else None, width=self._wd(width))

    def ellipse(self, cx, cy, rx, ry, color, outline=None, width=1):
        self._op()
        x0, y0 = self._xy(cx - rx, cy - ry)
        x1, y1 = self._xy(cx + rx, cy + ry)
        self._d.ellipse([x0, y0, max(x1 - 1, x0), max(y1 - 1, y0)], fill=_rgb(color), outline=_rgb(outline) if outline else None, width=self._wd(width))

    def circle(self, cx, cy, r, color, outline=None, width=1):
        self.ellipse(cx, cy, r, r, color, outline, width)

    def polygon(self, points, color, outline=None, width=1):
        self._op()
        pts = self._pts(points)
        if len(pts) < 3:
            raise ProgramError("A polygon needs 3 or more points.")
        self._d.polygon(pts, fill=_rgb(color))
        if outline:
            self.line(list(points) + [points[0]], outline, width)

    def line(self, points, color, width=1):
        """A polyline with round joints (a tail, a limb, a whisker, a path)."""
        self._op()
        pts = self._pts(points)
        w = self._wd(width) or 1
        col = _rgb(color)
        self._d.line(pts, fill=col, width=w, joint="curve")
        if w > 2 and not self.pixel:
            r = w / 2
            for x, y in (pts[0], pts[-1]):
                self._d.ellipse([x - r, y - r, x + r, y + r], fill=col)

    def sprite(self, rows, palette, x, y, scale=1, flip=False):
        """Pixel-art sprite: rows is a list of equal-length strings, palette maps each character to a '#rrggbb' colour; '.' and ' ' are transparent."""
        self._op()
        if not isinstance(rows, (list, tuple)) or not 1 <= len(rows) <= MAX_SPRITE or not isinstance(palette, dict):
            raise ProgramError(f"A sprite needs 1 to {MAX_SPRITE} rows and a palette dict.")
        width = max(len(r) for r in rows)
        if width > MAX_SPRITE:
            raise ProgramError(f"A sprite row may have at most {MAX_SPRITE} characters.")
        scale = float(scale)
        if not 0 < scale <= 64:
            raise ProgramError("Sprite scale is 0 to 64.")
        colors = {k: _rgb(v) for k, v in palette.items()}
        arr = np.zeros((len(rows), width, 4), dtype=np.uint8)
        for j, row in enumerate(rows):
            for i, ch in enumerate(row):
                if ch in colors:
                    arr[j, i, :3] = colors[ch]
                    arr[j, i, 3] = 255
        if flip:
            arr = arr[:, ::-1]
        img = self._Image.fromarray(np.ascontiguousarray(arr), "RGBA")
        size = (max(1, int(round(width * scale * self._s))), max(1, int(round(len(rows) * scale * self._s))))
        img = img.resize(size, self._Image.NEAREST)
        px, py = self._xy(x, y)
        self._img.paste(img, (int(round(px)), int(round(py))), img)

    def image(self, size):
        """The finished frame at the output size."""
        if self.pixel:
            return self._img.resize(size, self._Image.NEAREST)
        return self._img.resize(size, self._Image.LANCZOS)
