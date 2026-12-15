// Inside 695 Maps: GM-only "Room info" tool. Runs in the GM extension's BACKGROUND page (registered by loader.js startBackground) and in the popover page
// room.html in the GM extension folder. While the tool is selected, hovering a room labels it (zone letter and name, a local item only this GM sees) and clicking a room
// opens a popover with that room's read-aloud text, look-closer items (each with its GM note), GM notes, zombies and locks.
// Data (both published GM files for the loaded site; nothing is guessed):
//   ../data/floorplans/<site>.json   schema inside695.gm.floorplan/1: sheets[{order, view:{x,y,w,h}}], zones[{zone_id, sheet, polygons, name}]
//   ../data/interiors/<site>.json    schema inside695.gm.interior/1:  rooms.zones[{id, name, read_aloud, look_closer[], gm_only{notes,groups,locks}}], site.zones[{id, gm_notes}]
// The loaded site and sheet come from the tag the loader puts on the map item (metadata inside695/placed = {site_id, sheet}). Plan coordinates are squares
// from the PLAN origin; the map image starts at the sheet's view origin (view.x, view.y), the same per-sheet offset markers, walls and `start` use, so
// scene point p (150 units per square, map at 0,0) is plan point (p / 150 + view.x, p / 150 + view.y).
// Loud failure: no loaded site, a missing/malformed data file, a point outside every room and a zone with no interior entry each show a visible message
// (hover label, Owlbear notification, or the popover's red FAILED box) and are logged; nothing falls back to a default room.
import OBR, { buildText } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";
import { TAG } from "./focus.js?v=3ac38ee2e863";

export const SCENE_UNITS = 150;                       // scene units per grid square (the loader refuses any other scene dpi)
export const TOOL_ID = "inside695.roominfo/tool";
export const MODE_ID = "inside695.roominfo/mode";
export const POPOVER_ID = "inside695.roominfo/popover";
export const HOVER_KEY = "inside695/roomhover";       // metadata on the local hover label (so a stale one can be found and removed)
export const PLAN_SCHEMA = "inside695.gm.floorplan/1", INTERIOR_SCHEMA = "inside695.gm.interior/1";
const SITE_RE = /^(poi_\d{3}|test_map)$/, ZONE_RE = /^[A-Za-z0-9_-]{1,12}$/;

// ---- pure functions (no SDK; unit-tested in tools/ui_obr_test.py) ----

// Even-odd point-in-polygon; a point on an edge counts as inside (a click on a wall still names the room). poly = [[x, y], ...].
export function pointInPolygon(pt, poly) {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-9 && x >= Math.min(xi, xj) - 1e-9 && x <= Math.max(xi, xj) + 1e-9 && y >= Math.min(yi, yj) - 1e-9 && y <= Math.max(yi, yj) + 1e-9) return true;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const polyArea = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + (x * b - a * y); }, 0)) / 2;

// Contract check of a floor-plan export on read; throws naming the first problem.
export function validatePlan(plan, where) {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  if (!plan || plan.schema !== PLAN_SCHEMA) bad(`schema is not ${PLAN_SCHEMA}`);
  if (!Array.isArray(plan.sheets) || !Array.isArray(plan.zones)) bad("sheets and zones must be lists");
  for (const s of plan.sheets) if (!s.id || !Number.isInteger(s.order) || !s.view || !Number.isFinite(s.view.x) || !Number.isFinite(s.view.y)) bad(`bad sheet ${JSON.stringify(s && s.id)}`);
  for (const z of plan.zones) {
    if (!z.zone_id || !z.sheet || !Array.isArray(z.polygons)) bad(`bad zone ${JSON.stringify(z && z.zone_id)}`);
    for (const p of z.polygons) if (!Array.isArray(p) || p.length < 3 || !p.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) bad(`zone ${z.zone_id}: bad polygon`);
  }
  return plan;
}

// Scene point {x, y} (scene units) -> plan point [x, y] (squares) on sheet `view`.
export const sceneToPlan = (p, view) => [p.x / SCENE_UNITS + view.x, p.y / SCENE_UNITS + view.y];

// The zone {zone_id, name} under scene point `p` on sheet number `sheetNo` (index "sheet" = plan "order"), or null when the point is in no room.
// Overlapping zones (should not happen): the smallest polygon wins. Throws when the plan has no such sheet.
export function zoneAt(plan, sheetNo, p) {
  const sheet = plan.sheets.find((s) => s.order === sheetNo);
  if (!sheet) throw new Error(`floor plan ${plan.site_id} has no sheet ${sheetNo} (has ${plan.sheets.map((s) => s.order).join(", ")})`);
  const pt = sceneToPlan(p, sheet.view);
  let best = null, bestArea = Infinity;
  for (const z of plan.zones) {
    if (z.sheet !== sheet.id) continue;
    for (const poly of z.polygons) {
      if (!pointInPolygon(pt, poly)) continue;
      const a = polyArea(poly);
      if (a < bestArea) { best = z; bestArea = a; }
    }
  }
  return best ? { zone_id: best.zone_id, name: best.name || "" } : null;
}

// The Inside 695 map in the scene: {site_id, sheet} from the loader's tag on a MAP item. Throws when none, or when two different maps are present.
export function loadedSheet(items) {
  const tags = items.filter((i) => i.layer === "MAP" && i.metadata && i.metadata[TAG]).map((i) => i.metadata[TAG]);
  if (!tags.length) throw new Error("no Inside 695 map is loaded in this scene (load a site floor with the panel or the GM site first)");
  const t = tags[0];
  if (tags.some((x) => x.site_id !== t.site_id || x.sheet !== t.sheet)) throw new Error("the scene holds more than one Inside 695 map; cannot tell which floor is meant");
  if (!SITE_RE.test(t.site_id) || !Number.isInteger(t.sheet) || t.sheet < 1) throw new Error(`the map's tag is malformed: ${JSON.stringify(t)}`);
  return { site_id: t.site_id, sheet: t.sheet };
}

// Contract check of an interior file on read.
export function validateInterior(d, where) {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  if (!d || d.schema !== INTERIOR_SCHEMA) bad(`schema is not ${INTERIOR_SCHEMA}`);
  if (!d.rooms || !Array.isArray(d.rooms.zones)) bad("rooms.zones is not a list");
  return d;
}

// What the popover shows for zone `zoneId`, as plain data: {id, name, readAloud, lookCloser: [{text, gmNote|null, item|null, gate|null}], gmNotes: [string],
// zombies: [{profile, count, state, ac, note, wake}], locks: [{id, scope, open, description, key}]}. Throws when the interior has no such zone or the zone
// lacks the fields the popover needs (a gap is reported, never papered over).
export function roomView(interior, zoneId) {
  const r = interior.rooms.zones.find((z) => z.id === zoneId);
  if (!r) throw new Error(`the interior data of ${interior.site_id} has no room ${zoneId}`);
  const need = (c, m) => { if (!c) throw new Error(`room ${zoneId} of ${interior.site_id}: ${m}`); };
  need(typeof r.read_aloud === "string", "read_aloud is missing");
  need(Array.isArray(r.look_closer), "look_closer is not a list");
  const g = r.gm_only;
  need(g && Array.isArray(g.groups) && Array.isArray(g.locks) && Array.isArray(g.notes), "gm_only needs groups, locks and notes lists");
  const sz = ((interior.site && interior.site.zones) || []).find((z) => z.id === zoneId);
  const gmNotes = [];
  if (sz && typeof sz.gm_notes === "string" && sz.gm_notes.trim()) gmNotes.push(sz.gm_notes.trim());
  for (const n of g.notes) if (typeof n === "string" && n.trim() && !gmNotes.includes(n.trim())) gmNotes.push(n.trim());
  return {
    id: r.id, name: r.name || "", readAloud: r.read_aloud,
    lookCloser: r.look_closer.map((b) => ({
      text: b.text, gmNote: (b.discoverable && b.discoverable.gm_note) || null,
      item: b.item ? `${b.item.name}: ${b.item.qty} ${b.item.unit}` : null,
      gate: b.gate && b.gate.kind === "lock" ? `LOCK ${b.gate.lock_id}` : b.gate && b.gate.kind === "check" ? `CHECK: ${b.gate.detail}` : null,
    })),
    gmNotes,
    zombies: g.groups.map((q) => ({
      profile: q.profile, count: q.count, state: q.phase === "dormant" ? "dormant" : `AWAKE: ${q.phase}`, ac: q.ac || null, note: q.note || null,
      wake: (q.wake || []).map((w) => `${w.d6} ${w.level} from ${w.from}${w.via === "same zone" ? "" : ` (${w.via})`}`).join("; ") || null,
    })),
    locks: g.locks.map((l) => ({ id: l.id, scope: l.scope || "?", open: !!l.open, description: l.description, key: l.key ? `item ${l.key.id} (${l.key.name})` : null })),
  };
}

// Draw a roomView() into `root` (textContent only; no HTML is ever parsed from data).
export function renderRoom(root, v, doc = document) {
  const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const section = (title) => { const s = el("section"); s.appendChild(el("h2", "", title)); root.appendChild(s); return s; };
  const list = (s, items) => { const u = el("ul"); items.forEach((i) => { const li = el("li"); if (typeof i === "string") li.textContent = i; else li.appendChild(i); u.appendChild(li); }); s.appendChild(u); };
  root.appendChild(el("h1", "", `${v.id} – ${v.name}`));
  let s = section("Read aloud");
  s.appendChild(el("p", "readaloud", v.readAloud));
  s = section("Look closer");
  if (!v.lookCloser.length) s.appendChild(el("p", "none", "No look-closer items recorded for this room."));
  else list(s, v.lookCloser.map((b) => {
    const li = el("div"); li.appendChild(el("div", "", b.text));
    if (b.item) li.appendChild(el("div", "tag", `Item: ${b.item}`));
    if (b.gate) li.appendChild(el("div", "tag", b.gate));
    if (b.gmNote) li.appendChild(el("div", "gmnote", `GM note: ${b.gmNote}`));
    return li;
  }));
  s = section("GM notes");
  if (v.gmNotes.length) list(s, v.gmNotes); else s.appendChild(el("p", "none", "No GM notes recorded for this room."));
  s = section("Zombies");
  if (!v.zombies.length) s.appendChild(el("p", "none", "No zombies recorded in this room."));
  else list(s, v.zombies.map((q) => `${q.profile} x${q.count}, ${q.state}${q.ac ? `, AC ${q.ac}` : ""}${q.note ? `. ${q.note}` : ""}${q.wake ? ` Wakes (d6 ≤): ${q.wake}.` : ""}`));
  s = section("Locks");
  if (!v.locks.length) s.appendChild(el("p", "none", "No locks recorded in this room."));
  else list(s, v.locks.map((l) => `${l.open ? "OPEN" : "LOCKED"} ${l.id} [${l.scope}]: ${l.description}${l.key ? ` Key: ${l.key}.` : " No key exists."}`));
}

// ---- data loading (cached per site; a failed load is not cached) ----

const cache = new Map();
function cached(key, fn) {
  if (!cache.has(key)) { const p = fn(); cache.set(key, p); p.catch(() => cache.delete(key)); }
  return cache.get(key);
}
async function getJson(url) {
  const res = await fetch(url, { cache: "no-store" });   // GitHub Pages caches 10 minutes; a stale plan hid fresh data before (docs/tools/owlbear.md)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}
const dataUrl = (kind, siteId, base) => new URL(`${kind}/${siteId}.json`, base || new URL("../data/", document.baseURI)).href;
export const loadPlan = (siteId, base) => cached(`plan:${siteId}`, async () => { const u = dataUrl("floorplans", siteId, base); return validatePlan(await getJson(u), u); });
export const loadInterior = (siteId, base) => cached(`int:${siteId}`, async () => { const u = dataUrl("interiors", siteId, base); return validateInterior(await getJson(u), u); });
export const clearCache = () => cache.clear();

// ---- the tool (background page, GM only) ----

const say = (msg) => OBR.notification.show(msg, "ERROR").catch((e) => console.error("inside695 room info: could not show notification", e));
const isGm = async () => (await OBR.player.getRole()) === "GM";
let hoverId = null, hoverBusy = false, hoverNext = null, lastLabel = null;

// Resolve what is under a scene point: {site_id, sheet, zone: {zone_id, name}|null}. Throws (caller shows it) on any problem.
export async function resolveAt(point, opts = {}) {
  const sheet = loadedSheet(await OBR.scene.items.getItems());
  const plan = await loadPlan(sheet.site_id, opts.dataBase);
  return { ...sheet, zone: zoneAt(plan, sheet.sheet, point) };
}

async function removeHover() {
  const ids = [hoverId, ...(await OBR.scene.local.getItems((i) => i.metadata && i.metadata[HOVER_KEY])).map((i) => i.id)].filter(Boolean);
  hoverId = null; lastLabel = null;
  if (ids.length) await OBR.scene.local.deleteItems([...new Set(ids)]);
}

// Show `text` near scene point p as a local TEXT item (this GM only, never saved to the scene). Moves are coalesced: one SDK call at a time.
async function showHover(text, p) {
  hoverNext = { text, p };
  if (hoverBusy) return;
  hoverBusy = true;
  try {
    while (hoverNext) {
      const { text: t, p: q } = hoverNext; hoverNext = null;
      const at = { x: q.x + 40, y: q.y - 110 };
      if (!hoverId) {
        const it = buildText().textType("PLAIN").plainText(t).name("Room info hover").width(520).height(60).fontSize(40).fontWeight(700).fillColor("#ffffff")
          .strokeColor("#000000").strokeWidth(6).textAlign("LEFT").layer("TEXT").position(at).disableHit(true).metadata({ [HOVER_KEY]: true }).build();
        await OBR.scene.local.addItems([it]);
        hoverId = it.id; lastLabel = t;
      } else {
        await OBR.scene.local.updateItems([hoverId], (its) => { for (const i of its) { i.position = at; if (t !== lastLabel) i.text.plainText = t; } });
        lastLabel = t;
      }
    }
  } finally { hoverBusy = false; }
}

// Pointer moved: label the room under it, or say why there is no label (outside any room, no map, data missing). Never throws.
export async function onMove(_ctx, ev, opts = {}) {
  try {
    if (!(await isGm())) return;
    const r = await resolveAt(ev.pointerPosition, opts);
    await showHover(r.zone ? `${r.zone.zone_id} – ${r.zone.name || "(unnamed)"}` : "Outside any room", ev.pointerPosition);
  } catch (e) {
    console.error("inside695 room info hover FAILED", e);
    await showHover(`FAILED: ${e && e.message ? e.message : e}`, ev.pointerPosition).catch((e2) => console.error("inside695 room info: could not show the hover message", e2));
  }
}

// Click: open the popover for the room under the pointer, or notify why not. Never throws.
export async function onClick(_ctx, ev, opts = {}) {
  try {
    if (!(await isGm())) throw new Error("Room info is for the GM only");
    const r = await resolveAt(ev.pointerPosition, opts);
    if (!r.zone) throw new Error("outside any room: click inside a room on the map");
    roomView(await loadInterior(r.site_id, opts.dataBase), r.zone.zone_id);   // fail here, visibly, rather than open an empty popover
    const w = await OBR.viewport.getWidth();
    await OBR.popover.close(POPOVER_ID).catch(() => {});
    await OBR.popover.open({
      id: POPOVER_ID, url: `${opts.popoverUrl}?site=${encodeURIComponent(r.site_id)}&zone=${encodeURIComponent(r.zone.zone_id)}`, width: 440, height: 600,
      anchorReference: "POSITION", anchorPosition: { left: w - 16, top: 70 }, anchorOrigin: { horizontal: "RIGHT", vertical: "TOP" }, transformOrigin: { horizontal: "RIGHT", vertical: "TOP" },
    });
  } catch (e) {
    console.error("inside695 room info click FAILED", e);
    await say(`Room info: ${e && e.message ? e.message : e}`);
  }
}

// Create the tool for the GM. Returns true when created, false (nothing created) for any other role. opts = {iconUrl, popoverUrl, dataBase?}.
// The tool carries a GM role filter too, so even a client that skipped this check would not show it to a player. Not preventDrag and no
// onToolClick return value: Owlbear's own Move tool is untouched, and switching to it ends this mode (onDeactivate clears the label and popover).
export async function registerRoomInfoTool(opts) {
  await new Promise((resolve) => OBR.onReady(resolve));
  if (!(await isGm())) return false;
  const icon = (extra) => [{ icon: opts.iconUrl, label: "Room info", filter: { roles: ["GM"], ...extra } }];
  await OBR.tool.create({ id: TOOL_ID, icons: icon({}), defaultMode: MODE_ID });
  await OBR.tool.createMode({
    id: MODE_ID, icons: icon({ activeTools: [TOOL_ID] }), cursors: [{ cursor: "help" }],
    onActivate: () => { removeHover().catch((e) => console.error("inside695 room info", e)); preloadData(opts).catch((e) => say(`Room info: ${e && e.message ? e.message : e}`)); },
    onDeactivate: () => { removeHover().catch((e) => console.error("inside695 room info", e)); OBR.popover.close(POPOVER_ID).catch(() => {}); },
    onToolMove: (c, e) => onMove(c, e, opts),
    onToolClick: (c, e) => onClick(c, e, opts),
  });
  return true;
}

// On activation: check up front that a map is loaded and both data files are readable, so a problem shows at once, not on the first hover.
async function preloadData(opts) {
  const s = loadedSheet(await OBR.scene.items.getItems());
  await loadPlan(s.site_id, opts.dataBase);
  await loadInterior(s.site_id, opts.dataBase);
}

// ---- the popover page (room.html in the GM extension folder) ----

export async function popoverMain(root = document.getElementById("room"), errBox = document.getElementById("error")) {
  const fail = (e) => { console.error("inside695 room info popover FAILED", e); errBox.textContent = `FAILED: ${e && e.message ? e.message : e}`; errBox.hidden = false; };
  try {
    await new Promise((resolve) => OBR.onReady(resolve));
    if (!(await isGm())) throw new Error("Room info is for the GM only");
    const q = new URLSearchParams(location.search), site = q.get("site"), zone = q.get("zone");
    if (!SITE_RE.test(site || "") || !ZONE_RE.test(zone || "")) throw new Error(`bad link: site=${JSON.stringify(site)} zone=${JSON.stringify(zone)}`);
    renderRoom(root, roomView(await loadInterior(site), zone));
    document.body.dataset.ready = "1";
  } catch (e) { fail(e); document.body.dataset.ready = "failed"; }
}
