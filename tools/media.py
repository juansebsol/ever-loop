#!/usr/bin/env python3
"""Makes clips, pictures, songs and speech with the services the owner connected to EverLoop.

    python3 media.py left
    python3 media.py clip --with omni-720p --seconds 6 --shape 9:16 --out shots/03.mp4 "What is seen and heard"
    python3 media.py clip --with omni-720p --seconds 6 --go-on shots/03.mp4 --out shots/03b.mp4 "What happens next"
    python3 media.py picture --with banana-1k --shape 9:16 --out frames/03.jpg "What is on it"
    python3 media.py picture --with banana-4k --shape 1:4 --like logo.png --out ideas/market.jpg - < request.txt
    python3 media.py song --with lyria-4 --out music.mp3 "How it sounds, and how long it is"
    python3 media.py speak --out voice/03 "The words the narrator reads"

EverLoop mounts this file into the sandbox of a session. How much a session may
spend is in its memory, in state/media.json. Every call is written down in the
session's outputs before it is made, and one that would cost more than what is left
is not made. The keys are not here: the sandbox has a stand-in for each, which
Anthropic replaces on the way to the service.

Python 3.10 or newer, and nothing to install.
"""

import argparse
import base64
import contextlib
import datetime
import fcntl
import glob
import hashlib
import io
import json
import os
import re
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import wave

GOOGLE = "https://generativelanguage.googleapis.com/v1beta"
ELEVENLABS = "https://api.elevenlabs.io/v1"
SECRETS = {"google": "EVERLOOP_GOOGLE_AI", "elevenlabs": "EVERLOOP_ELEVENLABS"}
ALLOWANCE = "/mnt/memory/*/state/media.json"
LEDGER = "/mnt/session/outputs/media-use.json"

KINDS = {"clip": "clips", "picture": "pictures", "song": "music"}
ENDINGS = {"clip": (".mp4",), "picture": (".jpg", ".jpeg"), "song": (".mp3", ".wav")}
PICTURES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
# The service takes up to 20 MB in one request, and pictures get a third larger on the way.
MOST_BYTES = 14_000_000
WAIT = (15, 45, 90)
# A clip can go on by so many seconds at a time, and have so many all together.
GO_ON, LONGEST = range(3, 11), 30
# The model likes to make several shots out of one description. These are the words that Google gives for one.
ONE_SHOT = "In a single continuous shot, no scene cuts."
# In one go. Longer texts are for several files anyway.
MOST_LETTERS = 4000
# Nobody reads more slowly than so many letters a second. Before a call, that says what it can cost at most.
SLOWEST = 6
# 24,000 samples with 16 bits, and MP3 with 128 kbit.
WAV_BYTES, MP3_BYTES = 48_000, 16_000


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


def key_for(service, name):
    key = os.environ.get(SECRETS[service])
    if not key:
        raise Refused(f"This session has no key for {name}. Work without it, and say so in your report.")
    return key


def ask(url, headers, body=None, seconds=60):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers=headers)
    return urllib.request.build_opener(NoRedirect).open(request, timeout=seconds)


def why(error):
    try:
        said = json.loads(error.read())
        said = said.get("error") or said["detail"]
        if isinstance(said, str):
            return said[:500]
        return " ".join(str(said.get(k)) for k in ("code", "status", "message") if said.get(k))[:500]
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


def google_request(what, offer, a, before=None):
    """The body of the request. `before`: the call that made the clip that goes on."""
    pictures = [p for p in ([getattr(a, "first", None), getattr(a, "last", None)] + list(getattr(a, "like", None) or [])) if p]
    if sum(os.path.getsize(p) for p in pictures) > MOST_BYTES:
        raise Refused("The pictures are too large together. Make them smaller, 1920 pixels are plenty.")
    parts = [picture_part(p) for p in pictures]
    words = a.text if what != "clip" or a.cuts else f"{a.text.strip()}\n\n{ONE_SHOT}"
    text = {"type": "text", "text": words}
    if before:
        # Without the task it could take this for a change to the clip. The shape stays what it was.
        return {
            "model": offer["model"],
            "previous_interaction_id": before["made"],
            "input": words,
            "response_format": {"type": "video", "duration": f"{a.seconds}s", "resolution": offer["size"], "delivery": "uri"},
            "generation_config": {"video_config": {"task": "extend"}},
        }
    if what == "clip":
        body = {
            "model": offer["model"],
            "input": [*parts, text] if parts else words,
            "response_format": {"type": "video", "duration": f"{a.seconds}s", "aspect_ratio": a.shape, "resolution": offer["size"], "delivery": "uri"},
        }
        if parts:
            body["generation_config"] = {"video_config": {"task": "image_to_video" if a.first else "reference_to_video"}}
        return body
    if what == "picture":
        return {"model": offer["model"], "input": [*parts, text], "response_format": {"type": "image", "mime_type": "image/jpeg", "aspect_ratio": a.shape, "image_size": offer["size"]}}
    body = {"model": offer["model"], "input": a.text}
    if a.out.lower().endswith(".wav"):
        body["response_format"] = {"type": "audio", "mime_type": "audio/wav"}
    return body


def google_made(said, wanted):
    parts = [c for s in said.get("steps", []) if s.get("type") == "model_output" for c in s.get("content") or []]
    return parts, next((c for c in parts if c.get("type") == wanted), None)


def google_make(what, offer, a, base, wait, before=None):
    """Returns what was made, as bytes, and what Google calls it."""
    headers = {"x-goog-api-key": key_for("google", "Google")}
    body = google_request(what, offer, a, before)
    said = ask_google(f"{base}/interactions", {**headers, "Content-Type": "application/json"}, body, 900, wait)
    wanted = {"clip": "video", "picture": "image", "song": "audio"}[what]
    parts, made = google_made(said, wanted)
    if made and made.get("data"):
        return base64.b64decode(made["data"]), said.get("id")
    file = re.search(r"/files/([\w-]+)", (made or {}).get("uri") or "")
    if not file:
        words = " ".join(c.get("text", "") for c in parts if c.get("type") == "text")[:500]
        raise Refused(f"Google made nothing. It may not allow what you described. {words}".strip(), billed=True)
    # Only the id is taken from the answer, so that the key goes nowhere else.
    try:
        return download(f"{base}/files/{file[1]}", headers, wait), said.get("id")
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


def mp4_seconds(data):
    """How long a clip is, by what its file says at the beginning of its index, or None."""
    at, end = 0, len(data)
    while at + 8 <= end:
        size, kind = struct.unpack_from(">I4s", data, at)
        head = 8
        if size == 1 and at + 16 <= end:
            size, head = struct.unpack_from(">Q", data, at + 8)[0], 16
        if kind == b"moov":
            at += head
            continue
        if kind == b"mvhd" and at + 40 <= end:
            each, long = struct.unpack_from(">IQ", data, at + 28) if data[at + 8] else struct.unpack_from(">II", data, at + 20)
            return long / each if each else None
        if size < head:
            return None
        at += size
    return None


# --------------------------------------------------------------------------
# The narrator


def google_speak(voice, a, base, wait):
    """Returns what was said as a WAV file, and how many seconds it is."""
    text = {"type": "text", "text": a.text}
    if a.how:
        text["annotations"] = [{"type": "speech_metadata", "style": a.how}]
    body = {
        "model": voice["model"],
        "input": [{"type": "user_input", "content": [text]}],
        "response_format": {"type": "audio", "mime_type": "audio/wav"},
        "generation_config": {"speech_config": [{"voice": voice["voice"]}]},
    }
    headers = {"x-goog-api-key": key_for("google", "Google"), "Content-Type": "application/json"}
    _, made = google_made(ask_google(f"{base}/interactions", headers, body, 300, wait), "audio")
    if not made or not made.get("data"):
        raise Refused("Google said nothing. It may not allow this text.", billed=True)
    data = base64.b64decode(made["data"])
    try:
        with wave.open(io.BytesIO(data)) as w:
            return data, w.getnframes() / w.getframerate()
    except (wave.Error, EOFError, ZeroDivisionError):
        return data, len(data) / WAV_BYTES


def elevenlabs_speak(voice, a, base, wait):
    """Returns what was said as an MP3 file, and about how many seconds it is."""
    url = f"{base}/text-to-speech/{voice['voice']}?output_format=mp3_44100_128"
    headers = {"xi-api-key": key_for("elevenlabs", "ElevenLabs"), "Content-Type": "application/json", "User-Agent": "media.py"}
    body = {"text": a.text, "model_id": voice["model"]}
    if a.before:
        body["previous_text"] = a.before
    for pause in (*wait, None):
        try:
            with ask(url, headers, body, 300) as response:
                data = response.read()
            if not data:
                raise Refused("ElevenLabs said nothing.", billed=True)
            return data, len(data) / MP3_BYTES
        except urllib.error.HTTPError as e:
            text = why(e)
            if e.code == 402 or re.search(r"quota|credit", text, re.I):
                raise Refused(f"The credits at ElevenLabs are used up, or the limit of the key is reached. Do not try again; work without the narrator. ({text})") from e
            if e.code in (401, 403):
                raise Refused(f"ElevenLabs does not accept the key, or it may not do this. Do not try again; say so in your report. ({text})") from e
            if e.code != 429 and e.code < 500:
                raise Refused(f"ElevenLabs refused it. ({text})") from e
            if pause is None:
                raise Refused(f"ElevenLabs is too busy. Try again later. ({text})") from e
            print(f"ElevenLabs is busy, trying again in {pause} seconds.", file=sys.stderr, flush=True)
            time.sleep(pause)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            raise Refused(f"ElevenLabs could not be reached, or did not answer in time ({e}).", billed=True) from e


# --------------------------------------------------------------------------
# From the command line


def arguments(argv):
    p = argparse.ArgumentParser(prog="media.py", description="Clips, pictures, songs and speech for the team's work.")
    commands = p.add_subparsers(dest="what", required=True)
    commands.add_parser("left", help="how much may still be spent")
    s = commands.add_parser("speak", help="the narrator reads a text")
    s.add_argument("text", help="the words, and nothing else; - reads them from the input")
    s.add_argument("--out", required=True, help="the file to write; the ending is added")
    s.add_argument("--how", help="how it is read, such as: calm, a little amused")
    s.add_argument("--before", help="what was said right before, so that it goes on naturally")
    for what in KINDS:
        c = commands.add_parser(what)
        c.add_argument("text", help="what it should be; - reads it from the input")
        c.add_argument("--with", dest="offer", required=True, metavar="ID", help="which model, by the name you were given")
        c.add_argument("--out", required=True, help=f"the file to write, ending in {' or '.join(ENDINGS[what])}")
        if what == "clip":
            c.add_argument("--seconds", type=int, required=True, choices=range(3, 16), metavar="3-15")
            c.add_argument("--first", help="a picture that the clip begins with")
            c.add_argument("--last", help="a picture that it ends with; needs --first, and 10 seconds at most")
            c.add_argument("--go-on", metavar="CLIP", help=f"a clip from this session that goes on, by {GO_ON[0]} to {GO_ON[-1]} seconds, up to {LONGEST} all together")
            c.add_argument("--cuts", action="store_true", help="the text describes several shots with their seconds; without this it is one shot")
        if what != "song":
            c.add_argument("--shape", default="16:9", choices=("16:9", "9:16") if what == "clip" else ("16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "4:5", "21:9", "1:4"))
            c.add_argument("--like", action="append", help="a picture of a person, thing or style to keep; up to 6 times")
    a = p.parse_args(argv)
    if a.what == "left":
        return a
    if a.text == "-":
        a.text = sys.stdin.read()
    if not a.text.strip():
        p.error("say what it should be")
    if a.what == "speak":
        if len(a.text) > MOST_LETTERS:
            p.error(f"that is {len(a.text)} letters. Make several files, with at most {MOST_LETTERS} each")
        return a
    if not a.out.lower().endswith(ENDINGS[a.what]):
        p.error(f"--out has to end in {' or '.join(ENDINGS[a.what])}")
    if a.what == "clip":
        if a.last and (not a.first or a.seconds > 10):
            p.error("--last needs --first, and 10 seconds at most")
        if a.first and a.like:
            p.error("use --first or --like, not both")
        if a.go_on and (a.first or a.like):
            p.error("a clip that goes on begins where it ended, without --first, --last and --like")
        if a.go_on and a.seconds not in GO_ON:
            p.error(f"a clip goes on by {GO_ON[0]} to {GO_ON[-1]} seconds")
    if len(getattr(a, "like", None) or []) > 6:
        p.error("--like works for up to 6 pictures")
    for path in [getattr(a, "first", None), getattr(a, "last", None), getattr(a, "go_on", None), *(getattr(a, "like", None) or [])]:
        if path and not os.path.isfile(path):
            p.error(f"there is no file {path}")
    return a


def letters_left(allowance, calls):
    """What the narrator may still read, where letters are counted and not dollars."""
    most = (allowance.get("voice") or {}).get("letters")
    return None if most is None else max(0, most - sum(c.get("letters", 0) for c in calls if c["allowance"] == allowance["id"]))


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write(path, data):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path + ".part", "wb") as f:
        f.write(data)
    os.replace(path + ".part", path)


def change(ledger_at, call, **what):
    with ledger(ledger_at) as calls:
        for c in calls:
            if c["id"] == call["id"]:
                c.update(what)


def speak(a, allowance, bases, ledger_at, wait):
    voice = allowance.get("voice")
    if not voice:
        raise Refused("There is no narrator's voice for this session. Make everything else, and say so in your report.")
    counted = "letters" in voice
    longest = len(a.text) / SLOWEST + 2
    call = {"id": uuid.uuid4().hex[:12], "allowance": allowance["id"], "at": now(), "with": voice["with"], "seconds": round(longest, 1), "usd": round(voice["usd"] * longest, 4)}
    if counted:
        call["letters"] = len(a.text)
    out = re.sub(r"\.(wav|mp3)$", "", a.out, flags=re.I) + {"google": ".wav", "elevenlabs": ".mp3"}[voice["service"]]
    call["file"] = os.path.basename(out)
    with ledger(ledger_at) as calls:
        if counted and call["letters"] > letters_left(allowance, calls):
            raise Refused(f"That is {call['letters']} letters, and {letters_left(allowance, calls)} of {voice['letters']} are left. Go on with what you have.")
        if call["usd"] > left_of(allowance, calls) + 1e-9:
            raise Refused(f"That can cost ${call['usd']:.3f}, and ${left_of(allowance, calls):.2f} of ${allowance['usd']:.2f} is left. Go on with what you have.")
        calls.append(call)
    try:
        data, seconds = {"google": google_speak, "elevenlabs": elevenlabs_speak}[voice["service"]](voice, a, bases[voice["service"]], wait)
    except Exception as e:
        if not getattr(e, "billed", True):
            change(ledger_at, call, usd=0, **({"letters": 0} if counted else {}))
        raise
    change(ledger_at, call, seconds=round(seconds, 1), usd=round(voice["usd"] * seconds, 4))
    write(out, data)
    with ledger(ledger_at) as calls:
        print(f"{out}: {seconds:.1f} seconds. {left_text(allowance, calls)}")


def left_text(allowance, calls):
    letters = letters_left(allowance, calls)
    return f"${left_of(allowance, calls):.2f} of ${allowance['usd']:.2f} left." + ("" if letters is None else f" The narrator may read {letters} more letters.")


def sum_of(data):
    return hashlib.sha256(data).hexdigest()[:24]


def one_before(a, calls):
    """The call that made the clip that goes on. The service knows it by its number, so the file has to be the very same."""
    with open(a.go_on, "rb") as f:
        which = sum_of(f.read())
    before = next((c for c in reversed(calls) if c.get("sum") == which and c.get("made")), None)
    if not before:
        raise Refused(f"{a.go_on} cannot go on: it was not made in this session, or was changed since. Take the file that this program wrote.")
    if before["with"] != a.offer:
        raise Refused(f"{a.go_on} was made with {before['with']}. Go on with the same.")
    if before["long"] + a.seconds > LONGEST:
        raise Refused(f"{a.go_on} is at {before['long']:g} of {LONGEST} seconds, so it can go on by {max(0, LONGEST - before['long']):g} at most. Make a new shot, and cut.")
    return before


def make(a, bases, allowance_at, ledger_at, wait):
    allowance = read_allowance(allowance_at)
    if a.what == "left":
        with ledger(ledger_at) as calls:
            print(left_text(allowance, calls))
        return
    if a.what == "speak":
        return speak(a, allowance, bases, ledger_at, wait)
    offer = allowance.get("offers", {}).get(a.offer)
    if not offer or offer["kind"] != KINDS[a.what]:
        names = ", ".join(k for k, v in allowance.get("offers", {}).items() if v["kind"] == KINDS[a.what])
        raise Refused(f"There is no {a.offer} for this. {f'There is: {names}.' if names else 'Nobody on this team uses a service for it.'}")
    seconds = a.seconds if a.what == "clip" else None
    before = None
    if getattr(a, "go_on", None):
        with ledger(ledger_at) as calls:
            before = one_before(a, calls)
        # Google does not say whether the seconds from before are paid again. So they are set aside, until it is known what came back.
        seconds += before["long"]
    price = round(offer["usd"] * (seconds or 1), 4)
    call = {
        "id": uuid.uuid4().hex[:12],
        "allowance": allowance["id"],
        "at": now(),
        "with": a.offer,
        "seconds": seconds,
        "usd": price,
        "file": os.path.basename(a.out),
    }
    # Written down first: if this program is stopped while it waits, the call still counts.
    with ledger(ledger_at) as calls:
        left = left_of(allowance, calls)
        if price > left + 1e-9:
            can = "can cost" if before else "costs"
            why_so = " Google may count the seconds from before again." if before else ""
            raise Refused(f"That {can} ${price:.2f}, and ${left:.2f} of ${allowance['usd']:.2f} is left.{why_so} Go on with what you have.")
        calls.append(call)
    try:
        data, made = {"google": google_make}[offer["service"]](a.what, offer, a, bases[offer["service"]], wait, before)
    except Exception as e:
        if not getattr(e, "billed", True):
            change(ledger_at, call, usd=0)
        raise
    write(a.out, data)
    what = ""
    if before:
        came = mp4_seconds(data)
        if came:
            seconds = round(min(came, seconds), 1)
            price = round(offer["usd"] * seconds, 4)
            what = f" It has all of it, from the beginning of {a.go_on}." if came > a.seconds + 1.5 else f" It is only the new part, and belongs right after {a.go_on}."
        else:
            what = f" It could not be measured, so look whether it begins like {a.go_on} or after it."
    if a.what == "clip":
        change(ledger_at, call, seconds=seconds, usd=price, long=a.seconds + (before["long"] if before else 0), sum=sum_of(data), **({"made": made} if made else {}))
    with ledger(ledger_at) as calls:
        left = left_of(allowance, calls)
    print(f"{a.out}: {f'{seconds:g} seconds, ' if seconds else ''}{len(data) / 1e6:.1f} MB, ${price:.2f}.{what} ${left:.2f} of ${allowance['usd']:.2f} left.")


def main(argv=None, base=GOOGLE, allowance_at=ALLOWANCE, ledger_at=LEDGER, wait=WAIT, voices=ELEVENLABS):
    a = arguments(argv)
    try:
        make(a, {"google": base, "elevenlabs": voices}, allowance_at, ledger_at, wait)
        return 0
    except Refused as e:
        print(e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
