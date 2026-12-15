// GM street-encounter page: encounter.html?seed=N&place=ID&setting=road|indoor&day=N&time=HH:MM&mode=&party=&noise=&seg=METRES&light=
// Reads data/encounter.json (schema inside695.gm.encounter/1, the DB export), rolls with encounter_roll.js (same inputs and seed, same
// result as tools/roll_encounter.py; no LLM). The URL holds the whole roll, so a link reproduces it. All text goes through textContent.
// Any failure is a visible FAILED banner.
(function () {
  "use strict";
  var main = document.getElementById("main");
  var data = null, bestiary = {}, people = {};

  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false; e.textContent = "FAILED: " + msg;
    document.getElementById("clock").textContent = "no data";
    main.textContent = "";
  }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function panel(title) { var p = h("section", "hpanel"); p.appendChild(h("h2", "", title)); return p; }
  function kv(rows) {
    var dl = h("dl", "kv");
    rows.forEach(function (r) { if (r[1] === null || r[1] === undefined || r[1] === "") return; dl.appendChild(h("dt", "", r[0])); var dd = h("dd"); if (r[1] instanceof Node) dd.appendChild(r[1]); else dd.textContent = String(r[1]); dl.appendChild(dd); });
    return dl;
  }
  function stat(p) {
    if (!p) return "";
    var b = [];
    if (p.hd !== null && p.hd !== undefined) b.push("HD " + p.hd); else if (p.hp !== null && p.hp !== undefined) b.push(p.hp + " HP");
    if (p.ac !== null && p.ac !== undefined) b.push("AC " + p.ac);
    if (p.atk !== null && p.atk !== undefined) b.push("atk +" + p.atk);
    if (p.dmg) b.push(p.dmg);
    return b.join(", ");
  }
  // "Name - HD 5, atk +5, 1d6" with the name linked to its block on zombies.html
  function profileRow(prof) {
    var s = h("span"); s.appendChild(BestiaryLink.link(prof.id, prof.name)); s.appendChild(document.createTextNode(" - " + stat(prof) + " (full stat block below)")); return s;
  }
  function val(v) { return v === null || v === undefined || v === "" ? "-" : String(v); }
  function specials(sp) {
    if (!sp || typeof sp !== "object") return "";
    return Object.keys(sp).map(function (k) {
      var v = sp[k];
      if (v && typeof v === "object") v = Object.keys(v).map(function (j) { return j.replace(/_/g, " ") + " " + v[j]; }).join("; ");
      return k.replace(/_/g, " ") + ": " + v;
    }).join(" | ");
  }
  // Full stat block for a bestiary profile (zombie) or a people type; every field the GM runs it with. Missing ids FAIL (never a blank).
  function statblock(kind, id, count) {
    var p = (kind === "profile" ? bestiary : people)[id];
    if (!p) throw new Error(kind + " " + JSON.stringify(id) + " is missing from the " + (kind === "profile" ? "bestiary" : "people") + " export");
    var box = h("div", "sblock");
    box.setAttribute("data-" + kind, id);
    var title = h("h3", "", (count ? count + " x " : ""));
    if (kind === "profile") { title.appendChild(BestiaryLink.link(id, p.name)); title.appendChild(document.createTextNode(" (" + p.kind + ")")); }
    else title.appendChild(document.createTextNode(p.name + " (" + p.stance + ")"));
    box.appendChild(title);
    var rows = [["HD / HP", (p.hd !== null && p.hd !== undefined ? "HD " + p.hd : "") + (p.hp !== null && p.hp !== undefined ? (p.hd !== null && p.hd !== undefined ? ", " : "") + p.hp + " HP" : "") || "-"],
      ["AC", p.ac === null || p.ac === undefined ? "none (hits automatically)" : p.ac], ["Attack", p.atk === null || p.atk === undefined ? "-" : "+" + p.atk], ["Damage", val(p.dmg)],
      ["Move", p.move_m === null || p.move_m === undefined ? "-" : p.move_m + " m"], ["Morale", val(p.morale)], ["Skill", val(p.skill)], ["Save", val(p.save)]];
    if (kind === "profile") rows.push(["Specials", specials(p.specials)], ["Behaviour", p.behaviour], ["In light", BestiaryLink.lightLine(p)], ["What it is", p.text], ["Book", p.book_page]);
    else rows.push(["Gear", p.gear], ["Wants", p.want], ["Behaviour", p.behaviour], ["Look", p.look]);
    box.appendChild(kv(rows));
    return box;
  }
  // every profile and people id the tables can produce must exist in the exports; checked at load so a gap is a banner, not a blank
  function checkIds() {
    data.tables.categories.forEach(function (c) { c.entries.forEach(function (e) {
      [e.profile, e.profile_dense].forEach(function (id) { if (id && !bestiary[id]) throw new Error("table entry " + e.id + ": profile " + id + " is not in data/bestiary.json"); });
      [e.people, e.people_lead].forEach(function (id) { if (id && !people[id]) throw new Error("table entry " + e.id + ": people type " + id + " is not in data/people.json"); });
    }); });
  }
  // campaign time_of_day words -> a default clock time for the form
  var WORD_TIME = { dawn: "06:30", morning: "09:00", midday: "12:00", noon: "12:00", afternoon: "15:00", dusk: "19:30", evening: "19:30", night: "23:00", midnight: "00:00" };

  function places() {
    var list = [];
    Object.keys(data.regions).sort(function (a, b) { return data.regions[a].name.localeCompare(data.regions[b].name); })
      .forEach(function (id) { list.push({ id: id, region: id, site: null, label: data.regions[id].name + " (area)" }); });
    Object.keys(data.sites).sort().forEach(function (id) {
      var s = data.sites[id];
      if (s.region_id && data.regions[s.region_id]) list.push({ id: id, region: s.region_id, site: id, label: id + " " + s.name });
    });
    return list;
  }

  function readParams() {
    var q = new URLSearchParams(location.search), g = function (k, d) { return q.has(k) ? q.get(k) : d; };
    var wt = WORD_TIME[String(data.time_of_day || "").toLowerCase()] || "12:00";
    return { seed: g("seed", String(Math.floor(Math.random() * 1000000))), place: g("place", ""), setting: g("setting", ""), day: g("day", String(data.day)), time: g("time", wt),
             mode: g("mode", "foot"), party: g("party", "4"), noise: g("noise", "normal"), seg: g("seg", ""), light: g("light", "dark"), lamps: g("lamps", ""), power: g("power", "") };   // no default: road rolls need an explicit choice
  }
  function toQuery(f) {
    var q = new URLSearchParams();
    Object.keys(f).forEach(function (k) { if (f[k] !== "") q.set(k, f[k]); });
    return q.toString();
  }
  function intOf(s, name) {
    if (!/^\d+$/.test(String(s))) throw new Error(name + " must be a whole number, got " + JSON.stringify(s));
    return parseInt(s, 10);
  }

  function resolvePlace(f, list) {
    var key = f.place.trim();
    if (!key) throw new Error("choose a place: a neighbourhood or a site");
    var hit = list.filter(function (p) { return p.id === key || p.label === key || p.label.toLowerCase() === key.toLowerCase() || (p.site === null && data.regions[p.id].name.toLowerCase() === key.toLowerCase()); })[0];
    if (!hit) throw new Error("unknown place " + JSON.stringify(key) + " (pick one from the list)");
    return hit;
  }

  function buildParams(f, list) {
    var pl = resolvePlace(f, list);
    var setting = f.setting || (pl.site ? "indoor" : "road");
    var seg = f.seg === "" ? (setting === "indoor" ? 300 : 2000) : intOf(f.seg, "segment");
    if (f.lamps === "" && setting === "road") throw new Error("choose the street lamps (lit, partial or dark): a road roll has no default; read them from the decay state for that day and place");
    if (f.power === "") throw new Error("choose the grid power (on, intermittent or off): a roll has no default; read it from the decay state for that day and place");
    return { seed: intOf(f.seed, "seed"), region_id: pl.region, site_id: pl.site, setting: setting, day: intOf(f.day, "day"), time: f.time,
             mode: f.mode, party: intOf(f.party, "party"), noise: f.noise, segment_m: seg, light: f.light, street_lamps: f.lamps === "" ? null : f.lamps, power: f.power };
  }

  function go(f) { history.replaceState(null, "", "?" + toQuery(f)); draw(); }

  function drawForm(f, list) {
    var box = panel("Where, when and how you move");
    var form = h("form", "eform");
    form.addEventListener("submit", function (ev) { ev.preventDefault(); });
    var fields = {};
    function field(key, label, el, cls) {
      var l = h("label", cls || "", label); el.id = "f-" + key; el.value = f[key]; fields[key] = el; l.appendChild(el); form.appendChild(l); return l;
    }
    function sel(opts) { var s = h("select"); opts.forEach(function (o) { var x = h("option", "", o[1]); x.value = o[0]; s.appendChild(x); }); return s; }
    var dl = h("datalist"); dl.id = "places";
    list.forEach(function (p) { var o = h("option"); o.value = p.label; dl.appendChild(o); });
    var pin = h("input"); pin.setAttribute("list", "places"); pin.setAttribute("autocomplete", "off"); pin.placeholder = "neighbourhood or site";
    var cur = list.filter(function (p) { return p.id === f.place; })[0];
    f.place = cur ? cur.label : f.place;
    field("place", "Place (neighbourhood or site)", pin, "wide");
    form.appendChild(dl);
    field("setting", "Moving", sel([["", "auto (site = indoor)"], ["road", "road / street"], ["indoor", "inside buildings"]]));
    field("day", "Campaign day", Object.assign(h("input"), { type: "number", min: "1" }));
    field("time", "Clock time", Object.assign(h("input"), { type: "time" }));
    field("mode", "Travel", sel([["foot", "on foot"], ["bike", "bicycle"], ["car", "car"]]));
    field("party", "Party size", Object.assign(h("input"), { type: "number", min: "1", max: String(data.tables.party.max) }));
    field("noise", "Noise", sel([["quiet", "quiet (sneaking)"], ["normal", "normal"], ["loud", "loud"]]));
    field("seg", "Segment (m)", Object.assign(h("input"), { type: "number", min: "1", placeholder: "auto" }));
    var lightL = field("light", "Interior light", sel([["dark", "dark"], ["dim", "dim (windows)"], ["lit", "lit (fire or lamp)"]]));
    field("lamps", "Street lamps (road rolls)", sel([["", "choose..."], ["dark", "dark (no lamps)"], ["partial", "partial (dim streets)"], ["lit", "lit (lamplit streets)"]]));
    field("power", "Grid power (place's cell)", sel([["", "choose..."], ["on", "on (live lines possible where down)"], ["intermittent", "intermittent (flickering)"], ["off", "off (dark cell)"]]));
    field("seed", "Seed", Object.assign(h("input"), { type: "number", min: "0" }));
    function sync() {
      var indoor = fields.setting.value === "indoor" || (fields.setting.value === "" && /^poi_/.test(fields.place.value.trim()));
      lightL.hidden = !indoor;
      if (indoor && form.dataset.touched) fields.mode.value = "foot";   // indoors you are on foot; a stale URL value is not silently fixed on load, the roller refuses it
    }
    function collect() {
      var o = {}; Object.keys(fields).forEach(function (k) { o[k] = fields[k].value; });
      if (o.place) { var m = list.filter(function (p) { return p.label === o.place; })[0]; if (m) o.place = m.id; }
      return o;
    }
    form.addEventListener("change", function () { form.dataset.touched = "1"; sync(); go(collect()); });
    sync();
    box.appendChild(form);
    var bar = h("div", "hbar");
    var again = h("button", "", "Roll again"); again.id = "reroll"; again.type = "button";
    again.addEventListener("click", function () { var o = collect(); o.seed = String(Math.floor(Math.random() * 1000000)); go(o); });
    var link = h("button", "alt", "Copy link"); link.type = "button";
    link.addEventListener("click", function () { if (navigator.clipboard) navigator.clipboard.writeText(location.href); });
    [again, link].forEach(function (x) { bar.appendChild(x); });
    box.appendChild(bar);
    return box;
  }

  function awareness(a) {
    var w = h("div");
    var bar = h("div", "aw");
    var them = a.them_pct, mut = a.mutual_pct, party = Math.max(0, 100 - them - mut);
    [["them", them], ["mutual", mut], ["party", party]].forEach(function (x) { var s = h("span", x[0]); s.style.width = x[1] + "%"; bar.appendChild(s); });
    w.appendChild(bar);
    w.appendChild(h("div", "awleg", "they notice first " + them + "% - at the same moment " + mut + "% - you notice first " + party + "%"));
    return w;
  }

  function drawResult(rl, f) {
    var e = rl.encounter, profiles = {};
    data.profiles.forEach(function (p) { profiles[p.id] = p; });
    var pr = rl.params;
    var tags = h("div", "tags");
    tags.appendChild(h("span", "tag2 phase-" + (rl.phase || rl.start.phase), (rl.phase || rl.start.phase)));
    tags.appendChild(h("span", "tag2", rl.place.name + " - " + rl.place.tier + " density"));
    tags.appendChild(h("span", "tag2", pr.setting + ", " + pr.mode));
    if (e) { tags.appendChild(h("span", "tag2 k-" + e.kind, e.kind)); tags.appendChild(h("span", "tag2", e.label)); }
    else tags.appendChild(h("span", "tag2", "no encounter"));
    main.appendChild(tags);
    var hook = h("div", "hook" + (rl.happened ? "" : " quiet"));
    hook.id = "hook";
    hook.appendChild(h("p", "", rl.hook));
    main.appendChild(hook);

    var grid = h("div", "hgrid"), left = h("div"), right = h("div");
    grid.appendChild(left); grid.appendChild(right); main.appendChild(grid);

    var p1 = panel(rl.happened ? "The encounter" : "Nothing this time");
    p1.id = "detail";
    if (rl.happened) {
      var prof = e.profile ? profiles[e.profile] : null;
      p1.appendChild(kv([
        ["What", e.label], ["Kind", e.kind + " (" + e.category + ")"],
        ["Number", e.count], ["Clock", e.clock_min ? "about " + e.clock_min + " minutes (" + (Math.round(e.clock_min / 10 * 10) / 10) + " ten-minute turns) until it arrives" : null], ["Contact", e.contact], ["Profile", prof ? profileRow(prof) : null], ["State", e.state],
        ["Waking", e.wake ? ({ woken: "woken by your noise: they rise as Sprinters", stirs: "stirring: the next noise wakes them", unaware: "at rest, unaware of you" })[e.wake] : null],
        ["Faction", e.faction], ["Attitude", e.attitude], ["Armed", e.armed === null ? null : (e.armed ? "yes" : "no")],
        ["Find", e.find ? e.find.qty + " x " + e.find.kind + " (" + e.find.unit + ")" : null],
        ["GM note", e.gm]]));
      var wh = panel("Where and when");
      wh.id = "where";
      wh.appendChild(kv([["Distance", rl.distance_m + " m (" + rl.distance_ft + " ft)"], ["Along the segment", rl.at_m + " m of " + pr.segment_m + " m"],
        ["Clock", rl.time + " (" + rl.phase + ")"], ["Weather then", rl.weather]]));
      if (rl.awareness) { wh.appendChild(h("p", "", rl.awareness.first === "them" ? "Who notices first: THEM" : rl.awareness.first === "mutual" ? "Who notices first: both at once" : "Who notices first: the party")); wh.appendChild(awareness(rl.awareness)); }
      else wh.appendChild(h("p", "legend", "No awareness roll: this is not a creature."));
      right.appendChild(wh);
    } else {
      p1.appendChild(h("p", "", "The segment passes quietly. Roll again for the next stretch, or change the time or place."));
    }
    left.appendChild(p1);
    if (rl.happened && (e.profile || e.people)) {
      var sb = panel(e.profile ? "Stat block" : "Stat line");
      sb.id = "statblock";
      if (e.profile) sb.appendChild(statblock("profile", e.profile, e.kind === "zombie" || e.count > 1 ? e.count : null));
      if (e.people) {
        sb.appendChild(statblock("people", e.people, e.people_lead ? e.count - 1 : e.count));
        if (e.armed !== null) sb.appendChild(h("p", "legend", e.armed ? "This group is armed: damage is by weapon." : "This group is unarmed (fists 1d2)."));
        if (e.people_lead) sb.appendChild(statblock("people", e.people_lead, 1));
      }
      left.appendChild(sb);
    }

    var day = data.days[String(pr.day)];
    var odds = panel("The odds");
    odds.id = "odds";
    odds.appendChild(kv([
      ["Checks", rl.checks + " (one per " + data.tables.check_m[pr.setting] + " m)"], ["Chance per check (start)", (rl.chance_permille / 10).toFixed(1) + "%"],
      ["Chance any encounter", (rl.p_any_permille / 10).toFixed(1) + "%"], ["Duration", rl.duration_min + " min"],
      ["Population density", rl.place.pop_density_km2 + " per km2 (" + rl.place.tier_label + ")"],
      ["Sun, Day " + pr.day, "dawn " + day.civil_dawn + ", sunrise " + day.sunrise + ", sunset " + day.sunset + ", dusk ends " + day.civil_dusk],
      ["Weather", day.text + " (" + day.lo_f + "-" + day.hi_f + " F); rain at the start: " + rl.start.weather]]));
    right.appendChild(odds);

    var cl = panel("Reproduce from the command line");
    var cmd = "python3 tools/roll_encounter.py roll --seed " + pr.seed + (pr.site_id ? " --site " + pr.site_id : " --region " + pr.region_id) + " --setting " + pr.setting + " --day " + pr.day +
      " --time " + pr.time + " --mode " + pr.mode + " --party " + pr.party + " --noise " + pr.noise + " --segment " + pr.segment_m + " --light " + pr.light + (pr.street_lamps ? " --lamps " + pr.street_lamps : "") + " --power " + pr.power;
    var pre = h("pre", "cmd", cmd); pre.id = "cmd";
    cl.appendChild(pre);
    cl.appendChild(h("p", "legend", "Add --text for one line, or `save` instead of `roll` to log it as a roll_encounter event."));
    left.appendChild(cl);
  }

  function draw() {
    var errEl = document.getElementById("error");
    errEl.hidden = true; errEl.textContent = "";
    main.textContent = "";
    var f = readParams(), list = places();
    main.appendChild(drawForm(f, list));
    document.getElementById("clock").textContent = "seed " + f.seed + " - Day " + f.day + " " + f.time;
    try {
      if (!Object.keys(data.days).length) throw new Error("no weather loaded in the database (run tools/weather.py load): sun and rain are real data, never guessed");
      if (!f.place.trim()) { main.appendChild(h("p", "legend", "Choose a place to roll.")); return; }
      var t0 = performance.now();
      var rl = EncounterRoll.roll(data, buildParams(f, list));
      var ms = performance.now() - t0;
      document.getElementById("clock").textContent = "seed " + f.seed + " - Day " + f.day + " " + f.time + " - rolled in " + ms.toFixed(1) + " ms";
      document.title = "GM - Encounter " + f.seed;
      drawResult(rl, f);
    } catch (err) {
      errEl.hidden = false; errEl.textContent = "FAILED: " + (err && err.message ? err.message : err);
    }
  }

  function getJson(path, schema) {
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error(path + ": HTTP " + r.status);
      return r.json();
    }).then(function (d) {
      if (d.schema !== schema) throw new Error(path + ": unexpected schema " + d.schema);
      return d;
    });
  }
  Promise.all([getJson("data/encounter.json", "inside695.gm.encounter/1"), getJson("data/bestiary.json", "inside695.gm.bestiary/2"),
               getJson("data/people.json", "inside695.gm.people/1")]).then(function (r) {
    data = r[0];
    r[1].profiles.forEach(function (p) { bestiary[p.id] = p; });
    r[2].people_types.forEach(function (p) { people[p.id] = p; });
    checkIds();
    draw();
  }).catch(function (err) { fail(err && err.message ? err.message : String(err)); });
})();
