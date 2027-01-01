"use strict";

// One 24x24 glyph per reported shape, shared by the pins, filters and list.
const SHAPES = {
  orb: ["Orb", "M12 4.500a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15Z"],
  triangle: ["Triangle", "M12 3.500 21.500 20h-19Z"],
  lights: ["Lights", "M6 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM18 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"],
  disc: ["Disc", "M1.500 14c0-2.100 4.700-3.800 10.500-3.800S22.500 11.900 22.500 14 17.800 17.800 12 17.800 1.500 16.100 1.500 14ZM6.500 9.500C6.500 6.800 9 5 12 5s5.500 1.800 5.500 4.500c-3.300-.6-7.700-.6-11 0Z"],
  cube: ["Cube", "M4.500 4.500h15v15h-15Z"],
  cigar: ["Cigar", "M3.900 20.100a3 3 0 0 1 0-4.200l12-12a3 3 0 0 1 4.200 4.200l-12 12a3 3 0 0 1-4.200 0Z"],
  other: ["Other", "M12 2.500l2.400 7.100 7.100 2.400-7.100 2.400L12 21.500l-2.400-7.100L2.500 12l7.100-2.400Z"],
};
const PRECISION = {
  region: "This pin marks the state or region, not the exact spot.",
  country: "This pin marks the country, not the exact spot.",
};
const ZOOM = { city: 8, region: 5, country: 3.5 };

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const narrow = matchMedia("(max-width: 760px)");
const filters = { shape: "", days: 0, country: "" };
let data, map, listScroll = 0;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function glyph(shape) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", SHAPES[shape][1]);
  svg.append(path);
  return svg;
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const countryName = (code) => regionNames.of(code);
const formatDate = (iso, options) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-IE", {
    timeZone: "UTC", day: "numeric", month: "long",
    ...(iso.slice(0, 4) !== String(new Date().getFullYear()) && { year: "numeric" }), ...options,
  });

// ---------- filtering ----------
function matches(s, skip) {
  const age = (Date.now() - Date.parse(s.date)) / 864e5;
  return (skip === "shape" || !filters.shape || s.shape === filters.shape)
    && (!filters.days || age <= filters.days)
    && (!filters.country || s.country === filters.country);
}

function applyFilters() {
  const shown = data.sightings.filter((s) => matches(s));
  spotlightShape();
  refreshClear();
  const forShapes = data.sightings.filter((s) => matches(s, "shape"));

  for (const button of $("shapes").children) {
    const shape = button.dataset.shape;
    const n = forShapes.filter((s) => s.shape === shape).length;
    button.lastChild.textContent = `${SHAPES[shape][0]} ${n}`;
    button.setAttribute("aria-pressed", filters.shape === shape);
    button.disabled = n === 0 && filters.shape !== shape;
  }

  $("count").textContent = `${shown.length} of ${data.sightings.length}`;
  $("empty").hidden = shown.length > 0;
  $("list").replaceChildren(...shown.map((s) => el("li", {},
    el("a", { href: `#${s.id}` }, glyph(s.shape),
      el("strong", { textContent: s.title }),
      el("span", { textContent: `${s.date_kind === "seen" ? "Seen" : "Posted"} ${formatDate(s.date)}` })))));

  map?.getSource("sightings")?.setData(geojson(shown));
}

/** Glide the chosen shape to the middle of the grid and enlarge it; the rest fade out in CSS. */
function spotlightShape() {
  const grid = $("shapes");
  grid.classList.toggle("chosen", Boolean(filters.shape));
  for (const button of grid.children) {
    if (button.dataset.shape !== filters.shape) { button.style.transform = ""; continue; }
    const x = grid.clientWidth / 2 - (button.offsetLeft + button.offsetWidth / 2);
    const y = grid.clientHeight / 2 - (button.offsetTop + button.offsetHeight / 2);
    button.style.transform = `translate(${x}px, ${y}px) scale(1.6)`;
  }
}

/** The clear button lights up when a filter is on or the map has been moved from its starting view. */
function refreshClear() {
  let moved = false;
  if (map) {
    const home = homeView(), at = map.getCenter();
    moved = Math.abs(map.getZoom() - home.zoom) > 0.05 || Math.abs(map.getBearing()) > 1 || map.getPitch() > 1
      || at.distanceTo(new maplibregl.LngLat(...home.center)) > 50000;
  }
  $("clear").disabled = !filters.shape && !filters.days && !filters.country && !moved;
}

function setShape(shape) {
  filters.shape = shape;
  $("shape").value = shape;
  applyFilters();
}

function resetFilters() {
  Object.assign(filters, { shape: "", days: 0, country: "" });
  $("when").value = "0";
  $("country").value = "";
  $("shape").value = "";
  applyFilters();
}

// ---------- panel ----------
function setOpen(open) {
  $("panel").classList.toggle("open", open);
  $("grip").setAttribute("aria-expanded", open);
  $("grip").firstChild.textContent = open ? "Show the map" : "Show more";
}

function buildBrowse() {
  const all = data.sightings;
  const counts = Object.keys(SHAPES).map((k) => [k, all.filter((s) => s.shape === k).length]);
  const top = counts.filter(([k]) => k !== "other").sort((a, b) => b[1] - a[1])[0][0];
  const codes = [...new Set(all.map((s) => s.country))].sort((a, b) => countryName(a).localeCompare(countryName(b)));

  const plural = top === "lights" ? "Lights" : `${SHAPES[top][0]}s`;
  $("stats").textContent = `${all.length} reported UFO sightings from the last 12 months, across ${codes.length} countries and territories. `
    + `${plural} are reported most. The latest is from ${formatDate(all[0].date)}.`;

  $("shapes").append(...counts.filter(([, n]) => n).map(([shape]) => {
    const button = el("button", { type: "button" }, glyph(shape), el("span"));
    button.dataset.shape = shape;
    button.onclick = () => setShape(filters.shape === shape ? "" : shape);
    return button;
  }));
  $("shape").append(...[...$("shapes").children].map((b) => new Option(SHAPES[b.dataset.shape][0], b.dataset.shape)));
  $("shape").onchange = (e) => setShape(e.target.value);
  new ResizeObserver(spotlightShape).observe($("shapes"));
  $("country").append(...codes.map((c) => new Option(countryName(c), c)));
  $("when").onchange = (e) => { filters.days = Number(e.target.value); applyFilters(); };
  $("country").onchange = (e) => {
    filters.country = e.target.value;
    applyFilters();
    fitTo(data.sightings.filter((s) => matches(s)));
  };
  $("reset").onclick = resetFilters;
  $("clear").onclick = () => {
    resetFilters();
    if (location.hash) location.hash = "";
    map?.flyTo({ ...homeView(), bearing: 0, pitch: 0, animate: !calm, duration: 1400 });
    if (!calm) $("clear").firstElementChild.animate(
      [{ transform: "none" }, { transform: "rotate(-360deg)" }], { duration: 600, easing: "cubic-bezier(.3, 0, .2, 1)" });
  };
  // The filters stay on screen while a sighting is open, so using one goes back to the list.
  $("filters").addEventListener("change", () => { if (location.hash) location.hash = ""; });
  $("grip").onclick = () => setOpen(!$("panel").classList.contains("open"));

  $("about").append(
    el("p", { textContent: "These are reports, not proof. Nobody has verified them, and many sightings turn out to be satellites, aircraft or planets." }),
    el("p", {}, `Reports shared by ${data.source.by}, `, el("a", { href: data.source.url, target: "_blank", rel: "noopener", textContent: data.source.name }), "."));
}

// Accounts often arrive as one long block; break them every few sentences.
function readable(paragraphs) {
  return paragraphs.flatMap((text) => {
    const chunks = [""];
    for (const sentence of text.split(/(?<=[.!?]["”]?) +(?=["“]?[A-Z0-9])/)) {
      if (chunks.at(-1).length > 280) chunks.push("");
      chunks[chunks.length - 1] += (chunks.at(-1) && " ") + sentence;
    }
    return chunks.map((chunk) => el("p", { textContent: chunk }));
  });
}

function showDetail(s) {
  const facts = [["Where", s.place], [s.date_kind === "seen" ? "Seen" : "Posted", formatDate(s.date, { year: "numeric" })]];
  if (s.time) facts.push(["Time", s.time]);
  facts.push(["Shape", SHAPES[s.shape][0]]);

  const back = el("button", { type: "button", className: "back", textContent: "Back to all sightings" });
  back.onclick = () => { location.hash = ""; };
  const heard = s.witness.length > 0;
  const full = heard ? s.witness : s.story;
  const speaker = heard ? "What the witness said" : `How ${data.source.by} tells it`;
  const account = el("div", { id: "account" }, el("p", { textContent: s.description }));
  const more = el("button", { type: "button", className: "more", textContent: "Read full sighting" });
  more.hidden = !full.length;  // some have only a short summary
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", "account");
  more.onclick = () => {
    const open = more.getAttribute("aria-expanded") === "false";
    more.setAttribute("aria-expanded", open);
    more.textContent = open ? "Show less" : "Read full sighting";
    account.replaceChildren(...(open ? readable(full) : [el("p", { textContent: s.description })]));
    if (open && heard && s.story.length) {
      account.append(el("h3", { textContent: `${data.source.by}'s view` }), ...readable(s.story));
    }
    if (open) setOpen(true);
    else $("panel").scrollTop = 0;
  };

  const credit = el("p", { className: "note" }, `Report shared by ${data.source.by}, `,
    el("a", { href: s.url, target: "_blank", rel: "noopener", textContent: data.source.name }),
    s.original ? `. First reported on ${s.original.name}.` : ".");
  $("detail").replaceChildren(back, glyph(s.shape),
    el("h2", { textContent: s.title }),
    el("dl", {}, ...facts.flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })])),
    el("h3", { textContent: speaker }), account, more, credit);
  if (PRECISION[s.precision]) $("detail").append(el("p", { className: "note", textContent: PRECISION[s.precision] }));
}

// The address holds the open sighting, so links can be shared and Back works.
function route(event) {
  const s = data.sightings.find((x) => x.id === location.hash.slice(1));
  const wasOpen = !$("detail").hidden;
  if ((s || location.hash === "#media") && !$("browse").hidden) listScroll = $("panel").scrollTop;
  $("browse").hidden = !!s;
  $("detail").hidden = !s;
  if (s) showDetail(s);
  const media = location.hash === "#media";
  if (media) $("browse").hidden = true;
  showMedia(media);
  if (event) setOpen(media);
  $("panel").scrollTop = s || media ? 0 : listScroll;
  if (s && event) $("detail").firstChild.focus({ preventScroll: true });
  map?.getSource("selected")?.setData(geojson(s ? [s] : []));
  if (s && map) {
    fly({ center: [s.lon, s.lat], zoom: ZOOM[s.precision], duration: 2400,
      easing: (t) => 1 - (1 - t) ** 3 }); // quick at first, then a slow settle while the detail draws
  }
  else if (map && event && wasOpen) fly({ ...homeView(), duration: 1400 });
}

// ---------- map ----------
function geojson(sightings) {
  return {
    type: "FeatureCollection",
    features: sightings.map((s) => ({
      type: "Feature", properties: { id: s.id, shape: s.shape },
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    })),
  };
}

// Sightings in the same town share coordinates; nudge repeats so each pin can be clicked.
function separate(sightings) {
  const seen = {};
  for (const s of sightings) {
    const key = `${s.lat},${s.lon}`;
    const n = seen[key] = (seen[key] ?? -1) + 1;
    if (n) { s.lat += 0.03 * Math.sin(n * 2.4); s.lon += 0.03 * Math.cos(n * 2.4); }
  }
}

function pinImage(shape) {
  const size = 80;
  const ctx = el("canvas", { width: size, height: size }).getContext("2d");
  ctx.translate(16, 16);
  ctx.scale(2, 2);
  const path = new Path2D(SHAPES[shape][1]);
  ctx.shadowColor = "#ff9a2e";
  ctx.shadowBlur = 16;
  ctx.fillStyle = "#ffb657";
  ctx.fill(path);
  ctx.shadowBlur = 5;
  ctx.fillStyle = "#ffe3b8";
  ctx.fill(path);
  return ctx.getImageData(0, 0, size, size);
}

// Zoomed out, the map draws a light outline stored with the site. The detailed tiles
// are slow to process at that scale, so they only join in from DETAIL onwards. The outline
// stays underneath them, with main roads, lakes and cities also stored with the site,
// so there is always a map to look at while they load. Past FINEST
// the same tiles are enlarged, so zooming in further never waits for a download.
const DETAIL = 5;
const FINEST = 7;

function mapStyle() {
  const kind = (k) => ["==", ["get", "kind"], k];
  const boundary = (level) => ["all", ["==", ["get", "admin_level"], level], ["!=", ["get", "maritime"], 1]];
  const classes = (...names) => ["in", ["get", "class"], ["literal", names]];
  const outline = (id, type, k, extra) => ({ id, type, source: "outline", filter: kind(k), ...extra });
  const local = (id, type, k, extra) => ({ id, type, source: "local", filter: kind(k), minzoom: DETAIL, ...extra });
  const detail = (id, type, layer, extra) => ({ id, type, source: "world", "source-layer": layer, minzoom: DETAIL, ...extra });
  const line = (color, width) => ({ paint: { "line-color": color, "line-width": width } });
  const label = (field, size, color) => ({
    layout: { "text-field": field, "text-font": ["Noto Sans Regular"], "text-size": size, "text-max-width": 8 },
    paint: { "text-color": color, "text-halo-color": "#1a1742", "text-halo-width": 1.2 },
  });
  const placeName = ["coalesce", ["get", "name:en"], ["get", "name"]];
  const road = line("#413a87", ["interpolate", ["linear"], ["zoom"], 6, 0.5, 12, 3]);
  const water = { paint: { "fill-color": "#141136" } };
  const state = line("#3d377d", 0.7);
  const country = line("#5a52a8", 0.9);
  const countrySize = ["interpolate", ["linear"], ["zoom"], 1, 10, 5, 15];

  const names = label(["get", "name"], countrySize, "#a7a1dc");
  names.layout["symbol-sort-key"] = ["get", "rank"];
  const cities = label(["get", "name"], 13, "#a7a1dc");
  cities.layout["symbol-sort-key"] = ["get", "rank"];
  return {
    version: 8,
    projection: { type: "globe" },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      outline: { type: "geojson", data: "data/world.json", maxzoom: FINEST, attribution: "Natural Earth" },
      local: { type: "geojson", data: { type: "FeatureCollection", features: [] }, maxzoom: FINEST }, // filled once the map is up
      world: { type: "vector", url: "https://tiles.openfreemap.org/planet", maxzoom: FINEST },
    },
    sky: { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.7, 5, 0.4, 7, 0] },
    layers: [
      { id: "sea", type: "background", paint: { "background-color": "#141136" } },
      outline("outline-land", "fill", "land", { paint: { "fill-color": "#2b2662" } }),
      outline("outline-lakes", "fill", "water", water),
      local("local-lakes", "fill", "lake", water),
      local("local-roads", "line", "road", road),
      outline("outline-states", "line", "state", { ...state, minzoom: 3 }),
      outline("outline-countries", "line", "country", country),
      // The tiles only draw water, so this is their land. It covers the outline once they have arrived.
      { id: "detail-land", type: "background", minzoom: DETAIL,
        paint: { "background-color": "#2b2662", "background-opacity": 0, "background-opacity-transition": { duration: 250 } } },
      detail("water", "fill", "water", water),
      detail("roads", "line", "transportation", { filter: classes("motorway", "trunk", "primary"), ...road, minzoom: 6 }),
      detail("states", "line", "boundary", { filter: boundary(4), ...state }),
      detail("countries", "line", "boundary", { filter: boundary(2), ...country }),
      local("local-cities", "symbol", "city", cities),
      detail("towns", "symbol", "place", { filter: classes("town", "village"), ...label(placeName, 12, "#8f89c9"), minzoom: 8 }),
      detail("cities", "symbol", "place", { filter: classes("city"), ...label(placeName, 13, "#a7a1dc") }),
      outline("outline-names", "symbol", "name", { ...names, maxzoom: DETAIL }),
      detail("country-names", "symbol", "place", { filter: classes("country"), ...label(placeName, countrySize, "#a7a1dc"), maxzoom: 7 }),
    ],
  };
}

/** Swaps the built-in map for the detailed tiles once all those in view are ready, and back while more load. */
function blendDetail() {
  let shown = false;
  const update = () => {
    const ready = map.getZoom() >= map.getSource("world").minzoom && map.isSourceLoaded("world") && (shown // tiles that failed are empty
      || ["water", "transportation"].some((sourceLayer) => map.querySourceFeatures("world", { sourceLayer }).length > 0));
    if (ready === shown) return;
    shown = ready;
    map.setPaintProperty("detail-land", "background-opacity", ready ? 1 : 0);
    map.setPaintProperty("local-cities", "text-opacity", ready ? 0 : 1);
  };
  map.on("sourcedata", (e) => { if (e.sourceId === "world") update(); });
  map.on("move", update);
  map.on("idle", update);
}

/** Flies somewhere, loading detailed tiles only for the destination and not for every level on the way. */
function fly(options) {
  const world = map.getSource("world");
  if (options.zoom >= DETAIL) warm(options.center, options.zoom);
  map.flyTo({ ...options, animate: !calm }); // this ends any flight under way, so the lines below come after it
  world.minzoom = Math.max(DETAIL, Math.min(FINEST, Math.floor(options.zoom < DETAIL ? FINEST : options.zoom)));
  if (map.isMoving()) map.once("moveend", () => { world.minzoom = DETAIL; });
  else world.minzoom = DETAIL;
}

/** Downloads the tiles for a place the map is about to fly to, so they are waiting when it lands. */
const warmed = new Set();
function warm([lon, lat], zoom) {
  const template = map.getSource("world")?.tiles?.[0];
  const z = Math.min(FINEST, Math.floor(zoom));
  if (!template || z < DETAIL) return;
  const count = 2 ** z;
  const size = 512 * 2 ** (zoom - z);
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const left = (width + map.getPadding().left) / 2; // the panel pushes the centre to the right
  const x = (lon + 180) / 360 * count;
  const y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * count;
  for (let col = Math.floor(x - left / size); col <= x + (width - left) / size; col++) {
    for (let row = Math.max(0, Math.floor(y - height / 2 / size)); row <= Math.min(count - 1, y + height / 2 / size); row++) {
      const url = template.replace("{z}", z).replace("{x}", (col + count) % count).replace("{y}", row);
      if (warmed.has(url)) continue;
      warmed.add(url);
      fetch(url).then((response) => response.arrayBuffer()).catch(() => warmed.delete(url));
    }
  }
}

function fitTo(sightings) {
  if (!map || !sightings.length) return;
  const bounds = new maplibregl.LngLatBounds();
  sightings.forEach((s) => bounds.extend([s.lon, s.lat]));
  map.fitBounds(bounds, { padding: 60, maxZoom: 6, animate: !calm });
}

/**
 * Distance scale in kilometres and miles, redrawn as the map moves. MapLibre's own scale measures at the
 * middle of the canvas, which is off to one side of the globe here because the panel covers part of it.
 */
function scaleBars(maxWidth = 110) {
  const bars = [0, 1].map(() => el("div", { className: "maplibregl-ctrl-scale" }));
  const box = el("div", { className: "maplibregl-ctrl scale" }, ...bars);
  const draw = (bar, metresPerPixel, size, unit) => {
    const most = maxWidth * metresPerPixel / size;
    const power = 10 ** Math.floor(Math.log10(most));
    const round = [5, 3, 2, 1].find((n) => n * power <= most) * power;
    bar.style.width = `${Math.round(round * size / metresPerPixel)}px`;
    bar.textContent = `${round.toLocaleString("en-IE")} ${unit}`;
  };
  let map;
  const update = () => {
    const { x, y } = map.project(map.getCenter());
    const across = map.unproject([x - maxWidth / 2, y]).distanceTo(map.unproject([x + maxWidth / 2, y]));
    const perPixel = across / maxWidth;
    if (!(perPixel > 0)) return;
    draw(bars[0], perPixel, ...(across >= 1000 ? [1000, "km"] : [1, "m"]));
    draw(bars[1], perPixel, ...(across >= 1609.344 ? [1609.344, "mi"] : [0.3048, "ft"]));
  };
  return {
    onAdd(m) { map = m; map.on("move", update); map.on("resize", update); update(); return box; },
    onRemove() { map.off("move", update); map.off("resize", update); box.remove(); },
  };
}

const homeView = () => ({ center: [-88, 34], zoom: narrow.matches ? 1.7 : 3 });

function buildMap() {
  const start = homeView();
  maplibregl.setWorkerCount(2); // so the pins never queue behind the map itself
  try {
    map = new maplibregl.Map({
      container: "map", style: mapStyle(), minZoom: 0.8, maxZoom: 13, attributionControl: { compact: true },
      ...start, ...(calm ? {} : { center: [-10, 20], zoom: start.zoom - 0.6 }),
    });
  } catch (err) {
    console.error(err);
    map = null;
    $("map-error").hidden = false;
    return;
  }
  const setPadding = () => map.setPadding({ left: narrow.matches ? 0 : 400, top: 0, right: 0, bottom: 0 });
  setPadding();
  narrow.onchange = setPadding;
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.addControl(scaleBars(), "bottom-right");
  map.on("moveend", refreshClear);

  map.once("style.load", () => {
    blendDetail();
    map.once("idle", () => map.getSource("local").setData("data/detail.json"));
    for (const shape in SHAPES) map.addImage(shape, pinImage(shape), { pixelRatio: 2 });
    map.addSource("sightings", {
      type: "geojson", data: geojson(data.sightings.filter((s) => matches(s))), cluster: true, clusterRadius: 38, clusterMaxZoom: 9,
    });
    const single = ["!", ["has", "point_count"]];
    const bySize = (a, b) => ["interpolate", ["linear"], ["get", "point_count"], 2, a, 30, b];
    map.addLayer({ id: "cluster-glow", type: "circle", source: "sightings", filter: ["has", "point_count"],
      paint: { "circle-color": "#ff9a2e", "circle-radius": bySize(28, 62), "circle-blur": 1, "circle-opacity": 0.65 } });
    map.addLayer({ id: "clusters", type: "circle", source: "sightings", filter: ["has", "point_count"],
      paint: { "circle-color": "#ffb657", "circle-radius": bySize(13, 24) } });
    map.addLayer({ id: "cluster-count", type: "symbol", source: "sightings", filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 14, "text-allow-overlap": true },
      paint: { "text-color": "#100e2b" } });
    map.addLayer({ id: "pins", type: "symbol", source: "sightings", filter: single,
      layout: { "icon-image": ["get", "shape"], "icon-allow-overlap": true } });
    // The open sighting gets its own unclustered pin so it never hides inside a group.
    map.addSource("selected", { type: "geojson", data: geojson([]) });
    map.addLayer({ id: "selected-ring", type: "circle", source: "selected",
      paint: { "circle-radius": 24, "circle-color": "#1f1b4d", "circle-stroke-color": "#f1efff", "circle-stroke-width": 2 } });
    map.addLayer({ id: "selected-pin", type: "symbol", source: "selected",
      layout: { "icon-image": ["get", "shape"], "icon-allow-overlap": true, "icon-ignore-placement": true } });

    map.on("click", "clusters", async (e) => {
      const cluster = e.features[0];
      const zoom = 0.4 + await map.getSource("sightings").getClusterExpansionZoom(cluster.properties.cluster_id);
      fly({ center: cluster.geometry.coordinates, zoom, duration: 1100 });
    });
    map.on("click", "pins", (e) => { location.hash = e.features[0].properties.id; });
    for (const layer of ["clusters", "pins"]) {
      map.on("mouseenter", layer, () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; });
    }

    if (!$("detail").hidden) route(); // opened from a link to one sighting
    else if (!calm) map.easeTo({ ...start, duration: 2600 });
  });
}

// ---------- start ----------
async function start() {
  try {
    const response = await fetch("data/sightings.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (err) {
    console.error(err);
    $("stats").textContent = "The sightings didn't load. Check your connection and refresh the page.";
    return;
  }
  separate(data.sightings);
  buildBrowse();
  applyFilters();
  buildMap();
  route();
  addEventListener("hashchange", route);
}
start();
