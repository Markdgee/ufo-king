"use strict";

// The Media view: new UFO news reports, collected every three hours by scripts/media.py.
const showMedia = (() => {
  const REFRESH = 3 * 60 * 60 * 1000;
  const section = document.getElementById("media");
  const list = document.getElementById("media-list");
  const updated = document.getElementById("media-updated");
  let media, loadedAt = 0;

  function make(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  const day = (iso) => new Date(iso).toLocaleDateString("en-IE", { day: "numeric", month: "long",
    ...(new Date(iso).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });

  function ago(iso) {
    const minutes = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
    const [n, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 2880 ? [Math.round(minutes / 60), "hour"] : [Math.round(minutes / 1440), "day"];
    return n ? `${n} ${unit}${n === 1 ? "" : "s"} ago` : "just now";
  }

  // The publisher's own icon, or its initials if there isn't one.
  function logo({ source, logo: src }) {
    const initials = source.replace(/^The /, "").split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase();
    const box = make("span", { className: "logo" });
    box.setAttribute("aria-hidden", "true");
    if (src) box.append(make("img", { src, alt: "", loading: "lazy", width: 40, height: 40, onerror: () => box.replaceChildren(initials) }));
    else box.append(initials);
    return box;
  }

  const article = (item) => make("li", {},
    make("a", { href: item.url, target: "_blank", rel: "noopener" }, logo(item), make("strong", { textContent: item.title }),
      make("small", { textContent: [item.source, item.country, day(item.date)].filter(Boolean).join(", ") })));

  function draw() {
    updated.textContent = `${media.articles.length} articles from the last 30 days. Updated ${ago(media.updated)}.`;
    list.replaceChildren(...media.articles.map(article));
  }

  async function load() {
    try {
      const response = await fetch("data/media.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      media = await response.json();
      loadedAt = Date.now();
      draw();
    } catch (err) {
      console.error(err);
      if (!media) updated.textContent = "The latest news didn't load. Check your connection and open this page again.";
    }
  }

  document.getElementById("media-back").onclick = () => { location.hash = ""; };
  setInterval(() => { if (!section.hidden) load(); }, REFRESH); // for pages left open

  return (open) => {
    const opening = open && section.hidden;
    section.hidden = !open;
    if (!opening) return;
    if (Date.now() - loadedAt > 10 * 60 * 1000) load(); else draw();
    section.querySelector("h2").focus({ preventScroll: true });
  };
})();
