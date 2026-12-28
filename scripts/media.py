"""Collect new English-language UFO news reports into data/media.json.

Runs every three hours (see README). Only headlines, links and dates are kept, and each one opens on the
publisher's own site. To keep out spam, reports must come from an established publisher. Anything already
collected stays until it is too old, so a source being down for a while doesn't empty the page.
"""
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "media.json"
LOGOS = ROOT / "logos"
NOW = datetime.now(timezone.utc)
KEEP_DAYS = 30
MAX_REPORTS = 80

# Publishers' own feeds, for steady coverage.
FEEDS = {
    "NewsNation": "https://www.newsnationnow.com/space/ufo/feed/",
    "New York Post": "https://nypost.com/tag/ufos/feed/",
    "Liberation Times": "https://www.liberationtimes.com/home?format=rss",
    "Global News": "https://globalnews.ca/tag/ufo/feed/",
    "DefenseScoop": "https://defensescoop.com/tag/uap/feed/",
    "Space.com": "https://www.space.com/feeds/tag/ufos",
    "Live Science": "https://www.livescience.com/feeds/tag/ufos",
}
# GDELT searches news sites worldwide and is free to use with credit.
GDELT = "https://api.gdeltproject.org/api/v2/doc/doc?"
GDELT_QUERY = "(ufo OR ufos) sourcelang:english -domain:ufosightingsdaily.com -domain:funkytaurusmedia.com"
# It returns every kind of site, so only these established publishers are kept.
PUBLISHERS = {
    "reuters.com": "Reuters", "apnews.com": "AP News", "bbc.com": "BBC", "bbc.co.uk": "BBC", "theguardian.com": "The Guardian",
    "independent.co.uk": "The Independent", "telegraph.co.uk": "The Telegraph", "thetimes.com": "The Times",
    "news.sky.com": "Sky News", "itv.com": "ITV News", "rte.ie": "RTÉ", "irishtimes.com": "The Irish Times",
    "independent.ie": "Irish Independent", "thejournal.ie": "The Journal", "dw.com": "DW", "france24.com": "France 24",
    "euronews.com": "Euronews", "aljazeera.com": "Al Jazeera", "jpost.com": "The Jerusalem Post",
    "timesofisrael.com": "The Times of Israel", "cnn.com": "CNN", "cbsnews.com": "CBS News", "nbcnews.com": "NBC News",
    "abcnews.go.com": "ABC News", "npr.org": "NPR", "nytimes.com": "The New York Times", "washingtonpost.com": "The Washington Post",
    "latimes.com": "Los Angeles Times", "usatoday.com": "USA Today", "newsweek.com": "Newsweek", "thehill.com": "The Hill",
    "politico.com": "Politico", "foxnews.com": "Fox News", "military.com": "Military.com", "forbes.com": "Forbes",
    "wired.com": "Wired", "scientificamerican.com": "Scientific American", "popularmechanics.com": "Popular Mechanics",
    "smithsonianmag.com": "Smithsonian", "cbc.ca": "CBC", "ctvnews.ca": "CTV News", "abc.net.au": "ABC Australia",
    "smh.com.au": "The Sydney Morning Herald", "news.com.au": "news.com.au", "nzherald.co.nz": "NZ Herald", "stuff.co.nz": "Stuff",
    "scmp.com": "South China Morning Post", "japantimes.co.jp": "The Japan Times", "straitstimes.com": "The Straits Times",
    "indianexpress.com": "The Indian Express", "hindustantimes.com": "Hindustan Times", "ndtv.com": "NDTV",
    "indiatimes.com": "The Times of India", "thehindu.com": "The Hindu", "dawn.com": "Dawn", "thenews.com.pk": "The News Pakistan",
    "news24.com": "News24", "iol.co.za": "IOL South Africa", "nation.africa": "Nation Africa",
}

# The headline itself has to be about UFOs; many stories only mention them in passing.
ABOUT_UFOS = re.compile(r"\b(ufos?|uaps?|ufology|ufologists?|flying saucers?|unidentified (flying|aerial|anomalous)\b.*)\b", re.I)
NOT_UFOS = re.compile(
    r"\b(album|tour dates|concert|setlist|guitar\w*|bassist|phil mogg|michael schenker|video ?game|gameplay|dlc|roblox|fortnite|"
    r"etf|token|crypto|robot grendizer|ufo robot|catcher|lego|toy|trailer|box office|netflix|episode recap|giveaway|contest|"
    r"horoscope|crossword|mma|ufo ?50)\b", re.I)


def download(url, timeout=25):
    """Return the body, or b"" if the source is unavailable. curl uses the Mac's own certificates."""
    result = subprocess.run(
        ["curl", "-sfL", "--proto", "=https", "--proto-redir", "=https", "-m", str(timeout),
         "-A", "Mozilla/5.0 (compatible; feed-reader)", url], capture_output=True)
    return result.stdout if result.returncode == 0 else b""


def fetch(url, timeout=25):
    return download(url, timeout).decode("utf-8", "replace")


def tag(xml, name):
    m = re.search(rf"(?s)<{name}(?:\s[^>]*)?>(.*?)</{name}>", xml)
    text = re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", m[1], flags=re.S) if m else ""
    return " ".join(html.unescape(html.unescape(text)).split())


def stamp(when):
    return when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def wanted(title):
    letters = [c for c in title if c.isalpha()]
    english = letters and sum(c.isascii() for c in letters) / len(letters) > 0.95
    return bool(english and ABOUT_UFOS.search(title) and not NOT_UFOS.search(title))


def feed_articles(source, url):
    out = []
    for item in re.findall(r"(?s)<item\b.*?</item>", fetch(url)):
        try:
            when = stamp(parsedate_to_datetime(tag(item, "pubDate")))
        except (TypeError, ValueError):
            continue
        out.append({"title": tag(item, "title"), "url": tag(item, "link"), "source": source, "date": when})
    return out


def tidy(title):
    """GDELT puts spaces around punctuation; take them out again."""
    title = " ".join(html.unescape(title).split())
    title = re.sub(r" ([,.:;?!)%])", r"\1", title)
    title = re.sub(r"([($£]) ", r"\1", title)
    title = re.sub(r"(\w) ' (s|t|re|ve|ll|d)\b", r"\1'\2", title)
    title = re.sub(r"(\w) - ([a-z])", r"\1-\2", title)
    return re.sub(r" \| .*$", "", title)


def world_articles(days):
    query = urllib.parse.urlencode({"query": GDELT_QUERY, "mode": "artlist", "maxrecords": 250,
                                    "timespan": f"{days}d", "sort": "datedesc", "format": "json"})
    found = []
    for wait in (0, 15):  # it often refuses a first request when busy
        time.sleep(wait)
        try:
            found = json.loads(fetch(GDELT + query, 45) or "{}").get("articles", [])
        except json.JSONDecodeError:
            continue
        if found:
            break
    out = []
    for a in found:
        name = next((n for d, n in PUBLISHERS.items() if a["domain"] == d or a["domain"].endswith("." + d)), None)
        if name:
            when = datetime.strptime(a["seendate"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            out.append({"title": tidy(a["title"]), "url": a["url"], "source": name,
                        "country": a.get("sourcecountry", ""), "date": stamp(when)})
    return out


IMAGE_TYPES = {b"\x89PNG": "png", b"\xff\xd8\xff": "jpg", b"RIFF": "webp", b"\x00\x00\x01\x00": "ico", b"GIF8": "gif"}


def logo(source, article_url):
    """Save the publisher's own site icon once and return its path, or "" (the page then shows initials)."""
    name = re.sub(r"\W+", "-", source.lower()).strip("-")
    saved = next(LOGOS.glob(f"{name}.*"), None)
    if not saved:
        home = "https://" + urllib.parse.urlsplit(article_url).hostname + "/"
        links = re.findall(r"<link\b[^>]*>", fetch(home, 15), re.I)
        # Home-screen icons are the largest and squarest; the browser tab icon is the fallback.
        links = [k for k in links if re.search(r"apple-touch-icon", k, re.I)] + ["href=/apple-touch-icon.png"] \
            + [k for k in links if re.search(r"rel=[\"']?(?:shortcut )?icon", k, re.I)][::-1] + ["href=/favicon.ico"]
        for link in links[:6]:
            href = re.search(r"href=[\"']?([^\"'\s>]+)", link, re.I)
            image = download(urllib.parse.urljoin(home, html.unescape(href[1])), 10) if href else b""
            kind = next((ext for magic, ext in IMAGE_TYPES.items() if image.startswith(magic)), None)
            if kind and len(image) < 200_000:
                LOGOS.mkdir(exist_ok=True)
                saved = LOGOS / f"{name}.{kind}"
                saved.write_bytes(image)
                break
    return f"logos/{saved.name}" if saved else ""


def merge(items):
    """Newest first, one per link and per headline, nothing older than KEEP_DAYS."""
    oldest, latest = stamp(NOW - timedelta(days=KEEP_DAYS)), stamp(NOW + timedelta(hours=1))
    seen, out = set(), []
    for item in sorted(items, key=lambda i: i["date"], reverse=True):
        headline = re.sub(r"\W+", "", item["title"].lower())[:60]
        if not oldest <= item["date"] <= latest or not wanted(item["title"]) or seen & {item["url"], headline}:
            continue
        seen |= {item["url"], headline}
        out.append(item)
    return out[:MAX_REPORTS]


def main():
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    with ThreadPoolExecutor(6) as pool:
        world = pool.submit(world_articles, 14)
        feeds = [pool.submit(feed_articles, *f) for f in FEEDS.items()]
        found = [a for f in feeds for a in f.result()] + world.result()
        if not found:
            sys.exit("No source answered; keeping the last good copy.")

        # Older finds stay only while their source is still on the lists above.
        trusted = {*FEEDS, *PUBLISHERS.values()}
        found += [a for a in old.get("articles", []) if a["source"] in trusted]
        articles = merge([a for a in found if re.match(r"https?://", a["url"])])
        sites = {a["source"]: a["url"] for a in articles}
        logos = dict(zip(sites, pool.map(logo, sites, sites.values())))
    for a in articles:
        a["logo"] = logos[a["source"]]

    part = OUT.with_suffix(".part")
    part.write_text(json.dumps({"updated": stamp(NOW), "articles": articles}, indent=1, ensure_ascii=False))
    os.replace(part, OUT)
    print(f"{stamp(NOW)} {len(articles)} reports ({len(world.result())} from GDELT)")


if __name__ == "__main__":
    main()
