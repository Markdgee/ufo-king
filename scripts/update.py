#!/usr/bin/env python3
"""Add new sightings to data/sightings.json. Runs every three hours through .github/workflows/site.yml.

Online it runs with --feed-only: the blog's host refuses page requests from GitHub's computers, so new
sightings get the feed's short summary. Run it without that on a Mac to fill in the full accounts.
Sightings already in the file are kept as they are until they are KEEP_DAYS old, so a source being
down doesn't empty the map.

TO SWAP THE DATA SOURCE: write a function that takes the saved sightings and returns
(source, new or fuller sightings) in the
shape below, then point ACTIVE at it. Nothing in the website needs to change.

source    = {"name", "url", "by" (person to credit)}
sighting  = {"id", "title", "date" (YYYY-MM-DD), "date_kind" ("seen" | "posted"),
             "time" or None, "place", "country" (ISO code), "lat", "lon",
             "precision" ("city" | "region" | "country"),
             "shape" (a key of SHAPES, or "other"), "description", "url",
             "witness": [paragraphs in the witness's own words], may be empty,
             "story": [paragraphs of the source's write-up], may be empty,
             "original": {"name", "url"} for where it was first reported, or None}
"""
import html
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "sightings.json"
KEEP_DAYS = 365
# Places the source puts in the wrong spot, by words in the headline: (place, lat, lon, precision).
FIXES = {
    "Lake Charlevoix": ("Lake Charlevoix, Michigan", 45.236, -85.042, "city"),
    "Volcan de Fuego": ("Volcán de Fuego, Guatemala", 14.4747, -90.8806, "city"),
}
REQUIRED = {"id", "title", "date", "date_kind", "time", "place", "country", "lat", "lon",
            "precision", "shape", "description", "url", "original",
            "witness", "story"}

# First match wins, so specific shapes come before "orb" and "lights".
SHAPES = {
    "triangle": r"triang|chevron|delta formation|\bv[ -](?:formation|shaped?|ufo)|pyramid",
    "disc": r"\bdis[ck]|saucer|dome|acorn",
    "cigar": r"cigar|cylinder|tic ?tac",
    "cube": r"cube|rectang|square",
    "orb": r"\borbs?\b|sphere|\bball\b|\begg\b|oval",
    "lights": r"\blights?\b|glow|bright|streak",
}


def download(url):
    # curl, because python.org builds on macOS ship without root certificates.
    r = subprocess.run(["curl", "-sfL", "--proto", "=https", "--proto-redir", "=https", "--max-time", "30", url],
                       capture_output=True, check=True)
    return r.stdout.decode("utf-8", "replace")


def get_json(url):
    return json.loads(download(url))


def shape_of(title, account=""):
    """Take the shape from the headline, or else from the opening of the witness's account."""
    for k, rx in SHAPES.items():
        if re.search(rx, title, re.I):
            return k
    found = {k: m.start() for k, rx in SHAPES.items() if k != "lights" and (m := re.search(rx, account[:400], re.I))}
    if found:
        return min(found, key=found.get)
    return "lights" if re.search(r"\blights\b", account[:400], re.I) else "other"


# --- Source: UFO Sightings Daily (placeholder) -------------------------------------
# Posts already matched to a place on the map.
# The blog's own feed supplies the longer excerpt.
LOCATED = "https://markdgee.github.io/ai-os-dashboard/data/ufo.json"
BLOG_FEED = "https://www.ufosightingsdaily.com/feeds/posts/default?alt=json&max-results=150"
NOT_A_SIGHTING = (r"shaped cloud|messed up|researcher|out of the ice|ufo history|talks about|dept of war|"
                  r"department of war|gov file|disrupt cell")


def tidy_excerpt(raw):
    """Drop the blog's 'Date / Location / Source' preamble and end on a whole sentence."""
    text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()
    cut_off = len(raw) >= 380 or text.endswith("…")
    m = re.search(r"Source:\s*", text)
    if m:
        rest = text[m.end():]
        # The blog's line breaks are lost, so the source runs straight into the first word.
        glued = re.match(r"(?:.{0,30}?https?://\S*?|.{0,60}?(?:nuforc\.org|report \d+))\s*(?=[A-Z][a-z]*[\s,])", rest)
        text = rest[glued.end():] if glued else re.sub(r"^(?:\S+ - )?https?://\S+\s*", "", rest)
    text = re.sub(r"^\W*NUFORC(?:\.org)?(?: (?:report|sighting)s?)?[\s#\d,.]*(?=[A-Z])", "", text, flags=re.I)
    text = re.sub(r"(?:Source URL:\s*)?https?://\S+\s*", "", text)
    text = re.sub(r"^.{0,80}?[a-z.)](?=(?:A|An|I|In|On|The|This|These|Two|Three|Four|Five) )", "", text)
    text = re.sub(r"^(?:(?:guys|wow),?\s+)+", "", text.strip(" ,.-"), flags=re.I)
    # Skip an opening line like "Now this is a wild one, guys!" when a real sentence follows.
    rest = re.sub(r"^(?:now )?this is (?:an? |mind |unexpected)[^.!?]{0,40}[.!]\s*", "", text, flags=re.I)
    text = rest if len(rest) > 60 else text
    if cut_off:
        end = max(text.rfind(p) for p in (". ", "! ", "? "))
        text = text[:end + 1] if end > 80 else text.rstrip("…").rsplit(" ", 1)[0] + "…"
    return text[:1].upper() + text[1:]


def original_report(raw):
    """Link to the report the blog post is based on. Only the link is kept, not its text."""
    m = re.search(r"nuforc\.org/sighting/\?id=(\d+)", raw) or re.search(r"NUFORC\D{0,30}?(\d{6})(?!\d)", raw)
    if m:
        return {"name": "NUFORC", "url": f"https://nuforc.org/sighting/?id={m[1]}"}
    m = re.search(r"https://ufosighting\.report/sighting/\d+/[a-z0-9-]+", raw)
    if m:
        return {"name": "ufosighting.report", "url": m[0]}
    m = re.search(r"https://www\.reddit\.com/r/\w+/comments/\w+/", raw)
    return {"name": "Reddit", "url": m[0]} if m else None


# Captions, credits and link lines that sit around the text of a post.
NOT_TEXT = re.compile(
    r"^(?:date\b.{0,20}:|locations?\b.{0,20}:|(?:news |url |video )?source\b.{0,8}:|video on |https?://|www\.|scott c|above\b|"
    r"(?:the|this) (?:above |ai )?(?:photo|image)|this (?:is an? )?ai |computer generated|original (?:drawing|photo|video)|"
    r"by$|u/\w+|@\w+|ufos$|100% authentic|nuforc\b.{0,30}$|click |ai (?:image|mock|photo)|ufo (?:ai )?photo|upper and lower photos|actual (?:real )?(?:photo|drawing)|"
    r"watch the original|a post shared by|.{0,60}\b(?:photos?|drawing|video)\b.{0,25}below\b.{0,25}$|.*\(@\w+\)|.*\bSCW$|by u/)", re.I)


# NUFORC's form adds its ticked boxes to the front of an account.
TICKBOXES = re.compile(
    r"^(?:(?:characteristics|lights on object|aura or haze around object|emitted (?:beams|other objects)|changed color|"
    r"left a trail|made a sound|animals reacted|aircraft nearby|possible abduction|"
    r"electrical or magnetic effects)\b[\s,.:]*)+", re.I)


HOUSE_NUMBER = re.compile(r"\b\d{1,5} (?=(?:[NSEW]\.? )?(?:[A-Z][a-z]+ ){1,2}(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Lane|Ln|Court|Ct|Blvd|Boulevard)\b)")
MINUTES = re.compile(r"(\d{1,3})° ?(\d{1,2})['’′] ?(?:(\d{1,2}(?:\.\d+)?)(?:[\"”″]|''|’’) ?)?(?=[NSEW]\b)")
DECIMALS = re.compile(r"(?<![\d.])\d{1,3}\.\d{3,}(?=° ?[NSEW]?|, ?-?\d{1,3}\.\d{3,})|(?<=\d, )-?\d{1,3}\.\d{3,}|(?<=\d,)-?\d{1,3}\.\d{3,}")


def without_exact_location(value):
    """Witnesses sometimes give an address or GPS position: drop house numbers and round to about 10 km."""
    if isinstance(value, str):
        value = HOUSE_NUMBER.sub("", value)
        value = DECIMALS.sub(lambda m: f"{float(m[0]):.1f}", value)
        return MINUTES.sub(lambda m: f"{int(m[1]) + int(m[2]) / 60 + float(m[3] or 0) / 3600:.1f}° ", value)
    return [without_exact_location(v) for v in value] if isinstance(value, list) else value


def read_post(page):
    """Split a post into (witness paragraphs, story paragraphs)."""
    m = re.search(r"<div class='post-body[^>]*>(.*?)<div class='post-footer", page, re.S)
    if not m:
        return [], []
    body = re.sub(r"(?s)<(script|style).*?</\1>", "", m[1])
    body = re.sub(r"\s+", " ", body)
    body = re.sub(r"<br ?/?>|</p>|</div>|</blockquote>", "\n", body)
    text = html.unescape(re.sub(r"<[^>]+>", "", body))
    story, _, witness = re.sub(r"(?i)(?:the )?eye ?witness(?:es)? states?:", "\0", text, count=1).partition("\0")

    def paragraphs(part):
        lines = [re.sub(r"\s+", " ", re.sub(r"https?://\S+", "", ln)).strip() if not NOT_TEXT.match(ln.strip()) else ""
                 for ln in part.split("\n")]
        lines = [ln for ln in lines if len(ln) > 3]
        if lines:
            lines[0] = re.sub(r"^(?:(?:guys|wow),?\s+)+", "", lines[0], flags=re.I)
            lines[0] = TICKBOXES.sub("", re.sub(r"^URL:\s*", "", lines[0])) or lines[0]
            lines[0] = lines[0][:1].upper() + lines[0][1:]
        return lines

    # Quoted accounts end at their last closing quote; what follows is the blogger talking.
    if re.match(r"\s*[\"“]", witness):
        end = max(witness.rfind(q) for q in "\"”")
        witness = witness[:end + 1] if end > 20 else witness
    said = paragraphs(witness)
    if said and said[0][0] in "\"“":  # the page adds its own quote marks
        said[0] = said[0][1:].strip()
        said[-1] = said[-1].rstrip("\"” ")
    return said, paragraphs(story)


def opening(paragraphs, limit=240):
    """The first few whole sentences, up to about `limit` characters."""
    text = " ".join(paragraphs)
    if len(text) <= limit:
        return text
    end = max(text.rfind(p, 0, limit) for p in (". ", "! ", "? "))
    return text[:end + 1] if end > 80 else text[:limit].rsplit(" ", 1)[0].rstrip(",.") + "…"


def blog_placeholder(saved):
    feed_only = "--feed-only" in sys.argv
    have = {s["id"] for s in saved if feed_only or s["witness"] or s["story"]}
    excerpts, times, originals = {}, {}, {}
    for e in get_json(BLOG_FEED)["feed"]["entry"]:
        link = next(l["href"] for l in e["link"] if l["rel"] == "alternate")
        raw = e["summary"]["$t"]
        excerpts[link] = tidy_excerpt(raw)
        originals[link] = original_report(raw)
        t = re.search(r"Date[^:]*:.{0,60}?(\d{1,2}:\d\d ?[ap]\.?m)", raw, re.I)
        times[link] = t[1].upper().replace(".", "") if t else None

    out = []
    for s in get_json(LOCATED)["sightings"]:
        old_year = re.search(r"\b(?:19|20)\d\d\b", s["title"])
        if (s["id"] in have or s["kind"] != "sighting" or s["lat"] is None or re.search(NOT_A_SIGHTING, s["title"], re.I)
                or (old_year and old_year[0] != s["published"][:4])):
            continue
        url = s["url"]
        witness, story = [], []
        if not feed_only:
            try:
                witness, story = read_post(download(url))
            except subprocess.CalledProcessError:
                print(f"Couldn't read {url}; using its summary.")
        summary = excerpts.get(url) or tidy_excerpt(s["summary"])
        place, lat, lon, precision = next((f for words, f in FIXES.items() if words in s["title"]),
                                          (s["place"]["text"], s["lat"], s["lon"], s["geo_precision"]))
        out.append({
            "id": s["id"], "title": s["title"],
            "date": s["sighting_date"] or s["published"][:10],
            "date_kind": "seen" if s["sighting_date"] else "posted",
            "time": times.get(url), "place": place, "country": s["place"]["country"],
            "lat": lat, "lon": lon, "precision": precision,
            "shape": shape_of(s["title"], " ".join(witness) or summary),
            "description": opening(witness or story) or summary,
            "witness": witness, "story": story, "url": url,
            "original": originals.get(url),
        })
    return {"name": "UFO Sightings Daily", "url": "https://www.ufosightingsdaily.com/",
            "by": "Scott Waring"}, out


ACTIVE = blog_placeholder


def main():
    saved = json.loads(OUT.read_text())
    source, new = ACTIVE(saved["sightings"])
    ids = {s["id"] for s in new}
    kept = [s for s in saved["sightings"] if s["id"] not in ids]
    for s in new:
        missing = REQUIRED - s.keys()
        if missing or not s["url"].startswith("https://"):
            sys.exit(f"Bad sighting {s.get('id')}: missing {missing or 'https url'}")
    found = [{k: v if k in ("url", "original") else without_exact_location(v) for k, v in s.items()} for s in new + kept]
    oldest = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%d")
    sightings = sorted((s for s in found if s["date"] >= oldest), key=lambda s: s["date"], reverse=True)
    if sightings != saved["sightings"]:
        part = OUT.with_suffix(".part")
        part.write_text(json.dumps({"updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                                    "source": source, "sightings": sightings}, indent=1, ensure_ascii=False))
        os.replace(part, OUT)
    print(f"{len(sightings)} sightings, {len(new)} new or fuller, from {source['name']}")


if __name__ == "__main__":
    main()
