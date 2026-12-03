// House roller: JavaScript twin of tools/roll_house.py (same seed -> same house, byte for byte; tools/test_roll_house.mjs checks it
// against tools/house_vectors.json). Pure functions over the tables of data/house_tables.json; no DOM, no Math.random, no LLM.
// Integer-only draws: mulberry32 seeded per aspect of the house with an FNV-1a hash of "<seed>:<tag>".
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); else root.HouseRoll = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var M32 = 4294967295;

  function fnv1a(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return h >>> 0;
  }
  function Rng(seed) { this.a = seed >>> 0; }
  Rng.prototype.next = function () {
    this.a = (this.a + 0x6D2B79F5) >>> 0;
    var a = this.a;
    var t = Math.imul(a ^ (a >>> 15), 1 | a) >>> 0;
    t = (((t + Math.imul(t ^ (t >>> 7), 61 | t)) >>> 0) ^ t) >>> 0;
    return (t ^ (t >>> 14)) >>> 0;
  };
  Rng.prototype.below = function (n) {
    if (!(n > 0)) throw new Error("below(" + n + ")");
    return this.next() % n;
  };
  Rng.prototype.between = function (lo, hi) { return lo + this.below(hi - lo + 1); };
  Rng.prototype.wpick = function (items, weight) {
    weight = weight || function (x) { return x.w; };
    var total = 0, i;
    for (i = 0; i < items.length; i++) total += weight(items[i]);
    if (!(total > 0)) throw new Error("wpick over zero total weight");
    var r = this.below(total);
    for (i = 0; i < items.length; i++) {
      r -= weight(items[i]);
      if (r < 0) return items[i];
    }
    throw new Error("wpick fell through");
  };
  function stream(seed, tag) { return new Rng(fnv1a(seed + ":" + tag)); }

  function fill(text, vals) {
    if (vals.n === "1") text = text.split("{n} days").join("{n} day").split("{n} person-days").join("{n} person-day");
    Object.keys(vals).forEach(function (k) { text = text.split("{" + k + "}").join(vals[k]); });
    return text;
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function pickRoom(rng, rooms, uses, weights) {
    var pool = rooms.filter(function (r) { return !uses || uses.indexOf(r.use) >= 0; });
    if (!pool.length) pool = rooms;
    if (weights) return rng.wpick(pool, function (r) { return r.use in weights ? weights[r.use] : 1; }).id;
    return pool[rng.below(pool.length)].id;
  }

  function roll(tables, seed, rerolls) {
    if (!(Number.isInteger(seed) && seed >= 0 && seed <= M32)) throw new Error("seed must be an integer 0.." + M32);
    rerolls = rerolls || {};
    function S(tag) { return stream(seed, tag); }
    var typ = S("type").wpick(tables.types);
    var r = S("layout");
    var pool = [];
    typ.family.forEach(function (f) { pool = pool.concat(tables.layouts[f]); });
    var layout = pool[r.below(pool.length)];
    var roomIds = layout.rooms.map(function (x) { return x.id; });
    Object.keys(rerolls).forEach(function (k) {
      if (roomIds.indexOf(k) < 0 || !Number.isInteger(rerolls[k]) || rerolls[k] < 0) throw new Error("reroll " + k + ": not a room of layout " + layout.id + " or bad count");
    });
    var state = S("state").wpick(tables.states);
    var lw = typ.looted_w || state.looted_w;
    var looted = S("looted").wpick(tables.looted, function (x) { return lw[x.id]; });
    r = S("household");
    var hh = r.wpick(tables.households);
    if (typ.id === "vacant") hh = tables.households.filter(function (h) { return h.id === "vacant_squat"; })[0];
    var names = [], used = {};
    while (names.length < hh.n) {
      var i = r.below(tables.first_names.length);
      if (!used[i]) { used[i] = true; names.push(tables.first_names[i]); }
    }
    var sn = tables.surnames[r.below(tables.surnames.length)];
    var vals = { s: sn };
    "abcd".split("").forEach(function (k, j) { if (j < names.length) vals[k] = names[j]; });
    var who = fill(hh.short, vals);
    var fate = fill(state.fate[r.below(state.fate.length)], { who: cap(who) });
    var occupants = { household: hh.id, text: cap(fill(hh.text, vals)), surname: sn, names: names, fate: fate };
    var rooms = layout.rooms.map(function (rm) {
      var rr = S("room:" + rm.id + ":" + (rerolls[rm.id] || 0));
      var spec = tables.loot[rm.use];
      var loot = [], picked = 0, seen = {};
      var n = rr.between(spec.rolls[0], spec.rolls[1]);
      for (var k = 0; k < n; k++) {
        var en = spec.nothing > 0 ? rr.wpick(spec.entries.concat([{ w: spec.nothing, none: 1 }])) : rr.wpick(spec.entries);
        if (en.none || seen[en.text]) continue;
        seen[en.text] = true;
        var qty = rr.between(en.qty[0], en.qty[1]);
        if (rr.below(100) < looted.mult) loot.push({ kind: en.k, text: fill(en.text, { n: String(qty) }), qty: qty, unit: en.unit });
        else picked++;
      }
      var dress = tables.dressing[rm.use];
      var look = cap(dress[rr.below(dress.length)]);
      return { id: rm.id, name: rm.name, use: rm.use, sheet: rm.sheet, loot: loot, picked_over: picked, look: look + "." };
    });
    r = S("dress");
    var at = r.below(rooms.length), sd = state.dressing;
    var extra = sd[r.below(sd.length)];
    rooms[at].look = rooms[at].look.slice(0, -1) + "; " + extra.charAt(0).toLowerCase() + extra.slice(1).replace(/\.+$/, "") + ".";
    var ind = layout.rooms.filter(function (x) { return !x.out; });
    var entry = layout.entry;
    var threats = { zombies: [], trap: null, dog: null, survivor: null };
    r = S("zombies");
    var zs = state.zombies;
    if (r.below(100) < zs.chance) {
      var ng = r.between(zs.groups[0], zs.groups[1]);
      for (var g = 0; g < ng; g++) {
        var size = r.between(zs.size[0], zs.size[1]);
        var plist = Object.keys(state.profiles).map(function (key) { return { id: key, w: state.profiles[key] }; });
        var prof = r.wpick(plist).id;
        var room;
        if (zs.where === "outside") {
          var yards = layout.rooms.filter(function (x) { return x.out && x.use === "yard"; });
          room = pickRoom(r, yards.length ? yards : layout.rooms.filter(function (x) { return x.id === entry; }));
        } else if (zs.where === "turned") room = pickRoom(r, ind, ["bedroom", "bath"]);
        else room = pickRoom(r, ind, null, tables.zone_w);
        threats.zombies.push({ profile: prof, count: size, room: room, state: prof === "dormant" ? "dormant" : "active" });
      }
    }
    r = S("trap");
    if (r.below(100) < tables.trap_chance[state.id]) {
      var t = r.wpick(tables.traps);
      threats.trap = { id: t.id, text: t.text, room: pickRoom(r, ind, t.uses) };
    }
    r = S("dog");
    if (r.below(100) < tables.dog.chance[state.id]) {
      var dk = r.wpick(tables.dog.kinds);
      threats.dog = { text: dk.text, mood: dk.mood, room: pickRoom(r, layout.rooms, tables.dog.uses) };
    }
    r = S("survivor");
    var sv = tables.survivor;
    if (r.below(100) < state.survivor) {
      var first = tables.first_names[r.below(tables.first_names.length)];
      var last = tables.surnames[r.below(tables.surnames.length)];
      var ac = state.id in sv.armed_chance ? sv.armed_chance[state.id] : 50;
      var armed = r.below(100) < ac;
      var gun = sv.guns[r.below(sv.guns.length)];
      threats.survivor = { name: first + " " + last, age: r.between(sv.ages[0], sv.ages[1]), job: sv.jobs[r.below(sv.jobs.length)],
        attitude: sv.attitude[r.below(sv.attitude.length)], gun: armed ? gun : null,
        want: sv.want[r.below(sv.want.length)], fear: sv.fear[r.below(sv.fear.length)], room: pickRoom(r, ind, null, tables.zone_w) };
    }
    r = S("hook");
    var h = r.wpick(tables.hooks);
    var hook = { id: h.id, kind: h.kind, room: pickRoom(r, layout.rooms, h.rooms), clue: fill(h.clue, vals), gm: h.gm, lead: h.lead };
    r = S("sense");
    var sense = {};
    ["smell", "sound", "light"].forEach(function (k) { sense[k] = state[k][r.below(state[k].length)]; });
    r = S("read");
    var front = typ.front[r.below(typ.front.length)];
    var ext = state.exterior[r.below(state.exterior.length)];
    var rr2 = {};
    Object.keys(rerolls).sort().forEach(function (k) { if (rerolls[k]) rr2[k] = rerolls[k]; });
    return { schema: "inside695.house_roll/1", seed: seed, rerolls: rr2, type: { id: typ.id, name: typ.name },
      layout: { id: layout.id, family: layout.family, w: layout.w, d: layout.d, floors: layout.floors, entry: entry },
      state: { id: state.id, name: state.name }, looted: { id: looted.id, name: looted.name }, occupants: occupants, rooms: rooms, threats: threats,
      hook: hook, sensory: sense, read_aloud: [front + " " + ext, sense.smell + " " + sense.sound + " " + sense.light] };
  }
  return { roll: roll, fnv1a: fnv1a, Rng: Rng, stream: stream };
});
