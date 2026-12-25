"""Free-form mode: the director model writes a whole Python render script instead of filling in a fixed toolbox.

The script defines
    frame(t, w, h) -> uint8 array (h, w, 3)   t = seconds from 0 to the video length
    setup(w, h)                               optional, runs once (create a ModernGL context here with gl_context())
    audio(seconds, rate) -> float array       optional, mono or stereo samples in -1..1
and may import numpy, math, random, PIL, moderngl, colorsys, itertools, functools, collections, dataclasses, struct, heapq, bisect.

It runs in its own subprocess (this file in `host` mode) inside the job's temporary folder, which the portal deletes when the job
ends, so nothing it writes outlives the render. The limits below stop mistakes and casual misuse; they are NOT a security boundary
against a determined script. On a shared server run the renderer in a container.

Cinetic films (shots[0].cinetic) are free-form scripts at 60 fps that also get the `cinetic` toolkit (cinetic/kit.py), may name
voice-over lines in a literal `narration` list, are timed at full size before they are accepted, and are reviewed for pace.
"""
import ast
import builtins
import json
import os
import site
import subprocess
import sys
import time
import traceback

ALLOWED = {"numpy", "math", "random", "PIL", "moderngl", "colorsys", "itertools", "functools", "collections", "dataclasses",
           "struct", "heapq", "bisect", "typing", "enum", "fractions", "operator", "cmath", "statistics"}
BLOCKED_NAMES = {"eval", "exec", "compile", "globals", "locals", "vars", "getattr", "setattr", "delattr", "open", "input",
                 "breakpoint", "memoryview", "__import__", "help", "exit", "quit"}
# Stopgap: numpy.ctypeslib.ctypes reached C functions (system included). Not a boundary: the portal runs free-form only when an
# admin turns it on (Settings › Tools › Video renderer), and then for admins only.
BLOCKED_ATTRS = {"ctypes", "ctypeslib"}
MAX_SOURCE = 60000
FPS = 30
CINETIC_FPS = 60


def is_cinetic(job):
    return bool(job["shots"][0].get("cinetic"))


def narration(source):
    """The script's `narration = [(seconds, "words"), ...]`, read without running it. Raises ValueError on anything else."""
    for node in ast.parse(source).body:
        if isinstance(node, ast.Assign) and any(isinstance(n, ast.Name) and n.id == "narration" for n in node.targets):
            try:
                lines = [(float(at), str(words).strip()) for at, words in ast.literal_eval(node.value)]
            except (ValueError, TypeError, SyntaxError):
                raise ValueError('Write narration as a plain list: narration = [(0.5, "First line."), (4.0, "Second line.")].')
            return sorted((at, words) for at, words in lines if words)
    return []


def check_narration(source, seconds):
    """None, or why the voice-over cannot fit the film."""
    try:
        lines = narration(source)
    except ValueError as problem:
        return str(problem)
    if not lines:
        return 'A voice-over was requested. Define narration = [(start_seconds, "words"), ...] at the top level of the script.'
    if len(lines) > 24 or sum(len(words) for _, words in lines) > 6000:
        return "Use at most 24 narration lines and 6000 characters."
    for i, (at, words) in enumerate(lines):
        # Chinese and Japanese have no spaces to count: about 4.5 characters a second.
        wide = sum(ord(c) > 0x2E80 for c in words)
        spoken = wide / 4.5 + len("".join(c for c in words if ord(c) <= 0x2E80).split()) / 2.7
        until = lines[i + 1][0] if i + 1 < len(lines) else seconds
        if at < 0 or at + spoken > until + 0.3:
            return f"Narration line {i + 1} needs about {spoken:.1f} s from {at:g} s, but only {max(0, until - at):.1f} s are free. Shorten it or move it."
    return None


def check_source(source, extra=frozenset()):
    """Return an error the model can act on, or None."""
    if not isinstance(source, str) or not source.strip():
        return "The script is empty."
    if len(source) > MAX_SOURCE:
        return f"The script is longer than {MAX_SOURCE} characters."
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        return f"Syntax error on line {e.lineno}: {e.msg}"
    allowed = ALLOWED | extra
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                if a.name.split(".")[0] not in allowed or set(a.name.split(".")) & BLOCKED_ATTRS:
                    return f"import {a.name} is not allowed (line {node.lineno}). Allowed: {', '.join(sorted(allowed))}."
        elif isinstance(node, ast.ImportFrom):
            if node.level or (node.module or "").split(".")[0] not in allowed:
                return f"from {node.module} import ... is not allowed (line {node.lineno}). Allowed: {', '.join(sorted(allowed))}."
            if any(a.name in BLOCKED_ATTRS for a in node.names) or set((node.module or "").split(".")) & BLOCKED_ATTRS:
                return f"from {node.module} import ... is not allowed (line {node.lineno})."
        elif isinstance(node, ast.Attribute) and (node.attr.startswith("__") or node.attr in BLOCKED_ATTRS):
            return f"Attribute '{node.attr}' is not allowed (line {node.lineno})."
        elif isinstance(node, ast.Name) and node.id in BLOCKED_NAMES | BLOCKED_ATTRS:
            return f"'{node.id}' is not allowed (line {node.lineno})."
    names = {n.name for n in tree.body if isinstance(n, ast.FunctionDef)}
    if "frame" not in names:
        return "Define `def frame(t, w, h):` that returns a uint8 array of shape (h, w, 3)."
    return None


# ── parent: run the host in a locked-down subprocess and relay its JSON lines ──────────────────────────────────────

LIMITS = {"validate": 90, "review": 180, "preview": 120, "render": 20 * 60}


def limit_for(mode, job):
    # Keep in step with renderTimeoutMs in video-render.ts: a 60 s film at 60 fps needs more than 20 minutes.
    return max(LIMITS["render"], 40 * float(job.get("seconds") or 0)) if mode == "render" and is_cinetic(job) else LIMITS[mode]


def sandbox_env(work):
    """The locked-down environment a free-form script runs in: no secrets, HOME and temp inside the job folder."""
    env = {k: v for k, v in os.environ.items() if k.upper() in ("PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "LD_LIBRARY_PATH",
                                                                  "DISPLAY", "LIBGL_ALWAYS_SOFTWARE", "MESA_GL_VERSION_OVERRIDE", "EGL_PLATFORM")}
    env.update({"TEMP": work, "TMP": work, "TMPDIR": work, "HOME": work, "USERPROFILE": work, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONNOUSERSITE": "0"})
    # HOME moves to the work folder, so numpy/PIL installed with `pip install --user` would vanish: keep the parent's user packages.
    if site.ENABLE_USER_SITE and os.path.isdir(site.getusersitepackages()):
        env["PYTHONPATH"] = site.getusersitepackages()
    return env


def check_sandbox(modules="numpy, PIL"):
    """None when these modules load inside the sandbox, else the reason."""
    import tempfile
    with tempfile.TemporaryDirectory() as work:
        r = subprocess.run([sys.executable, "-c", "import " + modules], env=sandbox_env(work), cwd=work,
                           capture_output=True, text=True, timeout=60)
    return None if r.returncode == 0 else (r.stderr.strip().splitlines() or ["failed"])[-1][:300]


def run(mode, job, job_file):
    """Called by render.py for jobs whose first shot has a `script`."""
    source = job["shots"][0].get("script")
    cinetic = is_cinetic(job)
    problem = check_source(source, frozenset({"cinetic"}) if cinetic else frozenset())
    if not problem and cinetic and job.get("voice"):
        problem = check_narration(source, float(job["seconds"]))
    if problem:
        if mode == "validate":
            print(json.dumps({"ok": False, "error": problem}), flush=True)
            return
        raise SystemExit(problem)
    work = os.path.join(os.path.dirname(os.path.abspath(job_file)), "free")
    os.makedirs(work, exist_ok=True)
    if mode == "render" and cinetic and job.get("voice"):
        job_file = _speak(job, source, work)
    env = sandbox_env(work)
    limit = limit_for(mode, job)
    proc = subprocess.Popen([sys.executable, os.path.abspath(__file__), "host", mode, os.path.abspath(job_file), work],
                            env=env, cwd=work, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    deadline = time.time() + limit
    import threading
    err = []
    reader = threading.Thread(target=lambda: err.append(proc.stderr.read()), daemon=True)
    reader.start()
    timer = threading.Timer(limit, proc.kill)
    timer.start()
    try:
        for line in proc.stdout:
            sys.stdout.write(line)
            sys.stdout.flush()
        code = proc.wait()
        reader.join(10)  # or the script's error line may not be in err yet
    finally:
        timer.cancel()
        if proc.poll() is None:
            proc.kill()
    if time.time() >= deadline:
        stopped = f"The script took longer than {limit:g} seconds and was stopped."
        if mode == "validate" and cinetic:  # a film too slow to check goes back to the model like any other mistake
            print(json.dumps({"ok": False, "error": stopped}), flush=True)
            return
        raise SystemExit(stopped)
    if code != 0:
        tail = "".join(err).strip().splitlines()
        raise SystemExit(tail[-1] if tail else f"The script failed (exit code {code}).")


def _speak(job, source, work):
    """Record the voice-over here, outside the sandbox (it needs the voice folder). Returns a job file that lists the clips."""
    import voice
    clips = []
    lines = narration(source)
    for i, (at, words) in enumerate(lines):
        path = os.path.join(work, f"voice{i}.wav")
        voice.speak(words, job["voice"], job.get("voiceDir") or ".", path)
        clips.append([at, path])
        print(json.dumps({"progress": 0, "stage": f"voice {i + 1}/{len(lines)}"}), flush=True)
    spoken = os.path.join(work, "job.json")
    with open(spoken, "w", encoding="utf8") as handle:
        json.dump({**job, "voiceClips": clips}, handle)
    return spoken


# ── host: the sandboxed process that executes the script ────────────────────────────────────────────────────────────

def _harden(work, allowed=ALLOWED):
    real_import = builtins.__import__
    real_open = builtins.open

    def caller_is_script():
        f = sys._getframe(2)
        return f.f_globals.get("__name__") == "freeform_script"

    def guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
        if (globals or {}).get("__name__") == "freeform_script" and name.split(".")[0] not in allowed:
            raise ImportError(f"import {name} is not allowed")
        return real_import(name, globals, locals, fromlist, level)

    def guarded_open(file, mode="r", *a, **k):
        if caller_is_script():
            raise PermissionError("The script may not open files.")
        return real_open(file, mode, *a, **k)

    builtins.__import__ = guarded_import
    builtins.open = guarded_open
    def refuse(*a, **k):
        raise PermissionError("The script may not read or write files.")
    try:
        import numpy as np
        for n in ("load", "save", "savez", "savez_compressed", "savetxt", "loadtxt", "genfromtxt", "fromfile", "memmap"):
            if hasattr(np, n):
                setattr(np, n, refuse)
        from PIL import Image
        real_img_open, real_save = Image.open, Image.Image.save
        def img_open(fp, *a, **k):
            if sys._getframe(1).f_globals.get("__name__") == "freeform_script" and isinstance(fp, (str, bytes, os.PathLike)):
                raise PermissionError("The script may not open image files.")
            return real_img_open(fp, *a, **k)
        def img_save(self, fp, *a, **k):
            if sys._getframe(1).f_globals.get("__name__") == "freeform_script" and isinstance(fp, (str, bytes, os.PathLike)):
                raise PermissionError("The script may not save files.")
            return real_save(self, fp, *a, **k)
        Image.open, Image.Image.save = img_open, img_save
    except ImportError:
        pass
    if "cinetic" in allowed:
        # The canvas a film draws on leads to Skia's classes (type(snapshot).save), which open and write any file.
        import skia
        for cls, names in ((skia.Image, ("open", "save")), (skia.Data, ("MakeFromFileName",)), (skia.Stream, ("MakeFromFile",)),
                           (skia.FILEStream, ("__init__", "Make")), (skia.FILEWStream, ("__init__",)), (skia.Typeface, ("MakeFromFile",)),
                           (skia.FontMgr, ("makeFromFile", "New_Custom_Directory"))):
            for n in names:
                setattr(cls, n, refuse)
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (6 << 30, 6 << 30))
        resource.setrlimit(resource.RLIMIT_FSIZE, (200 << 20, 200 << 20))
    except Exception:
        pass  # Windows has no rlimit; the parent's time limit still applies


def _load(job, w, h):
    import numpy as np
    import render
    g = {"__name__": "freeform_script", "gl_context": render.make_context}
    if is_cinetic(job):
        import kit
        g["cinetic"] = sys.modules["cinetic"] = kit.build(w, h, kit.load_images(job.get("images") or []))
    exec(compile(job["shots"][0]["script"], "<freeform>", "exec"), g)
    if callable(g.get("setup")):
        g["setup"](w, h)

    def frame(t):
        out = g["frame"](float(t), w, h)
        a = np.asarray(out)
        if a.ndim == 3 and a.shape[2] == 4:
            a = a[:, :, :3]
        if a.shape != (h, w, 3):
            raise ValueError(f"frame() must return an array of shape ({h}, {w}, 3), got {a.shape}")
        if a.dtype != np.uint8:
            if a.dtype.kind == "f":
                raise ValueError("frame() must return uint8 values 0-255; convert with (np.clip(x, 0, 1) * 255).astype(np.uint8)")
            a = a.astype(np.uint8)
        return a
    return g, frame


def _explain(exc):
    """The failing line in the script, in words the model can act on."""
    for fs in reversed(traceback.extract_tb(exc.__traceback__)):
        if fs.filename == "<freeform>":
            return f"line {fs.lineno}: {type(exc).__name__}: {str(exc)[:240]}"
    return f"{type(exc).__name__}: {str(exc)[:240]}"


def _size(job, mode):
    if mode == "validate" and is_cinetic(job):
        return (1080, 1920) if job.get("portrait") else (1920, 1080)
    if mode in ("validate",):
        return (180, 320) if job.get("portrait") else (320, 180)
    if mode in ("review",):
        return (270, 480) if job.get("portrait") else (480, 270)
    if mode == "preview":
        return (360, 640) if job.get("portrait") else (640, 360)
    import render
    return render.size_for(job)


def host(mode, job_file, work):
    import numpy as np
    with open(job_file, encoding="utf8") as handle:
        job = json.load(handle)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    w, h = _size(job, mode)
    seconds = float(job.get("seconds") or 6)
    cinetic = is_cinetic(job)
    if cinetic:
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "cinetic"))
        import kit  # noqa: F401  (loads OpenCV and Skia before the import guard is on)
    _harden(work, ALLOWED | {"cinetic"} if cinetic else ALLOWED)
    try:
        g, frame = _load(job, w, h)
        if mode == "validate":
            if cinetic:
                _time_frames(frame, seconds, limit_for("render", job))
            t0 = time.time()
            for t in (0., seconds * .5, seconds):
                frame(t)
            if time.time() - t0 > 60:
                raise ValueError("Three small frames took over a minute: the script is too slow.")
            if callable(g.get("audio")):
                # The render calls audio() once for the whole video: run it here so its mistakes come back to the model now.
                import render
                a = np.asarray(g["audio"](seconds, render.SR), dtype="f4")
                if not (a.ndim == 1 or (a.ndim == 2 and a.shape[1] in (1, 2))):
                    raise ValueError(f"audio(seconds, rate) must return a 1-D array or shape (n, 2); it returned shape {a.shape}.")
                if not np.all(np.isfinite(a)):
                    raise ValueError("audio(seconds, rate) returned NaN or infinite samples.")
            print(json.dumps({"ok": True}), flush=True)
        elif mode == "preview":
            from PIL import Image
            os.makedirs(job["outDir"], exist_ok=True)
            # Six frames across the video, the same instants the review checks.
            times = (.04, .2, .4, .6, .8, .96)
            files = []
            for j, p in enumerate(times):
                path = os.path.join(job["outDir"], f"shot-1-{j + 1}.png")
                Image.fromarray(frame(seconds * p)).save(path)
                files.append(path)
            print(json.dumps({"files": files, "shots": [1] * len(files), "at": list(times), "sheet": files[0]}), flush=True)
        elif mode == "review":
            from PIL import Image
            sheet = Image.new("RGB", (w * 3, h * 2))
            samples = []
            for j, p in enumerate((.04, .2, .4, .6, .8, .96)):
                a = frame(seconds * p)
                samples.append(a[::4, ::4].astype("f4"))
                sheet.paste(Image.fromarray(a), ((j % 3) * w, (j // 3) * h))
            issues = []
            if min(float(np.std(s.mean(axis=2))) for s in samples) < 3:
                issues.append("Some frames are blank or have very low contrast.")
            # A still film is a pace note, which stops after two revisions; an issue would be sent back without end.
            if not cinetic and max(float(np.mean(np.abs(s - samples[0]))) for s in samples[1:]) < 1.3:
                issues.append("The video has little visible movement.")
            sheet.save(os.path.join(os.path.dirname(job["out"]), "review.jpg"), quality=90)
            print(json.dumps({"issues": issues, "pace": _pace(frame, seconds, w, h) if cinetic else []}), flush=True)
        else:
            _encode(job, g, frame, w, h, seconds)
    except SystemExit:
        raise
    except BaseException as exc:
        msg = _explain(exc)
        if mode == "validate":
            print(json.dumps({"ok": False, "error": msg}), flush=True)
        else:
            print(msg, file=sys.stderr)
            sys.exit(1)


def _time_frames(frame, seconds, limit):
    """Draw frames across the film at full size: finds mistakes in every scene, and a script too slow to finish."""
    count, start = 16, time.time()
    for i in range(count):
        frame(seconds * i / (count - 1))
        each = (time.time() - start) / (i + 1)
        if time.time() - start > 60 or (i == count - 1 and each * seconds * CINETIC_FPS > limit * 0.8):
            raise ValueError(f"The script is too slow: about {each:.2f} s a frame at 1080p, and this film allows "
                             f"{limit * 0.8 / (seconds * CINETIC_FPS):.2f} s. Build still artwork once and reuse it, and blur smaller areas.")


def _pace(frame, seconds, w, h):
    """Stretches of 3 s or more where almost nothing changes, as notes for the director. The closing hold does not count."""
    import cv2
    import numpy as np
    import tempo
    size = (192, round(192 * h / w)) if w > h else (round(192 * w / h), 192)
    began = time.time()
    for p in (.25, .5, .75):
        frame(float(seconds * p))
    # 10 samples a second, or fewer when a long film would outlast the review's time limit.
    step = max(0.1, seconds * (time.time() - began) / 3 / 90)
    times = np.arange(0, seconds - 1e-6, step)
    small = (cv2.resize(frame(float(t)), size, interpolation=cv2.INTER_AREA) for t in times)
    report = tempo.summarize(tempo.samples(small, times, seconds), seconds, tail=1.5)
    slow = [run for run in report["quiet_runs"] if run["end"] - run["start"] >= 3]
    return [f"Slow passage from {run['start']:.1f} s to {run['end']:.1f} s: almost nothing changes. Cut it shorter, start the next event "
            "under the read, or show a second consequence." for run in slow[:3]]


def _mix_voice(a, clips, rate):
    """Lay the spoken lines over the score, which dips while they play. A line that runs long pushes the next one back."""
    import numpy as np
    import voice
    spoken, duck, free = np.zeros(len(a), "f4"), np.zeros(len(a), "f4"), 0
    for at, path in clips:
        clip = voice.read_mono(path)
        start = max(int(at * rate), free)
        end = min(len(a), start + len(clip))
        if end <= start:
            continue
        spoken[start:end] += clip[:end - start] / (float(np.max(np.abs(clip))) or 1.0) * 0.85
        duck[max(0, start - rate // 5):end + rate // 4] = 1
        free = end + rate // 10
    kernel = np.hanning(rate // 5)
    duck = np.convolve(duck, kernel / kernel.sum(), mode="same")
    return a * (1 - 0.72 * duck)[:, None] + spoken[:, None]


def _encode(job, g, frame, w, h, seconds):
    import numpy as np
    import render
    exe = render.ffmpeg_exe()
    if not exe:
        raise SystemExit("FFmpeg not found. Install ffmpeg or `pip install imageio-ffmpeg`.")
    out = job["out"]
    fps = CINETIC_FPS if is_cinetic(job) else int(job.get("fps") or FPS)
    total = int(round(seconds * fps))
    wav = None
    clips = job.get("voiceClips") or []
    if callable(g.get("audio")) or clips:
        rate = render.SR
        a = np.asarray(g["audio"](seconds, rate) if callable(g.get("audio")) else np.zeros((1, 2)), dtype="f4")
        if a.ndim == 1 or a.shape[1] == 1:
            # The WAV is always stereo: one column written as is would play twice as fast for half the time.
            a = np.repeat(a.reshape(-1, 1), 2, axis=1)
        a = a[: int(seconds * rate)]
        # Short sound is padded with silence: with -shortest it would otherwise cut the video.
        a = np.pad(a, ((0, int(seconds * rate) - len(a)), (0, 0)))
        if clips:
            a = _mix_voice(a, clips, rate)
        a = np.clip(a, -1, 1)
        wav = out + ".wav"
        render.write_wav(wav, (a * 32767).astype("<i2"))
    cmd = [exe, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-"]
    if wav:
        cmd += ["-i", wav]
    cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", str(job.get("crf") or 21), "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
    rate_k = int(182000 / seconds)
    cmd += ["-maxrate", f"{rate_k}k", "-bufsize", f"{rate_k}k"]
    if wav:
        cmd += ["-c:a", "aac", "-b:a", "160k", "-shortest"]
    cmd += [out]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for f in range(total):
            proc.stdin.write(frame(f / fps).tobytes())
            if f % 5 == 0:
                print(json.dumps({"progress": round(f / total, 3)}), flush=True)
        proc.stdin.close()
        err = proc.stderr.read().decode("utf8", "replace")
        if proc.wait() != 0:
            raise SystemExit("FFmpeg failed: " + err[-400:])
    finally:
        if proc.poll() is None:
            proc.kill()
        if wav and os.path.exists(wav):
            os.remove(wav)
    print(json.dumps({"progress": 1, "out": out, "bytes": os.path.getsize(out), "width": w, "height": h, "fps": fps}), flush=True)


if __name__ == "__main__" and len(sys.argv) == 5 and sys.argv[1] == "host":
    host(sys.argv[2], sys.argv[3], sys.argv[4])
