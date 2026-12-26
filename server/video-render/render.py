#!/usr/bin/env python3
"""AI-director scene renderer.

Turns a shot list (JSON, made by the AI director) into an MP4:
  ModernGL + GLSL  GPU 3D rendering, procedural textures and lighting
  numpy            3D geometry and the synthesized soundtrack
  Pillow           captions and preview frames
  FFmpeg           encodes the frames and the audio

Commands (all print JSON lines on stdout):
  render.py check
  render.py preview JOB.json   six PNGs per shot into JOB["outDir"]
  render.py render  JOB.json   JOB["out"] = the MP4; {"progress": 0..1} lines while it runs
  render.py validate JOB.json  check and dry-run the shots' scene programs; {"ok": bool, "error": str}

JOB: {portrait, seconds, fps, music, seed, images:[paths], voice, voiceDir, shots:[...]}; shots use the director's schema
(objects from the built-in shapes, or a `program`, see program.py; `narration` is spoken with Piper when `voice` is set).
"""
import ctypes as ct
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import wave
import zlib

import numpy as np

import program as scene_program
import voice as voiceover

# ── math ──────────────────────────────────────────────────────────────────────

def perspective(fov_y, aspect, near, far):
    f = 1.0 / math.tan(fov_y / 2)
    m = np.zeros((4, 4))
    m[0, 0] = f / aspect
    m[1, 1] = f
    m[2, 2] = (far + near) / (near - far)
    m[2, 3] = 2 * far * near / (near - far)
    m[3, 2] = -1
    return m


def look_at(eye, target, up=(0, 1, 0)):
    eye, target, up = (np.array(v, dtype=float) for v in (eye, target, up))
    f = target - eye
    f /= np.linalg.norm(f)
    s = np.cross(f, up)
    s /= np.linalg.norm(s)
    u = np.cross(s, f)
    m = np.eye(4)
    m[0, :3], m[1, :3], m[2, :3] = s, u, -f
    m[:3, 3] = -m[:3, :3] @ eye
    return m


def translate(v):
    m = np.eye(4)
    m[:3, 3] = v
    return m


def scale(v):
    return np.diag([v[0], v[1], v[2], 1.0])


def rotation(rx, ry, rz):
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    mx = np.array([[1, 0, 0, 0], [0, cx, -sx, 0], [0, sx, cx, 0], [0, 0, 0, 1]], dtype=float)
    my = np.array([[cy, 0, sy, 0], [0, 1, 0, 0], [-sy, 0, cy, 0], [0, 0, 0, 1]], dtype=float)
    mz = np.array([[cz, -sz, 0, 0], [sz, cz, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=float)
    return mz @ my @ mx


def gl(m):
    """numpy (row-major) to GL (column-major) bytes."""
    return np.ascontiguousarray(np.asarray(m, dtype="f4").T).tobytes()


def smooth(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def linear(hex_color):
    h = hex_color.lstrip("#")
    rgb = np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])
    return tuple(float(c) for c in np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4))


# ── geometry (numpy). A mesh is an (N, 9) float32 array of triangles: pos3 normal3 uv2 part1 ──

def _mesh(pos, nrm, part=0):
    pos, nrm = np.asarray(pos, dtype="f4").reshape(-1, 3), np.asarray(nrm, dtype="f4").reshape(-1, 3)
    out = np.zeros((len(pos), 9), dtype="f4")
    out[:, 0:3], out[:, 3:6], out[:, 8] = pos, nrm, part
    return out


def flat(m):
    """Face normals, facing away from the mesh origin (valid for convex solids)."""
    p = m[:, 0:3].reshape(-1, 3, 3)
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    n = np.where((np.einsum("ij,ij->i", n, p.mean(axis=1)) < 0)[:, None], -n, n)
    out = m.copy()
    out[:, 3:6] = np.repeat(n, 3, axis=0)
    return out


def lathe(profile, seg=64, smooth_profile=True, part=0):
    """Solid of revolution: profile is [(radius, y), ...] bottom to top."""
    pts = np.array(profile, dtype=float)
    d = np.diff(pts, axis=0)
    ln = np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
    sn = np.stack([d[:, 1], -d[:, 0]], axis=1) / ln  # (nr, ny) per profile segment
    vn = sn.copy()
    if smooth_profile and len(pts) > 2:
        vn_all = np.zeros((len(pts), 2))
        vn_all[:-1] += sn
        vn_all[1:] += sn
        vn_all /= np.maximum(np.linalg.norm(vn_all, axis=1, keepdims=True), 1e-9)
    tris_p, tris_n = [], []
    th = np.linspace(0, 2 * math.pi, seg + 1)
    c, s = np.cos(th), np.sin(th)
    for i in range(len(pts) - 1):
        n0 = vn_all[i] if smooth_profile and len(pts) > 2 else sn[i]
        n1 = vn_all[i + 1] if smooth_profile and len(pts) > 2 else sn[i]
        (r0, y0), (r1, y1) = pts[i], pts[i + 1]
        a = np.stack([r0 * c, np.full_like(c, y0), r0 * s], axis=1)
        b = np.stack([r1 * c, np.full_like(c, y1), r1 * s], axis=1)
        na = np.stack([n0[0] * c, np.full_like(c, n0[1]), n0[0] * s], axis=1)
        nb = np.stack([n1[0] * c, np.full_like(c, n1[1]), n1[0] * s], axis=1)
        for j in range(seg):
            tris_p += [a[j], b[j], a[j + 1], a[j + 1], b[j], b[j + 1]]
            tris_n += [na[j], nb[j], na[j + 1], na[j + 1], nb[j], nb[j + 1]]
    return _mesh(tris_p, tris_n, part)


def sphere(radius=0.5, part=0):
    n = 40
    prof = [(radius * math.sin(math.pi * k / n), -radius * math.cos(math.pi * k / n)) for k in range(n + 1)]
    return lathe(prof, 80, True, part)


def box():
    quads = []
    for axis in range(3):
        for sign in (-1, 1):
            u, v = [(a) for a in range(3) if a != axis]
            for tri in ((0, 0), (1, 0), (1, 1), (0, 0), (1, 1), (0, 1)):
                p = [0.0, 0.0, 0.0]
                p[axis], p[u], p[v] = 0.5 * sign, tri[0] - 0.5, tri[1] - 0.5
                quads.append(p)
    return flat(_mesh(quads, np.zeros((len(quads), 3))))


def torus(major=0.38, minor=0.12, a=64, b=24):
    th, ph = np.linspace(0, 2 * math.pi, a + 1), np.linspace(0, 2 * math.pi, b + 1)
    P, N = [], []
    def at(i, j):
        r = major + minor * math.cos(ph[j])
        return ([r * math.cos(th[i]), minor * math.sin(ph[j]), r * math.sin(th[i])],
                [math.cos(ph[j]) * math.cos(th[i]), math.sin(ph[j]), math.cos(ph[j]) * math.sin(th[i])])
    for i in range(a):
        for j in range(b):
            for (ii, jj) in ((i, j), (i + 1, j), (i, j + 1), (i, j + 1), (i + 1, j), (i + 1, j + 1)):
                p, n = at(ii, jj)
                P.append(p)
                N.append(n)
    return _mesh(P, N)


def _area(poly):
    return 0.5 * sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))


def _triangulate(poly):
    """Ear clipping for a simple counter-clockwise polygon. Returns index triples."""
    idx, out = list(range(len(poly))), []
    def inside(p, a, b, c):
        def side(p1, p2, p3):
            return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
        d1, d2, d3 = side(p, a, b), side(p, b, c), side(p, c, a)
        return not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0))
    guard = 0
    while len(idx) > 3 and guard < 1000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 1e-12:
                continue
            if any(inside(poly[o], a, b, c) for o in idx if o not in (i0, i1, i2)):
                continue
            out.append((i0, i1, i2))
            idx.pop(k)
            break
        else:
            break
    if len(idx) == 3:
        out.append(tuple(idx))
    return out


def extrusion(profile, depth=0.3, part=0):
    poly = [tuple(p) for p in profile]
    if _area(poly) < 0:
        poly.reverse()
    z = depth / 2
    P, N = [], []
    for i0, i1, i2 in _triangulate(poly):
        for i in (i0, i1, i2):
            P.append([poly[i][0], poly[i][1], z]); N.append([0, 0, 1])
        for i in (i0, i2, i1):
            P.append([poly[i][0], poly[i][1], -z]); N.append([0, 0, -1])
    for i in range(len(poly)):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % len(poly)]
        e = np.array([y1 - y0, -(x1 - x0)])
        e /= max(np.linalg.norm(e), 1e-9)
        for p in ((x0, y0, z), (x0, y0, -z), (x1, y1, z), (x1, y1, z), (x0, y0, -z), (x1, y1, -z)):
            P.append(p); N.append([e[0], e[1], 0])
    return _mesh(P, N, part)


def star():
    pts = []
    for k in range(10):
        r = 0.5 if k % 2 == 0 else 0.21
        a = math.pi / 2 + k * math.pi / 5
        pts.append((r * math.cos(a), r * math.sin(a)))
    return extrusion(pts, 0.22)


def diamond():
    return flat(lathe([(0, -0.5), (0.34, 0.08), (0.0, 0.5)], 8, False))


def join(*meshes):
    return np.concatenate(meshes, axis=0)


def moved(m, offset=(0, 0, 0), scale_by=(1, 1, 1)):
    out = m.copy()
    out[:, 0:3] = out[:, 0:3] * np.array(scale_by, dtype="f4") + np.array(offset, dtype="f4")
    nrm = out[:, 3:6] / np.array(scale_by, dtype="f4")
    out[:, 3:6] = nrm / np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    return out


def rocket():
    body = lathe([(0.0, -0.36), (0.3, -0.36), (0.38, -0.22), (0.39, 0.1), (0.31, 0.3), (0.13, 0.44), (0.0, 0.5)], 64, True, 0)
    glass = moved(sphere(0.5, 1), (0, 0.13, 0.31), (0.24, 0.3, 0.2))
    flame = lathe([(0.0, -0.5), (0.2, -0.36), (0.0, -0.36)], 32, False, 3)
    fins = []
    for k in range(3):
        a = k * 2 * math.pi / 3
        fin = extrusion([(0.3, -0.36), (0.55, -0.5), (0.52, -0.3), (0.34, -0.02)], 0.05, 2)
        c, s = math.cos(a), math.sin(a)
        r = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], dtype="f4")
        fin[:, 0:3] = fin[:, 0:3] @ r.T
        fin[:, 3:6] = fin[:, 3:6] @ r.T
        fins.append(fin)
    return join(body, glass, flame, *fins)


def saturn():
    ring_p, ring_n = [], []
    th = np.linspace(0, 2 * math.pi, 129)
    for i in range(128):
        for (a, r) in ((i, 0.27), (i, 0.5), (i + 1, 0.27), (i + 1, 0.27), (i, 0.5), (i + 1, 0.5)):
            ring_p.append([r * math.cos(th[a]), 0, r * math.sin(th[a])]); ring_n.append([0, 1, 0])
    return join(sphere(0.2, 0), _mesh(ring_p, ring_n, 1))


def orca():
    """One length unit, travelling along +X. The flukes bend with the spine in the vertex shader."""
    def loft(axis, stations, part):
        sections = np.asarray(stations)
        t = np.linspace(0, 1, 65)
        a = np.linspace(0, 2*math.pi, 48, endpoint=False)
        # Cubic tangents across stations avoid creases in the silhouette.
        s = t * (len(sections)-1)
        k = np.minimum(s.astype(int), len(sections)-2)
        h = (s-k)[:, None]
        slopes = np.gradient(sections, axis=0)
        curves = (sections[k] * (1-h)**2*(1+2*h) + sections[k+1]*h*h*(3-2*h)
                  + slopes[k]*h*(1-h)**2 - slopes[k+1]*h*h*(1-h))
        u,v,w,rv,rw = np.split(curves, 5, axis=1)
        p = np.stack(np.broadcast_arrays(u, v+rv*np.cos(a), w+rw*np.sin(a)), -1)[:, :, axis]
        n = np.cross(np.roll(p,-1,axis=1)-np.roll(p,1,axis=1), np.gradient(p,axis=0))
        n /= np.maximum(np.linalg.norm(n,axis=2,keepdims=True), 1e-9)
        def triangles(g):
            b=np.roll(g,-1,axis=1)
            return np.stack([g[:-1],b[:-1],g[1:],g[1:],b[:-1],b[1:]],axis=2)
        return _mesh(triangles(p),triangles(n),part)
    body=loft([0,1,2],[(x,y,0,h,h*r) for x,y,h,r in [
        (-.48,0,.001,.8),(-.42,.001,.019,.55),(-.33,.006,.033,.62),(-.24,.009,.046,.7),
        (-.13,.008,.068,.76),(-.01,.004,.087,.84),(.115,-.002,.099,.9),(.22,-.003,.105,.93),
        (.316,-.002,.098,.99),(.39,.001,.086,.98),(.438,.002,.071,.96),(.473,-.005,.052,.99),
        (.492,-.016,.034,1.1),(.501,-.022,.016,1.15),(.503,-.021,.001,1)]],0)
    dorsal=loft([1,0,2],[(.062,.013,0,.101,.031),(.086,.008,0,.082,.023),
        (.106,-.002,0,.055,.014),(.136,-.017,0,.036,.009),(.189,-.042,0,.023,.006),
        (.231,-.065,0,.012,.004),(.237,-.075,0,.002,.001)],1)
    parts=[body,dorsal]
    for side in (-1,1):
        parts.append(loft([1,2,0],[(side*z,x,y,h,.011*h/.05) for z,x,y,h in [
            (.045,.232,-.043,.028),(.078,.217,-.059,.045),(.108,.188,-.086,.051),
            (.139,.16,-.117,.053),(.167,.134,-.137,.045),(.18,.122,-.144,.028),(.185,.118,-.146,.003)]],2))
        parts.append(loft([1,2,0],[(side*z,x,-.13*z,h,.009*h/.056) for z,x,h in [
            (0,-.428,.03),(.021,-.437,.047),(.055,-.442,.05),(.094,-.456,.036),
            (.13,-.481,.017),(.154,-.511,.001)]],3))
    return join(*parts)


BUILDERS = {
    "orca": lambda p: orca(),
    "sphere": lambda p: sphere(), "box": lambda p: box(), "ring": lambda p: torus(),
    "cylinder": lambda p: lathe([(0, -0.5), (0.5, -0.5), (0.5, 0.5), (0, 0.5)], 64, False),
    "cone": lambda p: lathe([(0, -0.5), (0.5, -0.5), (0, 0.5)], 64, False),
    "star": lambda p: star(), "diamond": lambda p: diamond(),
    "lathe": lambda p: lathe([(max(0.0, min(0.5, abs(a))), b) for a, b in p], 64, True),
    "extrusion": lambda p: extrusion(p, 0.3),
    "rocket": lambda p: rocket(), "earth": lambda p: sphere(), "planet": lambda p: sphere(), "saturn": lambda p: saturn(),
}
KIND = {"orca": 5, "earth": 1, "planet": 2, "saturn": 3, "rocket": 4}
SURFACE = {"metal": 0, "matte": 1, "gloss": 2, "light": 3}

# ── GLSL ──────────────────────────────────────────────────────────────────────

NOISE = """
uniform vec3 u_water;
vec2 swell(vec2 p,float t){
  t*=u_water.y;
  vec2 slope=vec2(.76,.32)*sin(dot(p,vec2(2.7,1.2))+t*1.45)
            +vec2(-.31,.65)*sin(dot(p,vec2(-2.3,4.8))-t*1.93)
            +vec2(.19,.17)*sin(dot(p,vec2(11.,9.))+t*2.83);
  return slope*u_water.x;
}
float hash31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x), mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x), mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+17.; a*=.5; } return s; }
"""

MESH_VS = """#version 330
uniform mat4 u_mvp; uniform mat4 u_model; uniform mat3 u_nmat;
in vec3 in_pos; in vec3 in_nrm; in float in_part;
out vec3 v_wpos; out vec3 v_nrm; out vec3 v_obj; flat out float v_part;
uniform int u_kind; uniform float u_time; uniform vec3 u_swim;
void main(){
  vec3 p=in_pos,n=in_nrm;
  if(u_kind==5){
    float beat=u_time*2.45+u_swim.x;
    float s=max(0.,.17-p.x),phase=beat-6.6*s;
    float wave=.205*u_swim.y;
    p.y+=wave*s*s*sin(phase)+.008*sin(beat);
    n.x+=n.y*wave*(2.*s*sin(phase)-6.6*s*s*cos(phase));
    if(in_part==1.)p.y=.068+(p.y-.068)*u_swim.z;
    if(in_part==2.)p.y+=.023*sin(beat*.58+.6)*smoothstep(.05,.18,abs(p.z));
    if(in_part==3.)p.y+=.41*(p.x+.43)*cos(phase)*u_swim.y;
  }
  v_wpos=(u_model*vec4(p,1.)).xyz; v_nrm=normalize(u_nmat*n); v_obj=in_pos; v_part=in_part;
  gl_Position=u_mvp*vec4(p,1.); }
"""

MESH_FS = """#version 330
uniform vec3 u_cam; uniform vec3 u_albedo; uniform vec3 u_sky; uniform vec3 u_horizon;
uniform vec3 u_grade;
uniform int u_pattern; uniform float u_grain;
uniform int u_surface; uniform int u_kind; uniform float u_time; uniform float u_space;
in vec3 v_wpos; in vec3 v_nrm; in vec3 v_obj; flat in float v_part;
out vec4 frag;
const vec3 KEY=normalize(vec3(-.45,.75,.55)); const vec3 FILL=normalize(vec3(.7,.2,.5));
""" + NOISE + """
vec3 env(vec3 d){
  float h=smoothstep(-.25,.9,d.y); vec3 c=mix(u_horizon,u_sky,h);
  c+=vec3(1.,.95,.85)*2.4*pow(max(dot(d,KEY),0.),40.)+vec3(.6,.75,1.)*.9*pow(max(dot(d,FILL),0.),20.);
  float x=atan(d.x,d.z)+.22*sin(.7*u_time);
  c+=vec3(1.,.94,.85)*1.8*(1.-smoothstep(.05,.19,abs(x+1.25)))*smoothstep(-.8,.1,d.y);
  c+=vec3(.66,.82,1.)*.94*(1.-smoothstep(.03,.11,abs(x-1.6)));
  c+=.12*smoothstep(0.,1.,-d.y)*u_horizon+.04;
  return c; }
vec3 light(vec3 N, vec3 albedo){
  float ao=mix(.55,1.,N.y*.5+.5);
  return albedo*(vec3(1.,.93,.82)*max(dot(N,KEY),0.)*1.35+vec3(.5,.62,.9)*max(dot(N,FILL),0.)*.5+env(N)*.45*ao); }
vec3 surface(int kind, vec3 N, vec3 V, vec3 albedo, vec3 o){
  float nv=max(dot(N,V),0.); float F=.04+.96*pow(1.-nv,5.);
  if(kind==0){ // brushed metal: streaks along the object's vertical axis
    float st=vnoise(vec3(o.x*5.,o.y*180.,o.z*5.))+.5*vnoise(vec3(o.x*12.,o.y*420.,o.z*12.));
    vec3 Np=normalize(N+(st-.75)*.07*vec3(1.,0.,1.)); vec3 R=reflect(-V,Np);
    vec3 f0=albedo; vec3 fr=f0+(1.-f0)*pow(1.-nv,5.);
    return env(R)*fr*1.05+light(Np,albedo)*.06+albedo*pow(max(dot(R,KEY),0.),90.)*.9; }
  if(kind==1){ // matte with fine grain
    float e=.01; vec3 q=o*55.; float n0=fbm(q);
    vec3 g=vec3(fbm(q+vec3(e*55.,0,0))-n0,fbm(q+vec3(0,e*55.,0))-n0,fbm(q+vec3(0,0,e*55.))-n0);
    vec3 Np=normalize(N-g*.9); vec3 R=reflect(-V,Np);
    return light(Np,albedo*(.92+.16*n0))+env(R)*pow(1.-nv,4.)*.22; }
  if(kind==3){ return albedo*2.3+albedo*pow(1.-nv,2.)*1.4; }
  vec3 R=reflect(-V,N); // gloss: clear coat
  return light(N,albedo)*(1.-F)+env(R)*F*1.15+vec3(1.,.97,.9)*pow(max(dot(R,KEY),0.),200.)*2.2; }
void main(){
  vec3 N=normalize(v_nrm); vec3 V=normalize(u_cam-v_wpos); if(dot(N,V)<0.) N=-N;
  vec3 col; int part=int(v_part+.5);
  if(u_kind==5){
    vec3 p=v_obj;
    float x=p.x,y=p.y,z=abs(p.z);
    float jaw=-.055+.032*smoothstep(.32,.5,x)+.005*sin(x*33.);
    float belly=1.-smoothstep(jaw-.002,jaw+.002,y);
    vec2 m=vec2((x-.292)/.057,(y-.017-.28*(x-.292))/.019);
    float white=max(belly,1.-smoothstep(.93,1.,length(m*vec2(1.,1.+.33*m.x))));
    float flank=length(vec2((x+.15)/.105,(y+.042+.24*(x+.15))/.016));
    white=max(white,1.-smoothstep(.91,1.,flank));
    float saddle=length(vec2((x+.106+.9*(y-.045))/.035,(y-.061)/.036));
    vec3 skin=mix(vec3(.001,.002,.004),vec3(.71,.84,.82),part==0?white:0.);
    if(part==0){
      skin+=vec3(.13,.16,.18)*(1.-smoothstep(.52,1.2,saddle));
      vec2 eye=vec2((x-.363)/.009,(y+.012)/.005);
      float line=abs(y-jaw-.008+.01*smoothstep(.39,.49,x));
      skin*=1.-.96*smoothstep(.34,.41,x)*(1.-smoothstep(.001,.0023,line));
      skin+=vec3(.03,.027,.018)*(1.-smoothstep(.81,1.,length(eye)));
      skin*=smoothstep(.34,.6,length(eye));
      skin+=vec3(.8,.95,1.)*(1.-smoothstep(.04,.24,length(eye-vec2(.25,.31))));
    }
    float rim=pow(1.-clamp(dot(N,V),0.,1.),3.);
    vec3 q=v_wpos*1.55+vec3(.18*u_time,.27*u_time,0.);
    q.xz+=.38*swell(v_wpos.xz+.3*v_wpos.y,u_time);
    float ripple=fbm(q*.66)+.05*vnoise(q*7.);
    float lines=.48*pow(max(0.,1.-abs(ripple-.48)*8.),3.);
    vec3 L=normalize(vec3(-.42,1.,.28));
    float light=max(0.,dot(N,L));
    float sheen=pow(max(0.,dot(reflect(-V,N),L)),12.);
    vec3 ocean=vec3(.23,.72,.93);
    col=skin*ocean*(.22+light*(.85+lines));
    col+=ocean*(rim*(.035+.29*light)+.078*sheen+(.025+.21*lines)*light*light);
    col+=vec3(.001,.006,.012)*(1.+2.*rim);
  } else if(u_kind==1){ // earth
    vec3 d=normalize(v_obj); float lat=abs(d.y);
    float land=smoothstep(.5,.54,fbm(d*3.1+4.)); float mount=fbm(d*9.);
    vec3 ocean=mix(vec3(.01,.06,.2),vec3(.02,.2,.4),fbm(d*14.));
    vec3 ground=mix(vec3(.06,.2,.04),vec3(.3,.22,.1),smoothstep(.35,.7,mount)); ground=mix(ground,vec3(.9),smoothstep(.82,.9,lat));
    vec3 base=mix(ocean,ground,land); float cl=smoothstep(.52,.74,fbm(d*5.5+vec3(u_time*.03,0,0)));
    base=mix(base,vec3(.95),cl*.9);
    vec3 R=reflect(-V,N); float spec=(1.-land)*(1.-cl)*pow(max(dot(R,KEY),0.),70.);
    col=light(N,base)+spec*vec3(1.,.95,.85)*1.6+pow(1.-max(dot(N,V),0.),3.)*vec3(.25,.5,1.)*1.3;
  } else if(u_kind==2 || (u_kind==3 && part==0)){ // gas giant
    vec3 d=normalize(v_obj); float b=sin(d.y*(u_kind==3?26.:18.)+fbm(d*4.+2.)*4.5)*.5+.5;
    vec3 base=mix(u_albedo*.55,u_albedo*1.25+.06,b)*(.85+.3*fbm(d*vec3(2.,22.,2.)));
    col=light(N,base)+pow(1.-max(dot(N,V),0.),3.)*u_albedo*.35;
  } else if(u_kind==3){ // saturn's rings: radial bands, cut out where the rings are thin
    float r=length(v_obj.xz)*2.; float dens=.5+.5*sin(r*150.)*.5+(fbm(vec3(r*60.,0,0))-.5);
    if(dens<.3||r<.54||r>.99) discard; if(abs(r-.78)<.015) discard;
    vec3 base=mix(u_albedo*.6,u_albedo*1.2+.05,dens);
    col=light(vec3(0,1,0)*(dot(vec3(0,1,0),V)<0.?-1.:1.),base);
  } else if(u_kind==4){ // rocket
    if(part==0) col=surface(0,N,V,vec3(.78,.8,.84),v_obj*3.);
    else if(part==1){ vec3 R=reflect(-V,N); col=vec3(.03,.18,.45)+env(R)*.9+pow(max(dot(R,KEY),0.),90.)*2.; }
    else if(part==2) col=surface(2,N,V,u_albedo,v_obj);
    else { float t=clamp((v_obj.y+.5)/.14,0.,1.); col=mix(vec3(1.,.9,.5)*3.,vec3(1.,.35,.05)*2.,1.-t); }
  } else {
    vec3 a=u_albedo;
    if(u_pattern>0){
      vec3 p=v_obj*u_grain;
      float f=fbm(p*5.);
      if(u_pattern==1)a=mix(a,a*.18,pow(1.-abs(sin(8.*p.x+15.*f)),3.));
      if(u_pattern==2)a*=.48+.52*abs(sin(66.*length(p.xz)+f*10.));
      if(u_pattern==3){
        vec2 tile=vec2(atan(p.z,p.x)*7.,p.y*30.);
        tile.x+=.5*mod(floor(tile.y),2.);
        float edge=smoothstep(.31,.53,length(fract(tile)-.5));
        a*=1.-edge*.45;
      }
      if(u_pattern==4)a*=.38+f+.16*vnoise(p*120.);
      if(u_pattern==5)a+=sqrt(a)*pow(1.-abs(dot(N,V)),2.)*.75;
    }
    // material layers
    col=surface(u_surface,N,V,a,v_obj);
  }
  // Pack distance into HDR alpha for the depth-aware lens pass.
  frag=vec4(col*u_grade,length(u_cam-v_wpos)/40.);
}
"""

BG_VS = """#version 330
in vec2 in_pos; out vec2 v_uv;
void main(){ v_uv=in_pos*.5+.5; gl_Position=vec4(in_pos,.9999,1.); }
"""

BG_FS = """#version 330
uniform vec3 u_sky; uniform vec3 u_horizon; uniform float u_space; uniform float u_time; uniform vec2 u_res;
uniform int u_hasimg; uniform sampler2D u_img; uniform vec4 u_cover; // scale xy, offset xy
in vec2 v_uv; out vec4 frag;
""" + NOISE + """
void main(){
  vec2 uv=v_uv; vec3 c;
  if(u_hasimg==1){ vec2 t=(uv-.5)*u_cover.xy+.5+u_cover.zw; c=pow(texture(u_img,vec2(t.x,1.-t.y)).rgb,vec3(2.2)); }
  else {
    float h=smoothstep(.0,1.,uv.y); c=mix(u_horizon,u_sky,h);
    vec2 q=(uv-vec2(.5,.45))*vec2(u_res.x/u_res.y,1.); c*=1.+.3*exp(-dot(q,q)*3.5); // soft studio spot
    if(u_space>1.5){
      // Refracted sun, perspective waves, scattering and drifting suspended particles.
      float time=u_time*.23;
      vec2 ray=vec2((uv.x-.33)*u_res.x/u_res.y,1.015-uv.y);
      vec2 surfaceUV=vec2(ray.x,1.)/max(.075,ray.y+.075);
      vec2 slope=swell(surfaceUV,u_time);
      vec3 wave=vec3(surfaceUV*vec2(1.25,.96)+.24*slope,time*u_water.y);
      float glint=pow(max(0.,dot(normalize(vec3(.29*slope,1.)),normalize(vec3(ray.x,-.16,1.)))),64.);
      float foam=fbm(wave+vec3(time,0.,0.))+.18*fbm(wave*4.1-time);
      float sky=smoothstep(.73,1.,uv.y+.025*(foam-.5));
      float zone=length(ray*vec2(.76,1.35));
      float sun=exp(-2.65*zone);
      float shaft=atan(ray.x,ray.y+.2);
      float scatter=.68*fbm(vec3(shaft*6.,ray.y*1.8,time*.47))+
                    .32*vnoise(vec3(shaft*26.,time*.43,2.));
      scatter*=.4+.6*smoothstep(.0,.85,uv.y);
      c=mix(vec3(.0004,.005,.018),vec3(.002,.127,.21),pow(uv.y,1.65));
      c+=vec3(.16,.65,.74)*sun*pow(scatter,2.8)*1.65*u_water.z;
      c+=sky*sun*vec3(.36,.76,.92)*glint*(.12+.48*foam);
      c+=sky*vec3(.14,.75,.88)*(.04+.96*sun)*pow(max(0.,foam-.22),3.)*5.;
      c+=vec3(1.,.95,.78)*pow(sun,5.)*(.08+smoothstep(.5,.87,foam)*4.);
      c+=vec3(.01,.11,.14)*sun;
      for(int i=0;i<3;i++){
        float level=float(i);
        vec2 grid=uv*vec2(u_res.x/u_res.y,1.)*(54.-level*21.);
        vec2 dust=grid+vec2(time*(2.+level),-time*.63);
        vec2 id=floor(dust);
        vec2 offset=.17+.66*vec2(hash31(vec3(id,4.)),hash31(vec3(id,17.)));
        vec2 d=fract(dust)-offset;
        float strength=smoothstep(.89,1.,hash31(vec3(id,32.+level)));
        c+=vec3(.19,.47,.48)*strength*exp(-dot(d,d)*1050.)*(.1+sun)*(.75-.21*level);
      }
    }else if(u_space>.5){
      vec3 p=vec3(uv*vec2(u_res.x/u_res.y,1.)*3.,u_time*.01);
      float n=fbm(p*1.3)*fbm(p*2.7+9.); c+=mix(u_horizon,u_sky*4.,fbm(p*.7+3.))*smoothstep(.12,.5,n)*.9;
      vec2 g=uv*vec2(u_res.x/u_res.y,1.)*vec2(150.); vec2 id=floor(g); float r=hash31(vec3(id,1.7));
      vec2 f=fract(g)-.5; float s=smoothstep(.97,1.,r)*smoothstep(.45,.0,length(f-(vec2(hash31(vec3(id,2.1)),hash31(vec3(id,3.3)))-.5)*.5));
      c+=vec3(.85,.9,1.)*s*(.5+.5*sin(u_time*(1.+r*4.)+r*40.))*1.6; }
  }
  frag=vec4(c,1.); }
"""

POST_FS = """#version 330
uniform float u_focus; uniform sampler2D u_tex; uniform vec2 u_res; uniform float u_time; uniform float u_fade; uniform float u_pixel;
in vec2 v_uv; out vec4 frag;
""" + NOISE + """
vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
void main(){
  vec2 uv=v_uv; if(u_pixel>0.){ vec2 cells=u_res/u_pixel; uv=(floor(v_uv*cells)+.5)/cells; }
  vec2 px=1./u_res; vec3 c=texture(u_tex,uv).rgb;
  if(u_focus>0.){
    float radius=smoothstep(.65,4.,abs(texture(u_tex,uv).a*40.-u_focus))*u_res.y*.006;
    if(radius>.25){
      vec3 sum=c;
      for(int k=1;k<=16;k++){
        float a=float(k)*2.39996;
        sum+=texture(u_tex,uv+px*radius*sqrt(float(k)/16.)*vec2(cos(a),sin(a))).rgb;
      }
      c=sum/17.;
    }
  }
  vec3 b=vec3(0.); float wsum=0.; // cheap bloom from the bright parts
  for(int i=-3;i<=3;i++) for(int j=-3;j<=3;j++){ vec3 s=texture(u_tex,uv+vec2(i,j)*px*5.).rgb; float w=exp(-float(i*i+j*j)*.12); b+=max(s-1.,0.)*w; wsum+=w; }
  c+=b/wsum*.9;
  c=aces(c*1.05); vec2 q=v_uv-.5; c*=1.-dot(q,q)*.55;
  c=pow(c,vec3(1./2.2)); if(u_pixel>0.){ c=floor(c*24.+.5)/24.; } else { c+=(hash31(vec3(gl_FragCoord.xy,u_time*60.))-.5)*.035; }
  frag=vec4(c*u_fade,1.); }
"""

# ── renderer ──────────────────────────────────────────────────────────────────

LIBRARY = "scene.dylib" if sys.platform == "darwin" else "scene.so"
BUNDLED_SCENE = os.path.join(os.path.dirname(__file__), LIBRARY)
if not os.path.isfile(BUNDLED_SCENE) and os.path.basename(os.path.dirname(os.path.dirname(__file__))) == "server":
    # A development server uses the same compiled backend as the production build.
    BUNDLED_SCENE = os.path.join(os.path.dirname(__file__), "..", "..", "dist", "video-render", LIBRARY)


def make_context():
    """A headless OpenGL context. Linux servers have no display, so use EGL (a GPU driver or Mesa software rendering)."""
    import moderngl
    if sys.platform.startswith("linux"):
        try:
            return moderngl.create_standalone_context(backend="egl")
        except Exception:
            pass
    try:
        return moderngl.create_standalone_context()
    except Exception:
        if sys.platform != "darwin" or os.environ.get("PORTAL_VIDEO_OFFLINE_GL", "1" if os.path.isfile(BUNDLED_SCENE) else "0") != "1":
            raise
    # Headless macOS workers may only expose offline renderers (CGL 96, core profile 99).
    import ctypes as c
    gl = c.CDLL("/System/Library/Frameworks/OpenGL.framework/OpenGL")
    fmt, ctx, count = c.c_void_p(), c.c_void_p(), c.c_int()
    attrs = (c.c_int * 4)(96, 99, 0x3200, 0)
    if gl.CGLChoosePixelFormat(attrs, c.byref(fmt), c.byref(count)):
        raise RuntimeError("No offline OpenGL pixel format")
    try:
        if gl.CGLCreateContext(fmt, None, c.byref(ctx)) or gl.CGLSetCurrentContext(ctx):
            raise RuntimeError("Cannot activate offline OpenGL context")
    finally:
        gl.CGLDestroyPixelFormat(fmt)
    return moderngl.create_context()


def put(prog, name, value):
    if name in prog:  # GLSL drops uniforms a shader does not use
        prog[name].value = value


class Draw(ct.Structure):
    _fields_ = [("mesh", ct.c_void_p), ("count", ct.c_int), ("model", ct.c_void_p),
                ("normal", ct.c_void_p), ("material", ct.c_void_p)]


class NativeScene:
    """Pass only validated contiguous buffers to the bundled CPU rasterizer."""
    def __init__(self, path):
        self.render = ct.CDLL(path).render_scene
        self.render.argtypes = [ct.c_void_p, ct.c_void_p, ct.c_int, ct.c_int, ct.POINTER(Draw), ct.c_int,
                                ct.c_void_p, ct.c_float, ct.c_float, ct.c_void_p, ct.c_void_p, ct.c_float, ct.c_int]
        self.cache = {}

    def frame(self, w, h, shot, parts, view, proj, eye, t, clock, fade, space, mask):
        buffers = []

        def pointer(value, shape):
            a = np.ascontiguousarray(value, dtype="f4")
            if a.shape != shape or not np.isfinite(a).all() or np.max(np.abs(a)) > 1e6:
                raise ValueError("Invalid scene data")
            buffers.append(a)
            return a.ctypes.data

        draws = []
        for obj in [*shot.get("objects", []), *parts]:
            if "mesh" in obj:
                mesh = obj["mesh"]
            else:
                key = (obj["shape"], json.dumps(obj.get("profile")))
                if key not in self.cache:
                    self.cache[key] = BUILDERS[key[0]](obj.get("profile"))
                mesh = self.cache[key]
            if not len(mesh) or len(mesh)%3 or len(mesh)>400000:
                raise ValueError("Invalid triangle count")
            pos = np.array(obj["position"]) + smooth(t)*np.array(obj.get("move", [0]*3))
            rot = np.array(obj.get("rotation", [0]*3)) + t*np.array(obj.get("spin", [0]*3))
            model = view @ translate(pos) @ rotation(*rot) @ scale(obj["size"])
            texture = ("plain","marble","wood","scales","stone","silk").index(obj.get("texture","plain"))
            kind = 5 if "rig" in obj or obj.get("shape") == "orca" else 0
            if kind and (len(mesh)!=110592 or not np.isin(mesh[:,8], [0,1,2,3]).all()):
                raise ValueError("Invalid articulated mesh")
            material = [*rgb(obj["color"]), SURFACE[obj.get("surface","gloss")], texture,
                        obj.get("grain",1.), kind, *obj.get("rig", [0.,1.,1.])]
            draws.append(Draw(pointer(mesh,(len(mesh),9)),len(mesh),pointer(model,(4,4)),
                              pointer(np.linalg.inv(model).T,(4,4)),pointer(material,(10,))))
        scene = [space,*rgb(shot["sky"]),*rgb(shot["horizon"]),*shot.get("water",[1.,1.,1.])]
        layers = shot.get("materialLayers", [])
        records = [len(layers)]
        for layer in layers:
            records.extend([*layer["axis"],layer["speed"],("bands","cloud","edge").index(layer["mask"]),
                            *rgb(layer["color"]),layer["mix"]])
        frame = np.empty((h,w,3),dtype=np.uint8)
        focus = np.linalg.norm(eye-[0,0,shot["focus"]]) if "focus" in shot else 0.
        if self.render(frame.ctypes.data,mask.ctypes.data if mask is not None else None,w,h,(Draw*len(draws))(*draws),len(draws),
                       pointer(proj,(4,4)),clock,fade,pointer(scene,(10,)),pointer(records,(1+9*len(layers),)),
                       focus,{"warm":1,"cool":2}.get(shot.get("lighting"),0)):
            raise ValueError("Invalid native scene")
        return frame


def rgb(color):
    return tuple(bytes.fromhex(color.lstrip("#")))


class Scene:
    def __init__(self, width, height, images):
        import moderngl
        self.mgl = moderngl
        self.w, self.h = width, height
        self.ctx = make_context()
        ctx = self.ctx
        self.materials = {}
        self.mesh_prog = self.material_program([])
        self.bg_prog = ctx.program(vertex_shader=BG_VS, fragment_shader=BG_FS)
        self.post_prog = ctx.program(vertex_shader=BG_VS, fragment_shader=POST_FS)
        quad = ctx.buffer(np.array([-1, -1, 1, -1, -1, 1, 1, 1], dtype="f4").tobytes())
        self.bg_vao = ctx.vertex_array(self.bg_prog, [(quad, "2f", "in_pos")])
        self.post_vao = ctx.vertex_array(self.post_prog, [(quad, "2f", "in_pos")])
        samples = 0 if ctx.info["GL_RENDERER"] == "Apple Software Renderer" else 4
        self.msaa = ctx.framebuffer([ctx.renderbuffer((width, height), 4, samples=samples, dtype="f2")],
                                    ctx.depth_renderbuffer((width, height), samples=samples))
        self.hdr_tex = ctx.texture((width, height), 4, dtype="f2")
        self.hdr_tex.filter = (moderngl.LINEAR, moderngl.LINEAR)
        self.hdr = ctx.framebuffer([self.hdr_tex])
        self.out = ctx.framebuffer([ctx.renderbuffer((width, height), 3)])
        native = os.environ.get("PORTAL_VIDEO_SCENE_LIB", BUNDLED_SCENE)
        self.native = NativeScene(native) if os.path.isfile(native) else None
        self.meshes = {}
        self.programs = {}
        self.images = {}
        for i, path in enumerate(images, 1):
            self.images[i] = self._load_image(path)

    def material_program(self, layers):
        """Compile a bounded, numeric material description, never raw model GLSL."""
        key = json.dumps(layers, sort_keys=True)
        if key not in self.materials:
            source = []
            for layer in layers:
                axis = ",".join(str(float(v)) for v in layer["axis"])
                phase = f"dot(v_obj,vec3({axis}))+u_time*{float(layer['speed'])}"
                mask = {"bands": f"(.5+.5*sin({phase}))",
                        "cloud": f"fbm(vec3({phase}, v_obj.yz*4.))",
                        "edge": "pow(1.-abs(clamp(dot(N,V),-1.,1.)),3.)"}[layer["mask"]]
                rgb = ",".join(str(float(v)) for v in linear(layer["color"]))
                source.append(f"a=mix(a,vec3({rgb}),{float(layer['mix'])}*{mask});")
            fragment = MESH_FS.replace("// material layers", "\n".join(source))
            self.materials[key] = self.ctx.program(vertex_shader=MESH_VS, fragment_shader=fragment)
        return self.materials[key]

    def _load_image(self, path):
        from PIL import Image
        img = Image.open(path).convert("RGB")
        tex = self.ctx.texture(img.size, 3, img.tobytes())
        tex.filter = (self.mgl.LINEAR, self.mgl.LINEAR)
        return tex, img.size

    def _vao(self, shape, profile):
        key = (self.mesh_prog.glo, shape, json.dumps(profile))
        if key not in self.meshes:
            data = BUILDERS[shape](profile)
            buf = self.ctx.buffer(data.tobytes())
            self.meshes[key] = (self.ctx.vertex_array(self.mesh_prog, [(buf, "3f 3f 8x 1f", "in_pos", "in_nrm", "in_part")]), buf)
        return self.meshes[key][0]

    def _program(self, source):
        if source not in self.programs:
            self.programs[source] = scene_program.load(source, sys.modules[__name__])
        return self.programs[source]

    def _draw(self, mp, proj, view, vao, pos, rot, size, color, surface, kind, part=None):
        part = part or {}
        put(mp,"u_swim",tuple(part.get("rig",(0.,1.,1.))))
        put(mp,"u_pattern",{"marble":1,"wood":2,"scales":3,"stone":4,"silk":5}.get(part.get("texture"),0))
        put(mp,"u_grain",part.get("grain",1.))
        model = translate(pos) @ rotation(*rot) @ scale(size)
        mp["u_model"].write(gl(model))
        mp["u_mvp"].write(gl(proj @ view @ model))
        mp["u_nmat"].write(np.ascontiguousarray(np.linalg.inv(model[:3, :3]), dtype="f4").tobytes())  # inverse-transpose, as GL reads it transposed
        put(mp, "u_albedo", linear(color))
        put(mp, "u_surface", SURFACE.get(surface or "gloss", 2))
        put(mp, "u_kind", kind)
        vao.render(self.mgl.TRIANGLES)

    def canvas_frame(self, shot, t, fade, mask=None):
        """A 2D shot: pixel art (hard pixels, nearest-neighbour upscale) or flat vector art, drawn by the shot's canvas program."""
        import canvas2d
        pixel = shot.get("look") == "pixel"
        lh = max(60, round(1080 / (shot.get("pixel") or 6))) if pixel else 540
        lw = max(1, round(lh * self.w / self.h))
        if shot["canvas"] not in self.programs:
            self.programs[shot["canvas"]] = scene_program.load_canvas(shot["canvas"])
        c = canvas2d.Canvas(lw, lh, pixel)
        self.programs[shot["canvas"]](c, t)
        frame = np.array(c.image((self.w, self.h)), dtype=np.uint8)
        if fade < 1:
            frame = (frame * fade).astype(np.uint8)
        if mask is not None:
            mask[:] = True
        return frame

    def frame(self, shot, t, clock, fade, seconds, mask=None, jitter=(0., 0.)):
        """Render one frame at shot-progress t (0..1). clock is seconds since the video start."""
        if shot.get("canvas"):
            return self.canvas_frame(shot, t, fade, mask)
        ctx = self.ctx
        aspect = self.w / self.h
        sky, horizon = linear(shot["sky"]), linear(shot["horizon"])
        space = {"space":1., "underwater":2.}.get(shot.get("environment"),0.)
        parts=self._program(shot["program"])(t) if shot.get("program") else []
        if any(o["shape"]=="orca" for o in shot.get("objects",[])) or any("rig" in p for p in parts):
            space=2.
        e = smooth(t)
        dist, fov = 9.5, math.radians(35)
        cam = shot["camera"]
        eye, target = np.array([0.0, 0.0, dist]), np.zeros(3)
        if cam == "push":
            eye[2] = dist * (1.18 - 0.3 * e)
        elif cam == "pull":
            eye[2] = dist * (.92 + .34 * e)
        elif cam == "crane":
            eye[1] = -1.2 + 4.1 * e
            eye[2] -= 1.4 * e
        elif cam == "track":
            hero = (parts or shot.get("objects") or [{}])[0]
            target = np.array(hero.get("position", [0, 0, 0])) + e * np.array(hero.get("move", [0, 0, 0]))
            eye += target + np.array([1.6 * e - .8, .5, 0])
        elif cam == "orbit":
            a = -0.42 + 0.84 * e
            eye = np.array([dist * math.sin(a), 0.5, dist * math.cos(a)])
        elif cam == "pan":
            eye[0], target[0] = -1.0 + 2.0 * e, -0.4 + 0.8 * e
        if shot.get("lens"):
            lens = shot["lens"]
            eye = (1-e)*np.array(lens["start"])+e*np.array(lens["end"])
            target = (1-e)*np.array(lens["aim"])+e*np.array(lens["aimEnd"])
            fov = math.radians(lens["fov"])
            if np.linalg.norm((eye-target)[[0,2]]) < .01:
                eye[2] += .1
        view = look_at(eye, target)
        proj = perspective(fov, aspect, 0.1, 100.0)

        proj[0,2] = -2*jitter[0]/self.w
        proj[1,2] = 2*jitter[1]/self.h

        # Preserve the specialized shader passes for planets, spacecraft and image plates.
        objects = shot.get("objects", [])
        if (self.native and (objects or parts) and not shot.get("image")
                and all(KIND.get(o["shape"],0) in (0,5) for o in objects)):
            return self.native.frame(self.w,self.h,shot,parts,view,proj,eye,t,clock,fade,space,mask)

        self.msaa.use()
        ctx.viewport = (0, 0, self.w, self.h)
        ctx.clear(0, 0, 0, 1)
        ctx.disable(self.mgl.DEPTH_TEST)
        bp = self.bg_prog
        water = shot.get("water", [1., 1., 1.])
        put(bp, "u_water", tuple(water))
        self.mesh_prog = self.material_program(shot.get("materialLayers", []))
        put(self.mesh_prog, "u_water", tuple(water))
        put(bp, "u_sky", sky); put(bp, "u_horizon", horizon); put(bp, "u_space", space); put(bp, "u_time", clock); put(bp, "u_res", (self.w, self.h))
        img = self.images.get(shot.get("image", 0))
        bp["u_hasimg"].value = 1 if img else 0
        if img:
            tex, (iw, ih) = img
            tex.use(0)
            bp["u_img"].value = 0
            zoom = 1.0 / (1.0 + 0.08 * e)  # slow push-in
            sx, sy = (aspect / (iw / ih), 1.0) if aspect < iw / ih else (1.0, (iw / ih) / aspect)
            bp["u_cover"].value = (sx * zoom, sy * zoom, 0.0, 0.0)
        self.bg_vao.render(self.mgl.TRIANGLE_STRIP)

        ctx.enable(self.mgl.DEPTH_TEST)
        mp = self.mesh_prog
        put(mp, "u_grade", {"warm": (1.18, .98, .78), "cool": (.77, .96, 1.22)}.get(shot.get("lighting"), (1., 1., 1.)))
        put(mp, "u_cam", tuple(eye))
        put(mp, "u_sky", sky); put(mp, "u_horizon", horizon); put(mp, "u_time", clock); put(mp, "u_space", space)
        for obj in shot.get("objects", []):
            shape = obj["shape"]
            vao = self._vao(shape, obj.get("profile"))
            pos = np.array(obj["position"], dtype=float) + np.array(obj.get("move", (0, 0, 0)), dtype=float) * e
            rot = np.array(obj.get("rotation", (0.4, 0, 0) if shape == "saturn" else (0, 0, 0)), dtype=float)
            rot = rot + np.array(obj.get("spin", (0, 0, 0)), dtype=float) * t
            self._draw(mp, proj, view, vao, pos, rot, obj["size"], obj["color"], obj.get("surface"), KIND.get(shape, 0))
        if shot.get("program"):
            for part in parts:
                buf = self.ctx.buffer(np.ascontiguousarray(part["mesh"], dtype="f4").tobytes())
                vao = self.ctx.vertex_array(mp, [(buf, "3f 3f 8x 1f", "in_pos", "in_nrm", "in_part")])
                try:
                    self._draw(mp, proj, view, vao, part["position"], part["rotation"], part["size"], part["color"], part["surface"], 5 if "rig" in part else 0, part)
                finally:
                    vao.release(); buf.release()

        ctx.copy_framebuffer(self.hdr, self.msaa)
        if mask is not None:
            # The geometry pass stores lens distance / 40 in alpha. Background alpha is 1.
            hdr = np.frombuffer(self.hdr.read(components=4, dtype="f4"), dtype="f4")
            mask[:] = hdr.reshape(self.h, self.w, 4)[::-1,:,3] < .999
        self.out.use()
        ctx.disable(self.mgl.DEPTH_TEST)
        self.hdr_tex.use(0)
        pp = self.post_prog
        put(pp, "u_pixel", float(shot.get("pixel") or 6) if shot.get("look") == "pixel" else 0.)
        put(pp, "u_focus", float(np.linalg.norm(eye - [0, 0, shot["focus"]])) if "focus" in shot else 0.)
        pp["u_tex"].value, pp["u_res"].value, pp["u_time"].value, pp["u_fade"].value = 0, (self.w, self.h), clock, fade
        self.post_vao.render(self.mgl.TRIANGLE_STRIP)
        raw = self.out.read(components=3)
        return np.frombuffer(raw, dtype=np.uint8).reshape(self.h, self.w, 3)[::-1]


# ── captions (Pillow) ─────────────────────────────────────────────────────────

FONTS = ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf", "NotoSans-Bold.ttf", "msyhbd.ttc", "NotoSansCJK-Bold.ttc", "Arial Bold.ttf"]


def caption_layer(text, width, height):
    """(rgba array covering the caption band, y offset) or None."""
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
    if not text.strip():
        return None
    size = max(18, int(height * 0.062))
    font = None
    for name in FONTS:
        try:
            font = ImageFont.truetype(name, size)
            break
        except OSError:
            continue
    font = font or ImageFont.load_default(size)
    probe = ImageDraw.Draw(Image.new("L", (8, 8)))
    words, lines, line = text.split(), [], ""
    for word in words:
        trial = (line + " " + word).strip()
        if probe.textlength(trial, font=font) <= width * 0.84 or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    lines.append(line)
    lh = int(size * 1.25)
    band = lh * len(lines) + size
    layer = Image.new("RGBA", (width, band), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (width, band), (0, 0, 0, 0))
    d, sd = ImageDraw.Draw(layer), ImageDraw.Draw(shadow)
    for i, ln in enumerate(lines):
        x = (width - probe.textlength(ln, font=font)) / 2
        y = size // 2 + i * lh
        sd.text((x + 2, y + 3), ln, font=font, fill=(0, 0, 0, 200))
        d.text((x, y), ln, font=font, fill=(255, 255, 255, 255))
    shadow = shadow.filter(ImageFilter.GaussianBlur(size * 0.12))
    out = Image.alpha_composite(shadow, layer)
    return np.asarray(out, dtype=np.float32) / 255.0, int(height * 0.8 - band / 2)


def overlay(frame, layer, strength):
    if layer is None or strength <= 0:
        return frame
    rgba, y = layer
    y = max(0, min(frame.shape[0] - rgba.shape[0], y))
    region = frame[y:y + rgba.shape[0]].astype(np.float32)
    a = rgba[..., 3:4] * strength
    frame[y:y + rgba.shape[0]] = (region * (1 - a) + rgba[..., :3] * 255.0 * a).astype(np.uint8)
    return frame


# ── soundtrack (numpy) ────────────────────────────────────────────────────────

SR = 44100


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def synth_audio(seconds, cut_times, seed):
    """Ambient instrumental: a slow chord pad, a sub bass, sparse bell notes, a whoosh at each cut. Returns int16 (n, 2)."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    chords = [(57, 60, 64, 67), (53, 57, 60, 64), (55, 59, 62, 66), (52, 55, 59, 62)]
    left, right = np.zeros(n), np.zeros(n)
    span = 4.0
    for k in range(int(math.ceil(seconds / span))):
        a, b = int(k * span * SR), min(n, int((k + 1) * span * SR + SR))  # overlap into the next chord
        tt = t[a:b] - k * span
        env = np.minimum(1, tt / 1.6) * np.minimum(1, (tt[-1] - tt) / 1.6 + 0.0) if len(tt) else tt
        for note in chords[k % len(chords)]:
            for detune, pan in ((-0.004, 0.35), (0.0, 0.5), (0.004, 0.65)):
                f = midi(note) * (1 + detune)
                voice = sum(np.sin(2 * math.pi * f * h * tt + rng.uniform(0, 6.28)) / h ** 1.6 for h in range(1, 7))
                voice *= 0.5 + 0.5 * np.sin(2 * math.pi * 0.11 * tt + rng.uniform(0, 6.28)) * 0.5 + 0.25
                left[a:b] += voice * env * (1 - pan) * 0.045
                right[a:b] += voice * env * pan * 0.045
        sub = np.sin(2 * math.pi * midi(chords[k % len(chords)][0] - 24) * tt) * env * 0.12
        left[a:b] += sub
        right[a:b] += sub
    scale_notes = [69, 72, 74, 76, 79, 81]
    at = 1.2
    while at < seconds - 1.0:
        f = midi(int(rng.choice(scale_notes)) + 12 * int(rng.integers(0, 2)))
        i, ln = int(at * SR), int(2.6 * SR)
        tt = np.arange(min(ln, n - i)) / SR
        bell = (np.sin(2 * math.pi * f * tt) + 0.35 * np.sin(2 * math.pi * f * 2.76 * tt)) * np.exp(-tt * 2.2) * 0.06
        pan = rng.uniform(0.2, 0.8)
        left[i:i + len(tt)] += bell * (1 - pan)
        right[i:i + len(tt)] += bell * pan
        at += rng.uniform(1.4, 3.2)
    for cut in cut_times:  # a soft filtered-noise whoosh on every cut
        i, ln = int(max(0, cut - 0.35) * SR), int(0.9 * SR)
        ln = min(ln, n - i)
        if ln <= 0:
            continue
        noise = rng.standard_normal(ln)
        spec = np.fft.rfft(noise)
        freq = np.fft.rfftfreq(ln, 1 / SR)
        spec *= np.exp(-((freq - 900) / 700) ** 2)
        whoosh = np.fft.irfft(spec, ln) * np.sin(np.linspace(0, math.pi, ln)) ** 2 * 0.5
        left[i:i + ln] += whoosh * 0.35
        right[i:i + ln] += whoosh * 0.35
    ir_len = int(1.4 * SR)  # reverb: convolve with decaying noise through the FFT
    ir = rng.standard_normal(ir_len) * np.exp(-np.arange(ir_len) / SR * 3.2)
    size = 1 << int(math.ceil(math.log2(n + ir_len)))
    ir_f = np.fft.rfft(ir, size)
    wet = [np.fft.irfft(np.fft.rfft(ch, size) * ir_f, size)[:n] for ch in (left, right)]
    stereo = np.stack([left + wet[0] * 0.012, right + wet[1] * 0.012], axis=1)
    stereo *= np.minimum(1, t / 1.0)[:, None] * np.minimum(1, (seconds - t) / 1.6)[:, None]
    peak = float(np.max(np.abs(stereo))) or 1.0
    return (stereo / peak * 0.7 * 32767).astype("<i2")


def write_wav(path, samples):
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(samples.tobytes())


# ── jobs ──────────────────────────────────────────────────────────────────────

def ffmpeg_exe():
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def size_for(job):
    height = int(job.get("height") or 720)
    width = int(round(height * 16 / 9))
    dims = (width - width % 2, height - height % 2)
    return dims[::-1] if job["portrait"] else dims


def timeline(job):
    seconds, shots = float(job["seconds"]), job["shots"]
    each = seconds / len(shots)
    return each, [i * each for i in range(1, len(shots))]


def plan_timeline(job, out):
    """Shot durations (a shot lasts as long as its narration needs) and the narration clips (mono float32 at 44.1 kHz)."""
    shots = job["shots"]
    base = float(job["seconds"]) / len(shots)
    durs, clips = [base] * len(shots), [None] * len(shots)
    if job.get("voice"):
        for i, shot in enumerate(shots):
            text = (shot.get("narration") or "").strip()
            if not text:
                continue
            path = f"{out}.voice{i}.wav"
            try:
                voiceover.speak(text, job["voice"], job.get("voiceDir") or ".", path)
                clips[i] = voiceover.read_mono(path)
            finally:
                if os.path.exists(path):
                    os.remove(path)
            durs[i] = max(base, len(clips[i]) / SR + 0.9)
            print(json.dumps({"progress": 0, "stage": f"voice {i + 1}/{len(shots)}"}), flush=True)
    return durs, clips


def sound_cues(section, cues):
    """Local pitch contours, harmonics and alternating stereo reflections."""
    for cue in cues:
        start = int(cue["at"] * len(section))
        n = min(len(section)-start, int(cue["duration"]*SR))
        if n < 2:
            continue
        t = np.arange(n) / SR
        pitch = cue["pitch"]
        hz = np.interp(t, np.linspace(0, t[-1], len(pitch)), pitch)
        phase = np.cumsum(hz * (1 + .012*np.sin(42*t))) * (2*np.pi/SR)
        wave = np.sin(phase) + .32*np.sin(2*phase) + .12*np.sin(3*phase)
        wave *= np.sin(np.linspace(0, np.pi, n)) ** .65 * cue["gain"]
        for k in range(5 if cue["echo"] else 1):
            for channel in (0, 1):
                delay = k * .185 + (.037 if k and channel == k%2 else 0)
                a = start + int(delay*SR)
                count = min(n, len(section)-a)
                if count > 0:
                    section[a:a+count, channel] += wave[:count] * .52**k


def mix_audio(job, durs, clips):
    """Music bed (ducked under the voice) plus the narration, int16 stereo; None when there is neither."""
    total = sum(durs)
    starts = [sum(durs[:i]) for i in range(len(durs))]
    music = synth_audio(total, starts[1:], int(job.get("seed") or 7)).astype("f4") / 32767.0 if job.get("music") else None
    rng = np.random.default_rng(int(job.get("seed") or 7))
    for shot, start, length in zip(job["shots"], starts, durs):
        effect = shot.get("effect")
        if not effect and not shot.get("cues"):
            continue
        if music is None:
            music = np.zeros((int(total * SR), 2), dtype="f4")
        section = music[int(start * SR):int((start + length) * SR)]
        sound_cues(section, shot.get("cues", []))
        if not effect:
            continue
        t = np.arange(len(section)) / SR
        noise = rng.normal(size=len(t))
        span = {"surf": 20, "wind": 110, "engine": 45}[effect]
        wave = np.convolve(noise, np.ones(span) / math.sqrt(span), mode="same")
        if effect == "surf" and shot.get("environment") == "underwater":
            # Distant surf loses high frequencies below the surface. Leave calls clear.
            wave = .58 * np.convolve(wave, np.hanning(81) / 40, mode="same")
        if effect == "engine":
            wave += np.sin(2 * np.pi * (46 * t + 2 * t * t))
        swell = .65 + .35 * np.sin(t * (1.7 if effect == "surf" else .7))
        section += (.044 * swell * wave * np.minimum(1., np.minimum(t, length-t)*4))[:, None]
    if not any(c is not None for c in clips):
        if music is None:
            return None
        music /= max(1., float(np.max(np.abs(music))) / .98)
        return (music * 32767).astype("<i2")
    n = int(total * SR)
    voice, duck = np.zeros(n, dtype="f4"), np.zeros(n, dtype="f4")
    for start, clip in zip(starts, clips):
        if clip is None:
            continue
        peak = float(np.max(np.abs(clip))) or 1.0
        a = int((start + 0.35) * SR)
        b = min(n, a + len(clip))
        voice[a:b] += clip[:b - a] / peak * 0.9
        duck[max(0, a - SR // 4):min(n, b + SR // 2)] = 1.0
    kernel = np.hanning(int(0.25 * SR)); kernel /= kernel.sum()
    duck = np.convolve(duck, kernel, mode="same")
    mixed = np.stack([voice, voice], axis=1)
    if music is not None:
        mixed += music[:n] * (1 - 0.7 * duck)[:, None] * 0.9
    peak = float(np.max(np.abs(mixed))) or 1.0
    return (mixed / max(1.0, peak / 0.98) * 32767).astype("<i2")


REVIEW_TIMES = (.04, .2, .4, .6, .8, .96)


def review_frames(job):
    """Six instants per shot for composition and continuity review."""
    from PIL import Image
    w, h = (270, 480) if job["portrait"] else (480, 270)
    scene = Scene(w, h, job.get("images", []))
    each, _ = timeline(job)
    sheet = Image.new("RGB", (w * 3, h * 2 * len(job["shots"])))
    issues = []
    for i, shot in enumerate(job["shots"]):
        samples, coverage = [], []
        mask = np.empty((h,w), dtype=np.uint8)
        for j, t in enumerate(REVIEW_TIMES):
            frame = np.array(scene.frame(shot, t, (i+t)*each, 1., job["seconds"], mask))
            coverage.append(float(mask.mean()))
            samples.append(frame[::4, ::4].astype("f4"))
            overlay(frame, caption_layer(shot.get("caption", ""), w, h), 1.)
            sheet.paste(Image.fromarray(frame), ((j%3)*w, (2*i+j//3)*h))
        if (shot.get("objects") or shot.get("program")) and not shot.get("image"):
            if max(coverage) < .002:
                issues.append(f"Shot {i+1} geometry is nearly invisible. Enlarge it or move the camera closer.")
            elif max(coverage) > .04 and min(coverage[1:-1]) < .001:
                issues.append(f"Shot {i+1} loses its subject mid-shot. Check camera tracking and movement.")
        if min(np.std(a.mean(axis=2)) for a in samples) < 3 and not shot.get("caption"):
            issues.append(f"Shot {i+1} appears blank or has very low contrast")
        if shot["camera"] != "still" and max(np.mean(np.abs(a-samples[0])) for a in samples[1:]) < 1.3:
            issues.append(f"Shot {i+1} has little visible movement")
    sheet.save(os.path.join(os.path.dirname(job["out"]), "review.jpg"), quality=90)
    print(json.dumps({"issues": issues}))


def render_preview(job):
    width, height = 640, 360
    if job["portrait"]:
        width, height = 360, 640
    from PIL import Image
    scene = Scene(width, height, job.get("images", []))
    each, _ = timeline(job)
    os.makedirs(job["outDir"], exist_ok=True)
    files, shots, times, tiles = [], [], [], []
    for i, shot in enumerate(job["shots"]):
        layer = caption_layer(shot.get("caption", ""), width, height)
        # The same instants as review_frames, so the person can check the whole shot, not one moment.
        for j, t in enumerate(REVIEW_TIMES):
            frame = np.array(scene.frame(shot, t, (i + t) * each, 1.0, job["seconds"]))
            overlay(frame, layer, 1.0)
            path = os.path.join(job["outDir"], f"shot-{i + 1}-{j + 1}.png")
            image = Image.fromarray(frame)
            image.save(path)
            files.append(path)
            shots.append(i + 1)
            times.append(t)
            if j == 0:
                tiles.append(image)
    sheet = Image.new("RGB", (sum(tile.width for tile in tiles), height))
    x = 0
    for tile in tiles:
        sheet.paste(tile, (x, 0))
        x += tile.width
    sheet_path = os.path.join(job["outDir"], "sheet.png")
    sheet.save(sheet_path)
    print(json.dumps({"files": files, "shots": shots, "at": times, "sheet": sheet_path}), flush=True)


def render_video(job):
    width, height = size_for(job)
    fps = int(job.get("fps") or 30)
    exe = ffmpeg_exe()
    if not exe:
        raise SystemExit("FFmpeg not found. Install ffmpeg or `pip install imageio-ffmpeg`.")
    out = job["out"]
    durs, clips = plan_timeline(job, out)
    seconds = sum(durs)
    starts = [sum(durs[:i]) for i in range(len(durs))]
    total = int(round(seconds * fps))
    wav = None
    audio = mix_audio(job, durs, clips)
    if audio is not None:
        wav = out + ".wav"
        write_wav(wav, audio)
    footage = job.get("clips")
    scene = None if footage else Scene(width, height, job.get("images", []))
    decoder, current = None, None
    layers = [caption_layer(s.get("caption", ""), width, height) for s in job["shots"]]
    cmd = [exe, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}", "-r", str(fps), "-i", "-"]
    if wav:
        cmd += ["-i", wav]
    cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", str(job.get("crf") or 21), "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
    # Reserve room for AAC and container overhead within the portal output limit.
    rate = int(182000 / seconds)
    cmd += ["-maxrate", f"{rate}k", "-bufsize", f"{rate}k"]
    if wav:
        cmd += ["-c:a", "aac", "-b:a", "160k", "-shortest"]
    cmd += [out]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for f in range(total):
            clock = f / fps
            i = max(k for k in range(len(starts)) if starts[k] <= clock + 1e-9)
            each = durs[i]
            local = clock - starts[i]
            t = min(1.0, local / each)
            edge = 0.3
            fade = min(smooth(local / edge), smooth((each - local) / edge))
            if footage:
                if current != i:
                    if decoder:
                        decoder.kill()
                        decoder.wait()
                        decoder.stdout.close()
                    current = i
                    vf = (f"setpts={each / (81/16):.8f}*PTS,scale={width}:{height}:force_original_aspect_ratio=increase,"
                          f"crop={width}:{height},fps={fps},tpad=stop_mode=clone:stop_duration=1")
                    decoder = subprocess.Popen([exe, "-loglevel", "error", "-protocol_whitelist", "file,pipe",
                                                "-f", "mov", "-i", footage[i], "-an", "-vf", vf,
                                                "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
                raw = decoder.stdout.read(width * height * 3)
                if len(raw) != width * height * 3:
                    raise ValueError("Incomplete footage for shot " + str(i+1))
                frame = np.frombuffer(raw, dtype=np.uint8).reshape(height,width,3).copy()
                if fade < 1:
                    frame[:] = frame * fade
            else:
                shot = job["shots"][i]
                if shot.get("smoothMotion", height >= 720 and not shot.get("canvas")):
                    # Sample a triangle within each pixel and a half-frame shutter.
                    acc = np.zeros((height,width,3), dtype=np.uint16)
                    for offset, dx, dy in ((-.25,-.33,.19), (0.,0.,-.38), (.25,.33,.19)):
                        at = min(each, max(0., local + offset/fps))
                        acc += scene.frame(shot, at/each, starts[i]+at, fade, seconds, jitter=(dx,dy))
                    frame = ((acc+1)//3).astype(np.uint8)
                else:
                    frame = np.array(scene.frame(shot,t,clock,fade,seconds))
            overlay(frame, layers[i], min(smooth(local / 0.5), smooth((each - local) / 0.5)))
            proc.stdin.write(frame.tobytes())
            if f % 5 == 0:
                print(json.dumps({"progress": round(f / total, 3)}), flush=True)
        proc.stdin.close()
        err = proc.stderr.read().decode("utf8", "replace")
        if proc.wait() != 0:
            raise SystemExit("FFmpeg failed: " + err[-400:])
    finally:
        if decoder:
            decoder.kill()
            decoder.wait()
            decoder.stdout.close()
        if proc.poll() is None:
            proc.kill()
        if wav and os.path.exists(wav):
            os.remove(wav)
    print(json.dumps({"progress": 1, "out": out, "bytes": os.path.getsize(out), "width": width, "height": height, "fps": fps}), flush=True)


def validate(job):
    """Check every shot's program and run it at review instants and boundaries, so the director can fix mistakes before any rendering."""
    for n, shot in enumerate(job["shots"], 1):
        source = shot.get("program")
        if not source and shot.get("canvas"):
            try:
                import canvas2d
                run2d = scene_program.load_canvas(shot["canvas"])
                for t in (0., *REVIEW_TIMES, .5, 1.):
                    run2d(canvas2d.Canvas(320, 180, shot.get("look") == "pixel"), t)
            except scene_program.ProgramError as error:
                print(json.dumps({"ok": False, "error": f"Shot {n}: {error}"}), flush=True)
                return
            except Exception as error:
                print(json.dumps({"ok": False, "error": f"Shot {n}: {type(error).__name__}: {str(error)[:200]}"}), flush=True)
                return
        if not source:
            continue
        try:
            run = scene_program.load(source, sys.modules[__name__])
            for t in (0., *REVIEW_TIMES, .5, 1.):
                for part in run(t):
                    if not np.all(np.isfinite(part["mesh"][:, 0:6])):
                        raise scene_program.ProgramError("The mesh has NaN or infinite values (check divisions and sqrt).")
        except scene_program.ProgramError as error:
            print(json.dumps({"ok": False, "error": f"Shot {n}: {error}"}), flush=True)
            return
        except Exception as error:
            print(json.dumps({"ok": False, "error": f"Shot {n}: {type(error).__name__}: {str(error)[:200]}"}), flush=True)
            return
    print(json.dumps({"ok": True}), flush=True)


def check():
    result = {"python": sys.version.split()[0], "ok": False}
    for name in ("numpy", "PIL", "moderngl"):
        try:
            module = __import__(name)
            result[name] = getattr(module, "__version__", "ok")
        except Exception as error:
            result[name] = None
            result.setdefault("missing", []).append(name if name != "PIL" else "pillow")
            result["error"] = f"{name}: {error}"
    exe = ffmpeg_exe()
    result["ffmpeg"] = exe
    if not exe:
        result.setdefault("missing", []).append("ffmpeg")
    if not result.get("missing"):
        try:
            import moderngl
            ctx = make_context()
            result["gpu"] = ctx.info.get("GL_RENDERER")
            result["ok"] = True
            ctx.release()
        except Exception as error:
            result["error"] = f"OpenGL context: {error}"
        try:
            import freeform
            problem = freeform.check_sandbox()
        except Exception as error:
            problem = f"{type(error).__name__}: {error}"
        result["freeform"] = problem is None
        if problem:
            result["freeformError"] = problem
        else:
            # cinetic/lettering.py uses itertools.pairwise (Python 3.10).
            problem = (freeform.check_sandbox("cv2, skia, uharfbuzz") if sys.version_info >= (3, 10)
                       else "Cinetic films need Python 3.10 or newer")
            result["cinetic"] = problem is None
            if problem:
                result["cineticError"] = problem
    print(json.dumps(result), flush=True)


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ("check", "preview", "render", "validate", "review"):
        raise SystemExit(__doc__)
    if sys.argv[1] == "check":
        return check()
    with open(sys.argv[2], encoding="utf8") as handle:
        job = json.load(handle)
    if job.get("shots") and job["shots"][0].get("script"):
        import freeform
        return freeform.run(sys.argv[1], job, sys.argv[2])
    {"review": review_frames, "preview": render_preview, "render": render_video, "validate": validate}[sys.argv[1]](job)


if __name__ == "__main__":
    main()
