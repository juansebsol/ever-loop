#!/usr/bin/env python3
"""Finds real pictures that a commercial product may use, and cuts things out of them.

    python3 pictures.py find "wood oven bread" --sheet found/oven.jpg
    python3 pictures.py get commons:12345 --out photos/oven.jpg --credits CREDITS.md
    python3 pictures.py cut photos/car.jpg --out photos/car.webp
    python3 pictures.py fit big.png --width 2400 --out photos/big.webp
    python3 pictures.py columns page.png --out page-columns.jpg
    python3 pictures.py beside idea.jpg page.png --out beside.jpg

`find` asks Wikimedia Commons, and Openverse if that finds nothing. It shows only
pictures that may be changed and used commercially. `get` downloads one and
writes the photographer and the license into the credits. `cut` removes the
background, so that a thing can stand on its own. It works without a graphics
card and sends the picture nowhere. `fit` makes a picture lighter. `columns`
and `beside` are for looking at long pages: one in columns, or two versions of
it side by side.

EverLoop mounts this file into the sandbox of teams with a designer. `find` and
`get` need nothing installed. `--sheet` and the others install what they need
the first time, into a folder of their own.

Python 3.10 or newer.
"""

import argparse
import hashlib
import html
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

COMMONS = "https://commons.wikimedia.org/w/api.php"
OPENVERSE = "https://api.openverse.org/v1/images/"
AGENT = "picture-search/1.0"
HOME = os.path.join(os.path.expanduser("~"), ".cache", "pictures")
# BEN2 Base by Prama LLC, under the MIT license. It needs up to 5 GB of memory; BiRefNet is
# better with groups of things, but takes 10 GB, which the sandbox does not have.
MODEL = "https://huggingface.co/PramaLLC/BEN2/resolve/e48a20765fb421d19dcdb0bf3cc61e802ca5ec8f/BEN2_Base.onnx"
MODEL_SHA256 = "22cea62108ff53b7ccc20f7a008bf30494228d84b1687f29ecbe76936a998101"
SIDE = 1024
# Commons only makes these widths.
WIDTHS = (960, 1280, 1920, 3840)
MOST_BYTES = 60_000_000
WAIT = (3, 8, 20)
TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
LICENSES = re.compile(r"^(cc0|pd|public domain|no restrictions|cc[ -]by(-sa)?[ -]\d)", re.I)


class Unusable(Exception):
    """It cannot be done, and the message says why."""


def open_url(url, seconds=40):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=seconds)


def ask(url, params, wait=WAIT):
    """The answer of a library. Asks again when it is busy."""
    for pause in (*wait, None):
        try:
            with open_url(f"{url}?{urllib.parse.urlencode(params)}") as r:
                said = json.load(r)
            if "error" not in said:
                return said
            problem = said["error"].get("info", "it answered with an error")
        except urllib.error.HTTPError as e:
            problem = f"error {e.code}"
            if e.code not in (429, 500, 502, 503, 504):
                break
        except (OSError, ValueError) as e:
            problem = str(e)
        if pause is not None:
            time.sleep(pause)
    raise Unusable(problem)


def plain(text):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", str(text or ""))).split())


def allowed(license_name):
    """Free to change and to use commercially. Licenses with NC or ND are not."""
    return bool(LICENSES.match(license_name)) and not re.search(r"\b(nc|nd)\b", license_name, re.I)


# --------------------------------------------------------------------------
# The two libraries


def of_commons(page):
    info = (page.get("imageinfo") or [{}])[0]
    more = {k: plain(v.get("value")) for k, v in (info.get("extmetadata") or {}).items()}
    if info.get("mime") not in TYPES or not allowed(more.get("LicenseShortName", "")):
        return None
    return {
        "id": f"commons:{page['pageid']}",
        "title": re.sub(r"^File:|\.\w+$", "", page["title"]),
        "by": more.get("Artist") or "unknown",
        "license": more["LicenseShortName"],
        "license_url": more.get("LicenseUrl", ""),
        "page": info["descriptionurl"],
        "width": info["width"],
        "height": info["height"],
        "url": info["url"],
        "small": info.get("thumburl") or info["url"],
        "note": more.get("Restrictions", ""),
    }


COMMONS_ASKS = {
    "action": "query", "format": "json", "formatversion": 2, "prop": "imageinfo", "iiprop": "url|size|mime|extmetadata",
    "iiextmetadatafilter": "LicenseShortName|LicenseUrl|Artist|Restrictions",
}


def search_commons(words, many):
    said = ask(COMMONS, {**COMMONS_ASKS, "generator": "search", "gsrsearch": f"{words} filetype:bitmap", "gsrnamespace": 6, "gsrlimit": min(50, many * 3), "iiurlwidth": 500})
    pages = sorted(said.get("query", {}).get("pages", []), key=lambda p: p.get("index", 0))
    return [x for x in map(of_commons, pages) if x]


def smaller(url):
    """The address of the small one that Commons has of its own pictures."""
    m = re.match(r"(https://upload\.wikimedia\.org/wikipedia/commons/)(\w/\w\w/([^/?]+\.(?:jpe?g|png)))(?:\?.*)?$", url, re.I)
    return m and f"{m[1]}thumb/{m[2]}/500px-{m[3]}"


def of_openverse(x):
    name = {"cc0": "CC0", "pdm": "Public domain"}.get(x["license"]) or f"CC {x['license'].upper()} {x.get('license_version') or ''}".strip()
    if not allowed(name):
        return None
    return {
        "id": f"openverse:{x['id']}",
        "title": plain(x.get("title")) or "Untitled",
        "by": plain(x.get("creator")) or "unknown",
        "license": name,
        "license_url": x.get("license_url") or "",
        "page": x["foreign_landing_url"],
        "width": x.get("width") or 0,
        "height": x.get("height") or 0,
        "url": x["url"],
        "small": smaller(x["url"]) or x.get("thumbnail") or x["url"],
        "note": "",
    }


def search_openverse(words, many):
    said = ask(OPENVERSE, {"q": words, "license_type": "commercial,modification", "page_size": min(20, many * 2)}, wait=(3,))
    return [x for x in map(of_openverse, said.get("results", [])) if x]


def look_up(picture):
    kind, _, number = picture.partition(":")
    if kind == "commons" and number.isdigit():
        found = [of_commons(p) for p in ask(COMMONS, {**COMMONS_ASKS, "pageids": number}).get("query", {}).get("pages", []) if not p.get("missing")]
    elif kind == "openverse" and re.fullmatch(r"[0-9a-f-]{36}", number):
        found = [of_openverse(ask(f"{OPENVERSE}{number}/", {}))]
    else:
        raise Unusable(f'"{picture}" is no picture that `find` printed')
    if not found or not found[0]:
        raise Unusable("that picture is gone, or its license does not allow it")
    return found[0]


# --------------------------------------------------------------------------
# Files


def save(url, most=MOST_BYTES, seconds=120):
    with open_url(url, seconds) as r:
        data = r.read(most + 1)
        kind = r.headers.get_content_type()
    if len(data) > most:
        raise Unusable(f"it is larger than {most // 1_000_000} MB")
    return data, kind


def write(path, data):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)


def need(*packages):
    """Packages in a folder of their own, so that nothing of the product or the system changes."""
    folder = os.path.join(HOME, f"python{sys.version_info[0]}.{sys.version_info[1]}")
    if folder not in sys.path:
        sys.path.insert(0, folder)
    names = {"pillow": "PIL"}
    missing = [p for p in packages if importlib.util.find_spec(names.get(p, p)) is None]
    if missing:
        print(f"Installing {', '.join(missing)}, only this once.", file=sys.stderr)
        done = subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--only-binary", ":all:", "--target", folder, *missing], capture_output=True, text=True)
        importlib.invalidate_caches()
        if done.returncode:
            raise Unusable(f"{', '.join(missing)} could not be installed: {done.stderr.strip()[-300:]}")


def sheet(found, path):
    """All of them on one picture, numbered, so that one look is enough."""
    need("pillow")
    import io

    from PIL import Image, ImageDraw

    across, wide, high, gap = 4, 360, 260, 10
    rows = (len(found) + across - 1) // across
    page = Image.new("RGB", (across * (wide + gap) + gap, rows * (high + 26 + gap) + gap), "white")
    draw = ImageDraw.Draw(page)
    for i, x in enumerate(found):
        at = (gap + (i % across) * (wide + gap), gap + (i // across) * (high + 26 + gap))
        draw.text((at[0], at[1] + 6), f"{i + 1}. {x['title'][:52]}".encode("latin-1", "replace").decode("latin-1"), fill="black")
        try:
            small = Image.open(io.BytesIO(save(x["small"], 8_000_000, 20)[0])).convert("RGB")
            small.thumbnail((wide, high))
            page.paste(small, (at[0], at[1] + 26))
        except Exception as e:
            draw.text((at[0], at[1] + 40), f"no small picture: {type(e).__name__}", fill="black")
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    page.save(path, quality=85)


HEAD = "| File | What it shows | By | License | Source |\n|---|---|---|---|---|\n"
cell = lambda text: str(text).replace("|", "/").replace("\n", " ")


def credit(path, file, x):
    """One line for each file. Getting it again replaces its line."""
    name = os.path.relpath(file, os.path.dirname(os.path.abspath(path)))
    terms = f"[{cell(x['license'])}]({x['license_url']})" if x["license_url"] else cell(x["license"])
    line = f"| `{name}` | {cell(x['title'])} | {cell(x['by'])} | {terms} | [Original]({x['page']}) |\n"
    text = ""
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            text = f.read()
    text = "".join(row for row in text.splitlines(keepends=True) if not row.startswith(f"| `{name}` |"))
    if HEAD in text:
        text = text.replace(HEAD, HEAD + line, 1)
    else:
        text = f"{text.rstrip()}\n\n{HEAD}{line}".lstrip() if text.strip() else f"# Credits\n\n{HEAD}{line}"
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


# --------------------------------------------------------------------------
# Cutting out


def model():
    path = os.path.join(HOME, "cut-out.onnx")
    if not os.path.exists(path):
        print("Getting the model, 223 MB, only this once.", file=sys.stderr)
        os.makedirs(HOME, exist_ok=True)
        part = f"{path}.{os.getpid()}"
        seen = hashlib.sha256()
        try:
            with open_url(MODEL, 120) as r, open(part, "wb") as f:
                while block := r.read(1 << 20):
                    seen.update(block)
                    f.write(block)
            if seen.hexdigest() != MODEL_SHA256:
                raise Unusable("the model that came is not the one that was expected, so it is not used")
            os.replace(part, path)
        finally:
            if os.path.exists(part):
                os.remove(part)
    return path


def free_memory():
    """In GB, where the system tells it."""
    try:
        with open("/proc/meminfo") as f:
            return int(re.search(r"MemAvailable:\s+(\d+) kB", f.read())[1]) / 1e6
    except (OSError, TypeError):
        return None


def mask_of(picture):
    import numpy as np
    import onnxruntime as ort
    from PIL import Image

    small = np.asarray(picture.convert("RGB").resize((SIDE, SIDE), Image.Resampling.LANCZOS), dtype=np.float32) / 255
    options = ort.SessionOptions()
    # Several people share the sandbox and its memory.
    options.enable_cpu_mem_arena = False
    options.intra_op_num_threads = min(4, os.cpu_count() or 1)
    session = ort.InferenceSession(model(), options, providers=["CPUExecutionProvider"])
    out = session.run(None, {session.get_inputs()[0].name: small.transpose(2, 0, 1)[None]})[0][0, 0]
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype("uint8"), "L").resize(picture.size, Image.Resampling.LANCZOS)


def box_of(mask):
    """Where the thing is. Single specks far away from it do not count."""
    from PIL import ImageFilter

    small = mask.copy()
    small.thumbnail((400, 400))
    found = small.point(lambda v: 255 if v > 60 else 0).filter(ImageFilter.MedianFilter(5)).getbbox()
    if not found:
        return None
    by = mask.width / small.width
    left, top, right, bottom = (n * by for n in found)
    return max(0, int(left - 2 * by)), max(0, int(top - 2 * by)), min(mask.width, int(right + 2 * by)), min(mask.height, int(bottom + 2 * by))


def clean_edges(picture, mask):
    """The soft edge still has the color of the background in it. Take the color of the thing right beside it."""
    import numpy as np
    from PIL import Image, ImageFilter

    solid = mask.point(lambda v: 255 if v > 235 else 0)
    rgb = picture.convert("RGB")
    size = max(2, round(max(picture.size) / 500))
    spread = np.asarray(Image.composite(rgb, Image.new("RGB", rgb.size), solid).filter(ImageFilter.GaussianBlur(size)), np.float32)
    weight = np.asarray(solid.filter(ImageFilter.GaussianBlur(size)), np.float32)[..., None] / 255
    near = np.where(weight > 0.02, spread / np.maximum(weight, 0.02), np.asarray(rgb, np.float32))
    keep = np.asarray(solid, np.float32)[..., None] / 255
    return Image.fromarray(np.clip(np.asarray(rgb, np.float32) * keep + near * (1 - keep), 0, 255).astype("uint8"), "RGB")


def cut(source, out, width):
    if not out.lower().endswith((".png", ".webp")):
        raise Unusable("--out has to end in .webp or .png, because only those can be see-through")
    if not os.path.isfile(source):
        raise Unusable(f"there is no file {source}")
    free = free_memory()
    if free is not None and free < 5:
        raise Unusable(f"this needs 5 GB of memory, and only {free:.1f} GB are free. Close browsers and servers first, and run one at a time")
    need("numpy", "pillow", "onnxruntime")
    import numpy as np
    from PIL import Image, ImageOps

    picture = ImageOps.exif_transpose(Image.open(source)).convert("RGB")
    if max(picture.size) > 4000:
        picture.thumbnail((4000, 4000))
    # What is almost gone goes, and what is almost there stays, or a haze is left around it.
    mask = mask_of(picture).point(lambda v: max(0, min(255, round((v - 25) * 255 / 205))))
    box = box_of(mask)
    share = float(np.asarray(mask, np.float32).mean() / 255)
    if not box or share < 0.01:
        raise Unusable("nothing stands out from the background in this picture. Take another one")
    done = clean_edges(picture, mask)
    done.putalpha(mask)
    done = done.crop(box)
    if width and done.width > width:
        done = done.resize((width, round(done.height * width / done.width)), Image.Resampling.LANCZOS)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    done.save(out, **({"quality": 88, "alpha_quality": 95, "method": 6} if out.lower().endswith(".webp") else {"optimize": True}))
    # On a dark and on a light ground, because leftovers show on only one of them.
    small = done.copy()
    small.thumbnail((900, 900))
    check = Image.new("RGB", (small.width * 2, small.height), "#101418")
    check.paste("#f4f4f2", (small.width, 0, small.width * 2, small.height))
    for x in (0, small.width):
        check.paste(small, (x, 0), small)
    check_path = f"{os.path.splitext(out)[0]}-check.jpg"
    check.save(check_path, quality=88)
    print(f"{out}: {done.width} by {done.height}, {os.path.getsize(out) // 1000} KB, {share:.0%} of the picture was kept")
    edges = [name for name, on in (("left", box[0] == 0), ("top", box[1] == 0), ("right", box[2] == picture.width), ("bottom", box[3] == picture.height)) if on]
    if edges:
        print(f"look: it touches the {' and '.join(edges)} edge, so a part of it may be missing in the photo")
    soft = float((np.abs(np.asarray(mask, np.float32) - 127) < 90).mean() / max(share, 0.01))
    if soft > 0.12:
        print("look: large parts are half see-through, so it probably failed. This works for one thing that stands clear of its background, not for a pile of them, glass or smoke. Take another photo")
    print(f"Look at {check_path}: the thing on a dark and on a light ground. Then delete that file.")


# --------------------------------------------------------------------------
# Long pictures of whole pages


def opened(path):
    need("pillow")
    from PIL import Image, ImageOps

    if not os.path.isfile(path):
        raise Unusable(f"there is no file {path}")
    # A page of 1440 by 30,000 is fine, a file made to fill the memory is not.
    Image.MAX_IMAGE_PIXELS = 120_000_000
    try:
        picture = ImageOps.exif_transpose(Image.open(path))
        return picture.convert("RGBA" if picture.mode in ("RGBA", "LA", "P") else "RGB")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as e:
        raise Unusable(f"{path} is too large: {e}") from e


def store(picture, out, quality=86):
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    if out.lower().endswith((".jpg", ".jpeg")):
        from PIL import Image

        if picture.mode != "RGB":
            ground = Image.new("RGB", picture.size, "white")
            ground.paste(picture, (0, 0), picture)
            picture = ground
        picture.save(out, quality=quality, optimize=True, progressive=True)
    elif out.lower().endswith(".webp"):
        picture.save(out, quality=quality, method=6)
    elif out.lower().endswith(".png"):
        picture.save(out, optimize=True)
    else:
        raise Unusable("--out has to end in .jpg, .webp or .png")
    print(f"{out}: {picture.width} by {picture.height}, {os.path.getsize(out) // 1000} KB")


def scaled(picture, width):
    from PIL import Image

    return picture if picture.width == width else picture.resize((width, max(1, round(picture.height * width / picture.width))), Image.Resampling.LANCZOS)


def fit(source, out, width):
    """Lighter, and never larger than it was."""
    picture = opened(source)
    store(scaled(picture, min(width, picture.width)), out)


def columns(source, out, many):
    """One long page as columns to read from left to right, because a long picture is shrunk until nobody can read it."""
    from PIL import Image

    picture = opened(source).convert("RGB")
    gap, over = 24, 40
    many = many or max(1, min(5, round((picture.height / picture.width / 1.1) ** 0.5)))
    high = -(-picture.height // many)
    sheet = Image.new("RGB", (many * (picture.width + gap) - gap, high + (over if many > 1 else 0)), "#ff00ff")
    for i in range(many):
        # A little of the column before, so that nothing is lost between two of them.
        top = max(0, i * high - over)
        sheet.paste(picture.crop((0, top, picture.width, min(picture.height, top + sheet.height))), (i * (picture.width + gap), 0))
    store(scaled(sheet, min(sheet.width, 2400)), out)
    print(f"{many} columns, from left to right")


def beside(first, second, out, part):
    """Two versions of one page, cut into parts at the same share of their height."""
    from PIL import Image

    wide, gap = 960, 24
    pair = [scaled(opened(p).convert("RGB"), wide) for p in (first, second)]
    if not 0.8 < pair[0].height / pair[1].height < 1.25:
        print(f"look: one is {pair[0].height} high and the other one {pair[1].height}, at the same width. So the parts show different sections")
    parts = max(1, round(max(p.height for p in pair) / 1300))
    if part and part > parts:
        raise Unusable(f"there are only {parts} parts")
    name, ending = os.path.splitext(out)
    for i in [part - 1] if part else range(parts):
        cuts = [p.crop((0, p.height * i // parts, wide, p.height * (i + 1) // parts)) for p in pair]
        sheet = Image.new("RGB", (2 * wide + gap, max(c.height for c in cuts)), "#ff00ff")
        for x, c in enumerate(cuts):
            sheet.paste(c, (x * (wide + gap), 0))
        store(sheet, f"{name}-{i + 1}{ending}" if parts > 1 else out)
    print("The first one is on the left, the second one on the right")


# --------------------------------------------------------------------------


def find(words, many, shape, path):
    problems = []
    for name, search in (("Wikimedia Commons", search_commons), ("Openverse", search_openverse)):
        try:
            found = search(words, many)
        except Unusable as e:
            problems.append(f"{name}: {e}")
            continue
        fits = {"wide": lambda x: x["width"] > x["height"], "tall": lambda x: x["height"] > x["width"]}.get(shape, lambda _: True)
        found = [x for x in found if fits(x) and max(x["width"], x["height"]) >= 1200][:many]
        if not found:
            problems.append(f"{name}: nothing that fits")
            continue
        for i, x in enumerate(found):
            print(f"{i + 1}. {x['id']}  {x['title'][:90]}\n   {x['width']} by {x['height']}, {x['license']}, by {x['by'][:60]}{', note: ' + x['note'] if x['note'] else ''}\n   {x['page']}")
        if path:
            sheet(found, path)
            print(f"All of them on one picture: {path}")
        return
    raise Unusable(f"no picture found. {'; '.join(problems)}. Try fewer or other words, in English, or look on the web yourself")


def get(picture, out, credits, width):
    x = look_up(picture)
    url = x["url"]
    if x["id"].startswith("commons:"):
        step = next((w for w in WIDTHS if w >= width), WIDTHS[-1])
        if x["width"] > step:
            pages = ask(COMMONS, {**COMMONS_ASKS, "pageids": x["id"].split(":")[1], "iiurlwidth": step})["query"]["pages"]
            url = pages[0]["imageinfo"][0].get("thumburl") or url
    data, kind = save(url)
    if kind not in TYPES:
        raise Unusable(f"this is no picture but {kind}")
    if os.path.splitext(out)[1].lower().replace(".jpeg", ".jpg") != TYPES[kind]:
        out = os.path.splitext(out)[0] + TYPES[kind]
    write(out, data)
    credit(credits, out, x)
    print(f"{out}: {len(data) // 1000} KB, {x['license']}, by {x['by']}. Written into {credits}.")
    if re.search(r"\bby\b", x["license"], re.I):
        print("Its license asks for the name of the photographer where visitors can find it, such as a page with all credits.")
    if re.search(r"\bsa\b", x["license"], re.I):
        print("A changed version of this picture, such as a cut-out, stays under the same license.")
    if x["note"]:
        print(f"look: {x['note']}. What is shown may be protected, even if the photo is free")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    does = parser.add_subparsers(dest="does", required=True)
    f = does.add_parser("find", help="look for pictures")
    f.add_argument("words")
    f.add_argument("--many", type=int, default=12, choices=range(1, 17), metavar="1-16")
    f.add_argument("--shape", choices=["wide", "tall"])
    f.add_argument("--sheet", help="a JPG with all of them side by side")
    g = does.add_parser("get", help="download one that `find` printed")
    g.add_argument("picture")
    g.add_argument("--out", required=True)
    g.add_argument("--credits", required=True, help="the file with the credits, such as CREDITS.md")
    g.add_argument("--width", type=int, default=1920, help="at least so wide, if the original is (default 1920)")
    c = does.add_parser("cut", help="remove the background")
    c.add_argument("picture")
    c.add_argument("--out", required=True)
    c.add_argument("--width", type=int, help="make it at most so wide")
    s = does.add_parser("fit", help="make a picture lighter for a page")
    s.add_argument("picture")
    s.add_argument("--out", required=True, help=".webp, .jpg or .png")
    s.add_argument("--width", type=int, required=True, help="at most so wide")
    k = does.add_parser("columns", help="cut one long page into columns, so that it can be read")
    k.add_argument("picture")
    k.add_argument("--out", required=True)
    k.add_argument("--many", type=int, choices=range(1, 9), metavar="1-8")
    b = does.add_parser("beside", help="two versions of a page side by side, in parts")
    b.add_argument("first")
    b.add_argument("second")
    b.add_argument("--out", required=True)
    b.add_argument("--part", type=int, choices=range(1, 31), metavar="1-30", help="only this part")
    a = parser.parse_args(argv)
    try:
        if a.does == "find":
            find(a.words, a.many, a.shape, a.sheet)
        elif a.does == "get":
            get(a.picture, a.out, a.credits, a.width)
        elif a.does == "cut":
            cut(a.picture, a.out, a.width)
        elif a.does == "fit":
            fit(a.picture, a.out, a.width)
        elif a.does == "columns":
            columns(a.picture, a.out, a.many)
        else:
            beside(a.first, a.second, a.out, a.part)
    except (Unusable, OSError) as e:
        print(e, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
