"""What a Cinetic script sees as `cinetic`: vector drawing, measured type, compositing, easing, the person's images and sound.

Scripts get this object, not cv2, skia or the font files, so the import list in freeform.py stays as short as before.
"""
import os
import sys
from types import SimpleNamespace

import cv2 as cv
import numpy as np
import skia as sk

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)  # kinetic.py imports lettering.py by its bare name

import fx  # noqa: E402
import kinetic  # noqa: E402
import lettering  # noqa: E402
import motion  # noqa: E402
import timing  # noqa: E402
from sound import Sound  # noqa: E402

INTER = os.path.join(HERE, "fonts", "InterVariable.ttf")
# Inter covers Latin, Greek and Cyrillic. Other scripts use the first of these fonts that has every character.
FALLBACKS = ["/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
             "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc", "/Library/Fonts/Arial Unicode.ttf",
             *(os.path.join(os.environ.get("SYSTEMROOT", r"C:\Windows"), "Fonts", f) for f in ("msyh.ttc", "YuGothR.ttc", "malgun.ttf", "segoeui.ttf"))]
MAX_IMAGE = 2560

DRAWING = ("Paint", "Path", "PathMeasure", "Rect", "RRect", "Matrix", "Point", "GradientShader", "MaskFilter", "ImageFilters", "ColorFilters",
           "DashPathEffect", "CornerPathEffect", "TileMode", "BlendMode", "ClipOp", "PathOp", "Op",
           "kNormal_BlurStyle", "kSolid_BlurStyle", "kOuter_BlurStyle", "kInner_BlurStyle")
LAYOUT = sk.ImageInfo.Make(1, 1, sk.kRGBA_8888_ColorType, sk.kPremul_AlphaType)


def _public(module, names):
    return SimpleNamespace(**{n: getattr(module, n) for n in names.split()})


def color(value, alpha=1.0):
    """'#rrggbb' to the ARGB integer the drawing calls take."""
    text = value.lstrip("#")
    if len(text) == 3:
        text = "".join(c * 2 for c in text)
    if len(text) != 6:
        raise ValueError(f"Use a '#rrggbb' color, not {value!r}.")
    return (round(255 * min(1.0, max(0.0, alpha))) << 24) | int(text, 16)


def paint(value, alpha=1.0, *, stroke=0, blur=0):
    """An antialiased fill, or a round-capped outline when stroke is a width in pixels. blur is a sigma in pixels."""
    p = sk.Paint(AntiAlias=True, Color=color(value, alpha))
    if stroke:
        p.setStyle(sk.Paint.kStroke_Style)
        p.setStrokeWidth(stroke)
        p.setStrokeCap(sk.Paint.kRound_Cap)
        p.setStrokeJoin(sk.Paint.kRound_Join)
    if blur:
        p.setMaskFilter(sk.MaskFilter.MakeBlur(sk.kNormal_BlurStyle, blur))
    return p


def layer(w, h, draw):
    """Draw on a transparent sheet with draw(canvas). Returns premultiplied RGBA for the fx tools."""
    sheet = np.zeros((int(h), int(w), 4), np.uint8)
    surface = sk.Surface.MakeRasterDirect(LAYOUT.makeWH(int(w), int(h)), sheet, sheet.strides[0])
    draw(surface.getCanvas())
    surface.flushAndSubmit()
    return sheet


def draw(plate, fn):
    """A copy of an RGB plate with fn(canvas) drawn on top."""
    h, w = plate.shape[:2]
    sheet = cv.cvtColor(plate, cv.COLOR_RGB2RGBA)
    surface = sk.Surface.MakeRasterDirect(LAYOUT.makeWH(w, h), sheet, sheet.strides[0])
    fn(surface.getCanvas())
    surface.flushAndSubmit()
    return cv.cvtColor(sheet, cv.COLOR_RGBA2RGB)


def picture(canvas, rgba, box, *, radius=0, alpha=1.0, fit="cover"):
    """Draw a picture into a (left, top, right, bottom) box. cover fills and crops it, contain shows all of it."""
    l, t, r, b = map(float, box)
    h, w = rgba.shape[:2]
    if fit not in ("cover", "contain"):
        raise ValueError("fit is 'cover' or 'contain'.")
    scale = (max if fit == "cover" else min)((r - l) / w, (b - t) / h)
    x, y = (l + r - w * scale) / 2, (t + b - h * scale) / 2
    source = rgba if rgba.shape[2] == 4 else cv.cvtColor(rgba, cv.COLOR_RGB2RGBA)
    source = np.ascontiguousarray(source)
    # Sheets and uploads are premultiplied; fromarray assumes straight alpha unless told.
    image = sk.Image.fromarray(source, colorType=sk.kRGBA_8888_ColorType, alphaType=sk.kPremul_AlphaType)
    canvas.save()
    canvas.clipRRect(sk.RRect.MakeRectXY(sk.Rect.MakeLTRB(l, t, r, b), radius, radius), True)
    canvas.drawImageRect(image, sk.Rect.MakeXYWH(x, y, w * scale, h * scale),
                         sk.SamplingOptions(sk.FilterMode.kLinear, sk.MipmapMode.kLinear), sk.Paint(AntiAlias=True, Alphaf=alpha))
    canvas.restore()


def box(canvas, bounds, fill, radius=0):
    """A rounded rectangle from (left, top, right, bottom) and a paint."""
    canvas.drawRoundRect(sk.Rect.MakeLTRB(*map(float, bounds)), radius, radius, fill)


def shutter(scene, t, *, samples=4, length=0.42, fps=60):
    """Average scene(t) over an open shutter for real motion blur. Costs one full frame per sample: fast moves only."""
    total = sum(scene(t + ((i + 0.5) / samples - 0.5) * length / fps).astype(np.float32) for i in range(samples))
    return np.rint(total / samples).astype(np.uint8)


def load_images(paths):
    """The person's uploads as premultiplied RGBA, no side longer than MAX_IMAGE."""
    from PIL import Image, ImageOps
    out = []
    for path in paths:
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im).convert("RGBA")
            im.thumbnail((MAX_IMAGE, MAX_IMAGE))
            a = np.array(im)
        a[..., :3] = (a[..., :3].astype(np.uint16) * a[..., 3:] + 127) // 255
        out.append(a)
    return out


def build(w, h, images):
    """The `cinetic` object for one output size. Type sizes are pixels at a 1080 short edge, so previews match the render."""
    unit = min(w, h) / 1080

    def face(text, weight):
        try:
            return lettering.shape(INTER, text, axes={"wght": weight})
        except ValueError as problem:
            if "no glyph" not in str(problem):
                raise
        for file in filter(os.path.exists, FALLBACKS):
            try:
                return lettering.shape(file, text)
            except ValueError:
                continue
        raise ValueError(f"No font on this server has every character of {text!a}. Use Latin, Greek or Cyrillic letters.")

    def text(string, size, x, y, *, weight=450, align=0.5, tracking=0.0):
        """One measured line. y is the vertical center of the letters; align 0, .5 or 1 puts x at the left, middle or right."""
        line = lettering.shape(INTER, string, axes={"wght": weight}, tracking=tracking) if tracking else face(string, weight)
        return line.place(size * unit, x, y, align=align, center_ink=True)

    def title(string, *, size=88, center=(0.5, 0.5), weight=450):
        """A short line on screen, centered at fractions of the frame. Refuses a line that leaves the safe area."""
        run = text(string, size, w * center[0], h * center[1], weight=weight)
        if not run.fits((w * 0.06, h * 0.06, w * 0.94, h * 0.94)):
            raise ValueError(f"The title {string!a} leaves the safe area at size {size}. Shorten it or use a smaller size.")
        return run

    def write(canvas, run, fill):
        canvas.drawPath(run.path, fill)

    def plate(value):
        """A full frame of one color."""
        argb = color(value)
        return np.full((h, w, 3), [(argb >> 16) & 255, (argb >> 8) & 255, argb & 255], np.uint8)

    return SimpleNamespace(
        w=w, h=h, unit=unit, fps=60, images=images,
        text=text, title=title, write=write, plate=plate, draw=draw, layer=layer, picture=picture, box=box, shutter=shutter,
        color=color, paint=paint, Sound=Sound,
        sk=SimpleNamespace(**{n: getattr(sk, n) for n in DRAWING if hasattr(sk, n)}),
        fx=_public(fx, "matte over coarse_cut Front spill split bands rack stamp Transfer"),
        motion=_public(motion, "row exchange sweep contour center_mark imprint"),
        kinetic=_public(kinetic, "Phrase SharedText divide roll ink_mask"),
        **vars(_public(timing, "phase travel arrive settle mix zoom track")))
