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
export function validateIndex(idx, where) {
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
      // Optional, GM index only: where the loader puts the party token, squares from the sheet's top-left.
      if (m.start !== undefined && !(m.start && m.start.zone && Number.isFinite(m.start.x) && Number.isFinite(m.start.y))) bad(`${m.file}: bad start ${JSON.stringify(m.start)}`);
      if (m.zombies !== undefined && !Array.isArray(m.zombies)) bad(`${m.file}: zombies is not a list`);
      for (const z of m.zombies || []) {
        if (!z.zone || !Number.isInteger(z.count) || z.count < 1 || typeof z.x !== "number" || typeof z.y !== "number") bad(`${m.file}: bad zombie group ${JSON.stringify(z)}`);
      }
    }
  }
  return idx;
}

export async function loadList(list) {
  const url = new URL(list.url, document.baseURI);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return { ...list, base: new URL(".", url), idx: validateIndex(await res.json(), url.href) };
}

// The scene upload stamps the base map with a zIndex of "now" (~1.8e12), so a GM map left at a small zIndex sits UNDER the opaque base and is never
// seen (found live, 2026-12-03). GM_Z is far above any timestamp so the GM map always draws over the base.
export const GM_Z = 1e15;
export const SCENE_DPI = 150;   // Owlbear scene units per grid square; an image's own grid dpi scales it to this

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

// Build (do not send) the scene upload for one sheet: PNG -> File (named after the scene) -> image upload (dpi = px per square) -> scene (square
// grid, ft per square). A GM-list sheet has a player_file: that image is the base map and the GM map (+ zombie markers) go in as hidden items.
export async function buildSheetScene(list, site, m) {
  const label = `${site.name} – ${m.title}`;
  const file = await pngFile(new URL(m.player_file || m.file, list.base), `${label}.png`);
  const image = buildImageUpload(file).name(label).dpi(m.px_per_square).offset({ x: 0, y: 0 }).build();
  const sb = buildSceneUpload().name(label).baseMap(image).gridType("SQUARE").gridScale(`${m.ft_per_square}ft`);
  // GM sheet: fog on (fogFilled) so Dynamic Fog hides what the players' tokens cannot see.
  if (m.player_file) sb.items(gmItems(list, m, label)).fogFilled(true);
  return { label, scene: sb.build() };
}

// Upload one sheet as a new scene (Owlbear then asks which folder).
export async function uploadSheet(list, site, m) {
  const { label, scene } = await buildSheetScene(list, site, m);
  await OBR.assets.uploadScenes([scene]);
  return label;
}

// Upload every sheet of a site in ONE uploadScenes call, so Owlbear opens its folder picker once instead of once per level.
export async function uploadSite(list, site) {
  const built = await Promise.all(site.sheets.map((m) => buildSheetScene(list, site, m)));
  await OBR.assets.uploadScenes(built.map((b) => b.scene));
  return built.length;
}

// ---- Map sizes -------------------------------------------------------------------------------------------------------------------------
// The file Owlbear stores for a sheet is its base map (player_file on a GM sheet, else file): that is what counts against the 200 MB free
// storage. Size comes from a HEAD request (Content-Length; PNGs are not compressed, so it is the real size). No header = loud failure.
const FREE_STORAGE_MB = 200;
const sizeCache = new Map();
export function sheetUrl(list, m) { return new URL(m.player_file || m.file, list.base).href; }
export async function sheetBytes(list, m) {
  const url = sheetUrl(list, m);
  if (!sizeCache.has(url)) {
    sizeCache.set(url, (async () => {
      const res = await fetch(url, { method: "HEAD" });
      if (!res.ok) throw new Error(`${url} answered ${res.status} to HEAD`);
      const n = Number(res.headers.get("content-length"));
      if (!(n > 0)) throw new Error(`${url} sent no Content-Length`);
      return n;
    })());
  }
  try { return await sizeCache.get(url); } catch (e) { sizeCache.delete(url); throw e; }
}
// Human size: KB under 1 MB (the small player-view maps are a few KB), else MB with 1 decimal.
const fmtSize = (bytes) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

// ---- "This scene" panel (GM only) --------------------------------------------------------------------------------------------------------
// Works on the open scene through OBR.scene.items, so the GM does not dig through context menus. Items are found by the names the import
// writes ("GM map – …", "Zombies x… marker – zone …"), so scenes imported before this panel existed work too.
// Vision = Dynamic Fog's own light metadata, copied from what its "Add Light" menu writes (found live 2026-12-03, docs/tools/owlbear.md).
export const DF_LIGHT_KEY = "rodeo.owlbear.dynamic-fog/light";
export const DF_LIGHT = { attenuationRadius: 900, sourceRadius: 25, falloff: 0.2 };   // the extension's defaults: 900 units = 6 squares
// Light presets for "Give vision": reach = attenuationRadius (150 units = 1 square = 5 ft); falloff 0..1 softens the edge. Dynamic Fog light is
// lit or unlit (no real "dim" band), so presets differ in reach and edge only. Measured in docs/tools/owlbear.md ("Lighting findings").
export const LIGHT_PRESETS = {
  Flashlight: { attenuationRadius: 1200, sourceRadius: 25, falloff: 0.2 },   // 8 squares (40 ft), near-hard edge
  Lantern: { attenuationRadius: 750, sourceRadius: 50, falloff: 0.5 },       // 5 squares (25 ft), soft edge
  Candle: { attenuationRadius: 300, sourceRadius: 25, falloff: 1.0 },        // 2 squares (10 ft), long soft fade
};
export const isDoorItem = (i) => !!(i.metadata && i.metadata[DF_DOORS_KEY]);
// A door item's name carries "LOCKED" for locked doors (Dynamic Fog has no lock; the GM enforces it).
export const doorLocked = (i) => /LOCKED/.test(i.name || "");
// Sets the open flag of the given door items (every door entry of each item).
export async function setDoors(ids, open) {
  await OBR.scene.items.updateItems(ids, (its) => { for (const it of its) for (const d of it.metadata[DF_DOORS_KEY]) d.open = open; });
}
const TOKEN_LAYERS = new Set(["CHARACTER", "MOUNT", "PROP"]);   // layers a player token can live on (not MAP, FOG, TEXT, NOTE, DRAWING...)

const isGmMap = (i) => i.type === "IMAGE" && i.name.startsWith("GM map –");
const isMarkerDisc = (i) => i.type === "SHAPE" && i.name.startsWith("Zombies x");
export const hasVision = (i) => !!(i.metadata && i.metadata[DF_LIGHT_KEY]);

// Visible flag of an item and of the text attached to it move together (a hidden disc with a visible label would leak the marker).
async function setVisible(ids, visible) {
  await OBR.scene.items.updateItems(ids, (items) => { for (const it of items) it.visible = visible; });
}

// Scene centre = middle of the bounding box of all MAP-layer images (the base map and the GM map). Image size in scene units is
// pixels / dpi * SCENE_DPI. Returns null when the scene has no map image (the caller then fails loudly instead of guessing).
export function sceneCentre(items) {
  const maps = items.filter((i) => i.type === "IMAGE" && i.layer === "MAP");
  if (!maps.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const i of maps) {
    const w = (i.image.width / i.grid.dpi) * SCENE_DPI * i.scale.x, h = (i.image.height / i.grid.dpi) * SCENE_DPI * i.scale.y;
    x1 = Math.min(x1, i.position.x); y1 = Math.min(y1, i.position.y); x2 = Math.max(x2, i.position.x + w); y2 = Math.max(y2, i.position.y + h);
  }
  return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
}

// One simple party token: a blue disc (1 square) on the CHARACTER layer with a "P" attached, carrying the vision metadata.
export function partyToken(at) {
  const disc = buildShape().shapeType("CIRCLE").width(SCENE_DPI).height(SCENE_DPI).fillColor("#3b6cff").fillOpacity(1).strokeColor("#ffffff").strokeWidth(6)
    .name("Party token").layer("CHARACTER").position(at).metadata({ [DF_LIGHT_KEY]: { ...DF_LIGHT } }).build();
  const label = buildText().textType("PLAIN").plainText("P").name("Party token label").width(SCENE_DPI).height(SCENE_DPI).fontSize(90).fontWeight(900)
    .lineHeight(1).fillColor("#ffffff").textAlign("CENTER").textAlignVertical("MIDDLE").layer("CHARACTER")
    .position({ x: at.x - SCENE_DPI / 2, y: at.y - SCENE_DPI / 2 }).attachedTo(disc.id).disableHit(true).build();
  return [disc, label];
}

let sceneState = { items: [], selection: [] };
let unsubItems = null;

function sceneAction(what, fn) {
  return async () => {
    clearError();
    try { await fn(); } catch (e) { fail(what, e); }
  };
}

// Fills `holder` with the loaded place's floors (from the GM map index) as buttons; the loader is imported lazily (it imports this module).
async function floorButtons(holder, tag, btn, row) {
  const { gmList, loadSheet } = await import("./loader.js");
  const site = (await gmList()).idx.sites.find((x) => x.site_id === tag.site_id);
  if (!site) throw new Error(`${tag.site_id} is not in the GM map index`);
  const r = document.createElement("div");
  r.className = "row";
  const t = document.createElement("span");
  t.textContent = `Floors of ${site.name}:`;
  r.append(t, ...site.sheets.map((m) => {
    const b = btn(`Floor ${m.sheet}${m.sheet === tag.sheet ? " (here)" : ""}`, "floor", async () => {
      $("status").textContent = `Loading floor ${m.sheet}…`;
      const res = await loadSheet(tag.site_id, m.sheet);
      $("status").textContent = `Loaded ${res.label} (${res.party}).`;
    }, m.sheet === tag.sheet);
    b.dataset.sheet = String(m.sheet); b.title = m.title;
    return b;
  }));
  holder.replaceChildren(r);
}

function renderScene() {
  const root = $("scene");
  const { items, selection } = sceneState;
  const gm = items.filter(isGmMap);
  const discs = items.filter(isMarkerDisc);
  const sel = items.filter((i) => selection.includes(i.id) && TOKEN_LAYERS.has(i.layer));
  root.innerHTML = "";
  const row = (text, buttons) => {
    const r = document.createElement("div");
    r.className = "row";
    const t = document.createElement("span");
    t.textContent = text;
    r.append(t, ...buttons);
    root.append(r);
    return r;
  };
  const btn = (label, cls, onclick, disabled) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.className = cls; b.disabled = !!disabled;
    b.addEventListener("click", sceneAction(`"${label}" failed`, onclick));
    return b;
  };
  const h = document.createElement("h2");
  h.textContent = "This scene";
  root.append(h);

  // GM overlay: one toggle for every "GM map – …" item (they stay locked; updateItems works on locked items).
  if (gm.length) {
    const shown = gm.some((i) => i.visible);
    row(`GM map overlay: ${shown ? "shown" : "hidden"}`, [btn(shown ? "Hide GM map" : "Show GM map", "gmtoggle", () => setVisible(gm.map((i) => i.id), !shown))]);
  } else row("No GM map overlay in this scene.", []);

  // Floors of the loaded place (map placed by the loader, tag inside695/placed): one button per floor calls the same loader as the GM site button.
  const placed = items.find((i) => i.metadata && i.metadata["inside695/placed"]);
  if (placed) {
    const holder = document.createElement("div");
    root.append(holder);
    floorButtons(holder, placed.metadata["inside695/placed"], btn, row).catch((e) => fail("could not list the floors of the loaded place", e));
  }

  // Zombie markers: Reveal / Hide per disc (and the attached text), plus Hide all.
  if (discs.length) {
    const h3 = document.createElement("div");
    h3.className = "sub"; h3.textContent = `Zombie markers (${discs.length})`;
    root.append(h3);
    const idsOf = (d) => [d.id, ...items.filter((i) => i.attachedTo === d.id).map((i) => i.id)];
    for (const d of discs) {
      const zone = d.name.split("zone ")[1] || "?";
      const r = row(`${d.visible ? "REVEALED" : "hidden"}: ${d.name.match(/Zombies x\d+/)[0]}, zone ${zone}`,
        [btn(d.visible ? "Hide" : "Reveal", "marker", () => setVisible(idsOf(d), !d.visible))]);
      r.dataset.marker = d.id;
    }
    row("", [btn("Hide all", "hideall", () => setVisible(discs.flatMap(idsOf), false), !discs.some((d) => d.visible))]);
  } else row("No zombie markers in this scene.", []);

  // Vision for the selected tokens, and a ready-made party token.
  const sub = document.createElement("div");
  sub.className = "sub"; sub.textContent = "Vision (Dynamic Fog)";
  root.append(sub);
  row(sel.length ? `${sel.length} token(s) selected${sel.every(hasVision) ? " (all have vision)" : ""}` : "Select a token on the map first.",
    [btn("Give vision to selected", "vision", () => OBR.scene.items.updateItems(sel.map((i) => i.id), (its) => {
      for (const it of its) it.metadata[DF_LIGHT_KEY] = { ...DF_LIGHT };
    }), !sel.length)]);
  row("Light preset for the selected token(s):", Object.entries(LIGHT_PRESETS).map(([name, light]) =>
    btn(name, "preset", () => OBR.scene.items.updateItems(sel.map((i) => i.id), (its) => { for (const it of its) it.metadata[DF_LIGHT_KEY] = { ...light }; }), !sel.length)));

  // Doors: Dynamic Fog blocks tokens at closed doors (for the GM too). Open/close from here or with the Fog tool's door icons.
  const doors = items.filter(isDoorItem);
  if (doors.length) {
    const sd = document.createElement("div");
    sd.className = "sub"; sd.textContent = `Doors (${doors.length}): a token cannot pass a closed door`;
    root.append(sd);
    const unlocked = doors.filter((d) => !doorLocked(d));
    row(`${doors.filter((d) => d.metadata[DF_DOORS_KEY].some((x) => x.open)).length} open`, [
      btn("Open all unlocked doors", "dooropenall", () => setDoors(unlocked.map((d) => d.id), true), !unlocked.length),
      btn("Close all doors", "doorcloseall", () => setDoors(doors.map((d) => d.id), false))]);
    if (doors.length <= 12) {
      for (const d of doors) {
        const open = d.metadata[DF_DOORS_KEY].some((x) => x.open);
        row(`${d.name.replace(/^Door /, "")}: ${open ? "OPEN" : "closed"}`, [btn(open ? "Close" : "Open", "door", () => setDoors([d.id], !open))]).dataset.door = d.id;
      }
    } else row(`${doors.length} doors: use the two buttons above, or click a door icon with the Fog tool.`, []);
  }
  row("A token with vision lets players see through the fog.", [btn("Add party token", "party", async () => {
    const at = sceneCentre(await OBR.scene.items.getItems());
    if (!at) throw new Error("this scene has no map image to centre the token on");
    await OBR.scene.items.addItems(partyToken(at));
  })]);
}

async function attachScene() {
  if (unsubItems) { unsubItems(); unsubItems = null; }
  const root = $("scene");
  if (!(await OBR.scene.isReady())) {
    root.innerHTML = "<h2>This scene</h2><div class=\"row\">No scene is open. Open a scene (or import one below), then come back.</div>";
    return;
  }
  sceneState.items = await OBR.scene.items.getItems();
  sceneState.selection = (await OBR.player.getSelection()) || [];
  renderScene();
  unsubItems = OBR.scene.items.onChange((items) => { sceneState.items = items; renderScene(); });
}

async function initScenePanel() {
  $("scene").hidden = false;
  const guard = (e) => fail("the This scene panel stopped", e);
  OBR.scene.onReadyChange(() => { attachScene().catch(guard); });
  OBR.player.onChange((pl) => { sceneState.selection = pl.selection || []; if ($("scene").querySelector(".vision")) renderScene(); });
  await attachScene();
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
    const sizeSpans = [];
    for (const m of site.sheets) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sheet";
      b.dataset.file = m.file;
      const size = document.createElement("span");
      size.className = "size";
      sizeSpans.push([m, size]);
      b.append(`${m.title}  ·  ${Math.round(m.width_px / m.px_per_square)}×${Math.round(m.height_px / m.px_per_square)} sq`, size);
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
    // One button for every level of the place (a single folder pick). Only shown when there is more than one level.
    const total = document.createElement("div");
    total.className = "total";
    if (site.sheets.length > 1) {
      const all = document.createElement("button");
      all.type = "button";
      all.className = "importall";
      all.dataset.site = site.site_id;
      all.textContent = `Import all ${site.sheets.length} levels`;
      all.addEventListener("click", async () => {
        clearError();
        all.disabled = true;
        $("status").textContent = `Uploading ${site.sheets.length} levels of ${site.name}…`;
        try {
          const n = await uploadSite(list, site);
          $("status").textContent = `Sent ${n} scenes of "${site.name}" to Owlbear. Pick the folder once in the dialog Owlbear opened.`;
        } catch (e) {
          fail(`could not import all levels of "${site.name}"`, e);
        } finally {
          all.disabled = false;
        }
      });
      sum.after(all);   // <summary> must stay the first child of <details>
      d.append(total);
    }
    // Sizes are fetched when the place is opened (HEAD per sheet), not for every place up front.
    d.addEventListener("toggle", async () => {
      if (!d.open || d.dataset.sized) return;
      d.dataset.sized = "1";
      try {
        const sizes = await Promise.all(sizeSpans.map(([m]) => sheetBytes(list, m)));
        sizeSpans.forEach(([, el], i) => { el.textContent = ` · ${fmtSize(sizes[i])}`; });
        const sum = sizes.reduce((a, b) => a + b, 0);
        total.textContent = `Total ${fmtSize(sum)} (${(sum / 1048576 / FREE_STORAGE_MB * 100).toFixed(1)}% of the ${FREE_STORAGE_MB} MB free-tier storage; Owlbear keeps every uploaded map in your account until you delete it).`;
        total.dataset.bytes = String(sum);
      } catch (e) {
        d.dataset.sized = "";
        fail(`could not read the map sizes of "${site.name}"`, e);
      }
    });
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
  if (role === "GM") await initScenePanel().catch((e) => fail("could not start the This scene panel", e));
  if (!lists.length) throw new Error(`no map list is available to role ${role}`);
  const loaded = await Promise.all(lists.map(async (l) => {
    try { return await loadList(l); } catch (e) { fail(`could not load the "${l.label}" map list`, e); return null; }
  }));
  loaded.filter(Boolean).forEach(render);
  wireFilter();
  document.body.dataset.ready = "1";
}

// The popover page has the config block; loader.js (the background page) imports this module for its builders and must not start the popover UI.
if (document.getElementById("cfg")) main().catch((e) => fail("Inside 695 Maps did not start", e));
