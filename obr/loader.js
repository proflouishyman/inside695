// Inside 695 Maps: one-click loader. Runs in the GM extension's BACKGROUND page (the background.html of the GM extension folder, manifest background_url), which is
// always loaded while the room is open. The GM site page (Open in Owlbear button) posts {type:"inside695/load", v:1, site_id, sheet} to it; it
// builds that sheet's map straight into the open scene from URLs (nothing is uploaded) and acks {type:"inside695/loaded"|"inside695/error", ...}.
// Contract and design: docs/tools/owlbear.md ("One-click loader"). Loud failure: every refusal and error goes back as an error ack with the reason.
import OBR, { buildImage } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";
import { TAG, PARTY_TAG, broadcastFocus, startPlayerFollow } from "./focus.js";
import { loadList, loadTokens, gmItems, partyToken, hasVision, startDoorBarSync, DF_LIGHT_KEY, SCENE_DPI, GM_Z, MARKER_KEY } from "./obr.js";

export const ALLOWED_ORIGIN = "https://proflouishyman.github.io";   // the only origin whose messages are acted on (the GM site page)
export const MSG_LOAD = "inside695/load", MSG_OK = "inside695/loaded", MSG_ERR = "inside695/error";
export { TAG, PARTY_TAG };   // defined in focus.js (item metadata: TAG = {site_id, sheet} on everything a load placed, the next load deletes these; PARTY_TAG = the party token this loader created)
const BASE_Z = 1e14;                            // above any older map (an upload stamps ~1.8e12), below the GM overlay (GM_Z)

const VIA_RE = /^[A-Za-z0-9_.-]+(:[ab])?$/;

// The arrival point of transition `via` on sheet `m` of `site`: the index entry {id, end, zone, x, y, ...} whose point is ON this sheet (squares from its top-left).
// `via` is a transition id, or "id:a" / "id:b" to pick the end when both ends are on this sheet. Throws (loudly) for an unknown id, an id that has no
// arrival point on this sheet (it does not touch it, or that end's zone is off view), or an ambiguous id; it never falls back to the sheet's start.
export function arrivalFor(site, m, via) {
  const [id, end] = via.split(":");
  const here = (m.transitions || []).filter((t) => t.id === id);
  const known = site.sheets.some((x) => (x.transitions || []).some((t) => t.id === id));
  if (!known) throw new Error(`unknown transition ${id} in ${site.site_id} (this sheet has: ${(m.transitions || []).map((t) => t.id).join(", ") || "none"})`);
  const hit = end ? here.filter((t) => t.end === end) : here;
  if (!hit.length) throw new Error(`transition ${id} has no arrival point on sheet ${m.sheet} of ${site.site_id} (it does not touch this sheet, or that end is off view)`);
  if (hit.length > 1) throw new Error(`transition ${id} has both ends on sheet ${m.sheet}: say which, "${id}:a" or "${id}:b"`);
  return hit[0];
}

// Shape check of an incoming message; returns the problem text, or null when the message is exactly the documented shape.
export function messageProblem(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "message is not an object";
  const keys = Object.keys(data).sort().join(",");
  if (keys !== "sheet,site_id,type,v" && keys !== "sheet,site_id,type,v,via") return `unexpected fields (${keys}); want type, v, site_id, sheet and optionally via`;
  if (data.via !== undefined && (typeof data.via !== "string" || !VIA_RE.test(data.via))) return `bad via ${JSON.stringify(data.via)} (a transition id, optionally ":a" or ":b")`;
  if (data.v !== 1) return `unsupported version ${JSON.stringify(data.v)} (want 1)`;
  if (typeof data.site_id !== "string" || !/^(poi_\d{3}|test_map)$/.test(data.site_id)) return `bad site_id ${JSON.stringify(data.site_id)}`;
  if (!Number.isInteger(data.sheet) || data.sheet < 1) return `bad sheet ${JSON.stringify(data.sheet)} (integer >= 1)`;
  return null;
}

let gmListPromise = null;
// The GM map index, read once from the page's own config block (background.html: <script id="bgcfg">; popover: <script id="cfg">).
export function gmList() {
  if (!gmListPromise) {
    gmListPromise = (async () => {
      const el = document.getElementById("bgcfg") || document.getElementById("cfg");
      if (!el) throw new Error("this page has no map-list config");
      const l = JSON.parse(el.textContent).lists.find((x) => x.gmOnly);
      if (!l) throw new Error("no GM map list is configured");
      return loadList(l);
    })();
    gmListPromise.catch(() => { gmListPromise = null; });
  }
  return gmListPromise;
}

// Items of one sheet: the PLAYER image as the visible map (MAP layer, locked), then the hidden GM overlay, hidden zombie markers and the
// Dynamic Fog walls/doors from gmItems (reused as is), all tagged so the next load can replace them.
export function sheetItems(list, site, m, tk) {
  const label = `${site.name} – ${m.title}`;
  const grid = { dpi: m.px_per_square, offset: { x: 0, y: 0 } };
  const base = buildImage({ width: m.width_px, height: m.height_px, url: new URL(m.player_file, list.base).href, mime: "image/png" }, grid)
    .name(`Map – ${label}`).position({ x: 0, y: 0 }).layer("MAP").zIndex(BASE_Z).locked(true).build();
  const items = [base, ...gmItems(list, m, label, tk)];
  for (const it of items) it.metadata = { ...it.metadata, [TAG]: { site_id: site.site_id, sheet: m.sheet } };
  return { label, items };
}

// Replace the previous Inside 695 map of the open scene by this sheet. Returns a summary; throws (loudly) on any problem.
// opts.via = a transition id (arrivalFor): the party token is placed at that transition's arrival point instead of the sheet's start.
export async function loadSheet(siteId, sheetNo, opts = {}) {
  await new Promise((resolve) => OBR.onReady(resolve));
  if ((await OBR.player.getRole()) !== "GM") throw new Error("only the GM can load a map (this player is not the GM)");
  if (!(await OBR.scene.isReady())) throw new Error("no scene is open in this room: open or create a scene first");
  const list = await gmList();
  const site = list.idx.sites.find((s) => s.site_id === siteId);
  if (!site) throw new Error(`site ${siteId} is not in the GM map index`);
  const m = site.sheets.find((x) => x.sheet === sheetNo);
  if (!m) throw new Error(`site ${siteId} has no sheet ${sheetNo} (has ${site.sheets.map((x) => x.sheet).join(", ")})`);
  if (!m.player_file) throw new Error(`${siteId} sheet ${sheetNo} has no player-view image in the index`);
  const arrival = opts.via ? arrivalFor(site, m, opts.via) : null;   // checked before anything is touched
  const dpi = await OBR.scene.grid.getDpi();
  if (dpi !== SCENE_DPI) throw new Error(`the scene's grid is ${dpi} dpi, the loader assumes ${SCENE_DPI}: refusing to place a mis-scaled map`);

  const { label, items } = sheetItems(list, site, m, await loadTokens(list));
  const before = await OBR.scene.items.getItems();
  // Everything the previous load placed, PLUS panel Quick-drop markers (metadata inside695/marker with quick:true: not tagged as placed because they
  // belong to no floor) and their attached letters. Without this a revealed quick-drop stayed on the new floor, visible to players, off the map.
  // Only items carrying our own metadata are matched; players' tokens and other extensions' items are never touched.
  const quickIds = before.filter((i) => i.metadata && i.metadata[MARKER_KEY] && i.metadata[MARKER_KEY].quick === true).map((i) => i.id);
  const oldIds = before.filter((i) => (i.metadata && i.metadata[TAG]) || quickIds.includes(i.id) || (i.attachedTo && quickIds.includes(i.attachedTo))).map((i) => i.id);
  await OBR.scene.items.addItems(items);                 // add first: if this throws, the previous map is still there
  if (oldIds.length) await OBR.scene.items.deleteItems(oldIds);
  await OBR.scene.grid.setType("SQUARE");
  await OBR.scene.grid.setScale(`${m.ft_per_square}ft`);
  await OBR.scene.fog.setFilled(true);

  // Party token: only when the scene has no vision token. A token this loader made earlier follows to the new floor's start point.
  const spot = arrival || m.start;   // an arrival point (via) wins over the floor's start
  const at = spot ? { x: Math.round(spot.x * SCENE_DPI), y: Math.round(spot.y * SCENE_DPI) } : null;
  const tokens = before.filter((i) => !oldIds.includes(i.id) && i.layer === "CHARACTER");
  const mine = tokens.filter((i) => i.metadata && i.metadata[PARTY_TAG]);
  let party = arrival ? `kept the existing vision token(s): none is the loader's party token, so nothing was moved to ${arrival.id}` : "kept the existing vision token(s)";
  if (mine.length && at) {
    // Not updateItems: Dynamic Fog vetoes a position change whose path crosses a wall (found live: the token silently stayed put), so the
    // token is replaced by a fresh one at the start point (a new item has no path).
    const ids = [...mine.map((i) => i.id), ...before.filter((i) => mine.some((t) => t.id === i.attachedTo)).map((i) => i.id)];
    const pt = partyToken(at);
    pt[0].metadata = { ...pt[0].metadata, [PARTY_TAG]: true };
    await OBR.scene.items.addItems(pt);
    await OBR.scene.items.deleteItems(ids);
    party = arrival ? `put the party token at the arrival point of ${arrival.id} (${arrival.zone})` : `put the party token at the start of the floor (${m.start.zone})`;
  } else if (!tokens.some(hasVision)) {
    if (!at) throw new Error(`${siteId} sheet ${sheetNo} has no start point in the index and the scene has no vision token`);
    const pt = partyToken(at);
    pt[0].metadata = { ...pt[0].metadata, [PARTY_TAG]: true };
    await OBR.scene.items.addItems(pt);
    party = arrival ? `added the party token at the arrival point of ${arrival.id} (${arrival.zone})` : `added the party token in zone ${m.start.zone}`;
  }

  const w = (m.width_px / m.px_per_square) * SCENE_DPI, h = (m.height_px / m.px_per_square) * SCENE_DPI;
  await OBR.viewport.animateToBounds({ min: { x: 0, y: 0 }, max: { x: w, y: h }, width: w, height: h, center: { x: w / 2, y: h / 2 } });
  // Bring every player's camera to the party (their background pages move their own cameras, see focus.js). A failed broadcast does not undo the
  // load, but it is reported in the ack, never swallowed.
  let focus;
  try { await broadcastFocus(); focus = "sent"; } catch (e) { console.error("inside695 focus broadcast FAILED", e); focus = `FAILED: ${e && e.message ? e.message : e}`; }
  return { label, items: items.length, replaced: oldIds.length, party, focus };
}

let busy = null;   // "site/sheet" being loaded: a retry of the same request while it runs is dropped (the GM page re-posts every second until acked)

// Handle one message event. Foreign origins are ignored silently (Owlbear's own SDK traffic reaches this frame too); a message from our
// origin that is not exactly a load request gets an error ack.
export async function onMessage(ev) {
  if (ev.origin !== ALLOWED_ORIGIN) return;
  const d = ev.data;
  if (!d || typeof d !== "object" || (d.type !== MSG_LOAD)) return;   // other traffic from our own origin (e.g. acks) is not a request
  const reply = (m) => ev.source && ev.source.postMessage(m, ev.origin);
  const bad = messageProblem(d);
  if (bad) { reply({ type: MSG_ERR, site_id: d.site_id ?? null, sheet: d.sheet ?? null, reason: `rejected: ${bad}` }); return; }
  const key = `${d.site_id}/${d.sheet}`;
  if (busy === key) return;
  if (busy) { reply({ type: MSG_ERR, site_id: d.site_id, sheet: d.sheet, reason: `busy loading ${busy}; try again in a few seconds` }); return; }
  busy = key;
  try {
    const r = await loadSheet(d.site_id, d.sheet, d.via ? { via: d.via } : {});
    reply({ type: MSG_OK, site_id: d.site_id, sheet: d.sheet, label: r.label, items: r.items, replaced: r.replaced, party: r.party, focus: r.focus });
  } catch (e) {
    console.error("inside695 loader FAILED", d, e);
    reply({ type: MSG_ERR, site_id: d.site_id, sheet: d.sheet, reason: e && e.message ? e.message : String(e) });
  } finally {
    busy = null;
  }
}

export function startBackground() {
  window.addEventListener("message", onMessage);
  // This background page also runs in every PLAYER's browser: there it moves that player's camera to the party (no-op for the GM).
  startPlayerFollow().catch((e) => console.error("inside695 player focus FAILED to start", e));
  // GM only: keep the closed-door bars in step with every door change (panel, obr_ctl or Dynamic Fog's own Fog tool).
  startDoorBarSync().catch((e) => { console.error("inside695 door bar sync FAILED to start", e); document.body.dataset.doorsync = `FAILED: ${e && e.message ? e.message : e}`; });
  document.body.dataset.ready = "1";
}
