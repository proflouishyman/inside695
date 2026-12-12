/* Zombie light model, JS twin of tools/zombie_light.py (GM site only; keep the two identical).
   Parity: node tools/test_zombie_light.mjs replays tools/zombie_light_vectors.json (made by `python3 tools/zombie_light.py vectors --write`).
   API (all pure; cfg = rules_config.zombie_light with every table present, see ZombieLight.DEFAULTS):
     sunPhase(times, when) -> "day"|"dusk"|"night"|"dawn"      times: {civil_dawn, sunrise, sunset, civil_dusk}; when: "HH:MM" or ISO
     classifyZone(id, name, feature, override) -> {indoor, native, lights}   (lights: default switch state "on"|"off")
     nativeLight(zone, phase) -> "lit"|"dim"|"dark";  outdoorLight(phase, streetLamps) -> "lit"|"lamplit"|"dim"|"dark"
     effectiveLight(zone, phase, cellState, lights) -> "lit"|"lamplit"|"dim"|"dark"   cellState: {power, street_lamps}; lights: "on"|"off"
     streetWeight(kind, phase, cfg, streetLamps) (streetLamps optional: lit|partial|dark, changes non-runner weight at night only)
     lightMoraleOutcome(kind, autoFail, needsFace, onFace) -> "none"|"roll"|"auto_fail" (runners: always none); doorHold(kind) -> {holds,...} (runners hold 1d4 rounds)
     riseChance(kind, light, phase, cfg), streetWeight(kind, phase, cfg), activity(kind, light, phase, home, cfg)
   Every bad input throws (loud failure). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); else root.ZombieLight = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var PHASES = ["day", "dusk", "night", "dawn"], TIERS = ["lit", "lamplit", "dim", "dark"], NATIVE = ["lit", "dim", "dark"], LIGHTS = ["on", "off"],
      POWER = ["on", "intermittent", "off"], LAMPS = ["lit", "partial", "dark"];
  var KINDS = ["sprinter", "walker", "shambler", "dormant", "horde", "armored", "caller", "drowned"], RUNNERS = ["sprinter"];
  var DEFAULTS = {
    dormant_rise_per_turn: { day: 0.0, dusk: 0.05, night: 0.10, dawn: 0.03 },
    light_multiplier: { lit: 0.0, lamplit: 0.2, dim: 0.5, dark: 1.0 },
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
  var LIGHTS_OFF = /\b(storage|storeroom|stockroom|closets?|cellar|basement|boiler|mechanical|hvac|utility|janitor|custodian|bedrooms?|guest rooms?|living rooms?|front rooms?|back rooms?|flats?|restrooms?|bathrooms?|loading dock|receiving dock|receiving|vestry|sacristy|attic|sheds?|pantry|cold storage|records room|stairs?|stairwell|landing|storerooms?|dry stores?|supply|toilets?|locker rooms?|plant rooms?|service docks?)\b/i;
  var STAIR = /\b(stairs?|stairwell|landing)\b/i, EMERGENCY = /emergency light/i;
  var LIGHTS_ON = /\b(wards?|corridors?|halls?|hallway|lobby|desk|offices?|stores?|shop|checkouts?|aisles?|concourse|reception|waiting|nurses?|emergency|ED|ICU|pharmacy|labs?|laboratory|stations?|cafeteria|cafe|restaurant|dining|reading room|stacks|classrooms?|gym|nave|chancel|narthex|squad room|meeting rooms?|apparatus bays|gatehouse|atrium|entrance|bridge|sales floor|warehouse floor|workroom|checkout|snack bar|stalls?|dairy|produce|deli|meat|bar|library|teller|grocery|electronics|apparel|plumbing|flooring|paint|tools|lumber|building materials|home and decor|toys|beauty|showroom|break room|radio room|ballroom|lounge|children's room|multipurpose room|holding cells|signal cabin)\b/i;
  var SITE_LIGHTS_DEFAULT = { "Core / legacy": "on", "Cultural": "on", "Commercial": "on", "Education": "on", "Faith": "off", "Recreation": "off",
                              "Transport": "off", "Industrial": "off", "Residential": "off", "Agriculture": "off" };
  // siteDefault: "on" | "off" | null/undefined (the site category's default for a name that matches no pattern; same rules as zombie_light.py)
  function defaultLightsBasis(name, feature, siteDefault) {
    var n = name || "", sd = siteDefault === undefined ? null : siteDefault;
    need(sd === null || sd === "on" || sd === "off", "site_default must be on, off or null");
    if (LIGHTS_OFF.test(n)) {
      if (STAIR.test(n) && EMERGENCY.test(feature || "")) return ["on", "stair-emergency-light"];
      return ["off", "off-pattern"];
    }
    if (LIGHTS_ON.test(n)) return ["on", "on-pattern"];
    if (sd !== null) return [sd, "site-default-" + sd];
    return ["off", "default-off"];
  }
  function classifyZone(id, name, feature, override, siteDefault) {
    if (override) {
      var okKeys = Object.keys(override).every(function (k) { return k === "indoor" || k === "light" || k === "lights"; });
      need(okKeys && typeof override.indoor === "boolean" && NATIVE.indexOf(override.light) >= 0 &&
           (override.lights === undefined || LIGHTS.indexOf(override.lights) >= 0), "zone " + id + ": bad override");
      var lt = override.lights !== undefined ? override.lights : (override.indoor ? defaultLightsBasis(name, feature, siteDefault)[0] : "off");
      return { indoor: override.indoor, native: override.light, lights: lt };
    }
    if (OUTDOOR.test(name || "")) return { indoor: false, native: "lit", lights: "off" };
    var f = feature || "", lights = defaultLightsBasis(name, f, siteDefault)[0];
    if (WINDOW.test(f) && !DARKWIN.test(f)) return { indoor: true, native: "dim", lights: lights };
    return { indoor: true, native: "dark", lights: lights };
  }
  function nativeLight(zone, phase) {
    need(PHASES.indexOf(phase) >= 0, "bad phase " + phase);
    if (!zone.indoor) return { day: "lit", dawn: "dim", dusk: "dim", night: "dark" }[phase];
    if (zone.native === "dim") return phase === "day" ? "dim" : "dark";
    return zone.native;
  }
  function outdoorLight(phase, lamps) {
    need(PHASES.indexOf(phase) >= 0, "bad phase " + phase);
    need(LAMPS.indexOf(lamps) >= 0, "bad street_lamps " + lamps);
    if (phase === "night") return { lit: "lamplit", partial: "dim", dark: "dark" }[lamps];
    return { day: "lit", dawn: "dim", dusk: "dim" }[phase];
  }
  function effectiveLight(zone, phase, cs, lights) {
    need(PHASES.indexOf(phase) >= 0, "bad phase " + phase);
    need(cs && POWER.indexOf(cs.power) >= 0 && LAMPS.indexOf(cs.street_lamps) >= 0, "bad cell_state " + JSON.stringify(cs));
    need(LIGHTS.indexOf(lights) >= 0, "bad lights " + lights);
    if (!zone.indoor) return outdoorLight(phase, cs.street_lamps);
    if (lights === "on" && cs.power === "on") return "lit";
    if (lights === "on" && cs.power === "intermittent") return "dim";
    return nativeLight(zone, phase);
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
  function streetWeight(kind, phase, cfg, lamps) {
    need(KINDS.indexOf(kind) >= 0 && PHASES.indexOf(phase) >= 0, "bad input " + [kind, phase]);
    need(lamps === undefined || lamps === null || LAMPS.indexOf(lamps) >= 0, "bad street_lamps " + lamps);
    var w = cfg[RUNNERS.indexOf(kind) >= 0 ? "runner_street_weight" : "other_street_weight"][phase];
    if (RUNNERS.indexOf(kind) < 0 && phase === "night" && lamps !== undefined && lamps !== null) w = round6(w * cfg.light_multiplier[outdoorLight("night", lamps)]);
    return w;
  }
  function activity(kind, light, phase, home, cfg) {
    chk(kind, light, phase);
    need(home === "dormant" || home === "active", "bad home_state " + home);
    var sw = streetWeight(kind, phase, cfg), state, note;
    if (RUNNERS.indexOf(kind) >= 0) {
      note = "roams at any hour; light is no problem for it (Round 17 (5))";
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
  function lightMoraleOutcome(kind, autoFail, needsFace, onFace) {
    need(KINDS.indexOf(kind) >= 0, "unknown kind " + kind);
    [autoFail, needsFace, onFace].forEach(function (v) { need(typeof v === "boolean", "light morale flags must be booleans, got " + v); });
    if (RUNNERS.indexOf(kind) >= 0) return "none";
    if (autoFail) return "auto_fail";
    if (needsFace && !onFace) return "none";
    return "roll";
  }
  // Round 19 item 8: only runners are covered by the ruling; every other kind returns {holds: false} meaning "not covered".
  function doorHold(kind) {
    need(KINDS.indexOf(kind) >= 0, "unknown kind " + kind);
    if (RUNNERS.indexOf(kind) >= 0) return { holds: true, rounds_dice: "1d4", noise: "loud", brace: "Exert contest each round" };
    return { holds: false };
  }
  return { lightMoraleOutcome: lightMoraleOutcome, doorHold: doorHold, PHASES: PHASES, TIERS: TIERS, KINDS: KINDS, DEFAULTS: DEFAULTS, sunPhase: sunPhase, classifyZone: classifyZone, SITE_LIGHTS_DEFAULT: SITE_LIGHTS_DEFAULT,
           effectiveLight: effectiveLight, nativeLight: nativeLight, outdoorLight: outdoorLight, defaultLightsBasis: defaultLightsBasis,
           NATIVE: NATIVE, LIGHTS: LIGHTS, POWER: POWER, LAMPS: LAMPS, riseChance: riseChance, streetWeight: streetWeight, activity: activity };
});
