#!/usr/bin/env python3
"""Checks a Godot game, makes it playable in a browser, and plays it step by step.

    python3 games.py setup
    python3 games.py check /workspace/game
    python3 games.py play /workspace/game
    python3 games.py do "click Start" "hold right 1.5" "press space" "look jump"
    python3 games.py stop
    python3 games.py export /workspace/game --out /workspace/results/game/play

`setup` loads Godot and its part for browsers. `check` opens every script and
scene and lets the game run for ten seconds without a window. `play` opens the
game in a browser and stops its clock: time passes only in steps of `do`, so a
slow computer plays as well as a fast one, and there is time to think in
between. `do` says what is going on afterwards and what went wrong. `export`
writes the finished game for the browser.

A node in the group "watch" is described after every `do`. If it has a method
`watch()` that returns a dictionary, such as {"score": 3}, those values are too.

Steps of `do`, with times in seconds of the game:
    wait 2              hold right+space 0.5    press enter       type Anna
    click Start         click 640 360           move 640 360      drag 100 300 600 300 0.5
    until score>=3 20   mash 30                 restart           state
    look NAME           one picture             film NAME 2       twelve pictures of 2 seconds
    keydown right       keyup right             held while other steps go on, such as film

Standard library only, Python 3.10 or newer. `film` needs ffmpeg. GODOT and CHROME in the
environment name other programs than the ones that are found, GODOT_WEB a folder with its parts for browsers.
"""

import argparse
import base64
import functools
import glob
import hashlib
import http.server
import io
import json
import os
import platform
import random
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from multiprocessing.connection import Client, Listener

VERSION = "4.8"
FROM = f"https://github.com/godotengine/godot/releases/download/{VERSION}-stable/"
EDITOR = f"Godot_v{VERSION}-stable_linux.x86_64"
EDITOR_SHA512 = "3b56f9fe8f0ea24c9af9ed820d6f7897664aef4aa0fba5fa8cfc2ed6022782bba1a7a1ca69b940e680b0e942b3e154c651db1609c9eb9c96f31f2fad8352193b"
# The whole archive has 1.35 GB for all kinds of devices. Only these are for a browser without threads, which needs no special server.
PARTS = f"Godot_v{VERSION}-stable_export_templates.tpz"
# The finished game keeps quiet about errors in scripts, so it is tested with the other one.
WEB = {
    "release": "db4f4b1b66353f7e33e0f190dc2e608e50970a1995e8ad9628e8d2852e57105a",
    "debug": "f258622429b6a5ad361297094655dd1169b5b5137e440c68b9f7536098358bf5",
}

HOME = os.path.join(os.path.expanduser("~"), ".cache", "games")
CHROMES = ("/opt/pw-browsers/chromium", "chromium", "google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
SHOTS = "/workspace/shots"
SECOND = 60
# GitHub refuses files of 100 MB, and a preview may have 100 MB in all.
MOST_FILE = 50_000_000
MOST_ALL = 95_000_000
# A frame has 16.7 ms. What the game itself needs of that should leave room for drawing.
HEAVY_MS = 8
IDLE = 30 * 60
# So long may one request to the browser take. 300 frames take less than a second.
HANGS = 60
NOT_COPIED = {".git", ".godot", "play", "ideas", "node_modules"}

WRONG = re.compile(r"^(SCRIPT ERROR|USER SCRIPT ERROR|USER ERROR|SHADER ERROR|ERROR|Parse Error)\b:?")
# Said by Godot itself when it runs without a window or is closed, and nothing that the game did.
PLACE = re.compile(r"\s*(at: |GDScript backtrace|\[\d+\] )")
NOISE = re.compile(r"resources still in use at exit|ObjectDB instances leaked|RID allocations of type|Pages in use exist at exit|Condition \"!EditorSettings|Cannot get class 'EditorSettings'|Plugin is not attached to debugger", re.I)


class Unusable(Exception):
    """It cannot be done, and the message says why."""


# ---------------------------------------------------------------------------
# Godot

class Far(io.RawIOBase):
    """A file on a server of which only the parts that are read are loaded."""

    def __init__(self, url):
        self.url, self.at = url, 0
        with self.part(0, 0) as f:
            self.size = int(f.headers["Content-Range"].split("/")[1])

    def part(self, first, last):
        return urllib.request.urlopen(urllib.request.Request(self.url, headers={"Range": f"bytes={first}-{last}"}), timeout=120)

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, offset, whence=0):
        self.at = {0: 0, 1: self.at, 2: self.size}[whence] + offset
        return self.at

    def readinto(self, into):
        if self.at >= self.size or not len(into):
            return 0
        with self.part(self.at, min(self.size, self.at + len(into)) - 1) as f:
            data = f.read()
        into[: len(data)] = data
        self.at += len(data)
        return len(data)


def keep(path, data, mode=0o644):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    half = f"{path}.{os.getpid()}"
    with open(half, "wb") as f:
        f.write(data)
    os.chmod(half, mode)
    os.replace(half, path)
    return path


def engine():
    if os.environ.get("GODOT"):
        return os.environ["GODOT"]
    here = os.path.join(HOME, EDITOR)
    if os.path.exists(here):
        return here
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        raise Unusable("this loads Godot only for Linux on x86_64. Name yours in GODOT")
    with urllib.request.urlopen(FROM + EDITOR + ".zip", timeout=280) as f:
        data = f.read()
    if hashlib.sha512(data).hexdigest() != EDITOR_SHA512:
        raise Unusable("what was loaded is not Godot as its makers published it")
    return keep(here, zipfile.ZipFile(io.BytesIO(data)).read(EDITOR), 0o755)


def web_part(kind):
    """Godot's part for browsers. `kind`: release or debug."""
    name = f"web_nothreads_{kind}.zip"
    if os.environ.get("GODOT_WEB"):
        return os.path.join(os.environ["GODOT_WEB"], name)
    here = os.path.join(HOME, name)
    if os.path.exists(here):
        return here
    with zipfile.ZipFile(io.BufferedReader(Far(FROM + PARTS), 1 << 20)) as z:
        data = z.read(f"templates/{name}")
    if hashlib.sha256(data).hexdigest() != WEB[kind]:
        raise Unusable("what was loaded is not Godot's part for browsers as its makers published it")
    return keep(here, data)


def godot(*words, seconds=240):
    """Runs Godot without a window and returns what it said."""
    try:
        done = subprocess.run([engine(), "--headless", *words], capture_output=True, text=True, errors="replace", timeout=seconds)
        code, said = done.returncode, done.stdout + "\n" + done.stderr
    except subprocess.TimeoutExpired as e:
        code, said = None, "".join(x.decode("utf-8", "replace") if isinstance(x, bytes) else x or "" for x in (e.stdout, e.stderr))
    return code, re.sub(r"\x1b\[[0-9;]*m", "", said)


def problems(said):
    """The errors in what Godot printed, each once, with the place it names. It ends with 0 in spite of them."""
    out = {}
    lines = said.splitlines()
    for i, line in enumerate(lines):
        line = line.strip()
        if not WRONG.match(line) or NOISE.search(line):
            continue
        place = next((x.strip() for x in lines[i + 1 : i + 5] if PLACE.match(x) and "res://" in x), "") if "res://" not in line else ""
        text = f"{line} {place}".strip()[:400]
        out[text] = out.get(text, 0) + 1
    return [f"{text}{f' ({n} times)' if n > 1 else ''}" for text, n in out.items()]


def project_in(folder):
    folder = os.path.abspath(folder)
    if not os.path.isfile(os.path.join(folder, "project.godot")):
        raise Unusable(f"there is no project.godot in {folder}")
    return folder


def name_of(project):
    return re.sub(r"[^\w-]+", "-", os.path.basename(project)) + "-" + hashlib.sha256(project.encode()).hexdigest()[:6]


PRESET = """[preset.0]

name="Web"
platform="Web"
runnable=true
export_filter="all_resources"
include_filter=""
exclude_filter="tests/*, play/*, ideas/*"
export_path=""

[preset.0.options]

custom_template/debug="{debug}"
custom_template/release="{release}"
variant/thread_support=false
variant/extensions_support=false
html/canvas_resize_policy=2
html/focus_canvas_on_start=true
vram_texture_compression/for_desktop=true
vram_texture_compression/for_mobile={mobile}
progressive_web_app/enabled=false
"""


def copy_of(project, kind):
    """A copy to work with, so that nothing of this gets into the game. What Godot imported stays from one time to the next."""
    to = os.path.join(HOME, kind, name_of(project))
    os.makedirs(to, exist_ok=True)
    for x in os.listdir(to):
        if x != ".godot":
            path = os.path.join(to, x)
            shutil.rmtree(path) if os.path.isdir(path) and not os.path.islink(path) else os.remove(path)
    shutil.copytree(project, to, dirs_exist_ok=True, ignore=lambda folder, names: NOT_COPIED & set(names) if folder == project else {".git"} & set(names))
    settings = os.path.join(to, "project.godot")
    with open(settings, encoding="utf-8") as f:
        text = f.read()
    with open(os.path.join(to, "export_presets.cfg"), "w", encoding="utf-8") as f:
        f.write(PRESET.format(debug=web_part("debug"), release=web_part("release"), mobile="true" if "import_etc2_astc=true" in text else "false"))
    if kind == "test":
        line = 'TestWatch="*res://test_watch.gd"\n'
        text = re.sub(r"(?m)^\[autoload\]\s*\n", lambda m: f"{m.group(0)}{line}", text, count=1) if "[autoload]" in text else f"{text}\n[autoload]\n\n{line}"
        with open(settings, "w", encoding="utf-8") as f:
            f.write(text)
        with open(os.path.join(to, "test_watch.gd"), "w", encoding="utf-8") as f:
            f.write(WATCH)
    return to


def write_web(project, out, kind):
    """The game for the browser, as files. Returns what Godot had to complain about."""
    os.makedirs(out, exist_ok=True)
    _, first = godot("--path", project, "--import")
    code, said = godot("--path", project, f"--export-{kind}", "Web", os.path.join(out, "index.html"))
    if code != 0 or not os.path.isfile(os.path.join(out, "index.pck")):
        raise Unusable("Godot could not make it:\n" + "\n".join(problems(first + "\n" + said) or said.strip().splitlines()[-8:]))
    return problems(first + "\n" + said)


# ---------------------------------------------------------------------------
# What is going on in the game. Only the copy for testing has this.

WATCH = '''extends Node

var _tell: JavaScriptObject
var _count := 0


func _enter_tree() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	seed(7)


func _ready() -> void:
	if "--every-file" in OS.get_cmdline_user_args():
		_open("res://")
		get_tree().quit()
	elif OS.has_feature("web"):
		_tell = JavaScriptBridge.create_callback(_asked)
		JavaScriptBridge.get_interface("window").gameTell = _tell


func _process(_delta: float) -> void:
	_count += 1


func _open(folder: String) -> void:
	for d in DirAccess.get_directories_at(folder):
		if not d.begins_with("."):
			_open(folder.path_join(d))
	for f in DirAccess.get_files_at(folder):
		if f.get_extension() in ["gd", "tscn", "scn", "tres", "res", "gdshader"]:
			var path := folder.path_join(f)
			var made := ResourceLoader.load(path)
			if made == null or (made is GDScript and not made.can_instantiate() and not made.is_abstract()):
				printerr("ERROR: this file cannot be used: " + path)
			elif made is PackedScene:
				var node: Node = made.instantiate()
				if node == null:
					printerr("ERROR: this scene cannot be used: " + path)
				else:
					node.free()


func _asked(words: Array) -> void:
	if words[0] == "draw":
		RenderingServer.render_loop_enabled = words[1]
		return
	var window := JavaScriptBridge.get_interface("window")
	window.gameSays = JSON.stringify(_all())


func _all() -> Dictionary:
	var tree := get_tree()
	var watched := {}
	for n in tree.get_nodes_in_group("watch"):
		var about := {}
		if n is Node2D:
			about["at"] = _plain(_on_screen(n, Vector2.ZERO))
		elif n is Node3D:
			about["at"] = _plain(n.global_position)
		for moves in ["velocity", "linear_velocity"]:
			if moves in n:
				about["moves"] = _plain(n.get(moves))
		if n.has_method("watch"):
			var more = n.call("watch")
			if more is Dictionary:
				for k in more:
					about[str(k)] = _plain(more[k])
		var called := str(n.name)
		var i := 2
		while watched.has(called):
			called = "%s %d" % [n.name, i]
			i += 1
		watched[called] = about
	var texts := []
	_read(tree.root, texts)
	var keys := {}
	for a in InputMap.get_actions():
		var of := []
		for e in InputMap.action_get_events(a):
			if e is InputEventKey:
				of.append(OS.get_keycode_string(e.physical_keycode if e.physical_keycode else e.keycode))
		if of:
			keys[str(a)] = of
	return {"scene": tree.current_scene.scene_file_path if tree.current_scene else "", "paused": tree.paused, "frame": _count, "watched": watched, "texts": texts, "keys": keys}


func _on_screen(n: CanvasItem, at: Vector2) -> Vector2:
	return n.get_viewport().get_final_transform() * n.get_global_transform_with_canvas() * at


func _read(n: Node, into: Array) -> void:
	if n is CanvasItem and not n.visible or n is CanvasLayer and not n.visible or into.size() >= 40:
		return
	if n is Control and "text" in n and str(n.text).strip_edges():
		var at := _on_screen(n, n.size / 2)
		if Rect2(Vector2.ZERO, get_tree().root.size).has_point(at):
			var one := {"text": str(n.get_parsed_text() if n is RichTextLabel else n.text).strip_edges().left(120), "at": _plain(at)}
			if n is BaseButton:
				one["button"] = "off" if n.disabled else "on"
			if n.has_focus():
				one["chosen"] = true
			into.append(one)
	for c in n.get_children():
		_read(c, into)


func _plain(v: Variant) -> Variant:
	match typeof(v):
		TYPE_VECTOR2, TYPE_VECTOR2I: return [snappedf(v.x, 0.1), snappedf(v.y, 0.1)]
		TYPE_VECTOR3, TYPE_VECTOR3I: return [snappedf(v.x, 0.01), snappedf(v.y, 0.01), snappedf(v.z, 0.01)]
		TYPE_FLOAT: return snappedf(v, 0.001)
		TYPE_BOOL, TYPE_INT: return v
		TYPE_ARRAY: return v.map(_plain)
	return str(v)
'''

# The clock of the page. Until the game runs, and between two steps, no time passes in it.
CLOCK = """(() => {
  const real = requestAnimationFrame.bind(window), now = performance.now.bind(performance);
  let at = 1000, id = 0;
  const waiting = new Map();
  window.requestAnimationFrame = (f) => (waiting.set(++id, f), id);
  window.cancelAnimationFrame = (i) => void waiting.delete(i);
  performance.now = () => at;
  window.gameClock = {
    waiting: () => waiting.size,
    step(n) {
      const began = now();
      for (let i = 0; i < n; i++) {
        at += 1000 / 60;
        const all = [...waiting.values()];
        waiting.clear();
        for (const f of all) f(at);
      }
      return now() - began;
    },
    shown: () => new Promise((done) => real(() => real(() => done(true)))),
  };
})()"""

# ---------------------------------------------------------------------------
# The browser

CODES = {
    "left": ("ArrowLeft", "ArrowLeft", 37), "up": ("ArrowUp", "ArrowUp", 38), "right": ("ArrowRight", "ArrowRight", 39), "down": ("ArrowDown", "ArrowDown", 40),
    "space": (" ", "Space", 32), "enter": ("Enter", "Enter", 13), "return": ("Enter", "Enter", 13), "escape": ("Escape", "Escape", 27), "esc": ("Escape", "Escape", 27),
    "tab": ("Tab", "Tab", 9), "backspace": ("Backspace", "Backspace", 8), "delete": ("Delete", "Delete", 46), "shift": ("Shift", "ShiftLeft", 16), "ctrl": ("Control", "ControlLeft", 17), "alt": ("Alt", "AltLeft", 18),
    **{f"f{n}": (f"F{n}", f"F{n}", 111 + n) for n in range(1, 13)},
}


def key_of(name):
    """What a browser calls a key. Godot has other names for a few."""
    low = name.strip().lower()
    if low in CODES:
        return CODES[low]
    if re.fullmatch(r"[a-z]", low):
        return low, f"Key{low.upper()}", ord(low.upper())
    if re.fullmatch(r"\d", low):
        return low, f"Digit{low}", ord(low)
    raise Unusable(f'there is no key "{name}". There are letters, digits, {", ".join(k for k in CODES if not re.fullmatch(r"f[0-9]+", k))} and f1 to f12')


class Socket:
    """As much of a web socket as talking to a browser needs."""

    def __init__(self, url):
        host, port, path = re.fullmatch(r"ws://([^:/]+):(\d+)(/.*)", url).groups()
        self.s = socket.create_connection((host, int(port)), timeout=HANGS)
        self.f = self.s.makefile("rb")
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        if b" 101 " not in self.f.readline():
            raise Unusable("the browser does not answer")
        while self.f.readline().strip():
            pass

    def send(self, data, kind=1):
        size = len(data)
        head = bytes([0x80 | kind]) + (bytes([0x80 | size]) if size < 126 else struct.pack(">BH", 0xFE, size) if size < 65536 else struct.pack(">BQ", 0xFF, size))
        # The mask may be anything, and with zeros the text stays as it is.
        self.s.sendall(head + bytes(4) + data)

    def receive(self):
        text = b""
        while True:
            head = self.f.read(2)
            if len(head) < 2:
                raise Unusable("the browser has closed")
            size = head[1] & 127
            if size > 125:
                size = struct.unpack(">H", self.f.read(2))[0] if size == 126 else struct.unpack(">Q", self.f.read(8))[0]
            data, kind = self.f.read(size), head[0] & 15
            if kind == 8:
                raise Unusable("the browser has closed")
            if kind == 9:
                self.send(data, 10)
            elif kind < 3:
                text += data
                if head[0] & 128:
                    return text


def chrome():
    if os.environ.get("CHROME"):
        return os.environ["CHROME"]
    found = next((path for c in CHROMES if (path := shutil.which(c)) and os.path.isfile(path)), None) or next(iter(sorted(glob.glob("/opt/pw-browsers/chromium*/chrome-linux*/chrome"))), None)
    if not found:
        raise Unusable("there is no Chromium here. Name one in CHROME")
    return found


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript", ".pck": "application/octet-stream"}

    def log_message(self, *_):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class Game:
    """A game in a browser, whose clock stands still between two steps."""

    def __init__(self, folder, width, height, touch):
        self.size, self.touch = (width, height), touch
        self.wrong, self.seconds, self.work, self.steps, self.number = {}, 0.0, 0.0, 0, 0
        self.dead, self.last, self.gone = None, None, None
        self.site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=folder))
        threading.Thread(target=self.site.serve_forever, daemon=True).start()
        self.profile = tempfile.mkdtemp(prefix="game-browser-")
        flags = ["--headless=new", f"--user-data-dir={self.profile}", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", "--no-sandbox", "--disable-dev-shm-usage", "--mute-audio",
                 "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required", f"--window-size={width},{height}", "about:blank"]
        self.browser = subprocess.Popen([chrome(), *flags], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, errors="replace")
        try:
            self.begin()
        except BaseException:
            self.close()
            raise

    def begin(self):
        address = next((m.group(0) for line in self.browser.stderr if (m := re.search(r"ws://\S+", line))), None)
        if not address:
            raise Unusable("the browser did not start")
        threading.Thread(target=lambda: [None for _ in self.browser.stderr], daemon=True).start()
        self.socket, self.page = Socket(address), None
        target = self.ask("Target.createTarget", url="about:blank")["targetId"]
        self.page = self.ask("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
        for x in ("Page.enable", "Runtime.enable", "Inspector.enable"):
            self.ask(x)
        self.ask("Emulation.setDeviceMetricsOverride", width=self.size[0], height=self.size[1], deviceScaleFactor=1, mobile=self.touch)
        if self.touch:
            self.ask("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
        self.ask("Page.addScriptToEvaluateOnNewDocument", source=CLOCK)
        self.load()

    def close(self):
        self.browser.kill()
        self.browser.wait()
        self.site.shutdown()
        shutil.rmtree(self.profile, ignore_errors=True)

    # Talking to the browser

    def ask(self, method, **params):
        self.number += 1
        mine = self.number
        self.socket.send(json.dumps({"id": mine, "method": method, "params": params, **({"sessionId": self.page} if self.page else {})}).encode())
        while True:
            try:
                m = json.loads(self.socket.receive())
            except TimeoutError:
                self.dead = self.gone = "it hangs: nothing came back for a minute, as with a loop that never ends"
                raise Unusable(f"the game does not answer any more: {self.dead}") from None
            if m.get("id") == mine:
                if "error" in m:
                    raise Unusable(f"the browser refused {method}: {m['error'].get('message')}")
                return m["result"]
            self.heard(m.get("method"), m.get("params", {}))

    def heard(self, what, p):
        if what == "Runtime.consoleAPICalled":
            said = " ".join(str(a.get("value", a.get("description", ""))) for a in p["args"]).strip()
            self.awake = self.awake or said.startswith("Godot Engine v")
            self.print(re.sub(r"\x1b\[[0-9;]*m", "", said), p["type"] == "error")
        elif what == "Runtime.exceptionThrown":
            d = p["exceptionDetails"]
            self.dead = (d.get("exception", {}).get("description") or d.get("text", "")).splitlines()[0][:300]
        elif what == "Inspector.targetCrashed":
            self.dead = self.gone = "the page ran out of memory or crashed"
            raise Unusable(f"the game is gone: {self.dead}")

    def print(self, said, bad):
        """Keeps what is an error. A browser gets it line by line, so the place comes after it."""
        if PLACE.match(said):
            if self.last and "res://" in said and "res://" not in self.last:
                text, n = f"{self.last} {said}"[:400], self.wrong.pop(self.last) - 1
                if n:
                    self.wrong[self.last] = n
                self.wrong[text] = self.wrong.get(text, 0) + 1
                self.last = text
            return
        found = problems(said) or ([said[:400]] if bad and said and not NOISE.search(said) else [])
        for text in found:
            self.wrong[text] = self.wrong.get(text, 0) + 1
            self.last = text

    def run(self, code):
        r = self.ask("Runtime.evaluate", expression=code, awaitPromise=True, returnByValue=True, userGesture=True)
        if "exceptionDetails" in r:
            self.heard("Runtime.exceptionThrown", r)
            raise Unusable(f"the game crashed: {self.dead}")
        return r["result"].get("value")

    # Time

    def load(self):
        self.seconds, self.dead, self.awake, self.watched, self.held = 0.0, None, False, False, []
        self.ask("Page.navigate", url=f"http://127.0.0.1:{self.site.server_address[1]}/index.html")
        # The page counts what it has loaded with the same clock, so it has to go on until Godot says hello.
        until = time.monotonic() + 120
        while not self.awake:
            if self.dead or time.monotonic() > until:
                raise Unusable(f"the game does not start: {self.dead or 'nothing came within two minutes'}")
            self.run("window.gameClock && gameClock.step(1)")
            time.sleep(0.05)
        for _ in range(30):
            self.run("gameClock.step(1)")
            self.seconds += 1 / SECOND
            if self.run("typeof window.gameTell") == "function":
                self.watched = True
                break

    def step(self, frames, drawn=False):
        """Lets time pass. What nobody looks at is not drawn, which is slow without a graphics card."""
        frames = max(1, frames)
        unseen = 0 if drawn or not self.watched else max(0, frames - 4)
        if unseen:
            self.run("gameTell('draw', false)")
            # In parts, so that the browser can take a breath.
            for n in [300] * (unseen // 300) + ([unseen % 300] if unseen % 300 else []):
                self.work += self.run(f"gameClock.step({n})")
                self.steps += n
            self.run("gameTell('draw', true)")
        self.run(f"gameClock.step({frames - unseen})")
        self.seconds += frames / SECOND

    def state(self):
        return json.loads(self.run("gameTell('state'), gameSays")) if self.watched else None

    # Input

    def key(self, name, down):
        key, code, number = key_of(name)
        self.ask("Input.dispatchKeyEvent", type="keyDown" if down else "keyUp", key=key, code=code, windowsVirtualKeyCode=number, **({"text": key} if down and len(key) == 1 else {}))

    def hold(self, names, frames):
        for n in names:
            self.key(n, True)
        self.step(frames)
        for n in names:
            self.key(n, False)
        self.step(2)

    def point(self, kind, x, y):
        """`kind`: down, move or up."""
        if self.touch:
            if kind != "move" or self.held:
                self.held = [] if kind == "up" else [{"x": x, "y": y}]
                self.ask("Input.dispatchTouchEvent", type={"down": "touchStart", "move": "touchMove", "up": "touchEnd"}[kind], touchPoints=self.held)
        else:
            self.held = [] if kind == "up" else [1] if kind == "down" else self.held
            self.ask("Input.dispatchMouseEvent", type={"down": "mousePressed", "move": "mouseMoved", "up": "mouseReleased"}[kind], x=x, y=y, **({} if kind == "move" else {"button": "left", "clickCount": 1}), **({"buttons": 1} if self.held else {}))

    def click(self, x, y):
        self.point("move", x, y)
        self.step(2)
        self.point("down", x, y)
        self.step(4)
        self.point("up", x, y)
        self.step(4)

    def find(self, text):
        """Where something with these words is on the screen. Buttons come first."""
        state = self.state()
        if state is None:
            raise Unusable("without the project, places have to be given as numbers, such as: click 640 360")
        all_ = sorted(state["texts"], key=lambda t: "button" not in t)
        low = text.lower()
        hit = next((t for t in all_ if t["text"].lower() == low), None) or next((t for t in all_ if low in t["text"].lower()), None)
        if not hit:
            raise Unusable(f'nothing on the screen says "{text}". There is: {", ".join(t["text"] for t in all_) or "no text at all"}')
        return hit["at"]

    def picture(self):
        self.run("gameClock.shown()")
        return base64.b64decode(self.ask("Page.captureScreenshot", format="png")["data"])


# ---------------------------------------------------------------------------
# Steps

def frames_of(word):
    try:
        return max(1, round(float(word.rstrip("s")) * SECOND))
    except ValueError:
        raise Unusable(f'"{word}" is no time. Give seconds, such as 0.5') from None


def value_of(state, name):
    """A value of a watched node, as "score" or "Player.health"."""
    node, _, key = name.rpartition(".")
    for called, about in state["watched"].items():
        if key in about and (not node or called == node):
            return about[key]
    if name in ("scene", "paused"):
        return state[name]
    known = sorted({k for about in state["watched"].values() for k in about if k not in ("at", "moves")})
    raise Unusable(f'no node in the group "watch" has a value "{name}". There is: {", ".join(known) or "none"}')


def holds(state, text):
    m = re.fullmatch(r"\s*([\w .]+?)\s*(>=|<=|==|!=|=|>|<)\s*(.+?)\s*", text)
    if not m:
        raise Unusable(f'"{text}" cannot be checked. It has to be like score>=3')
    name, sign, wanted = m.groups()
    is_ = value_of(state, name)
    if isinstance(is_, bool):
        wanted = wanted.lower() == "true"
    elif isinstance(is_, (int, float)):
        try:
            wanted = float(wanted)
        except ValueError:
            raise Unusable(f"{name} is a number, and {wanted} is none") from None
    elif sign not in ("==", "=", "!="):
        raise Unusable(f"{name} is not a number, so only == and != work")
    else:
        is_ = str(is_)
    return {">=": lambda: is_ >= wanted, "<=": lambda: is_ <= wanted, ">": lambda: is_ > wanted, "<": lambda: is_ < wanted, "!=": lambda: is_ != wanted}.get(sign, lambda: is_ == wanted)()


def words_of(v):
    return " ".join(words_of(x) for x in v) if isinstance(v, list) else f"{v:g}" if isinstance(v, float) else {True: "yes", False: "no"}.get(v, str(v)) if isinstance(v, bool) else str(v)


def describe(game):
    lines = [f"Second {game.seconds:.1f}"]
    s = game.state()
    if s:
        lines[0] += f", {s['scene'] or 'no scene'}{', paused' if s['paused'] else ''}"
        lines += [f"  {name}: {', '.join(f'{k} {words_of(v)}' for k, v in about.items()) or 'there'}" for name, about in s["watched"].items()]
        texts = [(f"[{t['text']}]" if t.get("button") == "on" else f"[{t['text']}, off]" if "button" in t else f'"{t["text"]}"') + ("*" if t.get("chosen") else "") for t in s["texts"]]
        if texts:
            lines.append("  On the screen: " + ", ".join(texts))
    return lines


def mash(game, frames, number):
    """Somebody who presses whatever there is. Finds what crashes, and where one gets stuck."""
    state = game.state()
    if state is None:
        raise Unusable("mash needs the project, because it asks which keys the game has")
    keys = sorted({k for action, of in state["keys"].items() if not action.startswith("ui_") or action in ("ui_left", "ui_right", "ui_up", "ui_down", "ui_accept") for k in of})
    able = []
    for k in keys:
        try:
            key_of(k)
            able.append(k)
        except Unusable:
            pass
    dice, end, scenes = random.Random(number), game.seconds + frames / SECOND, [state["scene"]]
    while game.seconds < end:
        state = game.state()
        if state["scene"] != scenes[-1]:
            scenes.append(state["scene"])
        buttons = [t["at"] for t in state["texts"] if t.get("button") == "on"]
        if buttons and (not able or dice.random() < 0.25):
            game.click(*dice.choice(buttons))
        elif able:
            game.hold(dice.sample(able, min(len(able), dice.choice([1, 1, 2]))), dice.randint(4, 40))
        else:
            game.click(dice.randrange(game.size[0]), dice.randrange(game.size[1]))
    return f"mashed for {frames / SECOND:g} seconds: {' > '.join(scenes)}"


def one_step(game, text, shots):
    """Does one step and returns what there is to say about it."""
    does, _, rest = text.strip().partition(" ")
    rest, words = rest.strip(), rest.split()
    numbers = [float(w) for w in words if re.fullmatch(r"-?\d+(\.\d+)?", w)]
    file = lambda name, end: os.path.join(shots, re.sub(r"[^\w-]+", "-", name or "look") + end)
    if does == "wait":
        game.step(frames_of(rest or "1"))
    elif does == "press" and words:
        for k in words:
            game.hold(k.split("+"), 4)
    elif does == "hold" and len(words) == 2:
        game.hold(words[0].split("+"), frames_of(words[1]))
    elif does in ("keydown", "keyup") and words:
        for k in words:
            game.key(k, does == "keydown")
        game.step(1)
    elif does == "type" and rest:
        for c in rest:
            game.hold(["space" if c == " " else c], 2)
    elif does in ("click", "move") and rest:
        x, y = numbers if len(numbers) == 2 == len(words) else game.find(rest)
        if does == "click":
            game.click(x, y)
        else:
            game.point("move", x, y)
            game.step(2)
    elif does == "drag" and len(numbers) in (4, 5) and len(numbers) == len(words):
        x, y, to_x, to_y = numbers[:4]
        frames = frames_of(words[4]) if len(words) == 5 else 20
        game.point("move", x, y)
        game.point("down", x, y)
        for i in range(1, frames + 1):
            game.point("move", x + (to_x - x) * i / frames, y + (to_y - y) * i / frames)
            game.step(1)
        game.point("up", to_x, to_y)
        game.step(2)
    elif does == "until" and words:
        most = frames_of(words[-1]) if len(words) > 1 and re.fullmatch(r"\d+(\.\d+)?s?", words[-1]) else 10 * SECOND
        what = rest[: -len(words[-1])].strip() if len(words) > 1 and re.fullmatch(r"\d+(\.\d+)?s?", words[-1]) else rest
        if not game.watched:
            raise Unusable("until needs the project, because it asks the game for its values")
        for i in range(0, most, 2):
            if holds(game.state(), what):
                return [f"{what} after {i / SECOND:.1f} seconds"]
            game.step(2)
        raise Unusable(f"{what} did not happen within {most / SECOND:g} seconds")
    elif does == "mash":
        return [mash(game, frames_of(words[0] if words else "30"), int(numbers[1]) if len(numbers) > 1 else 1)]
    elif does == "restart":
        game.load()
    elif does == "state":
        return describe(game)
    elif does == "look":
        return [keep(file(rest, ".png"), game.picture())]
    elif does == "film" and words:
        long = frames_of(words[-1]) if len(words) > 1 else 2 * SECOND
        with tempfile.TemporaryDirectory() as t:
            for i in range(12):
                game.step(max(1, round(long * (i + 1) / 12) - round(long * i / 12)), drawn=True)
                keep(os.path.join(t, f"{i:02}.png"), game.picture())
            tall = game.size[1] > game.size[0]
            out = file(words[0], ".jpg")
            os.makedirs(shots, exist_ok=True)
            done = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", os.path.join(t, "%02d.png"), "-vf", f"scale={240 if tall else 480}:-2,tile={'6x2' if tall else '4x3'}:padding=6:color=white", "-frames:v", "1", "-q:v", "3", out], capture_output=True, text=True)
        if done.returncode:
            raise Unusable(f"ffmpeg could not put the pictures together: {done.stderr.strip()[-200:]}")
        return [f"{out} (left to right, then down, {long / 12 / SECOND:.2f} seconds apart)"]
    else:
        raise Unusable(f'"{text}" is no step. See: python3 games.py --help')
    return []


def answer(game, steps, shots):
    """Does the steps one after the other. Stops at the first that does not work, so that nothing is played blindly."""
    before, out, fine = dict(game.wrong), [], True
    for text in steps:
        try:
            out += one_step(game, text, shots)
            if game.dead:
                raise Unusable(f"the game crashed: {game.dead}")
        except Unusable as e:
            out.append(f"STOPPED at \"{text}\": {e}")
            fine = False
            break
    try:
        out += describe(game) if not game.dead else []
    except Unusable as e:
        out.append(str(e))
    new = [f"{text}{f' ({n - before.get(text, 0)} times)' if n - before.get(text, 0) > 1 else ''}" for text, n in game.wrong.items() if n > before.get(text, 0)]
    if new:
        out.append("WRONG while this was played:")
        out += [f"  {x}" for x in new[:12]]
        fine = False
    if game.steps > 120 and game.work / game.steps > HEAVY_MS:
        out.append(f"SLOW: what the game does in one frame takes {game.work / game.steps:.0f} ms here, without drawing. It has 16.")
    return fine, "\n".join(out)


# ---------------------------------------------------------------------------
# A game that stays open between two calls

def place_of(name):
    return os.path.join(HOME, "open", re.sub(r"[^\w-]+", "-", name))


def address_of(name):
    # A path for a socket may have about 100 letters, and the folder of somebody can be longer.
    return os.path.join(tempfile.gettempdir(), "game-" + hashlib.sha256(place_of(name).encode()).hexdigest()[:16])


def serve(name, folder, width, height, touch, shots):
    at, ready = address_of(name), place_of(name) + ".json"
    if os.path.exists(at):
        os.remove(at)
    try:
        game = Game(folder, width, height, touch)
    except Exception as e:
        keep(ready, json.dumps({"problem": str(e)}).encode())
        return
    try:
        with Listener(at, "AF_UNIX") as door:
            os.chmod(at, 0o600)
            door._listener._socket.settimeout(IDLE)
            keep(ready, json.dumps({"pid": os.getpid()}).encode())
            while True:
                try:
                    with door.accept() as c:
                        steps = c.recv()
                        if steps is None:
                            return
                        said = answer(game, steps, shots)
                        if game.gone:
                            c.send((False, said[1] + "\nIt is closed now. Open it again with: play"))
                            return
                        c.send(said)
                except (EOFError, ConnectionError):
                    pass
                except OSError:
                    return  # nobody has played for a while
    finally:
        game.close()
        for x in (at, ready):
            if os.path.exists(x):
                os.remove(x)


def talk(name, steps):
    try:
        with Client(address_of(name), "AF_UNIX") as c:
            c.send(steps)
            return c.recv() if steps is not None else None
    except (FileNotFoundError, ConnectionRefusedError):
        raise Unusable(f'no game is open{"" if name == "game" else f" as {name}"}. Open one first: python3 games.py play <project>') from None


def stop(name):
    try:
        talk(name, None)
    except Unusable:
        return False
    for _ in range(50):
        if not os.path.exists(place_of(name) + ".json"):
            break
        time.sleep(0.1)
    return True


# ---------------------------------------------------------------------------
# Commands

def command_check(o):
    project = project_in(o.project)
    copy = copy_of(project, "test")
    found, seen = [], set()

    def add(title, said):
        new = [p for p in problems(said) if p not in seen]
        seen.update(new)
        found.extend(f"{title}: {p}" for p in new)

    add("opening it", godot("--path", copy, "--import")[1])
    code, said = godot("--path", copy, "--", "--every-file")
    add("reading every file", said)
    if code is None:
        found.append("reading every file: it did not end within four minutes")
    code, said = godot("--path", copy, "--fixed-fps", str(SECOND), "--quit-after", str(10 * SECOND))
    add("running it for ten seconds", said)
    if code != 0:
        found.append(f"running it for ten seconds: Godot {'did not end' if code is None else f'crashed with {code}'}")
    with open(os.path.join(project, "project.godot"), encoding="utf-8") as f:
        text = f.read()
    if 'renderer/rendering_method="gl_compatibility"' not in text:
        found.append('project.godot: a browser only knows the Compatibility renderer. Set rendering/renderer/rendering_method to "gl_compatibility", so that the game looks the same everywhere')
    if "run/main_scene" not in text:
        found.append("project.godot: there is no main scene, so nothing starts")
    for x in found:
        print(f"WRONG  {x}")
    print(f"{len(found)} {'thing is' if len(found) == 1 else 'things are'} wrong" if found else "Every script and scene opens, and the game runs for ten seconds without an error. Shaders are only read while it is played, and nobody has looked at it yet.")
    return 1 if found else 0


def command_export(o):
    project = project_in(o.project)
    out = os.path.abspath(o.out)
    if os.path.isdir(out):
        if os.listdir(out) and not os.path.exists(os.path.join(out, "index.pck")):
            raise Unusable(f"{out} has something else in it")
        shutil.rmtree(out)
    complaints = write_web(copy_of(project, "final"), out, "release")
    sizes = {f: os.path.getsize(os.path.join(out, f)) for f in sorted(os.listdir(out))}
    for x in complaints:
        print(f"WRONG  {x}")
    for name, size in sizes.items():
        if size > MOST_FILE:
            print(f"WRONG  {name} has {size / 1e6:.0f} MB. More than {MOST_FILE / 1e6:.0f} cannot be published. Make pictures and sounds smaller")
    if sum(sizes.values()) > MOST_ALL:
        print(f"WRONG  all together it has {sum(sizes.values()) / 1e6:.0f} MB, and a preview takes {MOST_ALL / 1e6:.0f}")
    print(f"{out}: {sum(sizes.values()) / 1e6:.0f} MB, of which {sizes.get('index.pck', 0) / 1e6:.1f} are the game and the rest is Godot. A browser needs a server to open it, and no special one.")
    return 1 if complaints or max(sizes.values()) > MOST_FILE or sum(sizes.values()) > MOST_ALL else 0


def command_play(o):
    where = os.path.abspath(o.project)
    m = re.fullmatch(r"(\d{3,4})x(\d{3,4})", o.size)
    if not m:
        raise Unusable("a size is given like 1280x720")
    stop(o.name)
    if os.path.isfile(os.path.join(where, "index.pck")):
        folder, complaints = where, []
    else:
        folder = os.path.join(HOME, "web", name_of(project_in(where)))
        shutil.rmtree(folder, ignore_errors=True)
        complaints = write_web(copy_of(where, "test"), folder, "debug")
    ready = place_of(o.name) + ".json"
    if os.path.exists(ready):
        os.remove(ready)
    words = [sys.executable, "-I", os.path.abspath(__file__), "serve", o.name, folder, *m.groups(), "touch" if o.touch else "mouse", os.path.abspath(o.shots)]
    subprocess.Popen(words, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    until = time.monotonic() + 150
    while not os.path.exists(ready):
        if time.monotonic() > until:
            raise Unusable("the game did not open within two and a half minutes")
        time.sleep(0.1)
    with open(ready, encoding="utf-8") as f:
        said = json.load(f)
    if "problem" in said:
        os.remove(ready)
        raise Unusable(said["problem"])
    for x in complaints:
        print(f"WRONG  {x}")
    print("It is open, and its clock stands still.")
    fine, text = talk(o.name, [])
    print(text)
    return 0 if fine and not complaints else 1


def command_do(o):
    fine, text = talk(o.name, o.steps)
    print(text)
    return 0 if fine else 1


def command_stop(o):
    print("Closed." if stop(o.name) else "Nothing was open.")
    return 0


def command_setup(_):
    _, said = godot("--version")
    for kind in WEB:
        web_part(kind)
    print(f"Godot {said.strip().splitlines()[-1] if said.strip() else '?'} is at {engine()}, and its part for browsers is there. Look up what you are not sure of at https://docs.godotengine.org/en/{VERSION}/")
    return 0


def main():
    if len(sys.argv) == 8 and sys.argv[1] == "serve":
        name, folder, width, height, hand, shots = sys.argv[2:]
        serve(name, folder, int(width), int(height), hand == "touch", shots)
        return 0
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    does = p.add_subparsers(dest="does", required=True)
    does.add_parser("setup", help="load Godot and its part for browsers").set_defaults(run=command_setup)
    c = does.add_parser("check", help="open every script and scene, and run the game for ten seconds")
    c.add_argument("project", help="the folder with project.godot")
    c.set_defaults(run=command_check)
    e = does.add_parser("export", help="write the finished game for the browser")
    e.add_argument("project")
    e.add_argument("--out", required=True, help="a folder for nothing else")
    e.set_defaults(run=command_export)
    y = does.add_parser("play", help="open the game in a browser and stop its clock")
    y.add_argument("project", help="the folder with project.godot, or an exported game")
    y.add_argument("--size", default="1280x720", help="of the window (default 1280x720). A phone has 390x844 or 844x390")
    y.add_argument("--touch", action="store_true", help="a screen to touch, and no mouse")
    y.add_argument("--shots", default=SHOTS, help=f"where pictures go (default {SHOTS})")
    y.add_argument("--name", default="game", help="to have several open")
    y.set_defaults(run=command_play)
    d = does.add_parser("do", help="play some steps, then say what is going on")
    d.add_argument("steps", nargs="+")
    d.add_argument("--name", default="game")
    d.set_defaults(run=command_do)
    s = does.add_parser("stop", help="close the game")
    s.add_argument("--name", default="game")
    s.set_defaults(run=command_stop)
    o = p.parse_args()
    try:
        return o.run(o)
    except Unusable as e:
        print(f"games: {e}", file=sys.stderr)
    except urllib.error.URLError as e:
        print(f"games: Godot could not be loaded: {e}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
