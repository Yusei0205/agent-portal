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

MAX_SOURCE = 16000
MAX_VERTICES = 400_000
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


def check(source):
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
    if not any(isinstance(n, ast.FunctionDef) and n.name == "scene" for n in tree.body):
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
    if isinstance(c, str) and len(c) == 7 and c[0] == "#" and all(ch in "0123456789abcdefABCDEF" for ch in c[1:]):
        return c
    raise ProgramError("Colors must be six-digit hex strings such as '#101418'.")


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

    def sphere(self):
        return self._b.sphere()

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

    def part(self, mesh, color="#cccccc", surface="gloss", position=(0, 0, 0), rotation=(0, 0, 0), size=(1, 1, 1)):
        if surface not in ("metal", "matte", "gloss", "light"):
            raise ProgramError("surface must be metal, matte, gloss or light.")
        vec = lambda v: [float(x) for x in v][:3]
        if len(mesh) > MAX_VERTICES:
            raise ProgramError("A part has too many vertices.")
        return {"mesh": mesh, "color": _color(color), "surface": surface, "position": vec(position), "rotation": vec(rotation), "size": vec(size)}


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
        if not isinstance(out, (list, tuple)) or not out or len(out) > 64:
            raise ProgramError("scene(g, t) must return a list of 1 to 64 g.part(...) results.")
        total = 0
        for p in out:
            if not isinstance(p, dict) or "mesh" not in p:
                raise ProgramError("scene(g, t) must return only g.part(...) results.")
            total += len(p["mesh"])
        if total > MAX_VERTICES:
            raise ProgramError("The scene has too many vertices.")
        return out
    return run
