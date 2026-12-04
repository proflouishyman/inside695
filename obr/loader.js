// Inside 695 Maps: one-click loader. Runs in the GM extension's BACKGROUND page (the background.html of the GM extension folder, manifest background_url), which is
// always loaded while the room is open. The GM site page (Open in Owlbear button) posts {type:"inside695/load", v:1, site_id, sheet} to it; it
// builds that sheet's map straight into the open scene from URLs (nothing is uploaded) and acks {type:"inside695/loaded"|"inside695/error", ...}.
// Contract and design: docs/tools/owlbear.md ("One-click loader"). Loud failure: every refusal and error goes back as an error ack with the reason.
import OBR, { buildImage } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";
import { loadList, loadTokens, gmItems, partyToken, hasVision, DF_LIGHT_KEY, SCENE_DPI, GM_Z } from "./obr.js";

export const ALLOWED_ORIGIN = "https://proflouishyman.github.io";   // the only origin whose messages are acted on (the GM site page)
export const MSG_LOAD = "inside695/load", MSG_OK = "inside695/loaded", MSG_ERR = "inside695/error";
export const TAG = "inside695/placed";          // item metadata on everything a load placed: {site_id, sheet}; the next load deletes these
export const PARTY_TAG = "inside695/party";     // item metadata on the party token this loader created (the only token it may move)
const BASE_Z = 1e14;                            // above any older map (an upload stamps ~1.8e12), below the GM overlay (GM_Z)

// Shape check of an incoming message; returns the problem text, or null when the message is exactly the documented shape.
export function messageProblem(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "message is not an object";
  const keys = Object.keys(data).sort().join(",");
  if (keys !== "sheet,site_id,type,v") return `unexpected fields (${keys}); want type, v, site_id, sheet`;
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
// The scene origin shift (whole squares) that puts the start point at the scene origin: a viewer who joins or reloads lands with the scene origin in
// the middle of the screen at scale 1 (found live 2026-12-04), so the party is in view without any panning. Whole squares keep the grid aligned.
export function originShift(m) {
  return m.start ? { x: Math.floor(m.start.x), y: Math.floor(m.start.y) } : { x: 0, y: 0 };
}

export function sheetItems(list, site, m, tk) {
  const label = `${site.name} – ${m.title}`;
  const grid = { dpi: m.px_per_square, offset: { x: 0, y: 0 } };
  const base = buildImage({ width: m.width_px, height: m.height_px, url: new URL(m.player_file, list.base).href, mime: "image/png" }, grid)
    .name(`Map – ${label}`).position({ x: 0, y: 0 }).layer("MAP").zIndex(BASE_Z).locked(true).build();
  const items = [base, ...gmItems(list, m, label, tk)];
  const o = originShift(m);
  for (const it of items) {
    it.position = { x: it.position.x - o.x * SCENE_DPI, y: it.position.y - o.y * SCENE_DPI };   // every item (TEXT positions are absolute too)
    it.metadata = { ...it.metadata, [TAG]: { site_id: site.site_id, sheet: m.sheet, origin: o } };
  }
  return { label, items };
}

// Replace the previous Inside 695 map of the open scene by this sheet. Returns a summary; throws (loudly) on any problem.
export async function loadSheet(siteId, sheetNo) {
  await new Promise((resolve) => OBR.onReady(resolve));
  if ((await OBR.player.getRole()) !== "GM") throw new Error("only the GM can load a map (this player is not the GM)");
  if (!(await OBR.scene.isReady())) throw new Error("no scene is open in this room: open or create a scene first");
  const list = await gmList();
  const site = list.idx.sites.find((s) => s.site_id === siteId);
  if (!site) throw new Error(`site ${siteId} is not in the GM map index`);
  const m = site.sheets.find((x) => x.sheet === sheetNo);
  if (!m) throw new Error(`site ${siteId} has no sheet ${sheetNo} (has ${site.sheets.map((x) => x.sheet).join(", ")})`);
  if (!m.player_file) throw new Error(`${siteId} sheet ${sheetNo} has no player-view image in the index`);
  const dpi = await OBR.scene.grid.getDpi();
  if (dpi !== SCENE_DPI) throw new Error(`the scene's grid is ${dpi} dpi, the loader assumes ${SCENE_DPI}: refusing to place a mis-scaled map`);

  const { label, items } = sheetItems(list, site, m, await loadTokens(list));
  const before = await OBR.scene.items.getItems();
  const oldIds = before.filter((i) => i.metadata && i.metadata[TAG]).map((i) => i.id);
  await OBR.scene.items.addItems(items);                 // add first: if this throws, the previous map is still there
  if (oldIds.length) await OBR.scene.items.deleteItems(oldIds);
  await OBR.scene.grid.setType("SQUARE");
  await OBR.scene.grid.setScale(`${m.ft_per_square}ft`);
  await OBR.scene.fog.setFilled(true);

  // Party token: only when the scene has no vision token. A token this loader made earlier follows to the new floor's start point.
  const o = originShift(m);
  const at = m.start ? { x: Math.round((m.start.x - o.x) * SCENE_DPI), y: Math.round((m.start.y - o.y) * SCENE_DPI) } : null;   // start point in the shifted scene
  const tokens = before.filter((i) => !oldIds.includes(i.id) && i.layer === "CHARACTER");
  const mine = tokens.filter((i) => i.metadata && i.metadata[PARTY_TAG]);
  let party = "kept the existing vision token(s)";
  if (mine.length && at) {
    // Not updateItems: Dynamic Fog vetoes a position change whose path crosses a wall (found live: the token silently stayed put), so the
    // token is replaced by a fresh one at the start point (a new item has no path).
    const ids = [...mine.map((i) => i.id), ...before.filter((i) => mine.some((t) => t.id === i.attachedTo)).map((i) => i.id)];
    const pt = partyToken(at);
    pt[0].metadata = { ...pt[0].metadata, [PARTY_TAG]: true };
    await OBR.scene.items.addItems(pt);
    await OBR.scene.items.deleteItems(ids);
    party = `put the party token at the start of the floor (${m.start.zone})`;
  } else if (!tokens.some(hasVision)) {
    if (!at) throw new Error(`${siteId} sheet ${sheetNo} has no start point in the index and the scene has no vision token`);
    const pt = partyToken(at);
    pt[0].metadata = { ...pt[0].metadata, [PARTY_TAG]: true };
    await OBR.scene.items.addItems(pt);
    party = `added the party token in zone ${m.start.zone}`;
  }

  const w = (m.width_px / m.px_per_square) * SCENE_DPI, h = (m.height_px / m.px_per_square) * SCENE_DPI;
  const x0 = -o.x * SCENE_DPI, y0 = -o.y * SCENE_DPI;
  await OBR.viewport.animateToBounds({ min: { x: x0, y: y0 }, max: { x: x0 + w, y: y0 + h }, width: w, height: h, center: { x: x0 + w / 2, y: y0 + h / 2 } });
  return { label, items: items.length, replaced: oldIds.length, party };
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
    const r = await loadSheet(d.site_id, d.sheet);
    reply({ type: MSG_OK, site_id: d.site_id, sheet: d.sheet, label: r.label, items: r.items, replaced: r.replaced, party: r.party });
  } catch (e) {
    console.error("inside695 loader FAILED", d, e);
    reply({ type: MSG_ERR, site_id: d.site_id, sheet: d.sheet, reason: e && e.message ? e.message : String(e) });
  } finally {
    busy = null;
  }
}

export function startBackground() {
  window.addEventListener("message", onMessage);
  document.body.dataset.ready = "1";
}
