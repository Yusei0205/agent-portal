"""Scene programs: Python written by the director model for subjects the built-in shapes cannot make (an orca, a corgi,
a vehicle, a building). The program is checked against a whitelist of syntax, then run with only numpy-style helpers.

    def scene(g, t):            # t = 0..1 across the shot
        body = g.cache("body", lambda: g.lathe([[0, -.5], [.3, -.3], [.4, 0], [.2, .4], [0, .5]]))
        return [g.part(body, color="#101418", surface="gloss", position=[0, 0, 0], size=[3, 1, 1])]

This is defence in depth, not a security boundary: it runs in the renderer's own subprocess with a time limit, so
production servers should also run the renderer in a container.
"""
import ast
import math
import types

import numpy as np

MAX_SOURCE = 40000
MAX_VERTICES = 1_000_000
MAX_ARRAY = 2_000_000

ALLOWED_NODES = (
    ast.Module, ast.FunctionDef, ast.arguments, ast.arg, ast.Return, ast.Assign, ast.AugAssign, ast.AnnAssign, ast.Expr,
    ast.If, ast.For, ast.While, ast.Break, ast.Continue, ast.Pass,
    ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.Compare, ast.IfExp, ast.Call, ast.keyword, ast.Lambda,
    ast.Subscript, ast.Slice, ast.Index if hasattr(ast, "Index") else ast.Slice, ast.Attribute, ast.Name,
    ast.List, ast.Tuple, ast.Dict, ast.Set, ast.ListComp, ast.GeneratorExp, ast.comprehension, ast.Starred,
    ast.Constant, ast.Load, ast.Store,
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow, ast.MatMult, ast.USub, ast.UAdd, ast.Not,
    ast.And, ast.Or, ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Is, ast.IsNot,
    ast.BitAnd, ast.BitOr, ast.BitXor, ast.Invert, ast.LShift, ast.RShift,
)
BLOCKED_ATTRS = {"tofile", "dump", "dumps", "ctypes", "format", "format_map", "mro", "load", "save", "savetxt", "fromfile", "loadtxt",
                 "genfromtxt", "memmap", "frombuffer", "f_globals", "gi_frame", "cr_frame"}
SAFE_BUILTINS = {n: __builtins__[n] if isinstance(__builtins__, dict) else getattr(__builtins__, n)
                 for n in ("range", "len", "min", "max", "abs", "sum", "float", "int", "bool", "zip", "enumerate", "list", "tuple",
                           "round", "sorted", "reversed", "any", "all", "pow", "divmod")}


class ProgramError(Exception):
    pass


def check(source, entry="scene"):
    """Raise ProgramError with a reason the model can act on, or return the parsed tree."""
    if not isinstance(source, str) or not source.strip():
        raise ProgramError("The program is empty.")
    if len(source) > MAX_SOURCE:
        raise ProgramError(f"The program is longer than {MAX_SOURCE} characters.")
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        raise ProgramError(f"Syntax error on line {e.lineno}: {e.msg}")
    names = set()
    for node in ast.walk(tree):
        if not isinstance(node, ALLOWED_NODES):
            raise ProgramError(f"'{type(node).__name__}' is not allowed (line {getattr(node, 'lineno', '?')}). Use only functions, assignments, loops, conditions and calls to g, np and math.")
        if isinstance(node, ast.Attribute) and (node.attr.startswith("_") or node.attr in BLOCKED_ATTRS):
            raise ProgramError(f"Attribute '{node.attr}' is not allowed (line {node.lineno}).")
        if isinstance(node, ast.Name):
            if node.id.startswith("_"):
                raise ProgramError(f"Name '{node.id}' is not allowed (line {node.lineno}).")
            names.add(node.id)
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and len(node.value) > 80:
            raise ProgramError("Strings may be at most 80 characters.")
    if not any(isinstance(n, ast.FunctionDef) and n.name == entry for n in tree.body):
        if entry != "scene":
            raise ProgramError(f"Define `def {entry}(c, t):` that draws with c.")
        raise ProgramError("Define `def scene(g, t):` that returns a list of g.part(...) results.")
    return tree


def _capped(fn):
    def run(*args, **kwargs):
        for a in args:
            if isinstance(a, (int, float)) and abs(a) > MAX_ARRAY:
                raise ProgramError("An array is too large.")
            if isinstance(a, (tuple, list)) and a and all(isinstance(x, int) for x in a) and np.prod([max(x, 1) for x in a]) > MAX_ARRAY:
                raise ProgramError("An array is too large.")
        return fn(*args, **kwargs)
    return run


def _numpy():
    ns = types.SimpleNamespace(pi=math.pi, e=math.e, newaxis=None)
    for n in ("array", "sin", "cos", "tan", "arcsin", "arccos", "arctan", "arctan2", "sqrt", "exp", "log", "abs", "clip", "stack", "concatenate",
              "cross", "dot", "outer", "where", "minimum", "maximum", "cumsum", "tanh", "radians", "degrees", "sign", "power", "mean",
              "sum", "cos", "hypot", "floor", "ceil", "square", "column_stack", "repeat", "tile", "roll", "flip", "diff", "interp", "full_like",
              "zeros_like", "ones_like", "sort", "argsort", "cbrt", "sinh", "cosh"):
        setattr(ns, n, getattr(np, n))
    for n in ("zeros", "ones", "arange", "linspace", "meshgrid", "full"):
        setattr(ns, n, _capped(getattr(np, n)))
    return ns


def _color(c):
    """Any common color spelling as '#rrggbb': '#101418', '#fff', '#rrggbbaa', 'white', 'rgb(1,2,3)', (r, g, b) as 0..1 or 0..255.
    Models write all of these; refusing them cost a whole director attempt each time."""
    if isinstance(c, str) and len(c) == 7 and c[0] == "#" and all(ch in "0123456789abcdefABCDEF" for ch in c[1:]):
        return c
    rgb = None
    if isinstance(c, str) and len(c) <= 40:
        from PIL import ImageColor
        try:
            rgb = ImageColor.getrgb(c.strip())[:3]
        except ValueError:
            pass
    elif isinstance(c, (list, tuple, np.ndarray)) and len(c) in (3, 4):
        try:
            v = [float(x) for x in list(c)[:3]]
        except (TypeError, ValueError):
            v = None
        if v and all(math.isfinite(x) and x >= 0 for x in v):
            rgb = [x * 255 if max(v) <= 1 else x for x in v]
    if rgb is None or not all(0 <= x <= 255 for x in rgb):
        raise ProgramError("Colors must be hex strings such as '#101418', color names, or (r, g, b) tuples.")
    return "#" + "".join(f"{int(round(x)):02x}" for x in rgb)


class Geometry:
    """The `g` object a program sees. `b` holds the renderer's mesh builders."""

    def __init__(self, b):
        self._b = b
        self._cache = {}
        self.pi = math.pi

    def cache(self, key, make):
        if key not in self._cache:
            self._cache[key] = make()
        return self._cache[key]

    def lathe(self, profile, seg=48):
        return self._b.lathe(profile, seg=int(min(max(seg, 8), 96)))

    def body(self, profile):
        """Loft elliptical cross sections with smooth vertex normals."""
        if not 4 <= len(profile) <= 20:
            raise ProgramError("A body needs 4-20 sections")
        rows = np.asarray(profile, dtype="f4")
        if rows.shape != (len(profile), 4) or not np.isfinite(rows).all() or np.max(np.abs(rows)) > 2 or np.any(np.diff(rows[:, 0]) <= 0):
            raise ProgramError("Use increasing [y, radiusX, radiusZ, offsetZ] sections")
        a = np.linspace(0, 2*np.pi, 48, endpoint=False)
        y = np.linspace(rows[0, 0], rows[-1, 0], 64)
        rx, rz, offset = [np.interp(y, rows[:, 0], rows[:, k])[:, None] for k in (1, 2, 3)]
        p = np.stack((np.maximum(rx, .0001)*np.cos(a), np.broadcast_to(y[:, None], (64, 48)),
                      offset + np.maximum(rz, .0001)*np.sin(a)), axis=-1)
        n = np.cross(np.gradient(p, axis=0), np.roll(p,-1,axis=1)-np.roll(p,1,axis=1))
        n /= np.maximum(np.linalg.norm(n,axis=2,keepdims=True), 1e-10)
        def triangles(grid):
            nxt = np.roll(grid, -1, axis=1)
            return np.stack((grid[:-1],grid[1:],nxt[1:],grid[:-1],nxt[1:],nxt[:-1]),axis=2)
        return self._b._mesh(triangles(p),triangles(n))

    def orca(self, position=(0, 0, 0), rotation=(0, 0, 0), length=5.6, phase=0., stroke=1., dorsal=1.):
        """An articulated part with independent body proportions and stroke cycle."""
        if not (0.1 <= length <= 12 and 0 <= stroke <= 1.6 and .55 <= dorsal <= 1.4 and math.isfinite(phase)):
            raise ProgramError("Invalid orca length, stroke, phase or dorsal height")
        mesh = self.cache(("orca",), self._b.orca)
        result = self.part(mesh, position=position, rotation=rotation, size=(length,)*3)
        result["rig"] = (float(phase), float(stroke), float(dorsal))
        return result

    def sphere(self, seg=80):
        seg = min(96, max(8, int(seg)))
        n = seg // 2
        return self.lathe([(.5*math.sin(math.pi*i/n), -.5*math.cos(math.pi*i/n))
                           for i in range(n+1)], seg)

    def sheet(self, rows, wrap=False):
        """Triangulate an animated rectangular grid with shared smooth normals."""
        p = np.asarray(rows, dtype="f4")
        if (p.ndim != 3 or p.shape[2] != 3 or min(p.shape[:2]) < 2 or max(p.shape[:2]) > 128
                or not np.isfinite(p).all() or np.max(np.abs(p)) > 100):
            raise ProgramError("sheet needs 2-128 rows and columns of finite XYZ points within ±100")
        du = np.roll(p, -1, axis=1) - np.roll(p, 1, axis=1) if wrap else np.gradient(p, axis=1)
        n = np.cross(du, np.gradient(p, axis=0))
        n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9)
        def triangles(a):
            if wrap:
                a = np.concatenate([a, a[:, :1]], axis=1)
            return np.stack([a[:-1,:-1], a[:-1,1:], a[1:,:-1],
                             a[1:,:-1], a[:-1,1:], a[1:,1:]], axis=2)
        return self._b._mesh(triangles(p), triangles(n))

    def tube(self, points, radii, seg=16):
        """One continuous smooth tube along a path (a tail, a limb, a rope): points [[x,y,z],...] and a radius per point (or one number)."""
        p = np.asarray(points, dtype="f4")
        if p.ndim != 2 or p.shape[1] != 3 or not 2 <= len(p) <= 128 or not np.isfinite(p).all() or np.max(np.abs(p)) > 100:
            raise ProgramError("tube needs 2-128 finite [x,y,z] points within ±100")
        r = np.broadcast_to(np.asarray(radii, dtype="f4"), (len(p),)).copy()
        if not np.isfinite(r).all() or r.min() < 0 or r.max() > 50:
            raise ProgramError("tube radii must be 0 to 50")
        seg = int(min(max(seg, 3), 48))
        tan = np.gradient(p, axis=0)
        tan /= np.maximum(np.linalg.norm(tan, axis=1, keepdims=True), 1e-9)
        ref = np.where(np.abs(tan[:, 1:2]) < .9, np.array([[0, 1, 0]], dtype="f4"), np.array([[1, 0, 0]], dtype="f4"))
        side = np.cross(tan, ref); side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-9)
        up = np.cross(side, tan)
        a = np.linspace(0, 2*np.pi, seg, endpoint=False)
        ring = (np.cos(a)[None, :, None]*side[:, None, :] + np.sin(a)[None, :, None]*up[:, None, :])
        grid = p[:, None, :] + ring*np.maximum(r, 1e-4)[:, None, None]
        return self.sheet(grid, wrap=True)

    def mesh(self, vertices, triangles):
        """Any shape: vertices [[x,y,z],...] and triangles [[i,j,k],...] indexing them (flat shaded). At most 60000 triangles."""
        v = np.asarray(vertices, dtype="f4"); f = np.asarray(triangles, dtype="i4")
        if v.ndim != 2 or v.shape[1] != 3 or f.ndim != 2 or f.shape[1] != 3 or not 1 <= len(f) <= 60000 or not np.isfinite(v).all() or np.max(np.abs(v)) > 100:
            raise ProgramError("mesh needs [x,y,z] vertices within ±100 and up to 60000 [i,j,k] triangles")
        if f.min() < 0 or f.max() >= len(v):
            raise ProgramError("mesh triangle index out of range")
        tri = v[f]
        n = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        return self._b._mesh(tri, np.repeat(n[:, None, :], 3, axis=1))

    def box(self):
        return self._b.box()

    def torus(self, major=0.38, minor=0.12):
        return self._b.torus(major, minor)

    def extrusion(self, profile, depth=0.3):
        return self._b.extrusion(profile, depth)

    def star(self):
        return self._b.star()

    def join(self, *meshes):
        return self._b.join(*meshes)

    def moved(self, mesh, offset=(0, 0, 0), scale=(1, 1, 1)):
        return self._b.moved(mesh, offset, scale)

    def normals(self, mesh):
        """Recompute flat normals after bending a mesh."""
        return self._b.flat(mesh)

    def positions(self, mesh):
        """Writable (n, 3) view of the vertex positions, for bending and deforming a mesh copy."""
        return mesh[:, 0:3]

    def copy(self, mesh):
        return mesh.copy()

    def part(self, mesh, color="#cccccc", surface="gloss", position=(0, 0, 0), rotation=(0, 0, 0), size=(1, 1, 1), texture="plain", grain=1.):
        if texture not in ("plain","marble","wood","scales","stone","silk") or not .1 <= grain <= 20:
            raise ProgramError("Unknown texture or grain outside 0.1 to 20")
        if surface not in ("metal", "matte", "gloss", "light"):
            raise ProgramError("surface must be metal, matte, gloss or light.")
        vec = lambda v: [float(x) for x in v][:3]
        if len(mesh) > MAX_VERTICES:
            raise ProgramError("A part has too many vertices.")
        return {"mesh": mesh, "texture": texture, "grain": float(grain), "color": _color(color), "surface": surface, "position": vec(position), "rotation": vec(rotation), "size": vec(size)}


def load(source, builders):
    """Compile a checked program; returns a callable run(t) -> list of parts."""
    tree = check(source)
    glob = {"__builtins__": dict(SAFE_BUILTINS), "np": _numpy(), "math": types.SimpleNamespace(
        pi=math.pi, sin=math.sin, cos=math.cos, tan=math.tan, sqrt=math.sqrt, exp=math.exp, log=math.log, atan2=math.atan2,
        floor=math.floor, ceil=math.ceil, radians=math.radians, tanh=math.tanh, fabs=math.fabs)}
    exec(compile(tree, "<scene>", "exec"), glob)
    g = Geometry(builders)

    def run(t):
        out = glob["scene"](g, float(t))
        if not isinstance(out, (list, tuple)) or not out or len(out) > 200:
            raise ProgramError("scene(g, t) must return a list of 1 to 200 g.part(...) results.")
        total = 0
        for p in out:
            if not isinstance(p, dict) or "mesh" not in p:
                raise ProgramError("scene(g, t) must return only g.part(...) results.")
            if any(len(p[k]) != 3 or not np.isfinite(p[k]).all() for k in ("position", "rotation", "size")) or min(p["size"]) <= 0:
                raise ProgramError("Each part needs 3 finite coordinates and strictly positive sizes")
            total += len(p["mesh"])
        if total > MAX_VERTICES:
            raise ProgramError(f"The scene has too many vertices ({total} of {MAX_VERTICES}). Reduce grid density, sphere seg or repeated parts.")
        return out
    return run


def load_canvas(source):
    """Compile a checked canvas program; returns run(canvas, t) that draws one frame."""
    tree = check(source, "frame")
    glob = {"__builtins__": dict(SAFE_BUILTINS), "np": _numpy(), "math": types.SimpleNamespace(
        pi=math.pi, sin=math.sin, cos=math.cos, tan=math.tan, sqrt=math.sqrt, exp=math.exp, log=math.log, atan2=math.atan2,
        floor=math.floor, ceil=math.ceil, radians=math.radians, tanh=math.tanh, fabs=math.fabs)}
    exec(compile(tree, "<canvas>", "exec"), glob)
    return lambda c, t: glob["frame"](c, float(t))
