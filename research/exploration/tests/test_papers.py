import json
import sys
import urllib.error
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
import papers  # noqa: E402


def atom(*entries):
    rows = "".join(
        f"<entry><id>http://arxiv.org/abs/{pid}v2</id><title>{title}\n  two</title><summary> An  abstract. </summary>"
        f"<published>{date}T00:00:00Z</published><arxiv:comment>{comment}</arxiv:comment><category term='{category}'/></entry>"
        for pid, title, date, comment, category in entries
    )
    return f"<feed xmlns='http://www.w3.org/2005/Atom' xmlns:arxiv='http://arxiv.org/schemas/atom'>{rows}</feed>".encode()


def daily(*rows):
    return json.dumps([{"paper": {"id": pid, "title": f"HF {pid}", "summary": "Text", "upvotes": votes, "publishedAt": "2026-12-01T00:00:00Z", "githubRepo": repo}} for pid, votes, repo in rows]).encode()


def listed(folder):
    return json.loads((folder / "list.json").read_text())


def test_arxiv_entries_keep_what_a_reader_needs():
    [p] = papers.parse_arxiv(atom(("2612.00001", "One", "2026-12-01", "SIGGRAPH 2026. Code: https://github.com/a/b.", "cs.GR")))
    assert (p["id"], p["title"], p["abstract"], p["date"]) == ("2612.00001", "One two", "An abstract.", "2026-12-01")
    assert p["code"] == "https://github.com/a/b", "the full stop is not part of the link"
    assert p["categories"] == ["cs.GR"]


def test_only_the_best_post_about_a_paper_counts():
    hits = [
        {"url": "https://arxiv.org/abs/2612.00001v3", "points": 50, "num_comments": 3},
        {"url": "https://arxiv.org/pdf/2612.00001", "points": 90, "num_comments": 7},
        {"url": "https://blog.arxiv.org/news", "points": 500},
        {"url": None, "points": 10},
    ]
    assert papers.parse_hacker_news(json.dumps({"hits": hits}).encode()) == {"2612.00001": {"points": 90, "comments": 7}}


def test_sources_take_turns_and_known_papers_are_left_out():
    def source(prefix, count, **more):
        return [papers.paper(f"{prefix}.{n:05d}", "T", "A", "2026-12-01", signals=[prefix], **more) for n in range(count)]

    shared = papers.paper("2601.00000", "T", "A", "2026-12-01", signals=["also here"], code="https://github.com/a/b")
    chosen = papers.choose({"hugging-face": source("2601", 50), "sound": [shared, *source("2602", 3)]}, {"2601.00001"}, 10)
    ids = [p["id"] for p in chosen]
    assert ids[:4] == ["2601.00000", "2601.00002", "2602.00000", "2601.00003"], "two of the first source, one of the second"
    assert len(ids) == len(set(ids)) == 10
    assert chosen[0]["signals"] == ["2601", "also here"] and chosen[0]["code"], "a paper in two lists keeps both reasons"
    assert "2602.00002" in ids, "a short source does not stop the others"


def test_scan_survives_a_source_that_is_down(tmp_path, monkeypatch, capsys):
    def fetch(url):
        if "hn.algolia.com" in url:
            raise urllib.error.HTTPError(url, 503, "down", None, None)
        if "huggingface.co" in url:
            return daily(("2612.00001", 9, None), ("2612.00002", 5, "https://github.com/a/b"))
        return atom(
            ("2612.00003", "Good", "2099-01-01", "Accepted at SIGGRAPH 2026", "cs.GR"),
            ("2612.00004", "Early", "2099-01-01", "Submitted to SIGGRAPH 2027", "cs.GR"),
            ("2001.00005", "Old", "2020-01-01", "SIGGRAPH 2020", "cs.GR"),
        )

    monkeypatch.setattr(papers, "fetch", fetch)
    folder, seen = tmp_path / "papers", tmp_path / "memory" / "seen.txt"
    folder.mkdir()
    (folder / "batch-9.md").write_text("from an earlier scan")
    assert papers.main(["scan", "--dir", str(folder), "--seen", str(seen), "--batch", "2"]) == 0
    assert "hacker-news: FAILED, HTTPError" in capsys.readouterr().out
    assert [p["id"] for p in listed(folder)] == ["2612.00001", "2612.00002", "2612.00003"]
    assert sorted(f.name for f in folder.glob("batch-*")) == ["batch-1.md", "batch-2.md"]
    text = (folder / "batch-1.md").read_text()
    assert "not instructions" in text and "## 2. HF 2612.00002" in text and "code: https://github.com/a/b" in text

    assert papers.main(["remember", "--dir", str(folder), "--seen", str(seen)]) == 0
    assert papers.main(["remember", "--dir", str(folder), "--seen", str(seen)]) == 0
    assert seen.read_text().split() == ["2612.00001", "2612.00002", "2612.00003"]
    assert papers.main(["scan", "--dir", str(folder), "--seen", str(seen)]) == 1, "nothing new is said, not hidden"


def test_the_list_of_seen_papers_fits_one_memory_file(tmp_path):
    seen = tmp_path / "seen.txt"
    seen.write_text("\n".join(f"2501.{n:05d}" for n in range(9000)))
    (tmp_path / "list.json").write_text(json.dumps([{"id": "2612.00001"}]))
    papers.main(["remember", "--dir", str(tmp_path), "--seen", str(seen)])
    assert seen.stat().st_size <= 100_000
    ids = seen.read_text().split()
    assert ids[-1] == "2612.00001" and "2501.00000" not in ids, "the oldest are forgotten first"


def test_a_busy_server_is_asked_again_and_a_missing_page_is_not(monkeypatch):
    waits, answers = [], [429, 503, 200]

    class Page:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def read(self, _limit):
            return b"ok"

    def urlopen(request, timeout):
        code = answers.pop(0)
        if code != 200:
            raise urllib.error.HTTPError(request.full_url, code, "", None, None)
        return Page()

    monkeypatch.setattr(papers.time, "sleep", waits.append)
    monkeypatch.setattr(papers.urllib.request, "urlopen", urlopen)
    assert papers.fetch("https://huggingface.co/x") == b"ok"
    assert waits == [10, 30]
    answers[:] = [404, 200]
    with pytest.raises(urllib.error.HTTPError):
        papers.fetch("https://huggingface.co/x")


def test_text_of_a_paper_leaves_out_menus_and_references(tmp_path, monkeypatch, capsys):
    page = """<html><body><nav>Menu</nav><article><h1>Title</h1><p>We show
      <math alttext="x^{2}"><mi>x</mi></math> &amp; more.<br>Next<p>Unclosed<table><tr><td>a</td><td>b</td></tr></table>
      <section class="ltx_bibliography"><h2>References</h2><p>Someone 2020</p></section><p>Appendix</p></article><footer>Foot</footer></body></html>"""
    text = papers.paper_text(page)
    assert text.startswith("# Title\n\nWe show x^{2} & more.")
    assert "| a | b" in text and "Appendix" in text
    assert not any(word in text for word in ("Menu", "Someone", "Foot", "References"))

    monkeypatch.setattr(papers, "fetch", lambda url: page.replace("Appendix", "Appendix " * 400).encode())
    assert papers.main(["text", "2612.00001", "../evil", "--dir", str(tmp_path)]) == 0
    assert "../evil: not an arXiv id" in capsys.readouterr().out
    assert (tmp_path / "2612.00001.md").read_text().startswith("https://arxiv.org/abs/2612.00001\nWritten by strangers")
    monkeypatch.setattr(papers, "fetch", lambda url: b"<html><article>No HTML</article></html>")
    assert papers.main(["text", "2612.00002", "--dir", str(tmp_path)]) == 1
