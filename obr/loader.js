// Inside 695 Maps: one-click loader. Runs in the GM extension's BACKGROUND page (the background.html of the GM extension folder, manifest background_url), which is
// always loaded while the room is open. The GM site page (Open in Owlbear button) posts {type:"inside695/load", v:1, site_id, sheet} to it; it
// builds that sheet's map straight into the open scene from URLs (nothing is uploaded) and acks {type:"inside695/loaded"|"inside695/error", ...}.
// Contract and design: docs/tools/owlbear.md ("One-click loader"). Loud failure: every refusal and error goes back as an error ack with the reason.
import OBR, { buildImage } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";
import { TAG, PARTY_TAG, broadcastFocus, startPlayerFollow } from "./focus.js?v=70674c2b3a65";
import { registerRoomInfoTool } from "./roominfo.js?v=70674c2b3a65";
import { loadList, loadTokens, gmItems, partyToken, hasVision, startDoorBarSync, DF_LIGHT_KEY, SCENE_DPI, GM_Z, MARKER_KEY,
  PARTY_MODES, loadPcs, pcTokens, partyIds, getPartyMode, setPartyMode, dragProblem } from "./obr.js?v=70674c2b3a65";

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
  const extra = Object.keys(data).filter((k) => !["type", "v", "site_id", "sheet"].includes(k));
  if (["type", "v", "site_id", "sheet"].some((k) => !(k in data)) || extra.some((k) => k !== "via" && k !== "party")) return `unexpected fields (${Object.keys(data).sort().join(",")}); want type, v, site_id, sheet and optionally via, party`;
  if (data.party !== undefined && !PARTY_MODES.includes(data.party)) return `bad party ${JSON.stringify(data.party)} (${PARTY_MODES.join(" or ")})`;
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

// One tiny retry for Owlbear's write rate limit (its error is a plain object {error:{name:"RateLimitHit"}}, not an Error); any other failure is rethrown as is.
// Both helpers existed only in a note until 2026-12-14: see SOLUTIONS.md "floor load died half-way on RateLimitHit".
export function errText(e) { return e && e.message ? e.message : (e && typeof e === "object" ? JSON.stringify(e) : String(e)); }
const rateLimited = (e) => !!(e && typeof e === "object" && e.error && e.error.name === "RateLimitHit");
export async function retrying(fn, waitMs = 5000) {
  try { return await fn(); } catch (e) {
    if (!rateLimited(e)) throw e;
    await new Promise((r) => setTimeout(r, waitMs));
    return await fn();
  }
}

// The party tokens for a spot {x, y, zone, points}: mode "pcs" = one portrait token per claimed PC on the first points of the spot (all inside its zone, on free
// squares: tools/battlemap.py party_cluster), mode "single" = the one blue "P" token at the spot. Returns {items, text}. Throws, naming the zone, when the spot has
// too few squares: it never borrows squares from outside the zone and never falls back to the single token by itself.
export async function partyItems(mode, spot, where) {
  if (mode === "single") {
    const pt = partyToken({ x: Math.round(spot.x * SCENE_DPI), y: Math.round(spot.y * SCENE_DPI) });
    pt[0].metadata = { ...pt[0].metadata, [PARTY_TAG]: true };
    return { items: pt, text: "the single party token", count: 0 };
  }
  const pcs = await loadPcs();
  const pts = spot.points;
  if (!pts || pts.length < pcs.length) {
    throw new Error(`${where} (zone ${spot.zone}) has ${pts ? pts.length : 0} free square(s) for ${pcs.length} PC tokens; nothing was changed. Load with the single party token instead (panel: Party tokens > Single, or obr_ctl floor N --party single)`);
  }
  return { items: pcTokens(pcs, pts), text: `${pcs.length} PC tokens (${pcs.map((p) => p.short).join(", ")})`, count: pcs.length };
}

// Replace the previous Inside 695 map of the open scene by this sheet. Returns a summary; throws (loudly) on any problem.
// opts.via = a transition id (arrivalFor): the party is placed at that transition's arrival point instead of the sheet's start.
// opts.party = "pcs" | "single": one token per PC (default) or the single "P" token; absent = the scene's stored mode (panel toggle), else "pcs".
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
  const stored = await getPartyMode();
  const mode = opts.party || stored;
  if (!PARTY_MODES.includes(mode)) throw new Error(`unknown party mode ${JSON.stringify(mode)}`);
  const before = await OBR.scene.items.getItems();
  // Everything the previous load placed, PLUS panel Quick-drop markers (metadata inside695/marker with quick:true: not tagged as placed because they
  // belong to no floor) and their attached letters. Without this a revealed quick-drop stayed on the new floor, visible to players, off the map.
  // Only items carrying our own metadata are matched; players' tokens and other extensions' items are never touched.
  const quickIds = before.filter((i) => i.metadata && i.metadata[MARKER_KEY] && i.metadata[MARKER_KEY].quick === true).map((i) => i.id);
  const oldIds = before.filter((i) => (i.metadata && i.metadata[TAG]) || quickIds.includes(i.id) || (i.attachedTo && quickIds.includes(i.attachedTo))).map((i) => i.id);

  // Party. The old party (EITHER kind: the loader's single token, PC tokens, an older untagged "Party token") is replaced by the new set in the chosen mode, so the
  // scene never holds both kinds. Not updateItems: Dynamic Fog vetoes a position change whose path crosses a wall (found live: the token silently stayed put), so
  // new tokens are added (a new item has no path) and the old ones deleted. With no party of ours and a foreign vision token in the scene, nothing is added.
  // Everything that can fail (portraits, too small a zone) is resolved BEFORE the scene is touched.
  const spot = arrival || m.start;   // an arrival point (via) wins over the floor's start
  const rest = before.filter((i) => !oldIds.includes(i.id));
  const oldParty = partyIds(rest);
  const foreign = rest.some((i) => i.layer === "CHARACTER" && hasVision(i) && !oldParty.includes(i.id));
  let newParty = null, party;
  if (oldParty.length || !foreign) {
    if (!spot) throw new Error(`${siteId} sheet ${sheetNo} has no start point in the index`);
    newParty = await partyItems(mode, spot, arrival ? `the arrival point of ${arrival.id}` : `the start of ${siteId} sheet ${sheetNo}`);
    party = `${oldParty.length ? "replaced the party with" : "added"} ${newParty.text} ${arrival ? `at the arrival point of ${arrival.id}` : "at the start of the floor"} (zone ${spot.zone})`;
  } else {
    party = arrival ? `kept the existing vision token(s): none is the loader's party token, so nothing was moved to ${arrival.id}` : "kept the existing vision token(s)";
  }
  // Players can drag the party only if the room's permissions allow it (readable, not settable); a problem is put in the ack, a failed read too (never silent).
  const drag = await dragProblem().catch((e) => `could not read the room permissions (${errText(e)}), so it is unknown whether players can move tokens`);
  if (drag) party += `. WARNING: ${drag}`;

  const partial = (what) => (e) => { throw new Error(`PARTIAL LOAD of ${label} (${what}: ${errText(e)}); run the load again`); };
  // add first: if this throws, the previous map is still there
  await retrying(() => OBR.scene.items.addItems([...items, ...(newParty ? newParty.items : [])])).catch((e) => { throw new Error(`could not add ${label}: ${errText(e)} (nothing was changed)`); });
  const gone = [...oldIds, ...oldParty];
  if (gone.length) await retrying(() => OBR.scene.items.deleteItems(gone)).catch(partial("deleting the previous floor and party"));
  await retrying(() => OBR.scene.grid.setType("SQUARE")).catch(partial("grid type"));
  await retrying(() => OBR.scene.grid.setScale(`${m.ft_per_square}ft`)).catch(partial("grid scale"));
  await retrying(() => OBR.scene.fog.setFilled(true)).catch(partial("fog"));
  // An explicit mode is remembered, so the next load (GM site button, panel) keeps it instead of switching the party back.
  if (opts.party && opts.party !== stored) await retrying(() => setPartyMode(opts.party)).catch(partial("remembering the party mode"));

  const w = (m.width_px / m.px_per_square) * SCENE_DPI, h = (m.height_px / m.px_per_square) * SCENE_DPI;
  await OBR.viewport.animateToBounds({ min: { x: 0, y: 0 }, max: { x: w, y: h }, width: w, height: h, center: { x: w / 2, y: h / 2 } });
  // Bring every player's camera to the party (their background pages move their own cameras, see focus.js). A failed broadcast does not undo the
  // load, but it is reported in the ack, never swallowed.
  let focus;
  try { await broadcastFocus(); focus = "sent"; } catch (e) { console.error("inside695 focus broadcast FAILED", e); focus = `FAILED: ${e && e.message ? e.message : e}`; }
  return { label, items: items.length, replaced: oldIds.length, party, focus, mode, pcs: newParty ? newParty.count : 0, drag: drag || "players can move unlocked tokens" };
}

// Panel "Add party tokens" (mode pcs): the PC tokens at the START of the floor that is loaded, without reloading it (a scene whose party was deleted). Refuses when the
// scene already has party tokens of either kind, or no Inside 695 floor is loaded. Returns the text for the status line.
export async function addPcsAtStart() {
  await new Promise((resolve) => OBR.onReady(resolve));
  if ((await OBR.player.getRole()) !== "GM") throw new Error("only the GM can add the party (this player is not the GM)");
  const items = await OBR.scene.items.getItems();
  if (partyIds(items).length) throw new Error("the scene already has party tokens; load the floor again to replace them");
  const map = items.find((i) => i.layer === "MAP" && i.metadata && i.metadata[TAG]);
  if (!map) throw new Error("no Inside 695 floor is loaded, so there is no start point for the PC tokens; load a floor first");
  const { site_id, sheet } = map.metadata[TAG];
  const m = ((await gmList()).idx.sites.find((s) => s.site_id === site_id) || { sheets: [] }).sheets.find((x) => x.sheet === sheet);
  if (!m || !m.start) throw new Error(`${site_id} sheet ${sheet} has no start point in the GM map index`);
  const np = await partyItems("pcs", m.start, `the start of ${site_id} sheet ${sheet}`);
  await retrying(() => OBR.scene.items.addItems(np.items));
  return `added ${np.text} at the start of ${site_id} sheet ${sheet} (zone ${m.start.zone})`;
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
    const r = await loadSheet(d.site_id, d.sheet, { ...(d.via ? { via: d.via } : {}), ...(d.party ? { party: d.party } : {}) });
    reply({ type: MSG_OK, site_id: d.site_id, sheet: d.sheet, label: r.label, items: r.items, replaced: r.replaced, party: r.party, focus: r.focus, mode: r.mode, pcs: r.pcs, drag: r.drag });
  } catch (e) {
    console.error("inside695 loader FAILED", d, e);
    reply({ type: MSG_ERR, site_id: d.site_id, sheet: d.sheet, reason: errText(e) });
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
  // GM only: the "Room info" tool (hover a room for its name, click for read-aloud, look-closer, GM notes, zombies, locks). Never created for a PLAYER.
  registerRoomInfoTool({ iconUrl: new URL("room.svg", document.baseURI).href, popoverUrl: new URL("room.html", document.baseURI).href })
    .then((made) => { document.body.dataset.roominfo = made ? "on" : "off (not GM)"; })
    .catch((e) => { console.error("inside695 room info tool FAILED to start", e); document.body.dataset.roominfo = `FAILED: ${e && e.message ? e.message : e}`; });
  document.body.dataset.ready = "1";
}
