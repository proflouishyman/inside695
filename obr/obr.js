// Inside 695 Maps: Owlbear Rodeo extension popover. Lists the published battle maps and uploads one as a ready-to-play scene.
// Config comes from <script type="application/json" id="cfg"> in the page: {"lists":[{"label","url","gmOnly"}]}; each url is a map
// index (schema inside695.obr_maps/1, docs/tools/owlbear.md) and the PNG names in it are relative to the index's own folder.
// Loud failure: every failure shows a visible FAILED line naming what failed and is also logged to the console; nothing falls back.
import OBR, { buildImage, buildImageUpload, buildLine, buildSceneUpload, buildShape, buildText } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";

const SCHEMA = "inside695.obr_maps/1";
export const LABEL_MAX = 18;   // longest marker `label` (readable text under the disc); tools/battlemap.py enforces the same limit when it writes the index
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
        // optional trio: group id, token profile and one point (centre of a whole square) per zombie
        if (z.points !== undefined || z.profile !== undefined || z.group !== undefined) {
          if (!z.group || !z.profile || !Array.isArray(z.points) || z.points.length !== z.count
              || !z.points.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) bad(`${m.file}: zombie group ${z.group}: group, profile and ${z.count} points go together`);
        }
      }
      if (m.markers !== undefined) {
        if (!Array.isArray(m.markers)) bad(`${m.file}: markers is not a list`);
        for (const k of m.markers) {
          if (!["person", "item", "hazard"].includes(k.kind) || !k.id || !k.zone || !k.label || !k.name || !Number.isFinite(k.x) || !Number.isFinite(k.y)) bad(`${m.file}: bad marker ${JSON.stringify(k)}`);
          if (k.label.length > LABEL_MAX) bad(`${m.file}: marker ${k.id} label "${k.label}" is longer than ${LABEL_MAX} characters`);
        }
      }
      // Optional, GM index only: stairs/passages touching this sheet; x, y = where a party arriving by it stands on THIS sheet (squares from the top-left).
      if (m.transitions !== undefined) {
        if (!Array.isArray(m.transitions) || !m.transitions.length) bad(`${m.file}: transitions must be a non-empty list`);
        for (const t of m.transitions) {
          if (!["id", "kind", "label", "zone", "other_zone"].every((q) => typeof t[q] === "string" && t[q]) || !["a", "b"].includes(t.end) || !Number.isInteger(t.other_sheet) || t.other_sheet < 1
              || !Number.isFinite(t.x) || !Number.isFinite(t.y) || !(t.lock === null || typeof t.lock === "string")) bad(`${m.file}: bad transition ${JSON.stringify(t)}`);
        }
      }
    }
  }
  return idx;
}

export async function loadList(list) {
  const url = new URL(list.url, document.baseURI);
  // GitHub Pages serves max-age=600; a cached index hid freshly published zombie groups (found live 2026-12-04), so always go to the network.
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return { ...list, base: new URL(".", url), idx: validateIndex(await res.json(), url.href) };
}

// The scene upload stamps the base map with a zIndex of "now" (~1.8e12), so a GM map left at a small zIndex sits UNDER the opaque base and is never
// seen (found live, 2026-12-03). GM_Z is far above any timestamp so the GM map always draws over the base.
export const GM_Z = 1e15;
export const SCENE_DPI = 150;   // Owlbear scene units per grid square; an image's own grid dpi scales it to this

async function pngFile(url, name) {
  const res = await fetch(url, { cache: "no-store" });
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

// ---- zombie tokens (one image token per zombie) ---------------------------------------------------------------------------------------------
// Contract: the GM map index gives each zombie group {zone, count, group, profile, points: [[x, y]...]} (squares from the sheet's top-left, each the
// centre of a whole square) and the token index (tokens/zombies/index.json in the GM assets folder, schema inside695.tokens/1) lists the art files
// per profile. N zombies = N tokens, 1 square each, on the CHARACTER layer (the GM can drag them), hidden until revealed. A profile with no art
// FAILS the load; nothing is substituted. Token art is 256 px, so dpi 256 = one square (150 scene units) and offset 128 centres it on its point.
export const ZGROUP_KEY = "inside695/zgroup";     // item metadata on every zombie token: {group, zone, profile, count, i}
export const MARKER_KEY = "inside695/marker";     // item metadata on a purple/yellow/orange marker: {kind, id, zone, detail}
const TOKEN_PX = 256;
const profileLabel = (p) => p.charAt(0).toUpperCase() + p.slice(1).replace(/_/g, " ");

// Token index next to the map index: <maps dir>/../tokens/zombies/index.json. Read and checked once per list.
const tokenCache = new Map();
export function loadTokens(list) {
  if (!tokenCache.has(list.base.href)) {
    tokenCache.set(list.base.href, (async () => {
      const url = new URL("../tokens/zombies/index.json", list.base);
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`zombie token index ${url} answered ${res.status}`);
      const idx = await res.json();
      if (!idx || idx.schema !== "inside695.tokens/1" || !idx.tokens || typeof idx.tokens !== "object") throw new Error(`${url}: not a inside695.tokens/1 index`);
      return { base: new URL(".", url), tokens: idx.tokens };
    })());
    tokenCache.get(list.base.href).catch(() => tokenCache.delete(list.base.href));
  }
  return tokenCache.get(list.base.href);
}

// The N tokens of one zombie group. Variants of the profile cycle deterministically (token k uses file k mod files). Throws when the group has
// no points, no token art, or the art list is empty.
export function zombieTokens(z, tk) {
  if (!z.points) throw new Error(`zombie group ${z.zone} has no points in the map index: rebuild the maps (tools/battlemap.py)`);
  const files = tk && tk.tokens[z.profile];
  if (!files || !files.length) throw new Error(`zombie profile "${z.profile}" (zone ${z.zone}) has no token art in the token index; nothing is substituted`);
  return z.points.map(([x, y], i) => {
    const url = new URL(files[i % files.length], tk.base).href;
    const it = buildImage({ width: TOKEN_PX, height: TOKEN_PX, url, mime: "image/png" }, { dpi: TOKEN_PX, offset: { x: TOKEN_PX / 2, y: TOKEN_PX / 2 } })
      .name(`${profileLabel(z.profile)} ${i + 1}/${z.count} \u2013 zone ${z.zone}`).layer("CHARACTER")
      .position({ x: Math.round(x * SCENE_DPI), y: Math.round(y * SCENE_DPI) }).visible(false)
      .metadata({ [ZGROUP_KEY]: { group: z.group, zone: z.zone, profile: z.profile, count: z.count, i: i + 1 } }).build();
    return it;
  });
}

// Purple (person) / yellow (item) / orange (hazard) markers: a 0.8-square disc on the CHARACTER layer, hidden, with its readable `label` ("Bag: Marcellus",
// "Insulin x2", "Looter \u2013 Tiff", max 18 characters, from the index) as white outlined text attached just BELOW the disc, so it clears the room label the
// planner kept the disc away from. The disc's name is the marker's full name (hover/panel); a revealed marker shows players the same short label (decision in
// docs/tools/owlbear.md: it is what they would read on the object; the GM reveals only what the party has found).
export const MARKER_COLOURS = { person: { fill: "#8e44ad", text: "#ffffff" }, item: { fill: "#f2c230", text: "#2b2000" }, hazard: { fill: "#f0801a", text: "#2b1400" } };
export const MARKER_D = Math.round(0.8 * SCENE_DPI);
export const LABEL_W = Math.round(3 * SCENE_DPI), LABEL_H = 52, LABEL_FS = 38;
export function markerItems(k, at, quick) {
  const c = MARKER_COLOURS[k.kind];
  if (!k.label || k.label.length > LABEL_MAX) throw new Error(`marker ${k.id}: label "${k.label}" must be 1 to ${LABEL_MAX} characters`);
  const cx = Math.round(at.x), cy = Math.round(at.y);
  const disc = buildShape().shapeType("CIRCLE").width(MARKER_D).height(MARKER_D).fillColor(c.fill).fillOpacity(1).strokeColor("#ffffff").strokeWidth(6)
    .name(k.name).layer("CHARACTER").position({ x: cx, y: cy }).visible(false)
    .metadata({ [MARKER_KEY]: { kind: k.kind, id: k.id, zone: k.zone, detail: k.detail || null, ...(quick ? { quick: true } : {}) } }).build();
  const text = buildText().textType("PLAIN").plainText(k.label).name(`${k.name} label`).width(LABEL_W).height(LABEL_H).fontSize(LABEL_FS).fontWeight(800).lineHeight(1)
    .fillColor("#ffffff").strokeColor("#000000").strokeWidth(4).textAlign("CENTER").textAlignVertical("MIDDLE").layer("CHARACTER")
    .position({ x: cx - LABEL_W / 2, y: cy + MARKER_D / 2 + 2 }).attachedTo(disc.id).disableHit(true).visible(false).build();
  return [disc, text];
}

// ---- doors: closed-door bars ---------------------------------------------------------------------------------------------------------------------
// The map image always draws a door as a gap with a swing arc, so closed and open look the same. Each door gets a thin brown bar across the doorway
// (LINE on the DRAWING layer: below tokens, locked, not selectable), shown while the door is CLOSED and hidden while it is open. Players see it too (a closed
// door is not a secret; Dynamic Fog hides it in unseen rooms). Metadata {door, item}: the door id and the id of the Dynamic Fog door line it follows.
// A locked door looks like any closed door: a different colour would tell players which doors are locked, and a GM-only second item is not worth it.
export const DOORBAR_KEY = "inside695/doorbar";
export const DOORBAR_STYLE = { strokeColor: "#d35400", strokeWidth: 24 };   // 10 units in brown was hidden behind the 5-unit dark fog line (live, 2026-12-14); 24 in orange reads at map-wide zoom
// One bar per door of the sheet; `fog` = fogItems(m) (walls first, then one line per door in m.doors order).
export function doorBarItems(m, fog) {
  const lines = fog.slice((m.walls || []).length);
  return (m.doors || []).map((d, i) => buildLine().name(`Door bar ${d.id}`).layer("DRAWING").locked(true).disableHit(true).visible(true)
    .startPosition({ x: 0, y: 0 }).endPosition({ x: (d.x2 - d.x1) * SCENE_DPI, y: (d.y2 - d.y1) * SCENE_DPI })
    .position({ x: d.x1 * SCENE_DPI, y: d.y1 * SCENE_DPI }).strokeColor(DOORBAR_STYLE.strokeColor).strokeWidth(DOORBAR_STYLE.strokeWidth)
    .metadata({ [DOORBAR_KEY]: { door: d.id, item: lines[i].id } }).build());
}

// Items placed over the base map, all hidden from players except the fog and the closed-door bars: the GM map (same size, dpi, offset and position as the base map, so it
// overlays exactly; locked, MAP layer, above the base), the zombie tokens, the purple/yellow/orange markers, and the Dynamic Fog walls and doors.
export function gmItems(list, m, label, tk) {
  const grid = { dpi: m.px_per_square, offset: { x: 0, y: 0 } };
  const items = [buildImage({ width: m.width_px, height: m.height_px, url: new URL(m.file, list.base).href, mime: "image/png" }, grid)
    .name(`GM map – ${label}`).position({ x: 0, y: 0 }).layer("MAP").zIndex(GM_Z).visible(false).locked(true).build()];
  for (const z of m.zombies || []) items.push(...zombieTokens(z, tk));
  for (const k of m.markers || []) items.push(...markerItems(k, { x: k.x * SCENE_DPI, y: k.y * SCENE_DPI }));
  const fog = fogItems(m);
  items.push(...fog, ...doorBarItems(m, fog));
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
  if (m.player_file) sb.items(gmItems(list, m, label, await loadTokens(list))).fogFilled(true);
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
export const doorLocked = (i) => /LOCKED/.test(i.name || "");   // see lockOf for the id
// Sets the open flag of the given door items (every door entry of each item).
export async function setDoors(ids, open) {
  await OBR.scene.items.updateItems(ids, (its) => { for (const it of its) for (const d of it.metadata[DF_DOORS_KEY]) d.open = open; });
  await syncDoorBars();
}

// ---- closed-door bar sync --------------------------------------------------------------------------------------------------------------------------
// A bar is visible exactly while its door item has no open entry. doorBarDiff compares a scene snapshot: [{id, visible}] of the bars that must change.
// A bar whose door item is gone is left alone (nothing says what it should show).
export function doorBarDiff(items) {
  const open = new Map(items.filter(isDoorItem).map((i) => [i.id, i.metadata[DF_DOORS_KEY].some((e) => e.open)]));
  const out = [];
  for (const i of items) {
    const b = i.metadata && i.metadata[DOORBAR_KEY];
    if (!b || !open.has(b.item)) continue;
    if (i.visible === open.get(b.item)) out.push({ id: i.id, visible: !open.get(b.item) });   // visible must equal "closed"
  }
  return out;
}
// Apply the diff (works on locked items). Returns how many bars changed. Idempotent: the update fires onChange again, which then finds nothing to do.
export async function syncDoorBars(items) {
  const diff = doorBarDiff(items || await OBR.scene.items.getItems());
  if (!diff.length) return 0;
  const want = new Map(diff.map((d) => [d.id, d.visible]));
  await OBR.scene.items.updateItems([...want.keys()], (its) => { for (const it of its) it.visible = want.get(it.id); });
  return diff.length;
}
// GM background page: keep the bars in step with Dynamic Fog's own door toggle too (its Fog tool writes the door metadata directly). Failures go to the console
// and to body[data-doorsync] (a background page has no UI); body[data-doorsync="on"] means the subscription is running.
export async function startDoorBarSync() {
  await new Promise((resolve) => OBR.onReady(resolve));
  if ((await OBR.player.getRole()) !== "GM") return false;
  const report = (e) => { console.error("inside695 door bar sync FAILED", e); document.body.dataset.doorsync = `FAILED: ${e && e.message ? e.message : e}`; };
  OBR.scene.items.onChange((items) => { syncDoorBars(items).catch(report); });
  OBR.scene.onReadyChange((ready) => { if (ready) syncDoorBars().catch(report); });
  if (await OBR.scene.isReady()) await syncDoorBars().catch(report);
  if (!document.body.dataset.doorsync) document.body.dataset.doorsync = "on";
  return true;
}
const TOKEN_LAYERS = new Set(["CHARACTER", "MOUNT", "PROP"]);   // layers a player token can live on (not MAP, FOG, TEXT, NOTE, DRAWING...)

const isGmMap = (i) => i.type === "IMAGE" && i.name.startsWith("GM map –");
const zgroupOf = (i) => (i.metadata && i.metadata[ZGROUP_KEY]) || null;
const markerOf = (i) => (i.metadata && i.metadata[MARKER_KEY]) || null;
export const UNLOCKED_KEY = "inside695/unlocked";   // item metadata on a door the GM unlocked: {lock, was} (the lock id and the old name)
// The lock id of a locked door ("Door d1 (door, LOCKED: lock_x)" -> "lock_x"); null when the door is not locked. Old maps may say just LOCKED.
export const lockOf = (i) => { const m = /LOCKED(?:: ([^)]*))?\)/.exec(i.name || ""); return m ? (m[1] || "?") : null; };

// Zombie tokens grouped by their group id: [{group, zone, profile, count, tokens[]}], ordered by zone then profile.
export function zombieGroups(items) {
  const by = new Map();
  for (const i of items) {
    const g = zgroupOf(i);
    if (!g) continue;
    if (!by.has(g.group)) by.set(g.group, { ...g, tokens: [] });
    by.get(g.group).tokens.push(i);
  }
  return [...by.values()].sort((a, b) => a.zone.localeCompare(b.zone) || a.profile.localeCompare(b.profile) || a.group.localeCompare(b.group));
}
// "Walker x7 \u2013 zone GK"
export const groupLabel = (g) => `${profileLabel(g.profile)} x${g.count} \u2013 zone ${g.zone}`;

// Unlock doors: drop LOCKED from the name, remember the lock in metadata, and open them. Dynamic Fog has no locks, so this is the whole job.
export async function unlockDoors(ids) {
  await OBR.scene.items.updateItems(ids, (its) => {
    for (const it of its) {
      const lock = lockOf(it);
      if (lock === null) continue;
      it.metadata[UNLOCKED_KEY] = { lock, was: it.name };
      it.name = it.name.replace(/, LOCKED(?:: [^)]*)?\)/, ")").replace(/ LOCKED(?:: [^)]*)?/, "");
      for (const d of it.metadata[DF_DOORS_KEY]) d.open = true;
    }
  });
  await syncDoorBars();
}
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

// ---- individual PC tokens (2026-12-14) ---------------------------------------------------------------------------------------------------------
// One token per CLAIMED PC: the PC's published portrait (IMAGE, one square), the short name as attached text below it, its own Dynamic Fog light, metadata
// {inside695/pc: {id, name}} plus inside695/party (so focus, replace-on-load and the party logic cover them). The single "P" party token stays as the
// fallback: scene metadata inside695/party-mode = "pcs" (default) | "single". Contract and decisions: docs/tools/owlbear.md ("Individual PC tokens").
export const PC_KEY = "inside695/pc";                  // item metadata on a PC token: {id, name}
export const PARTY_KEY = "inside695/party";            // item metadata on every loader-made party token of either kind (same string as PARTY_TAG in focus.js)
export const PARTY_MODE_KEY = "inside695/party-mode";  // SCENE metadata: "pcs" | "single"; absent = DEFAULT_PARTY_MODE
export const PARTY_MODES = ["pcs", "single"];
export const DEFAULT_PARTY_MODE = "pcs";
export const SINGLE_NAME = "Party token";              // name of the single party token (partyToken); also how an older untagged one is recognised

// "pc" | "single" | null: which kind of party token an item is. A token named "Party token" without our tag (the panel's older Add party token) counts as single.
export function partyKind(i) {
  if (i.layer !== "CHARACTER" || i.type === "TEXT") return null;
  const m = i.metadata || {};
  if (m[PC_KEY]) return "pc";
  if (m[PARTY_KEY] || i.name === SINGLE_NAME) return "single";
  return null;
}
// The ids of an item list's party tokens (optionally only of one kind) plus the texts attached to them.
export function partyIds(items, kind) {
  const toks = items.filter((i) => { const k = partyKind(i); return k && (!kind || k === kind); }).map((i) => i.id);
  return [...toks, ...items.filter((i) => i.attachedTo && toks.includes(i.attachedTo)).map((i) => i.id)];
}

// Short name for the token label: the first word after any title ("Dr. Roland Bledsoe" -> "Roland"). Duplicates get a last initial in loadPcs.
export function shortName(name) {
  const w = String(name).trim().replace(/^(dr|mr|mrs|ms|prof|sgt|capt|cpt|rev|fr)\.?\s+/i, "").split(/\s+/);
  if (!w[0]) throw new Error(`character name ${JSON.stringify(name)} has no usable first name`);
  return w[0];
}

let pcsPromise = null;
// The claimed PCs from the published player data (data/characters.json, status "pc"; data/portraits.json): [{id, name, short, portrait: {url, w, h}}], in the
// file's order. Contract check on read; FAILS (no fallback, no placeholder art) when the file is not the documented shape, no PC is claimed, a PC has no
// portrait, or a portrait cannot be loaded. The file is read from the extension's own site ("../data/" next to obr/), `no-store`.
export function loadPcs() {
  if (!pcsPromise) {
    pcsPromise = (async () => {
      const get = async (rel) => {
        const url = new URL(rel, import.meta.url);
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`${url} answered ${res.status}`);
        return { url, json: await res.json() };
      };
      const ch = await get("../data/characters.json"), po = await get("../data/portraits.json");
      if (!ch.json || !/^inside695\.characters\.player\//.test(ch.json.schema || "") || !Array.isArray(ch.json.characters)) throw new Error(`${ch.url}: not an inside695.characters.player export`);
      if (!po.json || po.json.schema !== "inside695.portraits/1" || !po.json.portraits || typeof po.json.portraits !== "object") throw new Error(`${po.url}: not an inside695.portraits/1 file`);
      const claimed = ch.json.characters.filter((c) => c && c.status === "pc");
      if (!claimed.length) throw new Error(`${ch.url} lists no claimed PC (status "pc")`);
      const pcs = [];
      for (const c of claimed) {
        if (typeof c.id !== "string" || !c.id || typeof c.name !== "string" || !c.name) throw new Error(`${ch.url}: a claimed PC lacks id or name: ${JSON.stringify(c.id)}`);
        const p = po.json.portraits[c.id];
        if (!p || typeof p.path !== "string" || !p.path) throw new Error(`claimed PC ${c.id} (${c.name}) has no portrait in ${po.url}; a token needs its portrait`);
        const url = new URL("../" + p.path, import.meta.url).href;
        const size = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => reject(new Error(`portrait ${url} of ${c.id} could not be loaded`)); im.src = url; });
        if (!(size.w > 0 && size.h > 0)) throw new Error(`portrait ${url} of ${c.id} has no size`);
        pcs.push({ id: c.id, name: c.name, short: shortName(c.name), portrait: { url, ...size } });
      }
      const seen = new Map();
      for (const pc of pcs) seen.set(pc.short, (seen.get(pc.short) || 0) + 1);
      for (const pc of pcs) if (seen.get(pc.short) > 1) pc.short = `${pc.short} ${pc.name.trim().split(/\s+/).pop().charAt(0)}.`;
      return pcs;
    })();
    pcsPromise.catch(() => { pcsPromise = null; });
  }
  return pcsPromise;
}

// The tokens of the party, one per PC, at `points` ([[x, y]...] squares from the sheet's top-left, one per PC in order; extra points unused). Returns the
// items [token, label, token, label, ...]. Throws when there are fewer points than PCs (the caller names the zone).
export function pcTokens(pcs, points) {
  if (!Array.isArray(points) || points.length < pcs.length) throw new Error(`${points ? points.length : 0} free square(s) for ${pcs.length} PC tokens`);
  return pcs.flatMap((pc, i) => {
    const at = { x: Math.round(points[i][0] * SCENE_DPI), y: Math.round(points[i][1] * SCENE_DPI) };
    const { w, h, url } = pc.portrait, dpi = Math.max(w, h);      // the longer side spans one square
    const tok = buildImage({ width: w, height: h, url, mime: "image/jpeg" }, { dpi, offset: { x: w / 2, y: h / 2 } })
      .name(pc.short).layer("CHARACTER").position(at)
      .metadata({ [DF_LIGHT_KEY]: { ...DF_LIGHT }, [PARTY_KEY]: true, [PC_KEY]: { id: pc.id, name: pc.name } }).build();
    const label = buildText().textType("PLAIN").plainText(pc.short).name(`${pc.short} label`).width(LABEL_W).height(LABEL_H).fontSize(LABEL_FS).fontWeight(800).lineHeight(1)
      .fillColor("#ffffff").strokeColor("#000000").strokeWidth(4).textAlign("CENTER").textAlignVertical("MIDDLE").layer("CHARACTER")
      .position({ x: at.x - LABEL_W / 2, y: at.y + SCENE_DPI / 2 + 2 }).attachedTo(tok.id).disableHit(true).build();
    return [tok, label];
  });
}

// The party's mode for this scene ("pcs" | "single"); an unknown stored value FAILS rather than being read as the default.
export async function getPartyMode() {
  const v = (await OBR.scene.getMetadata())[PARTY_MODE_KEY];
  if (v === undefined) return DEFAULT_PARTY_MODE;
  if (!PARTY_MODES.includes(v)) throw new Error(`scene metadata ${PARTY_MODE_KEY} is ${JSON.stringify(v)}; want one of ${PARTY_MODES.join(", ")}`);
  return v;
}
export async function setPartyMode(mode) {
  if (!PARTY_MODES.includes(mode)) throw new Error(`party mode ${JSON.stringify(mode)}: want one of ${PARTY_MODES.join(", ")}`);
  await OBR.scene.setMetadata({ [PARTY_MODE_KEY]: mode });
}

// Can players drag the party? Ownership cannot be assigned (OBR gives an item to the user who created it, and the SDK cannot set it), so what decides is
// the ROOM's permissions, readable here but not changeable. Returns null when players can move unlocked tokens, else a sentence naming the problem.
export async function dragProblem() {
  const perms = await OBR.room.getPermissions();
  if (!perms.includes("CHARACTER_UPDATE")) return "players cannot move tokens: the room permission CHARACTER_UPDATE is off (Room settings)";
  if (perms.includes("CHARACTER_OWNER_ONLY")) return "players can move only tokens they created, so they cannot move the PC tokens: turn off the room's \"owner only\" setting for characters";
  return null;
}

let sceneState = { items: [], selection: [], mode: DEFAULT_PARTY_MODE };
const openSections = new Set();   // which collapsible panel sections are open (kept across the re-renders)
let doorFilter = "";
let dropData = null;              // people/items vocabulary for Quick drop (GM page cfg `people`), or null when not configured
let unsubItems = null;

// ---- Quick drop ------------------------------------------------------------------------------------------------------------------------------
// The middle of the GM's view, snapped to the centre of a whole square (scene units; the map's origin is a whole number of squares).
export function snapToSquare(p) { return { x: Math.floor(p.x / SCENE_DPI) * SCENE_DPI + SCENE_DPI / 2, y: Math.floor(p.y / SCENE_DPI) * SCENE_DPI + SCENE_DPI / 2 }; }
// The nearest square (spiralling out from `at`) that no marker or token already stands on, so repeated drops do not stack.
export function freeSquare(at, items) {
  const used = new Set(items.filter((i) => i.layer === "CHARACTER" && i.type !== "TEXT").map((i) => `${Math.round(i.position.x)},${Math.round(i.position.y)}`));
  for (let r = 0; r < 12; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const p = { x: at.x + dx * SCENE_DPI, y: at.y + dy * SCENE_DPI };
      if (!used.has(`${Math.round(p.x)},${Math.round(p.y)}`)) return p;
    }
  }
  throw new Error("no free square near the middle of the view");
}
async function viewCentreSquare() {
  const [w, h, pos, scale] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight(), OBR.viewport.getPosition(), OBR.viewport.getScale()]);
  return freeSquare(snapToSquare({ x: (w / 2 - pos.x) / scale, y: (h / 2 - pos.y) / scale }), await OBR.scene.items.getItems());
}
// A short label (<= LABEL_MAX) for a Quick-drop marker: the text as is when it fits, else the part before the first " \u2013 ", "(" or ",", else cut with an ellipsis.
// (The map index gets its labels from battlemap.py fit_label; Quick drop only needs the simple case.)
export function fitLabel(text, n = LABEL_MAX) {
  const t = String(text).replace(/\s+/g, " ").trim();
  if (!t) throw new Error("a marker needs some text");
  if (t.length <= n) return t;
  const head = t.split(/ \u2013 |\(|,/)[0].trim();
  return head && head.length <= n ? head : t.slice(0, n - 1).trimEnd() + "\u2026";
}
// A purple marker for repertoire type `id`, with a first name from the type's five and a surname from the shared list (not logged: use
// tools/populate.py for a placement that belongs in the campaign record).
export function rollPerson(data, id, rnd = Math.random) {
  const t = data.people_types.find((x) => x.id === id);
  if (!t) throw new Error(`unknown people type ${id}`);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const first = pick(t.names), name = `${first} ${pick(data.surnames)}`;
  return { kind: "person", id: `quick_${id}_${Math.floor(rnd() * 1e6)}`, zone: "-", label: fitLabel(`${t.name} \u2013 ${first}`), name: `${t.name} \u2013 ${name}`, detail: `${t.stance}; ${t.look}` };
}
// A yellow marker for item category `id` with the GM's own text.
export function itemMarker(data, id, text, rnd = Math.random) {
  const c = data.item_categories.find((x) => x.id === id);
  if (!c) throw new Error(`unknown item category ${id}`);
  const t = (text || "").trim() || c.examples.split(",")[0].trim();
  return { kind: "item", id: `quick_${id}_${Math.floor(rnd() * 1e6)}`, zone: "-", label: fitLabel(t), name: `${c.name}: ${t}`, detail: t };
}
async function loadDropData() {
  const el = $("cfg"), url = el && JSON.parse(el.textContent).people;
  if (!url) return null;
  const res = await fetch(new URL(url, document.baseURI), { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const d = await res.json();
  if (!d || d.schema !== "inside695.gm.people/1" || !Array.isArray(d.people_types) || !Array.isArray(d.item_categories) || !Array.isArray(d.surnames)) throw new Error(`${url}: not inside695.gm.people/1`);
  return d;
}

function sceneAction(what, fn) {
  return async () => {
    clearError();
    try { await fn(); } catch (e) { fail(what, e); }
  };
}

// Fills `holder` with the loaded place's floors (from the GM map index) as buttons; the loader is imported lazily (it imports this module).
async function floorButtons(holder, tag, btn, row) {
  const { gmList, loadSheet } = await import("./loader.js?v=3ac38ee2e863");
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
  // Transitions (stairs, passages) leaving this floor: one button each loads the other floor with the party at that transition's arrival point (loadSheet via).
  const here = site.sheets.find((m) => m.sheet === tag.sheet);
  const rows = ((here && here.transitions) || []).filter((t) => t.other_sheet !== tag.sheet).map((t) => {
    const tr = document.createElement("div");
    tr.className = "row"; tr.dataset.via = t.id;
    const tt = document.createElement("span");
    tt.textContent = `${t.kind.charAt(0).toUpperCase()}${t.kind.slice(1)}: ${t.id} ${t.label} \u2192 floor ${t.other_sheet} / ${t.other_zone}${t.lock ? ` (LOCKED: ${t.lock})` : ""}`;
    const b = btn("Go", "via", async () => {
      $("status").textContent = `Loading floor ${t.other_sheet} via ${t.id}…`;
      const res = await loadSheet(tag.site_id, t.other_sheet, { via: t.id });
      $("status").textContent = `Loaded ${res.label} (${res.party}).`;
    });
    tr.append(tt, b);
    return tr;
  });
  holder.replaceChildren(r, ...rows);
}

function renderScene() {
  const root = $("scene");
  const { items, selection } = sceneState;
  const gm = items.filter(isGmMap);
  const groups = zombieGroups(items);
  const marks = items.filter((i) => markerOf(i));
  const sel = items.filter((i) => selection.includes(i.id) && TOKEN_LAYERS.has(i.layer) && i.type !== "TEXT");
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

  // A collapsible section whose open state survives the re-render each scene change causes.
  const section = (key, title, buildInto) => {
    const d = document.createElement("details");
    d.dataset.section = key; d.open = openSections.has(key);
    d.addEventListener("toggle", () => { if (d.open) openSections.add(key); else openSections.delete(key); });
    const sm = document.createElement("summary");
    sm.textContent = title;
    d.append(sm);
    root.append(d);
    buildInto(d);
    return d;
  };
  const rowIn = (host, text, buttons) => { const r = row(text, buttons); host.append(r); return r; };
  const idsOf = (it) => [it.id, ...items.filter((x) => x.attachedTo === it.id).map((x) => x.id)];

  // Zombie groups: ONE row per group (Reveal/Hide moves all its tokens), plus Hide all.
  if (groups.length) {
    section("zombies", `Zombies (${groups.reduce((n, g) => n + g.tokens.length, 0)} in ${groups.length} group${groups.length === 1 ? "" : "s"})`, (d) => {
      for (const g of groups) {
        const shown = g.tokens.filter((t) => t.visible).length;
        const all = shown === g.tokens.length;
        const state = all ? "REVEALED" : shown ? `partly revealed (${shown}/${g.tokens.length})` : "hidden";
        rowIn(d, `${state}: ${groupLabel(g)}`, [btn(all ? "Hide" : "Reveal", "zgroup", () => setVisible(g.tokens.map((t) => t.id), !all))]).dataset.group = g.group;
      }
      rowIn(d, "", [btn("Hide all zombies", "hideall", () => setVisible(groups.flatMap((g) => g.tokens.map((t) => t.id)), false), !groups.some((g) => g.tokens.some((t) => t.visible)))]);
    });
  } else row("No zombie tokens in this scene.", []);

  // Purple (people), yellow (items), orange (hazards): reveal/hide each marker, or a whole colour.
  for (const [kind, title] of [["person", "People (purple)"], ["item", "Items (yellow)"], ["hazard", "Hazards (orange)"]]) {
    const ms = marks.filter((i) => markerOf(i).kind === kind && i.type === "SHAPE").sort((a, b) => markerOf(a).zone.localeCompare(markerOf(b).zone) || a.name.localeCompare(b.name));
    if (!ms.length) continue;
    section(kind, `${title}: ${ms.length}, ${ms.filter((i) => i.visible).length} revealed`, (d) => {
      rowIn(d, "", [btn("Reveal all", "markreveal-" + kind, () => setVisible(ms.flatMap(idsOf), true), ms.every((i) => i.visible)),
        btn("Hide all", "markhide-" + kind, () => setVisible(ms.flatMap(idsOf), false), !ms.some((i) => i.visible))]);
      for (const i of ms.slice(0, 60)) {
        rowIn(d, `${i.visible ? "REVEALED" : "hidden"}: zone ${markerOf(i).zone}, ${i.name}`, [btn(i.visible ? "Hide" : "Reveal", "marker", () => setVisible(idsOf(i), !i.visible))]).dataset.marker = i.id;
      }
      if (ms.length > 60) rowIn(d, `${ms.length - 60} more: use Reveal all / Hide all, or drag them from the map.`, []);
    });
  }

  // Quick drop: a purple person (rolled name) or a yellow item at the middle of the view, hidden.
  if (dropData) {
    section("drop", "Quick drop (hidden, at the view centre)", (d) => {
      const box = document.createElement("div");
      box.className = "row";
      const sel = document.createElement("select");
      sel.id = "dropkind";
      const og = (label, opts) => { const g = document.createElement("optgroup"); g.label = label; for (const [v, t] of opts) { const o = document.createElement("option"); o.value = v; o.textContent = t; g.append(o); } sel.append(g); };
      og("People (purple)", dropData.people_types.map((t) => [`person:${t.id}`, t.name]));
      og("Items (yellow)", dropData.item_categories.map((c) => [`item:${c.id}`, c.name]));
      const txt = document.createElement("input");
      txt.id = "droptext"; txt.type = "text"; txt.placeholder = "item text (items only)";
      box.append(sel, txt, btn("Drop", "drop", async () => {
        const [kind, id] = sel.value.split(":");
        const at = await viewCentreSquare();
        const k = kind === "person" ? rollPerson(dropData, id) : itemMarker(dropData, id, txt.value);
        await OBR.scene.items.addItems(markerItems(k, at, true));
        $("status").textContent = `Dropped (hidden): ${k.name}. Find it with the Hide/Reveal list above.`;
      }));
      d.append(box);
    });
  }

  // Vision and light for the SELECTED tokens only (never all of them: with one token per PC, "the party" is not one light). With nothing selected the buttons
  // are disabled and the row says so.
  const sub = document.createElement("div");
  sub.className = "sub"; sub.textContent = "Vision (Dynamic Fog)";
  root.append(sub);
  const names = sel.map((i) => i.name || i.id).join(", ");
  row(sel.length ? `${sel.length} token(s) selected: ${names}${sel.every(hasVision) ? " (all have vision)" : ""}` : "Nothing selected: click a token (or several) on the map first. Light and vision are never applied to every token.",
    [btn("Give vision to selected", "vision", () => OBR.scene.items.updateItems(sel.map((i) => i.id), (its) => {
      for (const it of its) it.metadata[DF_LIGHT_KEY] = { ...DF_LIGHT };
    }), !sel.length)]);
  row(sel.length ? `Light preset for ${names}:` : "Light preset (needs a selected token):", Object.entries(LIGHT_PRESETS).map(([name, light]) =>
    btn(name, "preset", () => OBR.scene.items.updateItems(sel.map((i) => i.id), (its) => { for (const it of its) it.metadata[DF_LIGHT_KEY] = { ...light }; }), !sel.length)));

  // Party tokens: one portrait token per claimed PC (default), or the single "P" token as the fallback. The choice is stored in the scene (partyMode) and used by
  // every floor load; a load replaces the old party, so the two kinds never coexist.
  const mode = sceneState.mode;
  const nParty = partyIds(items, undefined).length;
  row(`Party tokens: ${mode === "pcs" ? "one token per PC (portrait + name)" : "single party token (P)"}. Applies to the next floor load.`, [
    btn("One per PC", "mode-pcs", () => setPartyMode("pcs"), mode === "pcs"),
    btn("Single token", "mode-single", () => setPartyMode("single"), mode === "single")]);
  row(mode === "pcs" ? "No party in the scene? Put the PC tokens at the floor's start." : "A token with vision lets players see through the fog.", [btn(mode === "pcs" ? "Add PC tokens" : "Add party token", "party", async () => {
    const cur = await OBR.scene.items.getItems();
    if (partyIds(cur).length) throw new Error("the scene already has party tokens (load the floor again to replace them)");
    if (mode === "pcs") {
      const { addPcsAtStart } = await import("./loader.js?v=3ac38ee2e863");
      $("status").textContent = await addPcsAtStart();
      return;
    }
    const at = sceneCentre(cur);
    if (!at) throw new Error("this scene has no map image to centre the token on");
    const pt = partyToken(at);
    pt[0].metadata = { ...pt[0].metadata, [PARTY_KEY]: true };
    await OBR.scene.items.addItems(pt);
  }, nParty > 0)]);
  // Doors: Dynamic Fog blocks tokens at closed doors (for the GM too). Locked doors show their lock id and an Unlock button (drops LOCKED, records
  // the lock in metadata, opens the door); every door can be opened and closed. Big floors have hundreds of doors, so the per-door list shows the
  // locked ones plus whatever the filter matches.
  const doors = items.filter(isDoorItem);
  if (doors.length) {
    const locked = doors.filter((d) => lockOf(d) !== null);
    const nOpen = doors.filter((d) => d.metadata[DF_DOORS_KEY].some((x) => x.open)).length;
    section("doors", `Doors (${doors.length}): ${nOpen} open, ${locked.length} locked`, (d) => {
      const unlockedNow = doors.filter((x) => lockOf(x) === null);
      rowIn(d, "A token cannot pass a closed door.", [
        btn("Open all unlocked doors", "dooropenall", () => setDoors(unlockedNow.map((x) => x.id), true), !unlockedNow.length),
        btn("Close all doors", "doorcloseall", () => setDoors(doors.map((x) => x.id), false)),
        btn(`Unlock all ${locked.length} locked`, "unlockall", () => unlockDoors(locked.map((x) => x.id)), !locked.length)]);
      const filt = document.createElement("input");
      filt.id = "doorfilter"; filt.type = "text"; filt.placeholder = "filter doors by id, e.g. d12"; filt.value = doorFilter;
      filt.addEventListener("input", () => { doorFilter = filt.value; renderScene(); document.getElementById("doorfilter").focus(); });
      const fr = document.createElement("div"); fr.className = "row"; fr.append(filt); d.append(fr);
      const q = doorFilter.trim().toLowerCase();
      const shown = (q ? doors.filter((x) => x.name.toLowerCase().includes(q)) : locked).slice(0, 25);
      for (const x of shown) {
        const lock = lockOf(x), open = x.metadata[DF_DOORS_KEY].some((e) => e.open);
        const label = lock !== null ? `LOCKED (${lock}): ${x.name.replace(/^Door /, "").replace(/, LOCKED[^)]*/, "")}` : `${x.name.replace(/^Door /, "")}: ${open ? "OPEN" : "closed"}`;
        const bs = [];
        if (lock !== null) bs.push(btn("Unlock", "unlock", () => unlockDoors([x.id])));
        bs.push(btn(open ? "Close" : "Open", "door", () => setDoors([x.id], !open)));
        rowIn(d, label, bs).dataset.door = x.id;
      }
      const total = q ? doors.filter((x) => x.name.toLowerCase().includes(q)).length : locked.length;
      if (total > shown.length) rowIn(d, `${total - shown.length} more: narrow the filter.`, []);
      if (!q && !locked.length) rowIn(d, "No locked doors. Type a door id above to list others.", []);
    });
  }
  // Players' background pages move their own cameras (focus.js); this re-sends the request, e.g. after a player zoomed away or joined late.
  row("Moves every player's camera onto the party token.", [btn("Bring players to party", "bring", async () => {
    const { broadcastFocus } = await import("./focus.js?v=3ac38ee2e863");
    await broadcastFocus();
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
  sceneState.mode = await getPartyMode();
  renderScene();
  unsubItems = OBR.scene.items.onChange((items) => { sceneState.items = items; renderScene(); });
}

async function initScenePanel() {
  $("scene").hidden = false;
  try { dropData = await loadDropData(); } catch (e) { fail("could not read the people list for Quick drop", e); }
  const guard = (e) => fail("the This scene panel stopped", e);
  OBR.scene.onReadyChange(() => { attachScene().catch(guard); });
  // the party mode lives in the scene's metadata (set by the buttons below, or by obr_ctl); keep the panel in step
  OBR.scene.onMetadataChange(() => { getPartyMode().then((m) => { sceneState.mode = m; renderScene(); }).catch(guard); });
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
