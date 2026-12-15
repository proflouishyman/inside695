// Street/building encounter roller: JavaScript twin of tools/roll_encounter.py (same inputs and seed -> same result, byte for byte;
// tools/test_encounter_roll.mjs checks it against tools/encounter_vectors.json). Pure functions over the data of data/encounter.json
// (schema inside695.gm.encounter/1: tables, regions, days, zombie_light, profiles); no DOM, no Math.random, no LLM.
// Sun phase, runner/other street weights and the dormant rise chance come from zombie_light.js (the one light model). Integer-only draws
// (mulberry32 streams from house_roll.js). Every bad input throws (loud failure).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./house_roll.js"), require("./zombie_light.js"));
  else root.EncounterRoll = factory(root.HouseRoll, root.ZombieLight);
})(typeof self !== "undefined" ? self : this, function (HouseRoll, ZL) {
  "use strict";
  var M32 = 4294967295, SETTINGS = ["road", "indoor"], MODES = ["foot", "bike", "car"], NOISES = ["quiet", "normal", "loud"], LIGHTS = ["dark", "dim", "lit"];
  var FT_PER_KM = 3281;
  function need(c, m) { if (!c) throw new Error("EncounterRoll: " + m); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }
  function pct(x, p) { return Math.floor(x * p / 100); }
  function hhmm(minutes) {
    var m = ((minutes % 1440) + 1440) % 1440, h = Math.floor(m / 60), mm = m % 60;
    return (h < 10 ? "0" : "") + h + ":" + (mm < 10 ? "0" : "") + mm;
  }
  function tierOf(T, km2) {
    need(typeof km2 === "number" && km2 >= 0, "pop_density_km2 must be a number >= 0, got " + km2);
    for (var i = 0; i < T.density_tiers.length; i++) {
      var t = T.density_tiers[i];
      if (t.max_km2 === null || km2 <= t.max_km2) return t;
    }
    throw new Error("EncounterRoll: no open-ended density tier");
  }
  function normParams(data, params) {
    var T = data.tables, req = ["seed", "region_id", "setting", "day", "time", "mode", "party", "noise", "segment_m", "power"], opt = ["site_id", "light", "street_lamps"];
    need(params && typeof params === "object", "params: object required");
    Object.keys(params).forEach(function (k) { need(req.indexOf(k) >= 0 || opt.indexOf(k) >= 0, "params: unexpected key " + k); });
    req.forEach(function (k) { need(k in params, "params: missing " + k); });
    var p = { seed: params.seed, region_id: params.region_id, site_id: params.site_id === undefined ? null : params.site_id, setting: params.setting,
              day: params.day, time: params.time, mode: params.mode, party: params.party, noise: params.noise, segment_m: params.segment_m, power: params.power,
              light: params.light === undefined ? "dark" : params.light, street_lamps: params.street_lamps === undefined ? null : params.street_lamps };
    need(isInt(p.seed) && p.seed >= 0 && p.seed <= M32, "seed must be an integer 0.." + M32);
    need(Object.prototype.hasOwnProperty.call(data.regions, p.region_id), "unknown region " + p.region_id);
    need(p.site_id === null || typeof p.site_id === "string", "site_id: string or null");
    need(SETTINGS.indexOf(p.setting) >= 0, "setting must be one of " + SETTINGS);
    need(MODES.indexOf(p.mode) >= 0, "mode must be one of " + MODES);
    need(p.setting === "road" || p.mode === "foot", "indoors you are on foot: mode must be foot when setting is indoor");
    need(NOISES.indexOf(p.noise) >= 0, "noise must be one of " + NOISES);
    need(LIGHTS.indexOf(p.light) >= 0, "light must be one of " + LIGHTS);
    // no default: required on the road (it sets the night walker weight), unused indoors (null)
    need(ZL.LAMPS.indexOf(p.street_lamps) >= 0 || (p.street_lamps === null && p.setting === "indoor"), "street_lamps must be one of " + ZL.LAMPS + " and is required when setting is road, got " + JSON.stringify(p.street_lamps));
    need(ZL.POWER.indexOf(p.power) >= 0, "power must be one of " + ZL.POWER + " (the decay power of the place's cell on that day), got " + JSON.stringify(p.power));
    need(isInt(p.party) && p.party >= 1 && p.party <= T.party.max, "party must be an integer 1.." + T.party.max);
    need(isInt(p.day) && Object.prototype.hasOwnProperty.call(data.days, String(p.day)), "no weather/sun data for day " + p.day);
    need(typeof p.time === "string" && /^\d\d:\d\d$/.test(p.time) && +p.time.slice(0, 2) < 24 && +p.time.slice(3) < 60, "time must be HH:MM, got " + JSON.stringify(p.time));
    var top = T.max_checks * T.check_m[p.setting];
    need(isInt(p.segment_m) && p.segment_m >= 1 && p.segment_m <= top, "segment_m must be an integer 1.." + top + " for " + p.setting);
    return p;
  }
  function allowed(e, c) {
    return (!e.phases || e.phases.indexOf(c.phase) >= 0) && (!e.settings || e.settings.indexOf(c.setting) >= 0) && (!e.modes || e.modes.indexOf(c.mode) >= 0) &&
      (e.min_day === undefined || c.day >= e.min_day) && (e.max_day === undefined || c.day <= e.max_day) && (e.wet === undefined || e.wet === c.wet) &&
      (e.density_min === undefined || c.tier_i >= c.tier_ids.indexOf(e.density_min)) && (e.powers === undefined || e.powers.indexOf(c.power) >= 0);
  }
  function moment(p, i, T, day) {
    var t = +p.time.slice(0, 2) * 60 + +p.time.slice(3) + Math.floor((2 * i + 1) * T.check_m[p.setting] * T.mode[p.mode].min_per_km / 2000);
    var tm = t % 1440, phase = ZL.sunPhase(day, hhmm(tm)), mil = day.p[Math.floor(tm / 60)], w = T.weather;
    return [tm, phase, mil >= w.heavy_mil ? "heavy" : mil >= w.wet_mil ? "wet" : "dry"];
  }
  function chancePermille(T, p, tier, phase, wx) {
    var c = T.base_permille[p.setting];
    var size = Math.min(T.party.chance_cap_pct, 100 + T.party.chance_step_pct * (p.party - 1));
    [tier.chance_pct, T.phase_pct[phase], T.mode[p.mode].chance_pct, T.noise[p.noise].chance_pct, size, T.weather.chance_pct[wx]].forEach(function (pc) { c = pct(c, pc); });
    return Math.max(1, Math.min(900, c));
  }
  function catWeight(c, phase, setting, tierId, srcPct) {
    var w = c.w * 10000;
    [c.by_phase[phase], c.by_setting[setting], c.by_density[tierId], srcPct[c.source]].forEach(function (pc) { w = pct(w, pc); });
    return w;
  }
  function fill(text, vals) {
    if (vals.n === "1") text = text.split("{n} days").join("{n} day").split("{n} person-days").join("{n} person-day");
    Object.keys(vals).forEach(function (k) { text = text.split("{" + k + "}").join(vals[k]); });
    return text;
  }
  function roll(data, params) {
    var T = data.tables, cfg = data.zombie_light, p = normParams(data, params), seed = p.seed;
    function S(tag) { return HouseRoll.stream(seed, tag); }
    var reg = data.regions[p.region_id], tier = tierOf(T, reg.pop_density_km2);
    var tierIds = T.density_tiers.map(function (t) { return t.id; });
    var day = data.days[String(p.day)], cm = T.check_m[p.setting];
    var checks = Math.floor((p.segment_m + cm - 1) / cm), moments = [], chances = [], i;
    for (i = 0; i < checks; i++) { moments.push(moment(p, i, T, day)); chances.push(chancePermille(T, p, tier, moments[i][1], moments[i][2])); }
    var pn = 1.0;
    chances.forEach(function (c) { pn *= (1000 - c) / 1000; });
    var hit = null, r = S("checks");
    for (i = 0; i < chances.length; i++) { if (r.below(1000) < chances[i]) { hit = i; break; } }
    var out = { schema: "inside695.encounter_roll/1", tables_sha: data.tables_sha, params: p,
      place: { region_id: p.region_id, name: reg.name, pop_density_km2: reg.pop_density_km2, tier: tier.id, tier_label: tier.label },
      sun: { civil_dawn: day.civil_dawn, sunrise: day.sunrise, sunset: day.sunset, civil_dusk: day.civil_dusk },
      start: { phase: moments[0][1], weather: moments[0][2] },
      duration_min: Math.floor(p.segment_m * T.mode[p.mode].min_per_km / 1000), checks: checks, chance_permille: chances[0],
      p_any_permille: Math.floor((1 - pn) * 1000 + 0.5), happened: hit !== null, at_m: null, time: null, phase: null, weather: null,
      encounter: null, distance_m: null, distance_ft: null, awareness: null, hook: null };
    if (hit === null) {
      var last = moments[moments.length - 1][1];
      out.hook = S("quiet").wpick(T.quiet.filter(function (q) { return !q.phases || q.phases.indexOf(last) >= 0; })).hook;
      return out;
    }
    var tm = moments[hit][0], phase = moments[hit][1], wx = moments[hit][2];
    out.at_m = Math.min(p.segment_m, hit * cm + S("at").below(cm) + 1);
    out.time = hhmm(tm); out.phase = phase; out.weather = wx;
    var ctx = { phase: phase, setting: p.setting, mode: p.mode, day: p.day, wet: wx !== "dry", tier_i: tierIds.indexOf(tier.id), tier_ids: tierIds, power: p.power };
    var srcPct = { table: 100,
      runner_street: Math.floor(ZL.streetWeight("sprinter", phase, cfg) * 100 + 0.5),
      other_street: Math.floor(ZL.streetWeight("walker", phase, cfg, p.setting === "road" ? p.street_lamps : null) * 100 + 0.5),
      rise: Math.floor(ZL.riseChance("walker", p.setting === "indoor" ? p.light : "dark", phase, cfg) * 1000 + 0.5) };
    var cats = T.categories.filter(function (c) { return allowed(c, ctx) && c.entries.some(function (e) { return allowed(e, ctx); }); });
    var cat = S("cat").wpick(cats, function (c) { return catWeight(c, phase, p.setting, tier.id, srcPct); });
    var ent = S("entry").wpick(cat.entries.filter(function (e) { return allowed(e, ctx); }));
    var range = T.distance_m[p.setting][phase];
    var dist = Math.max(2, pct(S("dist").between(range[0], range[1]), T.weather.dist_pct[wx]));
    var ft = Math.floor(dist * FT_PER_KM / 1000);
    var partyWake = Math.min(T.party.wake_cap, T.party.wake_step * (p.party - 1));
    var partyThem = Math.min(T.party.them_cap, T.party.them_step * (p.party - 1));
    var e = { category: cat.id, kind: cat.kind, entry: ent.id, label: ent.text, count: null, profile: null, profile_name: null, state: cat.state,
      wake: null, attitude: null, faction: null, armed: null, find: null, gm: null,
      clock_min: null, contact: null, people: null, people_lead: null };
    var vals = { dist: dist + " m (" + ft + " ft)" };
    if (cat.kind === "zombie") {
      var prof = data.profiles.filter(function (x) { return x.id === ent.profile; })[0];
      need(prof, "profile " + ent.profile + " missing from the data bundle");
      var add = (ent.no_add || ent.size[1] === 1) ? 0 : tier.size_add;
      e.count = S("size").between(ent.size[0], ent.size[1]) + add;
      e.profile = prof.id; e.profile_name = prof.name;
      vals.n = String(e.count); vals.name = prof.name;
    } else if (cat.kind === "npc") {
      e.count = S("size").between(ent.size[0], ent.size[1]);
      e.attitude = S("att").wpick(cat.attitudes).id;
      e.faction = ent.faction;
      e.armed = S("armed").below(100) < ent.armed_pct;
      vals.n = String(e.count); vals.att = e.attitude;
      ["people", "people_lead"].forEach(function (pk) { if (ent[pk] !== undefined) need(data.people.indexOf(ent[pk]) >= 0, "people type " + ent[pk] + " missing from the data bundle"); });
      e.people = ent.people === undefined ? null : ent.people;
      e.people_lead = (ent.people_lead !== undefined && e.count >= 3) ? ent.people_lead : null;
    } else if (cat.kind === "find") {
      var q = S("size").between(ent.qty[0], ent.qty[1]);
      e.find = { kind: ent.kind, qty: q, unit: ent.unit };
      vals.qty = String(q);
    } else {
      var pid = ent.profile === undefined ? null : ent.profile;
      if (pid !== null && ent.profile_dense !== undefined && tierIds.indexOf(tier.id) >= tierIds.indexOf("dense")) pid = ent.profile_dense;
      if (pid !== null) {
        var pf = data.profiles.filter(function (x) { return x.id === pid; })[0];
        need(pf, "profile " + pid + " missing from the data bundle");
        e.profile = pf.id; e.profile_name = pf.name; vals.name = pf.name;
      }
      if (ent.size !== undefined) { e.count = S("size").between(ent.size[0], ent.size[1]); vals.n = String(e.count); }
      else if (pid !== null) e.count = 1;
      if (ent.clock_min !== undefined) { e.clock_min = S("clock").between(ent.clock_min[0], ent.clock_min[1]); vals.clock = String(e.clock_min); }
      e.contact = ent.contact === undefined ? null : ent.contact;
    }
    if (ent.gm !== undefined) e.gm = fill(ent.gm, vals);
    if (cat.state === "dormant") {
      var wk = T.wake;
      var wp = Math.max(0, Math.min(95, T.noise[p.noise].wake_pct + T.mode[p.mode].wake_add + partyWake + wk.setting_add[p.setting] + wk.phase_add[phase] + T.weather.wake_add[wx]));
      var rr = S("wake").below(100);
      e.wake = rr < wp ? "woken" : rr < wp + wk.stir_band ? "stirs" : "unaware";
      vals.wake = wk.hook_tail[e.wake];
      out.awareness = { first: e.wake === "woken" ? "them" : "party", them_pct: wp, mutual_pct: 0 };
    } else if (cat.aware !== null) {
      var a = T.awareness;
      var them = cat.aware.them + T.mode[p.mode].them_add + T.noise[p.noise].them_add + partyThem + T.weather.them_add[wx];
      if (cat.kind === "zombie") them += a.phase_them_add[phase];
      them = Math.max(a.clamp[0], Math.min(a.clamp[1], them));
      var ra = S("aware").below(100);
      out.awareness = { first: ra < them ? "them" : ra < them + cat.aware.mutual ? "mutual" : "party", them_pct: them, mutual_pct: cat.aware.mutual };
    }
    var hook = fill(ent.hook, vals);
    if (e.armed !== null) hook += e.armed ? " Armed." : " Unarmed.";
    out.encounter = e; out.distance_m = dist; out.distance_ft = ft; out.hook = hook;
    return out;
  }
  return { roll: roll, hhmm: hhmm, tierOf: tierOf };
});
