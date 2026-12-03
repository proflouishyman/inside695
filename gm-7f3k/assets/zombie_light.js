/* Zombie light model, JS twin of tools/zombie_light.py (GM site only; keep the two identical).
   Parity: node tools/test_zombie_light.mjs replays tools/zombie_light_vectors.json (made by `python3 tools/zombie_light.py vectors --write`).
   API (all pure; cfg = rules_config.zombie_light with every table present, see ZombieLight.DEFAULTS):
     sunPhase(times, when) -> "day"|"dusk"|"night"|"dawn"      times: {civil_dawn, sunrise, sunset, civil_dusk}; when: "HH:MM" or ISO
     classifyZone(id, name, feature, override) -> {indoor, native}
     effectiveLight(zone, phase) -> "lit"|"dim"|"dark"
     riseChance(kind, light, phase, cfg), streetWeight(kind, phase, cfg), activity(kind, light, phase, home, cfg)
   Every bad input throws (loud failure). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); else root.ZombieLight = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var PHASES = ["day", "dusk", "night", "dawn"], TIERS = ["lit", "dim", "dark"];
  var KINDS = ["sprinter", "walker", "shambler", "dormant", "horde", "armored", "caller", "drowned"], RUNNERS = ["sprinter"];
  var DEFAULTS = {
    dormant_rise_per_turn: { day: 0.0, dusk: 0.05, night: 0.10, dawn: 0.03 },
    light_multiplier: { lit: 0.0, dim: 0.5, dark: 1.0 },
    runner_street_weight: { day: 1.0, dusk: 1.0, night: 1.0, dawn: 1.0 },
    other_street_weight: { day: 0.0, dusk: 1.0, night: 1.0, dawn: 0.25 }
  };
  var OUTDOOR = /\b(alley|yard|stoop|steps|patio|roofs?|rooftop|street|sidewalk|plaza|lot|courtyard|garden|gardens|pad|drive|gate|quad|park|campus|pier|wharf|forecourt|lawn|porch)\b/i;
  var DARKWIN = /windowless|boarded|shuttered|blacked|painted-over|painted over|no windows|plywood/i;
  var WINDOW = /\bwindows?\b|skylight|atrium|glass-walled|glass wall/i;
  function need(c, m) { if (!c) throw new Error("ZombieLight: " + m); }
  function minutes(s, where) {
    var m = typeof s === "string" ? /^(?:\d{4}-\d\d-\d\dT)?(\d\d):(\d\d)$/.exec(s) : null;
    need(m, where + ": expected HH:MM or YYYY-MM-DDTHH:MM, got " + JSON.stringify(s));
    need(+m[1] < 24 && +m[2] < 60, where + ": not a clock time: " + s);
    return +m[1] * 60 + +m[2];
  }
  function sunPhase(times, when) {
    var t = minutes(when, "when"), cd = minutes(times.civil_dawn, "civil_dawn"), sr = minutes(times.sunrise, "sunrise"),
        ss = minutes(times.sunset, "sunset"), cu = minutes(times.civil_dusk, "civil_dusk");
    need(cd <= sr && sr < ss && ss <= cu, "sun times out of order");
    if (t < cd || t >= cu) return "night";
    if (t < sr) return "dawn";
    if (t < ss) return "day";
    return "dusk";
  }
  function classifyZone(id, name, feature, override) {
    if (override) {
      need(typeof override.indoor === "boolean" && TIERS.indexOf(override.light) >= 0, "zone " + id + ": bad override");
      return { indoor: override.indoor, native: override.light };
    }
    if (OUTDOOR.test(name || "")) return { indoor: false, native: "lit" };
    var f = feature || "";
    if (WINDOW.test(f) && !DARKWIN.test(f)) return { indoor: true, native: "dim" };
    return { indoor: true, native: "dark" };
  }
  function effectiveLight(zone, phase) {
    need(PHASES.indexOf(phase) >= 0, "bad phase " + phase);
    if (!zone.indoor) return { day: "lit", dawn: "dim", dusk: "dim", night: "dark" }[phase];
    if (zone.native === "dim") return phase === "day" ? "dim" : "dark";
    return zone.native;
  }
  function chk(kind, light, phase) {
    need(KINDS.indexOf(kind) >= 0 && TIERS.indexOf(light) >= 0 && PHASES.indexOf(phase) >= 0, "bad input " + [kind, light, phase]);
  }
  function round6(x) { return Math.round(x * 1e6) / 1e6; }
  function riseChance(kind, light, phase, cfg) {
    chk(kind, light, phase);
    if (RUNNERS.indexOf(kind) >= 0) return 0;
    return round6(cfg.dormant_rise_per_turn[phase] * cfg.light_multiplier[light]);
  }
  function streetWeight(kind, phase, cfg) {
    need(KINDS.indexOf(kind) >= 0 && PHASES.indexOf(phase) >= 0, "bad input " + [kind, phase]);
    return cfg[RUNNERS.indexOf(kind) >= 0 ? "runner_street_weight" : "other_street_weight"][phase];
  }
  function activity(kind, light, phase, home, cfg) {
    chk(kind, light, phase);
    need(home === "dormant" || home === "active", "bad home_state " + home);
    var sw = streetWeight(kind, phase, cfg), state, note;
    if (RUNNERS.indexOf(kind) >= 0) {
      note = (phase === "day" && light !== "dark") ? "keeps to shade and dark interiors near the street, but still moves" : "roams";
      return { state: "active", rise_per_turn: 0, street_weight: sw, violation: false, morale_check: false, note: note };
    }
    var viol = phase === "day" && light === "lit";
    if (home === "dormant") { state = "dormant"; note = phase !== "day" ? "at rest; may rise on its own at night" : "at rest by day"; }
    else if (phase === "day" || phase === "dawn") { state = "sheltering"; note = "holed up in the dark"; }
    else { state = "active"; note = "out and moving in the dark"; }
    if (viol) { state = "sheltering"; note = "CANON BREACH: in a lit zone by day; should be in a dark interior"; }
    return { state: state, rise_per_turn: home === "dormant" ? riseChance(kind, light, phase, cfg) : 0, street_weight: sw,
             violation: viol, morale_check: true, note: note };
  }
  return { PHASES: PHASES, TIERS: TIERS, KINDS: KINDS, DEFAULTS: DEFAULTS, sunPhase: sunPhase, classifyZone: classifyZone,
           effectiveLight: effectiveLight, riseChance: riseChance, streetWeight: streetWeight, activity: activity };
});
