#!/usr/bin/env python3
"""Measures a finished video, because nobody on a team can watch or hear one.

    python3 check_video.py bread.mp4 --shape 9:16 --seconds 38 --sheet check/bread
    python3 check_video.py --clips shots/01.mp4 shots/02.mp4

It prints one line for everything it finds. "wrong" is never right and has to be
fixed. "look" can be on purpose, so somebody has to decide. It ends with 1 if
something is wrong, and with 2 if it could not measure at all.

With --sheet it also puts pictures of the video side by side: a closer look at
the first three seconds, one picture from every second, and the last and the
first picture at every cut.

With --clips it looks at single clips before they are cut together: from where to
where something moves, whether there is a cut inside, and the colors at both ends.

EverLoop mounts this file into the sandbox of teams that make videos. It changes
nothing, sends nothing, and needs only ffmpeg.

Python 3.10 or newer, and nothing to install.
"""

import argparse
import glob
import json
import math
import os
import re
import shutil
import statistics
import struct
import subprocess
import sys

# A file this small is a placeholder. That has been handed in as a finished film before.
LEAST_BYTES = 20_000
SHAPES = {"9:16": 9 / 16, "16:9": 16 / 9, "1:1": 1.0, "4:5": 4 / 5}
# What YouTube plays at. Louder is turned down, quieter stays quiet.
LOUDNESS, LOUDNESS_OFF = -14.0, 2.0
MOST_PEAK = -0.5
# Picture and sound may differ by a few frames, because sound comes in blocks.
APART = 0.2
SHORT = 180
START_EVERY = 0.5
MOST_PICTURES = 60
# How much two pictures differ where one shot ends and the next begins, from 0 to 1.
CUT = 0.25
# Two shots of the same place are more alike. There, much more changes at once than right before and after: at least so
# much, and so many times. And it changes in more than half of the picture, while a caption changes only its own part.
JUMP, TIMES, PART = 5, 4, 0.5
# How much changes from one small picture to the next, from 0 to 255. Below the first, nearly nothing moves.
MOVES, SLOW, STOPS = 0.3, 0.5, 0.25


class Unusable(Exception):
    """It cannot be measured."""


def run(*command):
    done = subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=280)
    return done.returncode, done.stdout, done.stderr


def seconds(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def clock(at):
    return f"{int(at // 60)}:{at % 60:04.1f}"


def probe(file):
    if not os.path.isfile(file):
        raise Unusable("there is no such file")
    size = os.path.getsize(file)
    code, out, error = run("ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", file)
    streams = json.loads(out or "{}").get("streams", []) if code == 0 else []
    picture = next((s for s in streams if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")), None)
    if not picture:
        raise Unusable(f"this is not a video: {(error.strip().splitlines() or ['it has no picture'])[-1]}")
    if size < LEAST_BYTES:
        raise Unusable(f"it has only {size} bytes, so it is not a finished video")
    return picture, next((s for s in streams if s.get("codec_type") == "audio"), None), json.loads(out)["format"]


def starts_fast(file):
    """Whether an MP4 can be played before all of it is there. Its index comes first then."""
    with open(file, "rb") as f:
        while len(head := f.read(8)) == 8:
            size, kind = struct.unpack(">I4s", head)
            if kind in (b"moov", b"mdat"):
                return kind == b"moov"
            if size == 1:
                size = struct.unpack(">Q", f.read(8))[0] - 8
            if size < 8:
                break
            f.seek(size - 8, os.SEEK_CUR)
    return True


def upright(picture):
    """Width and height as they are shown."""
    width, height = picture["width"], picture["height"]
    turned = next((abs(int(d["rotation"])) % 180 == 90 for d in picture.get("side_data_list", []) if "rotation" in d), False)
    return (height, width) if turned else (width, height)


def stretches(log, name):
    """The pairs of start and end that a filter of ffmpeg prints. One that goes on to the end has none."""
    out = []
    for kind, at in re.findall(rf"{name}_(start|end): ?(-?[\d.]+)", log):
        if kind == "start":
            out.append([max(0.0, float(at)), None])
        elif out and out[-1][1] is None:
            out[-1][1] = float(at)
    return out


def pictures(file):
    """What every single picture is like: its time, how much differs from the one before, and its colors."""
    # As small as below, so that film grain does not count as movement.
    seen = "scale=160:-2:flags=area,format=yuv420p,select='gte(scene,0)',signalstats,metadata=print:file=-"
    out = []
    for line in run("ffmpeg", "-v", "error", "-i", file, "-an", "-vf", seen, "-f", "null", "-")[1].splitlines():
        if line.startswith("frame:"):
            out.append({"at": float(line.rsplit("pts_time:", 1)[1])})
        elif out:
            name, _, value = line.rpartition("=")
            short = {"lavfi.scene_score": "cut", "lavfi.signalstats.YDIF": "moves", "lavfi.signalstats.YAVG": "y", "lavfi.signalstats.UAVG": "u", "lavfi.signalstats.VAVG": "v"}.get(name)
            if short:
                out[-1][short] = float(value)
    out = [p for p in out if len(p) == 6]
    if any(p["moves"] > JUMP for p in out):
        # The same pictures again, 32 by 32 points of gray, to see how much of each is another one.
        points = "scale=32:32:flags=area,setpts=N/25/TB"
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", file, "-an", "-vf", points, "-r", "25", "-pix_fmt", "gray", "-f", "rawvideo", "-"], capture_output=True, timeout=280).stdout
        for i, p in enumerate(out):
            if i and p["moves"] > JUMP:
                p["part"] = sum(abs(a - b) > 4 for a, b in zip(raw[i * 1024 : i * 1024 + 1024], raw[i * 1024 - 1024 : i * 1024])) / 1024
    return out


def cuts_in(every):
    """The number of every picture that begins a new shot."""
    out = []
    for i, p in enumerate(every[1:], 1):
        beside = [q["moves"] for q in every[max(1, i - 5) : i] + every[i + 1 : i + 6]]
        jumps = beside and p["moves"] > max(JUMP, statistics.median(beside) * TIMES) and p.get("part", 0) > PART
        # A transition of two or three pictures is one cut.
        if (p["cut"] > CUT or jumps) and i - (out[-1] if out else -3) >= 3:
            out.append(i)
    return out


def shots_of(every):
    """The pictures of each shot."""
    begins = [0, *cuts_in(every)]
    return [every[a:b] for a, b in zip(begins, [*begins[1:], len(every)])]


def usual(shot):
    """How much moves in the middle of a shot."""
    inner = shot[max(1, len(shot) // 6) : max(2, len(shot) * 3 // 4)]
    return statistics.median(p["moves"] for p in inner) if inner else 0.0


def alive(shot):
    """From where to where something moves in a clip as it does in its middle, or None if nearly nothing does."""
    much = usual(shot)
    if much < MOVES or len(shot) < 12:
        return None
    # One picture alone says little, so each is seen with those beside it.
    smooth = [statistics.median(p["moves"] for p in shot[max(1, i - 2) : i + 3]) for i in range(1, len(shot))]
    lively = [i for i, m in enumerate(smooth) if m >= much * SLOW]
    if not lively:
        return None
    # Less is seen moving where a picture is plain, so only an end that has really come to rest counts.
    first = lively[0] if smooth[0] < much * STOPS else 0
    last = lively[-1] if smooth[-1] < much * STOPS else len(smooth) - 1
    return shot[first]["at"], shot[last + 1]["at"]


def halts(shot):
    """Where the movement stops for a moment and goes on, as where two clips were joined: from when, and how many pictures."""
    much = usual(shot)
    out = []
    if much < MOVES * 2:
        return out
    i = 1
    while i < len(shot):
        long = 0
        while i + long < len(shot) and shot[i + long]["moves"] < much * STOPS:
            long += 1
        around = [shot[max(1, i - 6) : i], shot[i + long : i + long + 6]]
        if long and shot[min(i + long, len(shot) - 1)]["at"] - shot[i]["at"] <= 1 and all(len(a) > 2 and statistics.median(p["moves"] for p in a) > much * SLOW for a in around):
            out.append((shot[i]["at"], long))
        i += long + 1
    return out


def some(times):
    """The first few of them."""
    return ", ".join(clock(t) for t in times[:5]) + (f" and {len(times) - 5} more" if len(times) > 5 else "")


def movement(every, shots):
    """What about the movement could be better in a finished video."""
    out = []
    ends = [s[-1]["at"] for s in shots[:-1] if s[-1]["at"] - s[0]["at"] > 0.9 and usual(s) > MOVES * 2 and statistics.median(p["moves"] for p in s[-6:]) < usual(s) * STOPS]
    if ends:
        out.append(f"the movement has already stopped before the cut at {some(ends)}. Cut earlier, while something moves")
    stops = [h for s in shots for h in halts(s)]
    if sum(1 for _, long in stops if long == 1) > max(5, len(every) * 0.03):
        out.append("many single pictures come twice, as when clips with 24 pictures a second are put into a video with 30. Unless it is meant to look like stop motion, give the video as many as the clips have")
    elif stops:
        out.append(f"the movement halts for a moment at {some([at for at, _ in stops])}. Where two clips are joined there, leave out the last pictures of the first one and the first picture of the second")
    return out


def about(file):
    """What somebody has to know about a clip who cuts it together with others."""
    picture, _, container = probe(file)
    every = pictures(file)
    if not every:
        raise Unusable("it has no pictures")
    length = seconds(picture.get("duration")) or seconds(container.get("duration")) or 0.0
    top, _, bottom = str(picture.get("avg_frame_rate") or "0/1").partition("/")
    rate = float(top) / float(bottom or 1) if float(bottom or 1) else 0.0
    shots = shots_of(every)
    out = [f"{length:.1f} seconds, {'%g' % round(rate, 2)} pictures a second"]
    if len(shots) > 1:
        out.append(f"it cuts by itself at {some([s[0]['at'] for s in shots[1:]])}, so it has {len(shots)} shots")
    else:
        lively = alive(every)
        if not lively:
            out.append("nearly nothing moves in it")
        else:
            start, end = lively
            late, early = start - every[0]["at"] > 0.15, every[-1]["at"] - end > 0.15
            dies = f"after {end:.1f} the movement dies away"
            begins = f"before {start:.1f} it has hardly begun"
            out.append(f"use it from {start if late else 0:.1f} to {end if early else length:.1f}: {' and '.join([begins] * late + [dies] * early)}" if late or early else "something moves from the beginning to the end")
        out += [f"the movement halts for a moment at {some([at for at, _ in halts(every)])}"] if halts(every) else []
    few = max(1, round(rate * 0.25))
    first, last = ({k: statistics.mean(p[k] for p in part) for k in "yuv"} for part in (every[:few], every[-few:]))
    out.append("begins with " + " ".join(f"{k}={first[k]:.0f}" for k in "yuv") + ", ends with " + " ".join(f"{k}={last[k]:.0f}" for k in "yuv"))
    return out


def measure(file, args):
    wrong, look = [], []
    picture, sound, container = probe(file)
    width, height = upright(picture)
    length = seconds(picture.get("duration")) or seconds(container.get("duration")) or 0.0

    code, _, said = run("ffmpeg", "-v", "error", "-i", file, "-f", "null", "-")
    # What the empty output says is about times, and not about the file.
    damage = [line for line in said.splitlines() if line.strip() and not line.startswith("[null @") and "Last message repeated" not in line]
    if code or damage:
        wrong.append(f"the file is damaged: {(damage or ['it cannot be read to the end'])[0][:160]}")
    if picture["codec_name"] != "h264" or picture.get("pix_fmt") != "yuv420p":
        wrong.append(f"the picture is {picture['codec_name']} with {picture.get('pix_fmt')}, and has to be h264 with yuv420p")
    if file.lower().endswith((".mp4", ".mov")) and not starts_fast(file):
        wrong.append("it cannot be played before all of it is loaded. Write it with -movflags +faststart")
    if min(width, height) < 720:
        wrong.append(f"it has only {width} by {height} pixels")
    elif min(width, height) < 1080:
        look.append(f"it has {width} by {height} pixels. 1080 on the short side looks better on YouTube")
    if args.shape and abs(width / height / SHAPES[args.shape] - 1) > 0.02:
        wrong.append(f"it is {width} by {height}, which is not {args.shape}")
    if args.seconds and abs(length - args.seconds) > max(2, args.seconds * 0.1):
        look.append(f"it is {length:.1f} seconds long, and {args.seconds:g} were planned")
    if height > width and length > SHORT:
        look.append(f"it is {length:.0f} seconds long, and YouTube takes upright videos up to {SHORT} seconds as Shorts")

    # Small pictures, so that film grain does not count as movement. A calm shot of a face is still far above this.
    seen = "scale=160:-2:flags=area,blackdetect=d=0.1:pix_th=0.08,freezedetect=n=-52dB:d=2"
    heard = ["-af", "silencedetect=noise=-45dB:d=0.3,ebur128=peak=true"] if sound else ["-an"]
    log = run("ffmpeg", "-hide_banner", "-nostats", "-i", file, "-vf", seen, *heard, "-f", "null", "-")[2]
    for start, end in ((float(a), float(b)) for a, b in re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", log)):
        look.append("it begins with a black picture, and that is what people see first" if start < 0.05 else f"the picture is black from {clock(start)} to {clock(end)}")
    for start, end in stretches(log, "freeze"):
        look.append(f"the picture stands still from {clock(start)} to {clock(end or length)}")

    if not sound:
        if not args.silent:
            wrong.append("it has no sound")
    else:
        if sound["codec_name"] != "aac":
            wrong.append(f"the sound is {sound['codec_name']}, and has to be aac")
        lasts = seconds(sound.get("duration")) or length
        if abs(lasts - length) > APART:
            wrong.append(f"the picture is {length:.1f} seconds long and the sound {lasts:.1f}")
        summary = log[log.rfind("Integrated loudness:"):]
        loud = seconds((re.search(r"I:\s+(-?[\d.]+) LUFS", summary) or [None, None])[1])
        peak = seconds((re.search(r"Peak:\s+(-?[\d.]+) dBFS", summary) or [None, None])[1])
        if loud is None or loud <= -60:
            wrong.append("there is nothing to hear")
        else:
            if abs(loud - LOUDNESS) > LOUDNESS_OFF:
                wrong.append(f"it is too {'quiet' if loud < LOUDNESS else 'loud'}: {loud:.1f} LUFS, and {LOUDNESS:g} is right")
            if peak is not None and peak > MOST_PEAK:
                wrong.append(f"the loudest moment is at {peak:+.1f} dB and can crackle. Keep it below -1")
            for start, end in stretches(log, "silence"):
                until = end if end is not None else lasts
                if start < 0.05:
                    look.append(f"nothing is heard for the first {until - start:.1f} seconds")
                elif until > lasts - 0.1:
                    if until - start > 1.5:
                        look.append(f"nothing is heard for the last {until - start:.1f} seconds")
                elif until - start >= 1:
                    look.append(f"nothing is heard from {clock(start)} to {clock(until)}")

    every = pictures(file)
    shots = shots_of(every)
    look += movement(every, shots)
    cuts = cuts_in(every)
    borders = [0.0, *(every[i]["at"] for i in cuts), length]
    longest, begins = max((b - a, a) for a, b in zip(borders, borders[1:]))
    shortest = min(b - a for a, b in zip(borders, borders[1:]))
    facts = [f"{length:.1f} seconds, {width} by {height}", f"about {len(cuts) + 1} shots, the shortest is {shortest:.1f} seconds and the longest {longest:.1f}, from {clock(begins)}" if cuts else "one shot without a cut"]
    return wrong, look, facts, (width, height, length, [(i, every[i]["at"]) for i in cuts])


def sheets(file, name, width, height, length, cuts):
    """Pictures of the video side by side. Returns what is on each."""
    os.makedirs(os.path.dirname(os.path.abspath(name)), exist_ok=True)
    for old in (old for end in ("start", "[0-9][0-9]", "cuts-[0-9][0-9]") for old in glob.glob(f"{glob.escape(name)}-{end}.jpg")):
        os.remove(old)
    tall = height > width
    across, down = (6, 2) if tall else (4, 3)
    tile = "270:480" if tall else "480:270"
    fit = f"scale={tile}:force_original_aspect_ratio=decrease,pad={tile}:-1:-1"
    many = across * down
    every = max(1, math.ceil(length / MOST_PICTURES))

    def lay(kind, pick, grid, *only):
        code, _, error = run("ffmpeg", "-v", "error", "-y", *only, "-i", file, "-an", "-vf", f"{pick},{fit},tile={grid}:padding=6,setpts=N/TB", "-r", "1", "-q:v", "3", *(["-frames:v", "1"] if only else []), f"{name}-{kind}.jpg")
        if code:
            raise Unusable(f"no pictures could be made: {(error.strip().splitlines() or [''])[-1]}")
        return sorted(glob.glob(f"{glob.escape(name)}-{kind.replace('%02d', '[0-9][0-9]')}.jpg"))

    def each(step):
        return f"select='isnan(prev_selected_t)+gte(t-prev_selected_t,{step}-0.001)'"

    out = [f"{made}: the first {min(3, length):.0f} seconds, one picture every {START_EVERY:g}" for made in lay("start", each(START_EVERY), "3x2", "-t", "3")]
    out += [f"{made}: one picture every {every} s, from {clock(i * many * every)}" for i, made in enumerate(lay("%02d", each(every), f"{across}x{down}"))]
    if cuts:
        shown = cuts[: MOST_PICTURES // 2]
        beside = "+".join(f"eq(n,{i - 1})+eq(n,{i})" for i, _ in shown)
        for i, made in enumerate(lay("cuts-%02d", f"select='{beside}'", f"{across}x{down}")):
            here = shown[i * many // 2 : (i + 1) * many // 2]
            out.append(f"{made}: always two that belong together, the last picture before a cut and the first after it, at {', '.join(clock(t) for _, t in here)}")
    return out


def clips(files):
    """What is worth knowing before they are cut together."""
    failed = 0
    for file in files:
        try:
            if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
                raise Unusable("ffmpeg is not installed here")
            said = about(os.path.abspath(file))
        except (Unusable, subprocess.TimeoutExpired) as e:
            failed = 2
            said = [f"cannot be measured: {e if isinstance(e, Unusable) else 'it takes too long'}"]
        print(f"{file}\n" + "\n".join(f"       {line}" for line in said))
    return failed


def main(argv):
    parser = argparse.ArgumentParser(description="Measures a finished video, or single clips before they are cut together.")
    parser.add_argument("video", nargs="+")
    parser.add_argument("--clips", action="store_true", help="these are single clips, in the order of the video: say from where to where each can be used")
    parser.add_argument("--shape", choices=SHAPES, help="what it should be")
    parser.add_argument("--seconds", type=float, help="how long it should be")
    parser.add_argument("--silent", action="store_true", help="it has no sound on purpose")
    parser.add_argument("--sheet", metavar="NAME", help="also make pictures of it, NAME-start.jpg, NAME-01.jpg and NAME-cuts-01.jpg")
    args = parser.parse_args(argv)
    if args.clips:
        return clips(args.video)
    if len(args.video) > 1:
        parser.error("one finished video at a time, or several single clips with --clips")
    name = args.video[0]
    file = os.path.abspath(name)
    try:
        if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
            raise Unusable("ffmpeg is not installed here")
        wrong, look, facts, size = measure(file, args)
        for line in facts:
            print(f"       {line}")
        for line in wrong:
            print(f"wrong: {line}")
        for line in look:
            print(f"look:  {line}")
        if args.sheet:
            for line in sheets(file, args.sheet, *size):
                print(f"       {line}")
            print("       All pictures go from left to right, then to the next row.")
    except (Unusable, subprocess.TimeoutExpired) as e:
        print(f"wrong: {name} cannot be measured: {e if isinstance(e, Unusable) else 'it takes too long'}")
        return 2
    print("Nothing is wrong." if not wrong else f"{len(wrong)} to fix.")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
