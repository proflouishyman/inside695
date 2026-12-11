/* Scene variants, JS twin of the pure core of tools/scene.py (GM site only; keep the two identical).
   Parity: node tools/test_scene.mjs replays tools/scene_vectors.json (made by `python3 tools/scene.py vectors --write`).
   Block = inside695.gm.scene/1 {initial, changes [[day, var, value]], backup, site_variants, lights, campaign, ...}; variants as in docs/tools/decay.md.
   API (all pure; every bad input throws):
     validateVariants(list, where) -> list;  matches(when, env) -> bool;  resolve(base, siteVariants, zoneVariants, env) -> {text, picks}
     stateOnDay(initial, changes, day) -> {var: value};  backupActive(initialPower, changes, backup, day) -> bool
     zoneState(block, zoneId, day) -> {var: value} (backup applied);  zoneEnv(block, zoneId, day, phase, lights) -> env
   The GM pages call Scene.resolveZone(rooms, zone, sel) with sel = {day, phase, lights: "recorded"|"on"|"off"}. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); else root.Scene = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VARIABLES = {
    power: ["on", "intermittent", "off"], street_lamps: ["lit", "partial", "dark"], water_pressure: ["normal", "low", "none"],
    water_potable: ["true", "false"], gas: ["on", "unknown", "off"], steam: ["n/a", "on", "off"], cell_score: ["5", "4", "3", "2", "1", "0"],
    broadband: ["5", "4", "3", "2", "1", "0"], road_condition: ["open", "degraded", "obstructed"], structure: ["intact", "marked", "demolished"]
  };
  var TIMES = ["day", "dusk", "night", "dawn"], LIGHTS = ["on", "off"];
  var WHEN_KEYS = Object.keys(VARIABLES).concat(["time", "lights"]);
  function need(c, m) { if (!c) throw new Error("Scene: " + m); }
  function str(v) { return typeof v === "string" && v.trim() !== ""; }
  function allowed(k) { return k === "time" ? TIMES : k === "lights" ? LIGHTS : VARIABLES[k]; }
  function words(s) { return s.split(/\s+/).filter(function (x) { return x.length; }).length; }
  function validateVariants(variants, where) {
    need(Array.isArray(variants), where + ": list required");
    var seen = {};
    variants.forEach(function (v, i) {
      var w = where + "[" + i + "]", keys = v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : null;
      need(keys && ["id", "when", "text"].every(function (k) { return keys.indexOf(k) >= 0; }) &&
           keys.every(function (k) { return ["id", "when", "text", "replace"].indexOf(k) >= 0; }), w + ": keys must be id, when, text and optionally replace");
      need(str(v.id) && !seen[v.id], w + ".id: unique non-empty string required");
      seen[v.id] = true;
      need(v.replace === undefined || typeof v.replace === "boolean", w + ".replace: true or false");
      need(v.when && typeof v.when === "object" && !Array.isArray(v.when) && Object.keys(v.when).length, w + ".when: non-empty object required");
      Object.keys(v.when).forEach(function (k) {
        need(WHEN_KEYS.indexOf(k) >= 0, w + ".when: unknown key " + k);
        var val = v.when[k], vals = Array.isArray(val) ? val : [val];
        need(vals.length && vals.every(function (x) { return typeof x === "string"; }) && vals.filter(function (x, j) { return vals.indexOf(x) === j; }).length === vals.length,
             w + ".when." + k + ": a string or a list of distinct strings required");
        vals.forEach(function (x) { need(allowed(k).indexOf(x) >= 0, w + ".when." + k + ": value " + x + " not allowed"); });
      });
      need(str(v.text), w + ".text: non-empty string required");
      var lo = 1, hi = v.replace ? 140 : 60, n = words(v.text);
      need(n >= lo && n <= hi, w + ".text has " + n + " words");
    });
    return variants;
  }
  function matches(when, env) {
    return Object.keys(when).every(function (k) {
      var val = when[k];
      return Object.prototype.hasOwnProperty.call(env, k) && (Array.isArray(val) ? val : [val]).indexOf(env[k]) >= 0;
    });
  }
  function resolve(base, siteVariants, zoneVariants, env) {
    var text = base, picks = [], i, v;
    for (i = 0; i < siteVariants.length; i++) {
      v = siteVariants[i];
      if (matches(v.when, env)) {
        if (v.replace) return { text: v.text, picks: [{ id: v.id, scope: "site", replace: true }] };
        text += " " + v.text; picks.push({ id: v.id, scope: "site", replace: false });
      }
    }
    for (i = 0; i < zoneVariants.length; i++) {
      v = zoneVariants[i];
      if (matches(v.when, env)) { text = v.replace ? v.text : text + " " + v.text; picks.push({ id: v.id, scope: "zone", replace: !!v.replace }); }
    }
    return { text: text, picks: picks };
  }
  function stateOnDay(initial, changes, day) {
    var st = {}, i;
    Object.keys(initial).forEach(function (k) { st[k] = initial[k]; });
    for (i = 0; i < changes.length; i++) { if (changes[i][0] > day) break; st[changes[i][1]] = changes[i][2]; }
    return st;
  }
  function backupActive(initialPower, changes, backup, day) {
    if (!backup) return false;
    var power = initialPower, since = 1, used = 0, i;
    for (i = 0; i < changes.length; i++) {
      if (changes[i][0] > day) break;
      if (changes[i][1] !== "power") continue;
      if (power !== "on") used += changes[i][0] - since;
      power = changes[i][2]; since = changes[i][0];
    }
    if (power === "on") return false;
    return used + (day - since + 1) <= backup.fuel_days;
  }
  function zoneState(block, zoneId, day) {
    var st = stateOnDay(block.initial, block.changes, day), b = block.backup;
    if (b && b.priority_zones.indexOf(zoneId) >= 0 && backupActive(block.initial.power, block.changes, b, day)) st.power = "on";
    return st;
  }
  function zoneEnv(block, zoneId, day, phase, lights) {
    need(TIMES.indexOf(phase) >= 0 && LIGHTS.indexOf(lights) >= 0, "bad phase/lights " + phase + "/" + lights);
    var env = block ? zoneState(block, zoneId, day) : {};
    env.time = phase; env.lights = lights;
    return env;
  }
  // Page helper: the resolved text of one rooms-export zone for a selection {day, phase, lights: "recorded"|"on"|"off"}.
  // Without a rooms.scene block (site with no decay cell) only time/lights variants can match; decay-keyed variants never do.
  function resolveZone(rooms, zone, sel) {
    var block = rooms.scene || null, sv = rooms.site_variants || [], lt = sel.lights;
    need(Number.isInteger(sel.day) && sel.day >= 1 && (!block || sel.day <= block.run.day_max), "day " + sel.day + " is outside the decay run (1.." + (block ? block.run.day_max : "?") + ")");
    need(TIMES.indexOf(sel.phase) >= 0 && (lt === "recorded" || LIGHTS.indexOf(lt) >= 0), "bad scene selection");
    if (lt === "recorded") { need(block && block.lights[zone.id], "no recorded lights state for zone " + zone.id); lt = block.lights[zone.id].state; }
    var env = zoneEnv(block, zone.id, sel.day, sel.phase, lt), r = resolve(zone.read_aloud, sv, zone.variants || [], env);
    r.env = env;
    return r;
  }
  // GM page picker: day / time / lights controls above the read-aloud. Returns null when the site has no variants (nothing to pick).
  // picker.text(zone) -> resolved read-aloud; picker.note(zone) -> element naming the state and which variants were picked.
  // A day outside 1..run horizon, or a non-integer, shows a visible FAILED line and keeps the last good selection (no silent clamp).
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function picker(rooms, onChange) {
    var hasVariants = (rooms.site_variants || []).length > 0 || rooms.zones.some(function (z) { return z.variants && z.variants.length; });
    if (!hasVariants) return null;
    var block = rooms.scene || null, dayMax = block ? block.run.day_max : 457;
    var sel = { day: block ? block.campaign.day : 14, phase: block ? block.campaign.phase : "day", lights: block ? "recorded" : "on" };
    var bar = el("div", "scene-bar"), err = el("span", "scene-err"), dayI = el("input"), phaseS = el("select"), lightS = el("select");
    dayI.type = "number"; dayI.min = "1"; dayI.max = String(dayMax); dayI.value = String(sel.day);
    TIMES.forEach(function (t) { var o = el("option", "", t); o.value = t; phaseS.appendChild(o); });
    phaseS.value = sel.phase;
    (block ? ["recorded", "on", "off"] : ["on", "off"]).forEach(function (t) { var o = el("option", "", t === "recorded" ? "as recorded (per zone)" : t); o.value = t; lightS.appendChild(o); });
    lightS.value = sel.lights;
    function lab(text, input) { var l = el("label", "", text + " "); l.appendChild(input); return l; }
    bar.appendChild(el("strong", "", "Scene state "));
    bar.appendChild(lab("Day", dayI)); bar.appendChild(lab("Time", phaseS)); bar.appendChild(lab("Lights", lightS));
    bar.appendChild(el("span", "scene-hint", block ? " (defaults: campaign day " + block.campaign.day + ", " + block.campaign.phase + "; the site's decay cell " + block.cell + ")" : " (no decay cell for this site: only time and lights variants apply)"));
    bar.appendChild(err);
    function read() {
      var d = Number(dayI.value);
      if (!Number.isInteger(d) || d < 1 || d > dayMax) { err.textContent = " FAILED: day must be a whole number 1.." + dayMax; return; }
      err.textContent = ""; sel.day = d; sel.phase = phaseS.value; sel.lights = lightS.value; onChange();
    }
    [dayI, phaseS, lightS].forEach(function (n) { n.addEventListener("change", read); });
    return {
      el: bar, sel: sel,
      text: function (zone) { return resolveZone(rooms, zone, sel).text; },
      note: function (zone) {
        var r = resolveZone(rooms, zone, sel), e = r.env;
        var st = ["power", "street_lamps", "structure"].filter(function (k) { return e[k] !== undefined; }).map(function (k) { return k + " " + e[k]; }).concat(["time " + e.time, "lights " + e.lights]).join(", ");
        return el("p", "scene-note", "Day " + sel.day + ": " + st + ". " + (r.picks.length ? "Variants used: " + r.picks.map(function (p) { return p.id + " (" + p.scope + (p.replace ? ", replaces" : "") + ")"; }).join(", ") : "Base text only (Day-14 state)."));
      }
    };
  }
  return { picker: picker, VARIABLES: VARIABLES, TIMES: TIMES, LIGHTS: LIGHTS, WHEN_KEYS: WHEN_KEYS, validateVariants: validateVariants, matches: matches, resolve: resolve,
           stateOnDay: stateOnDay, backupActive: backupActive, zoneState: zoneState, zoneEnv: zoneEnv, resolveZone: resolveZone };
});
