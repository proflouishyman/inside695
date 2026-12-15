// Live PC state from Firebase Realtime Database (read-only; the GM's tools are the only writer).
// Contract: docs/tools/live_feed.md (schema inside695.live.pc/1). Loaded on demand by characters.js via import("./live.js?v=3ac38ee2e863").
// Loud failure: a snapshot that fails validation is reported through onProblem (red banner), never rendered.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getDatabase, ref, onValue } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

// Web config: public by design (access is governed by the database rules: /live is read-only for everyone).
const CONFIG = {
  apiKey: "AIzaSyBNSfd00h6NF5AByUxWOSID2NTMAHxNfeA",
  authDomain: "inside695-live.firebaseapp.com",
  databaseURL: "https://inside695-live-default-rtdb.firebaseio.com",
  projectId: "inside695-live",
  appId: "1:731164554142:web:5e28aa56fccf19d7c95c8f"
};
const SCHEMA = "inside695.live.pc/1";

const isInt = (v) => typeof v === "number" && Math.floor(v) === v;
function need(c, m) { if (!c) throw new Error(m); }

// Returns the snapshot with empty arrays restored (Firebase drops empty arrays), or throws Error naming the problem.
export function validate(id, raw) {
  need(raw && typeof raw === "object", "no snapshot published");
  const s = Object.assign({}, raw);
  ["conditions", "readied", "stowed"].forEach((k) => {
    if (s[k] === undefined) s[k] = [];
    else if (!Array.isArray(s[k]) && s[k] && typeof s[k] === "object") s[k] = Object.keys(s[k]).sort((a, b) => a - b).map((i) => s[k][i]);
  });
  need(s.schema === SCHEMA && s.schema_version === 1, "wrong schema " + s.schema);
  need(s.id === id, "snapshot id " + s.id + " does not match " + id);
  need(typeof s.name === "string" && isInt(s.revision) && s.revision > 0, "bad name/revision");
  need(typeof s.published_at === "string" && !isNaN(new Date(s.published_at)), "bad published_at");
  [["hp", ["current", "max"]], ["system_strain", ["current", "permanent", "max"]], ["stress", ["current", "max"]]].forEach(([k, keys]) => {
    need(s[k] && keys.every((x) => isInt(s[k][x]) && s[k][x] >= 0), "bad " + k);
  });
  need(typeof s.money === "string" && s.money.trim() !== "", "bad money");
  need(s.conditions.every((c) => typeof c === "string"), "bad conditions");
  ["readied", "stowed"].forEach((k) => {
    need(s[k].every((i) => i && typeof i.item === "string" && isInt(i.qty) && i.qty >= 1 && isInt(i.enc) && i.enc >= 0), "bad " + k);
  });
  need(isInt(s.readied_limit) && isInt(s.stowed_limit), "bad encumbrance limits");
  return s;
}

// hooks: {ids, onConnection(bool), onSnapshot(id, validSnapshot), onProblem(id, message)}.
export function start(hooks) {
  const db = getDatabase(initializeApp(CONFIG));
  const lastRev = {};
  onValue(ref(db, ".info/connected"), (snap) => hooks.onConnection(snap.val() === true));
  hooks.ids.forEach((id) => {
    onValue(ref(db, "live/pcs/" + id), (snap) => {
      let s;
      try { s = validate(id, snap.val()); } catch (e) { hooks.onProblem(id, e.message); return; }
      if (lastRev[id] !== undefined && s.revision < lastRev[id]) {
        // The feed is only ever supposed to move forward; a lower revision is shown, never dropped silently (red banner until a revision >= the last one arrives).
        hooks.onProblem(id, "revision went backwards (" + s.revision + " < " + lastRev[id] + ")");
        return;
      }
      lastRev[id] = s.revision;
      hooks.onSnapshot(id, s);
    }, (err) => hooks.onProblem(id, "read failed: " + err.message));
  });
}
