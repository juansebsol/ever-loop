#!/usr/bin/env python3
"""Measures a finished video, because nobody on a team can watch or hear one.

    python3 check_video.py bread.mp4 --shape 9:16 --seconds 38 --sheet check/bread

It prints one line for everything it finds. "wrong" is never right and has to be
fixed. "look" can be on purpose, so somebody has to decide. It ends with 1 if
something is wrong, and with 2 if it could not measure at all.

With --sheet it also puts pictures of the video side by side: a closer look at
the first three seconds, and then one picture from every second.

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

    cuts = [float(t) for t in re.findall(r"pts_time:([\d.]+)", run("ffmpeg", "-hide_banner", "-nostats", "-i", file, "-an", "-vf", "scale=160:-2:flags=area,select='gt(scene,0.25)',showinfo", "-f", "null", "-")[2])]
    borders = [0.0, *cuts, length]
    longest, begins = max((b - a, a) for a, b in zip(borders, borders[1:]))
    facts = [f"{length:.1f} seconds, {width} by {height}", f"about {len(cuts) + 1} shots, the longest is {longest:.1f} seconds from {clock(begins)}" if cuts else "one shot without a cut"]
    return wrong, look, facts, (width, height, length)


def sheets(file, name, width, height, length):
    """Pictures of the video side by side. Returns what is on each."""
    os.makedirs(os.path.dirname(os.path.abspath(name)), exist_ok=True)
    for old in glob.glob(f"{glob.escape(name)}-start.jpg") + glob.glob(f"{glob.escape(name)}-[0-9][0-9].jpg"):
        os.remove(old)
    tall = height > width
    across, down = (6, 2) if tall else (4, 3)
    tile = "270:480" if tall else "480:270"
    fit = f"scale={tile}:force_original_aspect_ratio=decrease,pad={tile}:-1:-1"
    every = max(1, math.ceil(length / MOST_PICTURES))
    out = []
    for kind, step, first, grid in (("start", START_EVERY, "-t 3".split(), "3x2"), ("%02d", every, [], f"{across}x{down}")):
        pick = f"select='isnan(prev_selected_t)+gte(t-prev_selected_t,{step}-0.001)'"
        code, _, error = run("ffmpeg", "-v", "error", "-y", *first, "-i", file, "-an", "-vf", f"{pick},{fit},tile={grid}:padding=6,setpts=N/TB", "-r", "1", "-q:v", "3", *(["-frames:v", "1"] if first else []), f"{name}-{kind}.jpg")
        if code:
            raise Unusable(f"no pictures could be made: {(error.strip().splitlines() or [''])[-1]}")
        if first:
            out.append(f"{name}-start.jpg: the first {min(3, length):.0f} seconds, one picture every {step:g}")
        else:
            many = across * down
            for i, made in enumerate(sorted(glob.glob(f"{glob.escape(name)}-[0-9][0-9].jpg"))):
                out.append(f"{made}: one picture every {step} s, from {clock(i * many * step)}")
    return out


def main(argv):
    parser = argparse.ArgumentParser(description="Measures a finished video.")
    parser.add_argument("video")
    parser.add_argument("--shape", choices=SHAPES, help="what it should be")
    parser.add_argument("--seconds", type=float, help="how long it should be")
    parser.add_argument("--silent", action="store_true", help="it has no sound on purpose")
    parser.add_argument("--sheet", metavar="NAME", help="also make pictures of it, NAME-start.jpg and NAME-01.jpg")
    args = parser.parse_args(argv)
    file = os.path.abspath(args.video)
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
        print(f"wrong: {args.video} cannot be measured: {e if isinstance(e, Unusable) else 'it takes too long'}")
        return 2
    print("Nothing is wrong." if not wrong else f"{len(wrong)} to fix.")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
