// Inside 695 Maps: Owlbear Rodeo extension popover. Lists the published battle maps and uploads one as a ready-to-play scene.
// Config comes from <script type="application/json" id="cfg"> in the page: {"lists":[{"label","url","gmOnly"}]}; each url is a map
// index (schema inside695.obr_maps/1, docs/tools/owlbear.md) and the PNG names in it are relative to the index's own folder.
// Loud failure: every failure shows a visible FAILED line naming what failed and is also logged to the console; nothing falls back.
import OBR, { buildImage, buildImageUpload, buildLine, buildSceneUpload, buildShape, buildText } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";

const SCHEMA = "inside695.obr_maps/1";
const $ = (id) => document.getElementById(id);

function fail(what, err) {
  const msg = `FAILED: ${what}: ${err && err.message ? err.message : err}`;
  console.error(msg, err);
  const box = $("error");
  box.textContent = msg;
  box.hidden = false;
}

function clearError() { $("error").hidden = true; $("status").textContent = ""; }

// Contract check on read: reject anything that is not exactly the documented shape rather than guessing.
function validateIndex(idx, where) {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  if (!idx || idx.schema !== SCHEMA) bad(`schema is not ${SCHEMA}`);
  if (!Array.isArray(idx.sites)) bad("sites is not a list");
  for (const s of idx.sites) {
    if (!s.site_id || !s.name || !Array.isArray(s.sheets) || !s.sheets.length) bad(`site ${s.site_id}: needs name and sheets`);
    for (const m of s.sheets) {
      if (!Number.isInteger(m.sheet) || !m.title || !/^[\w.-]+\.png$/.test(m.file || "")) bad(`site ${s.site_id}: bad sheet entry`);
      if (!(m.px_per_square > 0) || !(m.ft_per_square > 0)) bad(`${m.file}: px_per_square and ft_per_square must be positive`);
      // Optional, GM index only (docs/tools/owlbear.md): the player-view image and the zombie groups of the sheet.
      if (m.player_file !== undefined && !/^player\/[\w.-]+\.png$/.test(m.player_file)) bad(`${m.file}: bad player_file ${m.player_file}`);
      if ((m.walls === undefined) !== (m.doors === undefined)) bad(`${m.file}: walls and doors must come together`);
      if (m.walls !== undefined) {
        if (!Array.isArray(m.walls) || !Array.isArray(m.doors)) bad(`${m.file}: walls and doors must be lists`);
        for (const w of m.walls) if (!Array.isArray(w) || w.length !== 4 || !w.every(Number.isFinite)) bad(`${m.file}: bad wall ${JSON.stringify(w)}`);
        for (const d of m.doors) if (!d.id || !["x1", "y1", "x2", "y2"].every((k) => Number.isFinite(d[k]))) bad(`${m.file}: bad door ${JSON.stringify(d)}`);
      }
      if (m.zombies !== undefined && !Array.isArray(m.zombies)) bad(`${m.file}: zombies is not a list`);
      for (const z of m.zombies || []) {
        if (!z.zone || !Number.isInteger(z.count) || z.count < 1 || typeof z.x !== "number" || typeof z.y !== "number") bad(`${m.file}: bad zombie group ${JSON.stringify(z)}`);
      }
    }
  }
  return idx;
}

async function loadList(list) {
  const url = new URL(list.url, document.baseURI);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return { ...list, base: new URL(".", url), idx: validateIndex(await res.json(), url.href) };
}

// The scene upload stamps the base map with a zIndex of "now" (~1.8e12), so a GM map left at a small zIndex sits UNDER the opaque base and is never
// seen (found live, 2026-12-03). GM_Z is far above any timestamp so the GM map always draws over the base.
const GM_Z = 1e15;
const SCENE_DPI = 150;   // Owlbear scene units per grid square; an image's own grid dpi scales it to this

async function pngFile(url, name) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  // Owlbear needs a File built in this page, not a handle from elsewhere (its documented browser-security workaround).
  return new File([await res.arrayBuffer()], name, { type: "image/png" });
}

// Dynamic Fog (Owlbear's own extension, v1.1.0) stores a wall as a LINE item on the FOG layer and a door as an entry in that line's metadata
// (found live by drawing both by hand, 2026-12-03; docs/tools/owlbear.md). Positions are scene units: SCENE_DPI per square, from the sheet's top-left.
export const DF_DOORS_KEY = "rodeo.owlbear.dynamic-fog/doors";
const DF_STROKE = { strokeColor: "#222222", strokeWidth: 5 };   // what the extension's own line tool writes

function fogLine(x1, y1, x2, y2, name, metadata) {
  const b = buildLine().name(name).layer("FOG").startPosition({ x: 0, y: 0 }).endPosition({ x: (x2 - x1) * SCENE_DPI, y: (y2 - y1) * SCENE_DPI })
    .position({ x: x1 * SCENE_DPI, y: y1 * SCENE_DPI }).strokeColor(DF_STROKE.strokeColor).strokeWidth(DF_STROKE.strokeWidth);
  return (metadata ? b.metadata(metadata) : b).build();
}

// Walls (zone edges with door/archway gaps already cut) and doors (a short line carrying one closed door that spans the whole line).
// A locked door is only named so (Dynamic Fog has no lock): the name carries the lock id for the GM.
export function fogItems(m) {
  const items = (m.walls || []).map(([x1, y1, x2, y2], i) => fogLine(x1, y1, x2, y2, `Wall ${i + 1}`));
  for (const d of m.doors || []) {
    const len = Math.hypot(d.x2 - d.x1, d.y2 - d.y1) * SCENE_DPI;
    items.push(fogLine(d.x1, d.y1, d.x2, d.y2, `Door ${d.id} (${d.kind}${d.lock ? ", LOCKED: " + d.lock : ""})`,
      { [DF_DOORS_KEY]: [{ open: false, start: { distance: 0, index: 0 }, end: { distance: len, index: 0 } }] }));
  }
  return items;
}

// Zombie marker: a dark disc (2 squares across, red rim) with a bold red "Z xN" on it, attached so dragging the disc moves the text.
// Hidden from players, TEXT layer, centred on the zone's label point.
export const MARKER_SIZE = 2 * SCENE_DPI;
function zombieMarker(z) {
  // A CIRCLE shape is positioned by its CENTRE (found live 2026-12-03: positioning it by top-left put the disc one square up-left of its
  // text), while a TEXT item is positioned by its top-left corner. Text size: bold Roboto is ~0.62 em per glyph, so size the font so the
  // label spans ~90% of the disc diameter, capped at half the disc.
  const cx = z.x * SCENE_DPI, cy = z.y * SCENE_DPI, label = `Z x${z.count}`;
  const fs = Math.round(Math.min(MARKER_SIZE / 2, (MARKER_SIZE * 0.9) / (0.62 * label.length)));
  const disc = buildShape().shapeType("CIRCLE").width(MARKER_SIZE).height(MARKER_SIZE).fillColor("#1a1a1a").fillOpacity(0.9)
    .strokeColor("#e11d1d").strokeWidth(10).name(`Zombies x${z.count} marker – zone ${z.zone}`).layer("TEXT")
    .position({ x: cx, y: cy }).visible(false).build();
  const text = buildText().textType("PLAIN").plainText(label).name(`Zombies x${z.count} – zone ${z.zone}`).width(MARKER_SIZE).height(MARKER_SIZE)
    .fontSize(fs).fontWeight(900).lineHeight(1).fillColor("#ff2a2a").strokeColor("#000000").strokeWidth(6).textAlign("CENTER").textAlignVertical("MIDDLE")
    .layer("TEXT").position({ x: cx - MARKER_SIZE / 2, y: cy - MARKER_SIZE / 2 }).attachedTo(disc.id).visible(false).build();
  return [disc, text];
}

// Items placed over the base map, all hidden from players except the fog: the GM map (same size, dpi, offset and position as the base map, so it
// overlays exactly; locked, MAP layer, above the base), the zombie markers, and the Dynamic Fog walls and doors.
export function gmItems(list, m, label) {
  const grid = { dpi: m.px_per_square, offset: { x: 0, y: 0 } };
  const items = [buildImage({ width: m.width_px, height: m.height_px, url: new URL(m.file, list.base).href, mime: "image/png" }, grid)
    .name(`GM map – ${label}`).position({ x: 0, y: 0 }).layer("MAP").zIndex(GM_Z).visible(false).locked(true).build()];
  for (const z of m.zombies || []) items.push(...zombieMarker(z));
  items.push(...fogItems(m));
  return items;
}

// Upload one sheet as a new scene: PNG -> File (named after the scene) -> image upload (dpi = px per square) -> scene (square grid, ft per
// square). A GM-list sheet has a player_file: that image is the base map and the GM map (+ zombie markers) go in as hidden items.
export async function uploadSheet(list, site, m) {
  const label = `${site.name} – ${m.title}`;
  const file = await pngFile(new URL(m.player_file || m.file, list.base), `${label}.png`);
  const image = buildImageUpload(file).name(label).dpi(m.px_per_square).offset({ x: 0, y: 0 }).build();
  const sb = buildSceneUpload().name(label).baseMap(image).gridType("SQUARE").gridScale(`${m.ft_per_square}ft`);
  // GM sheet: fog on (fogFilled) so Dynamic Fog hides what the players' tokens cannot see.
  if (m.player_file) sb.items(gmItems(list, m, label)).fogFilled(true);
  await OBR.assets.uploadScenes([sb.build()]);
  return label;
}

function render(list) {
  const sec = document.createElement("section");
  sec.innerHTML = `<h2></h2><div class="sites"></div>`;
  sec.querySelector("h2").textContent = `${list.label} (${list.idx.sites.length} site${list.idx.sites.length === 1 ? "" : "s"})`;
  sec.dataset.list = list.label;
  const box = sec.querySelector(".sites");
  for (const site of list.idx.sites) {
    const d = document.createElement("details");
    d.dataset.site = site.site_id;
    const sum = document.createElement("summary");
    sum.textContent = site.name;
    d.append(sum);
    for (const m of site.sheets) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sheet";
      b.dataset.file = m.file;
      b.textContent = `${m.title}  ·  ${Math.round(m.width_px / m.px_per_square)}×${Math.round(m.height_px / m.px_per_square)} sq`;
      b.addEventListener("click", async () => {
        clearError();
        b.disabled = true;
        $("status").textContent = `Uploading ${site.name} – ${m.title}…`;
        try {
          const label = await uploadSheet(list, site, m);
          $("status").textContent = `Sent "${label}" to Owlbear. Pick the folder in the dialog Owlbear opened.`;
        } catch (e) {
          fail(`could not load "${site.name} – ${m.title}" (${m.file})`, e);
        } finally {
          b.disabled = false;
        }
      });
      d.append(b);
    }
    box.append(d);
  }
  $("lists").append(sec);
}

function wireFilter() {
  $("filter").addEventListener("input", () => {
    const q = $("filter").value.trim().toLowerCase();
    for (const d of document.querySelectorAll("details[data-site]")) {
      const hit = !q || d.firstChild.textContent.toLowerCase().includes(q);
      d.hidden = !hit;
      d.open = !!q && hit;
    }
  });
}

async function main() {
  const cfg = JSON.parse($("cfg").textContent);
  if (!OBR.isAvailable) {
    // Opened as a plain web page: nothing can be uploaded, so show only the install steps.
    $("standalone").hidden = false;
    return;
  }
  await new Promise((resolve) => OBR.onReady(resolve));
  const role = await OBR.player.getRole();
  const lists = cfg.lists.filter((l) => !l.gmOnly || role === "GM");   // a player is never offered a GM-only list
  $("who").textContent = `Role: ${role}`;
  if (!lists.length) throw new Error(`no map list is available to role ${role}`);
  const loaded = await Promise.all(lists.map(async (l) => {
    try { return await loadList(l); } catch (e) { fail(`could not load the "${l.label}" map list`, e); return null; }
  }));
  loaded.filter(Boolean).forEach(render);
  wireFilter();
  document.body.dataset.ready = "1";
}

main().catch((e) => fail("Inside 695 Maps did not start", e));
