#!/usr/bin/env python3
"""
Motion 3D Studio - Blender bridge.

Run this on the computer that has Blender installed:

    python motion3d_bridge.py

Then open Motion 3D Studio (https://ayubalaundry.github.io/studio/) in Chrome or Edge
on the SAME computer. The status bar shows "Blender: connected" and these work:
  File > Open .blend      (Blender opens it and sends it back as GLB)
  File > Save as .blend   (Blender builds a real .blend from your scene)
  File > Import FBX       (Blender converts it)
  Script tab, Python      (your bpy script runs inside Blender; the result comes back)

Only the Motion 3D site and pages on this computer may use the bridge, and it only
listens on 127.0.0.1, so other devices on your network cannot reach it.
Set BLENDER=/path/to/blender if Blender is not found automatically.
"""
import json, os, shutil, subprocess, sys, tempfile, glob
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

PORT = int(os.environ.get("MOTION3D_PORT", "8787"))
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.join(HERE, "blender_scripts")
ALLOWED = ("https://ayubalaundry.github.io", "http://localhost", "http://127.0.0.1")
MAX_BYTES = 800 * 1024 * 1024
IN_TYPES = {".blend", ".glb", ".gltf", ".fbx", ".obj", ".stl"}


def find_blender():
    env = os.environ.get("BLENDER")
    if env and os.path.exists(env):
        return env
    found = shutil.which("blender")
    if found:
        return found
    candidates = []
    if sys.platform == "win32":
        candidates += glob.glob(r"C:\Program Files\Blender Foundation\Blender*\blender.exe")
    elif sys.platform == "darwin":
        candidates += ["/Applications/Blender.app/Contents/MacOS/Blender"]
    else:
        candidates += glob.glob("/snap/bin/blender") + glob.glob("/opt/blender*/blender")
    candidates = [c for c in candidates if os.path.exists(c)]
    return sorted(candidates)[-1] if candidates else None


BLENDER = find_blender()


def blender_version():
    if not BLENDER:
        return None
    try:
        out = subprocess.run([BLENDER, "--version"], capture_output=True, text=True, timeout=60).stdout
        return out.splitlines()[0].strip() if out else "Blender"
    except Exception:
        return "Blender"


VERSION = blender_version()


def run_blender(script, args, timeout=900):
    cmd = [BLENDER, "-b", "--factory-startup", "--python-exit-code", "1", "--python", os.path.join(SCRIPTS, script), "--"] + args
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        tail = (p.stderr or p.stdout or "")[-1500:]
        raise RuntimeError("Blender reported an error:\n" + tail)


class Handler(BaseHTTPRequestHandler):
    def origin_ok(self):
        o = self.headers.get("Origin", "")
        return (not o) or any(o == a or o.startswith(a + ":") for a in ALLOWED)

    def cors(self):
        o = self.headers.get("Origin", "")
        if o and self.origin_ok():
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def reply(self, code, body, ctype="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        if urlparse(self.path).path == "/health":
            return self.reply(200, {"ok": bool(BLENDER), "blender": BLENDER, "version": VERSION})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if not self.origin_ok():
            return self.reply(403, "This page is not allowed to use the Motion 3D bridge.", "text/plain")
        if not BLENDER:
            return self.reply(500, "Blender was not found. Install Blender or set BLENDER=/path/to/blender.", "text/plain")
        size = int(self.headers.get("Content-Length", "0"))
        if size <= 0 or size > MAX_BYTES:
            return self.reply(400, "Empty or too large upload.", "text/plain")
        data = self.rfile.read(size)
        url = urlparse(self.path)
        q = parse_qs(url.query)
        with tempfile.TemporaryDirectory(prefix="motion3d_") as tmp:
            try:
                if url.path == "/convert":
                    name = os.path.basename(q.get("name", ["input.glb"])[0])
                    ext = os.path.splitext(name)[1].lower()
                    to = q.get("to", ["glb"])[0]
                    if ext not in IN_TYPES or to not in ("glb", "blend", "fbx"):
                        return self.reply(400, "Unsupported file type.", "text/plain")
                    src = os.path.join(tmp, "in" + ext)
                    dst = os.path.join(tmp, "out." + to)
                    with open(src, "wb") as f:
                        f.write(data)
                    run_blender("convert.py", [src, dst])
                elif url.path == "/run":
                    code = os.path.join(tmp, "user_script.py")
                    with open(code, "wb") as f:
                        f.write(data)
                    dst = os.path.join(tmp, "out.glb")
                    run_blender("run_script.py", [code, dst])
                else:
                    return self.reply(404, "not found", "text/plain")
                with open(dst, "rb") as f:
                    out = f.read()
                return self.reply(200, out, "application/octet-stream")
            except subprocess.TimeoutExpired:
                return self.reply(504, "Blender took too long.", "text/plain")
            except Exception as e:
                return self.reply(500, str(e), "text/plain")

    def log_message(self, fmt, *args):
        sys.stdout.write("[motion3d] " + (fmt % args) + "\n")


if __name__ == "__main__":
    print("Motion 3D Blender bridge")
    print("  Blender:", BLENDER or "NOT FOUND (set BLENDER=/path/to/blender)", VERSION or "")
    print("  Listening on http://127.0.0.1:%d  (Ctrl+C to stop)" % PORT)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
