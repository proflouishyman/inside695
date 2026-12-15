// Inside 695 Maps: bring the players' cameras to the party. Runs in the extension's BACKGROUND page, which Owlbear loads for EVERY participant of the
// room (players included; verified live 2026-12-04, see docs/tools/owlbear.md "Players' view after a load"). A background page may move its own
// participant's camera with OBR.viewport (the SDK has no role restriction on it), so each PLAYER's background page moves that player's camera:
//   1. passively: when the loaded map or the party token changes (a floor load), and once when the player joins an already loaded scene;
//   2. on request: the GM broadcasts FOCUS_CHANNEL (panel button "Bring players to party", and automatically at the end of every load).
// Contract of the broadcast: {type:"inside695/focus", v:1, center:{x,y}, squares:number}  (scene units; the camera fits a square of `squares` grid squares).
import OBR from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";

export const FOCUS_CHANNEL = "inside695/focus";
export const TAG = "inside695/placed";          // item metadata on everything a load placed: {site_id, sheet}
export const PARTY_TAG = "inside695/party";     // item metadata on every party token the loader created
export const FOCUS_SQUARES = 14;                // how much of the map a player sees around the party (about 70 ft)
const UNITS = 150;                              // scene units per grid square (the loader refuses any other scene dpi)
const LIGHT_KEY = "rodeo.owlbear.dynamic-fog/light";   // same string as DF_LIGHT_KEY in obr.js (not imported: obr.js imports this module lazily)

// The party's focus point from the scene items: the centroid (mean position) of the loader's party tokens (one per PC, or the single party token), else of
// every visible token with Dynamic Fog vision. null when neither exists. The centroid of a cluster inside one room is a point in that room.
export function partyCentre(items) {
  const vis = items.filter((i) => i.layer === "CHARACTER" && i.type !== "TEXT" && i.visible !== false && i.position);
  const mine = vis.filter((i) => i.metadata && i.metadata[PARTY_TAG]);
  const set = mine.length ? mine : vis.filter((i) => i.metadata && i.metadata[LIGHT_KEY]);
  if (!set.length) return null;
  return { x: Math.round(set.reduce((a, i) => a + i.position.x, 0) / set.length), y: Math.round(set.reduce((a, i) => a + i.position.y, 0) / set.length) };
}

// Identity of "what the players should be looking at": the loaded map item plus the party tokens' ids. It changes on a floor load (new items), not when
// anything is dragged, revealed or opened. null when no Inside 695 map is in the scene.
export function focusSignature(items) {
  const map = items.find((i) => i.layer === "MAP" && i.metadata && i.metadata[TAG]);
  if (!map) return null;
  const ps = items.filter((i) => i.layer === "CHARACTER" && i.type !== "TEXT" && i.metadata && i.metadata[PARTY_TAG]).map((i) => i.id).sort();
  return `${map.id}|${ps.join(",")}`;
}

// Camera bounds (the SDK BoundingBox) of a square of `squares` squares around `c`.
export function boundsAround(c, squares) {
  const h = (squares * UNITS) / 2;
  return { min: { x: c.x - h, y: c.y - h }, max: { x: c.x + h, y: c.y + h }, width: 2 * h, height: 2 * h, center: { x: c.x, y: c.y } };
}

// Shape check of a focus broadcast; returns the problem text or null.
export function focusProblem(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return "message is not an object";
  const keys = Object.keys(d).sort().join(",");
  if (keys !== "center,squares,type,v") return `unexpected fields (${keys}); want type, v, center, squares`;
  if (d.type !== FOCUS_CHANNEL || d.v !== 1) return `bad type/version ${JSON.stringify([d.type, d.v])}`;
  const num = (n) => typeof n === "number" && Number.isFinite(n);
  if (!d.center || typeof d.center !== "object" || !num(d.center.x) || !num(d.center.y)) return `bad center ${JSON.stringify(d.center)}`;
  if (!num(d.squares) || d.squares < 2 || d.squares > 200) return `bad squares ${JSON.stringify(d.squares)} (2 to 200)`;
  return null;
}

// Move THIS participant's camera. Throws on any SDK failure (the caller reports it).
export async function applyFocus(center, squares = FOCUS_SQUARES) {
  await OBR.viewport.animateToBounds(boundsAround(center, squares));
}

// GM side: tell every other participant's background page to look at the party. Throws (loudly) when there is no scene or no party token.
export async function broadcastFocus(squares = FOCUS_SQUARES) {
  if (!(await OBR.scene.isReady())) throw new Error("no scene is open");
  const c = partyCentre(await OBR.scene.items.getItems());
  if (!c) throw new Error("the scene has no visible party token or token with vision to bring the players to");
  await OBR.broadcast.sendMessage(FOCUS_CHANNEL, { type: FOCUS_CHANNEL, v: 1, center: c, squares }, { destination: "REMOTE" });
  return c;
}

// Player side (no-op for the GM). Both triggers move only this participant's own camera. Failures are logged loudly to the console (a player has
// no panel to show them in) and never silently turned into a different behaviour.
export async function startPlayerFollow(settleMs = 600) {
  await new Promise((resolve) => OBR.onReady(resolve));
  if ((await OBR.player.getRole()) === "GM") return false;
  const log = (what, e) => console.error(`inside695 focus FAILED (${what})`, e);
  OBR.broadcast.onMessage(FOCUS_CHANNEL, (ev) => {
    const bad = focusProblem(ev.data);
    if (bad) { log("rejected broadcast", bad); return; }
    applyFocus(ev.data.center, ev.data.squares).catch((e) => log("broadcast", e));
  });
  let acted = null, timer = null;
  // A load adds the new map, then swaps the party token in a second step: wait until the items stop changing, then look once at the final state.
  const consider = (items) => {
    const sig = focusSignature(items);
    if (!sig || sig === acted) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const c = partyCentre(items);
      if (!c) { log("passive", new Error("a map is loaded but the scene has no party token or token with vision")); return; }
      acted = sig;
      applyFocus(c).catch((e) => log("passive", e));
    }, settleMs);
  };
  const look = async () => { if (await OBR.scene.isReady()) consider(await OBR.scene.items.getItems()); };
  OBR.scene.items.onChange(consider);
  OBR.scene.onReadyChange(() => { look().catch((e) => log("ready", e)); });
  await look();
  return true;
}
