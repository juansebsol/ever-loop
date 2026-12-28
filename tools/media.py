#!/usr/bin/env python3
"""Makes clips, pictures and songs with the service the owner connected to EverLoop.

    python3 media.py left
    python3 media.py clip --with omni-720p --seconds 6 --shape 9:16 --out shots/03.mp4 "What is seen and heard"
    python3 media.py picture --with banana-1k --shape 9:16 --out frames/03.jpg "What is on it"
    python3 media.py song --with lyria-4 --out music.mp3 "How it sounds, and how long it is"

EverLoop mounts this file into the sandbox of a session. How much a session may
spend is in its memory, in state/media.json. Every call is written down in the
session's outputs before it is made, and one that would cost more than what is left
is not made. The key is not here: the sandbox has a stand-in for it, which
Anthropic replaces on the way to the service.

Python 3.10 or newer, and nothing to install.
"""

import argparse
import base64
import contextlib
import datetime
import fcntl
import glob
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

GOOGLE = "https://generativelanguage.googleapis.com/v1beta"
SECRETS = {"google": "EVERLOOP_GOOGLE_AI"}
ALLOWANCE = "/mnt/memory/*/state/media.json"
LEDGER = "/mnt/session/outputs/media-use.json"

KINDS = {"clip": "clips", "picture": "pictures", "song": "music"}
ENDINGS = {"clip": (".mp4",), "picture": (".jpg", ".jpeg"), "song": (".mp3", ".wav")}
PICTURES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
# The service takes up to 20 MB in one request, and pictures get a third larger on the way.
MOST_BYTES = 14_000_000
WAIT = (15, 45, 90)


class Refused(Exception):
    """Nothing was made. `billed` is False if it surely cost nothing."""

    def __init__(self, message, billed=False):
        super().__init__(message)
        self.billed = billed


# --------------------------------------------------------------------------
# What may be spent


def read_allowance(pattern):
    found = sorted(glob.glob(pattern))
    if not found:
        raise Refused("This session has no money for clips, pictures or music. Work without them.")
    with open(found[0], encoding="utf-8") as f:
        return json.load(f)


@contextlib.contextmanager
def ledger(path):
    """What was made so far. Several agents share the sandbox, so only one at a time changes it."""
    with open(os.path.join(tempfile.gettempdir(), "everloop-media.lock"), "w", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
        except FileNotFoundError:
            data = {"calls": []}
        before = json.dumps(data)
        yield data["calls"]
        if json.dumps(data) != before:
            os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
            with open(path + ".tmp", "w", encoding="utf-8") as f:
                json.dump(data, f, separators=(",", ":"))
            os.replace(path + ".tmp", path)


def left_of(allowance, calls):
    used = sum(c["usd"] for c in calls if c["allowance"] == allowance["id"])
    return max(0.0, allowance["usd"] - used)


# --------------------------------------------------------------------------
# Google


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """The header with the key goes to the service and to nobody it points at."""

    def redirect_request(self, *_):
        return None


def google_key():
    key = os.environ.get(SECRETS["google"])
    if not key:
        raise Refused("This session has no key for Google. Work without it, and say so in your report.")
    return key


def ask(url, headers, body=None, seconds=60):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers=headers)
    return urllib.request.build_opener(NoRedirect).open(request, timeout=seconds)


def why(error):
    try:
        said = json.loads(error.read())["error"]
        return " ".join(str(said.get(k)) for k in ("code", "message") if said.get(k))[:500]
    except Exception:
        return f"error {error.code}"


def ask_google(url, headers, body=None, seconds=60, wait=WAIT):
    """Ask, and ask again when Google is busy. Google bills no request that it answers with an error."""
    for pause in (*wait, None):
        try:
            with ask(url, headers, body, seconds) as response:
                return json.load(response)
        except urllib.error.HTTPError as e:
            text = why(e)
            if e.code == 402:
                raise Refused(f"The credits at Google are used up, or the owner's limit there is reached. Do not try again; work without it. ({text})") from e
            if e.code in (401, 403):
                raise Refused(f"Google does not accept the key. Do not try again; say so in your report. ({text})") from e
            if e.code != 429 and e.code < 500:
                raise Refused(f"Google refused it. Change the text or the picture before you try again. ({text})") from e
            if pause is None:
                raise Refused(f"Google allows no more for now. A new account may make only 40 clips a day. ({text})") from e
            print(f"Google is busy, trying again in {pause} seconds.", file=sys.stderr, flush=True)
            time.sleep(pause)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            # It may have arrived, so it counts.
            raise Refused(f"Google could not be reached, or did not answer in time ({e}).", billed=True) from e


def picture_part(path):
    kind = PICTURES.get(os.path.splitext(path)[1].lower())
    if not kind:
        raise Refused(f"{path} has to be a JPG, PNG or WebP file.")
    with open(path, "rb") as f:
        return {"type": "image", "data": base64.b64encode(f.read()).decode(), "mime_type": kind}


def google_request(what, offer, a):
    """The body of the request, and headers it needs besides the key."""
    pictures = [p for p in ([getattr(a, "first", None), getattr(a, "last", None)] + list(getattr(a, "like", None) or [])) if p]
    if sum(os.path.getsize(p) for p in pictures) > MOST_BYTES:
        raise Refused("The pictures are too large together. Make them smaller, 1920 pixels are plenty.")
    parts = [picture_part(p) for p in pictures]
    text = {"type": "text", "text": a.text}
    if what == "clip":
        body = {
            "model": offer["model"],
            "input": [*parts, text] if parts else a.text,
            "response_format": {"type": "video", "duration": f"{a.seconds}s", "aspect_ratio": a.shape, "resolution": offer["size"], "delivery": "uri"},
        }
        if parts:
            body["generation_config"] = {"video_config": {"task": "image_to_video" if a.first else "reference_to_video"}}
        return body, {}
    dated = {"Api-Revision": "2026-05-20"}
    if what == "picture":
        return {"model": offer["model"], "input": [*parts, text], "response_format": {"type": "image", "mime_type": "image/jpeg", "aspect_ratio": a.shape, "image_size": offer["size"]}}, dated
    body = {"model": offer["model"], "input": a.text}
    if a.out.lower().endswith(".wav"):
        body["response_format"] = {"type": "audio", "mime_type": "audio/wav"}
    return body, dated


def google_make(what, offer, a, base, wait):
    """Returns what was made, as bytes."""
    headers = {"x-goog-api-key": google_key()}
    body, more = google_request(what, offer, a)
    said = ask_google(f"{base}/interactions", {**headers, "Content-Type": "application/json", **more}, body, 900, wait)
    wanted = {"clip": "video", "picture": "image", "song": "audio"}[what]
    parts = [c for s in said.get("steps", []) if s.get("type") == "model_output" for c in s.get("content") or []]
    made = next((c for c in parts if c.get("type") == wanted), None)
    if made and made.get("data"):
        return base64.b64decode(made["data"])
    file = re.search(r"/files/([\w-]+)", (made or {}).get("uri") or "")
    if not file:
        words = " ".join(c.get("text", "") for c in parts if c.get("type") == "text")[:500]
        raise Refused(f"Google made nothing. It may not allow what you described. {words}".strip(), billed=True)
    # Only the id is taken from the answer, so that the key goes nowhere else.
    try:
        return download(f"{base}/files/{file[1]}", headers, wait)
    except (Refused, urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise Refused(f"It was made, but could not be fetched. {e}", billed=True) from e


def download(address, headers, wait):
    for _ in range(120):
        state = ask_google(address, headers, wait=wait).get("state")
        if state == "ACTIVE":
            break
        if state == "FAILED":
            raise Refused("Google could not finish it.")
        time.sleep(min(5, wait[0] if wait else 5))
    else:
        raise Refused("Google did not finish it in ten minutes.")
    try:
        with ask(f"{address}:download?alt=media", headers, seconds=300) as response:
            return response.read()
    except urllib.error.HTTPError as e:
        elsewhere = e.headers.get("Location") or ""
        if e.code not in (301, 302, 303, 307, 308) or not elsewhere.startswith("https://"):
            raise Refused(why(e)) from e
        with ask(elsewhere, {}, seconds=300) as response:
            return response.read()


# --------------------------------------------------------------------------
# From the command line


def arguments(argv):
    p = argparse.ArgumentParser(prog="media.py", description="Clips, pictures and songs for the team's work.")
    commands = p.add_subparsers(dest="what", required=True)
    commands.add_parser("left", help="how much may still be spent")
    for what in KINDS:
        c = commands.add_parser(what)
        c.add_argument("text", help="what it should be; - reads it from the input")
        c.add_argument("--with", dest="offer", required=True, metavar="ID", help="which model, by the name you were given")
        c.add_argument("--out", required=True, help=f"the file to write, ending in {' or '.join(ENDINGS[what])}")
        if what == "clip":
            c.add_argument("--seconds", type=int, required=True, choices=range(3, 16), metavar="3-15")
            c.add_argument("--first", help="a picture that the clip begins with")
            c.add_argument("--last", help="a picture that it ends with; needs --first, and 10 seconds at most")
        if what != "song":
            c.add_argument("--shape", default="16:9", choices=("16:9", "9:16") if what == "clip" else ("16:9", "9:16", "1:1", "4:3", "3:4"))
            c.add_argument("--like", action="append", help="a picture of a person, thing or style to keep; up to 6 times")
    a = p.parse_args(argv)
    if a.what == "left":
        return a
    if a.text == "-":
        a.text = sys.stdin.read()
    if not a.text.strip():
        p.error("say what it should be")
    if not a.out.lower().endswith(ENDINGS[a.what]):
        p.error(f"--out has to end in {' or '.join(ENDINGS[a.what])}")
    if a.what == "clip":
        if a.last and (not a.first or a.seconds > 10):
            p.error("--last needs --first, and 10 seconds at most")
        if a.first and a.like:
            p.error("use --first or --like, not both")
    if len(getattr(a, "like", None) or []) > 6:
        p.error("--like works for up to 6 pictures")
    for path in [getattr(a, "first", None), getattr(a, "last", None), *(getattr(a, "like", None) or [])]:
        if path and not os.path.isfile(path):
            p.error(f"there is no file {path}")
    return a


def make(a, base, allowance_at, ledger_at, wait):
    allowance = read_allowance(allowance_at)
    if a.what == "left":
        with ledger(ledger_at) as calls:
            print(f"${left_of(allowance, calls):.2f} of ${allowance['usd']:.2f} left.")
        return
    offer = allowance.get("offers", {}).get(a.offer)
    if not offer or offer["kind"] != KINDS[a.what]:
        names = ", ".join(k for k, v in allowance.get("offers", {}).items() if v["kind"] == KINDS[a.what])
        raise Refused(f"There is no {a.offer} for this. {f'There is: {names}.' if names else 'Nobody on this team uses a service for it.'}")
    seconds = a.seconds if a.what == "clip" else None
    price = round(offer["usd"] * (seconds or 1), 4)
    call = {
        "id": uuid.uuid4().hex[:12],
        "allowance": allowance["id"],
        "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "with": a.offer,
        "seconds": seconds,
        "usd": price,
        "file": os.path.basename(a.out),
    }
    # Written down first: if this program is stopped while it waits, the call still counts.
    with ledger(ledger_at) as calls:
        left = left_of(allowance, calls)
        if price > left + 1e-9:
            raise Refused(f"That costs ${price:.2f}, and ${left:.2f} of ${allowance['usd']:.2f} is left. Go on with what you have.")
        calls.append(call)
    try:
        data = {"google": google_make}[offer["service"]](a.what, offer, a, base, wait)
    except Exception as e:
        if not getattr(e, "billed", True):
            with ledger(ledger_at) as calls:
                for c in calls:
                    if c["id"] == call["id"]:
                        c["usd"] = 0
        raise
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out + ".part", "wb") as f:
        f.write(data)
    os.replace(a.out + ".part", a.out)
    with ledger(ledger_at) as calls:
        left = left_of(allowance, calls)
    print(f"{a.out}: {f'{seconds} seconds, ' if seconds else ''}{len(data) / 1e6:.1f} MB, ${price:.2f}. ${left:.2f} of ${allowance['usd']:.2f} left.")


def main(argv=None, base=GOOGLE, allowance_at=ALLOWANCE, ledger_at=LEDGER, wait=WAIT):
    a = arguments(argv)
    try:
        make(a, base, allowance_at, ledger_at, wait)
        return 0
    except Refused as e:
        print(e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
