// GM pages (index, characters). Reads ONLY the GM exports in data/ written by tools/publish.py:
//   characters.json, enclaves.json, log.json, ward.json (schemas inside695.gm.*/1).
// Every export is schema-checked on read; any mismatch or fetch failure shows a visible FAILED banner and renders nothing.
// All text goes through textContent (never innerHTML).
(function () {
  "use strict";
  var SCHEMAS = { characters: "inside695.gm.characters/1", enclaves: "inside695.gm.enclaves/1", log: "inside695.gm.log/1", ward: "inside695.gm.ward/1", news: "inside695.gm.news/1", bestiary: "inside695.gm.bestiary/2", house_rules: "inside695.gm.house_rules/1", turns: "inside695.gm.turns/1", weather: "inside695.gm.weather/1", locations: "inside695.gm.locations/1" };
  var UNKNOWN = "—unknown—";
  var ATTRS = ["str", "dex", "con", "int", "wis", "cha"];
  var SAVES = ["physical", "evasion", "mental", "luck"];
  var CLOCK_MAX = 12;
  var main = document.getElementById("main");
  var target = main;   // where panel() appends: main, or the body of an open <details> section (see section())

  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED: " + msg;
    document.getElementById("clock").textContent = "no data";
    main.textContent = "";
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function signed(n) { return n >= 0 ? "+" + n : String(n); }
  function getJSON(name) {
    var url = "data/" + name + ".json";
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching " + url);
      return r.json();
    }).then(function (d) {
      need(d && d.schema === SCHEMAS[name], url + ": expected schema " + SCHEMAS[name]);
      return d;
    });
  }
  function panel(title, half) {
    var p = h("section", "panel" + (half ? " half" : ""));
    p.appendChild(h("h2", "", title));
    target.appendChild(p);
    return p;
  }
  // A collapsed section for reference material that is not party or world state; panels built by fn() go inside it.
  function section(title, fn) {
    var d = h("details", "panel");
    d.appendChild(h("summary", "", title));
    main.appendChild(d);
    target = d;
    try { fn(); } finally { target = main; }
  }
  // Builds a table; rows are arrays of strings or DOM nodes; numeric columns (indexes in nums) right-aligned.
  function table(head, rows, nums) {
    var w = h("div", "tscroll"), t = h("table"), tr = h("tr");
    head.forEach(function (x, i) { tr.appendChild(h("th", nums && nums.indexOf(i) >= 0 ? "n" : "", x)); });
    t.appendChild(tr);
    rows.forEach(function (r) {
      var row = h("tr");
      r.forEach(function (c, i) {
        var td = h("td", nums && nums.indexOf(i) >= 0 ? "n" : "");
        if (c instanceof Node) td.appendChild(c); else td.textContent = c;
        row.appendChild(td);
      });
      t.appendChild(row);
    });
    w.appendChild(t);
    return w;
  }
  function unknownOr(v) { return v === null || v === undefined ? h("span", "unk", UNKNOWN) : document.createTextNode(String(v)); }
  function bar(cur, max) {
    var b = h("div", "bar" + (max && cur / max <= 0.34 ? " low" : "")), i = h("i");
    i.style.width = (max ? Math.min(100, Math.max(0, cur / max * 100)) : 0) + "%";
    b.appendChild(i);
    return b;
  }
  function mainParty(ward) {
    var p = ward.parties.filter(function (x) { return x.id === "main"; })[0];
    need(p && p.knowledge, "ward.json has no party 'main'");
    return p;
  }
  function zoneName(ward, siteId, zone) {
    var s = ward.sites.filter(function (x) { return x.site_id === siteId; })[0];
    var z = s && s.zones.filter(function (q) { return q.id === zone; })[0];
    return z ? z.name : zone;
  }
  function setClock(ward, extra) {
    var k = mainParty(ward).knowledge;
    document.getElementById("clock").textContent = "Day " + k.day + " · " + k.time_of_day + (extra ? " · " + extra : "");
  }

  // ---------------- dashboard ----------------
  function validateEnclaves(e) {
    need(isInt(e.day) && e.population && Array.isArray(e.enclaves) && e.external && e.cohorts && Array.isArray(e.validators), "enclaves.json: missing day/population/enclaves/external/cohorts/validators");
    need(e.enclaves.length === 13, "enclaves.json: expected 13 enclaves, found " + e.enclaves.length);
    ["sterilization", "accountability", "reconstruction", "research_commitment"].forEach(function (k) {
      need(isInt(e.external.clocks[k]), "external clock " + k + " missing");
    });
    e.validators.forEach(function (v) { need(typeof v.name === "string" && typeof v.ok === "boolean", "bad validator row"); });
  }

  // Every news item of every day, approved or not, with all GM fields (the player site shows approved player_text only).
  function newsPanel(n) {
    need(Array.isArray(n.days), "news.json: days missing");
    var p = panel("Daily news (all items, GM view)");
    var rows = [];
    n.days.slice().reverse().forEach(function (d) {
      d.items.forEach(function (i) {
        var filled = i.player_text !== null && i.gm_text !== null;
        var st = i.approved ? h("span", "ok", "APPROVED") : (filled ? h("span", "tag", "filled, not approved") : h("span", "unk", "empty slot"));
        rows.push([String(d.day), i.id, i.kind + (i.optional ? " (optional)" : ""), st, i.source === null ? h("span", "unk", UNKNOWN) : i.source,
          i.timestamp === null ? h("span", "unk", UNKNOWN) : i.timestamp, [i.truth_status, i.confidence, i.reach].map(function (x) { return x === null ? "?" : x; }).join(" / "),
          i.player_text === null ? h("span", "unk", UNKNOWN) : i.player_text, i.gm_text === null ? h("span", "unk", UNKNOWN) : i.gm_text]);
      });
    });
    p.appendChild(rows.length ? table(["Day", "Id", "Kind", "Status", "Source", "Timestamp", "Truth / confidence / reach", "Player text", "GM text"], rows, [0])
      : h("p", "hint", "No news drafted yet (tools/news.py draft --day N)."));
  }

  // Turns section: applied enclave months (flags first), outside weeks and clock history, from turns.json.
  function turnsPanel(t) {
    var p = panel("Turns (enclave months, outside weeks)");
    if (!t.enclave_months.length && !t.outside_weeks.length) { p.appendChild(h("p", "hint", "No enclave or outside turns applied yet.")); return; }
    t.enclave_months.forEach(function (m) {
      p.appendChild(h("h3", "", "Enclave turn, month " + m.month));
      need(m.ledger && Array.isArray(m.flags) && Array.isArray(m.turns), "turns.json: month " + m.month + " lacks ledger/flags/turns");
      p.appendChild(h("p", m.flags.length ? "bad" : "ok", m.flags.length ? m.flags.map(function (f) { return f.enclave + ": " + f.flag; }).join(" | ") : "No collapse thresholds reached."));
      p.appendChild(h("p", m.ledger.ok ? "ok" : "bad", "Dominion ledger: " + m.ledger.dominion_before + " + " + m.ledger.created + " created - " + m.ledger.destroyed + " spent/wasted = " + m.ledger.dominion_after + (m.ledger.ok ? " (PASS)" : " (FAIL)")));
      p.appendChild(table(["#", "Enclave", "Internal", "External", "Dominion", "Cohesion", "Trouble"], m.turns.map(function (r) {
        var ext = r.external_actions.map(function (x) { return x.result.summary; }).join("; ") || "none";
        return [String(r.order_idx + 1), r.enclave_id, r.internal_action.result.summary, ext, r.before.dominion + " → " + r.after.dominion,
          r.before.cohesion + " → " + r.after.cohesion, r.before.trouble + " → " + r.after.trouble];
      }), [0]));
    });
    t.outside_weeks.forEach(function (w) {
      p.appendChild(h("h3", "", "Outside, week " + w.week));
      p.appendChild(h("p", w.flags.length ? "bad" : "ok", w.flags.length ? w.flags.map(function (f) { return f.flag; }).join(" | ") : "No decision flags."));
    });
    if (t.clock_history.length) p.appendChild(table(["Clock", "Week", "Before", "After", "Reason"], t.clock_history.map(function (c) {
      return [c.clock, String(c.week), String(c.before), String(c.after), c.reason];
    }), [1, 2, 3]));
  }

  // Today card (weather.json, real Baltimore weather for the campaign date): conditions, sun, twilight, moon, a 3-day
  // look-ahead and the hourly strip. An unloaded table shows a visible warning; a malformed export throws.
  function clk(iso) { if (iso === null) return "none"; var m = /T(\d\d):(\d\d)/.exec(iso); need(m, "weather: bad time " + iso); var hh = +m[1]; return ((hh % 12) || 12) + ":" + m[2] + (hh < 12 ? " am" : " pm"); }
  function weatherPanel(w) {
    var p = panel("Today: Day " + w.day + " (sky and sun)");
    if (!w.loaded) { p.appendChild(h("p", "bad", "No weather loaded. Run tools/weather.py fetch && tools/weather.py load, then publish.")); return; }
    var t = w.today;
    need(t && t.day === w.day && typeof t.summary === "string" && Array.isArray(w.lookahead) && w.lookahead.length === 3 && Array.isArray(w.hours) && w.hours.length >= 23, "weather.json: today/lookahead/hours malformed");
    p.appendChild(h("p", "lead", t.weekday + " " + t.date + " · " + t.summary));
    p.appendChild(table(["Hi / lo", "Rain", "Wind / gust", "Cloud", "Sunrise", "Sunset", "Civil twilight", "Nautical twilight", "Moon", "Moonrise / set"], [[
      Math.round(t.hi_f) + " / " + Math.round(t.lo_f) + " °F", t.precip_in.toFixed(2) + " in", Math.round(t.wind_mph) + " / " + Math.round(t.gust_mph) + " mph", t.cloud_pct + "%",
      clk(t.sunrise), clk(t.sunset), clk(t.civil_dawn) + " to " + clk(t.civil_dusk), clk(t.nautical_dawn) + " to " + clk(t.nautical_dusk),
      t.moon_phase + ", " + t.moon_illum_pct + "% lit", clk(t.moonrise) + " / " + clk(t.moonset)]]));
    p.appendChild(h("h3", "", "Next 3 days"));
    p.appendChild(table(["Day", "Date", "Summary", "Hi / lo °F", "Rain in", "Sunset", "Moon"], w.lookahead.map(function (d) {
      return [String(d.day), d.weekday.slice(0, 3) + " " + d.date, d.summary, Math.round(d.hi_f) + " / " + Math.round(d.lo_f), d.precip_in.toFixed(2), clk(d.sunset), d.moon_phase + " " + d.moon_illum_pct + "%"];
    }), [0, 4]));
    var hd = h("details", "hourly");
    hd.appendChild(h("summary", "", "Hour by hour"));
    p.appendChild(hd);
    hd.appendChild(table(["Time", "°F", "Feels", "Sky", "Cloud %", "Rain in", "Wind / gust mph", "Humidity %"], w.hours.map(function (r) {
      return [clk(r.time), String(Math.round(r.temp_f)), String(Math.round(r.apparent_f)), r.weather_text, String(Math.round(r.cloud_pct)), r.precip_in.toFixed(2), Math.round(r.wind_mph) + " / " + Math.round(r.wind_gust_mph), String(Math.round(r.humidity_pct))];
    }), [1, 2, 4, 5, 7]));
    p.appendChild(h("p", "hint", "Source: " + w.provenance.source + "; retrieved " + w.provenance.retrieved + "; sky by " + w.provenance.astro_method + ". Campaign day N = 2025-09-01 + N-1."));
  }

  // House rules (gm/rules_config.json house_rules): each rule with its source. Shown on the dashboard and above the Bestiary.
  function houseRulesPanel(d) {
    var p = panel("House rules");
    if (!d.rules.length) p.appendChild(h("p", "hint", "No house rules."));
    d.rules.forEach(function (r) {
      need(typeof r.id === "string" && typeof r.rule === "string" && typeof r.source === "string", "house_rules: bad rule " + r.id);
      p.appendChild(h("p", "", r.rule + " (" + r.source + ")"));
    });
  }

  // Bestiary: every zombie profile (GM only) with its AI illustration when one is recorded. Click an image to enlarge.
  function bestiaryPanel(b) {
    var p = panel("Bestiary (zombie profiles)");
    var more = h("p", "hint"), ml = h("a", "", "Full stat blocks, comparison table and what a horde is: Zombies page"); ml.href = "zombies.html"; more.appendChild(ml); p.appendChild(more);
    var grid = h("div", "bestiary");
    b.profiles.forEach(function (z) {
      need(typeof z.id === "string" && typeof z.name === "string" && "art" in z, "bestiary: bad profile " + z.id);
      var card = h("article", "beast");
      if (z.art) {
        var fig = h("figure", "portrait");
        fig.appendChild(Portrait.element(z.art, "", "", z.name));
        fig.appendChild(h("figcaption", "", z.art.caption));
        fig.addEventListener("click", function () { Portrait.lightbox(z.art, "", z.name); });
        card.appendChild(fig);
      }
      var ct = h("h3"); ct.appendChild(BestiaryLink.link(z.id, z.name)); ct.appendChild(document.createTextNode(" (" + z.kind + ")")); card.appendChild(ct);
      var stat = [z.hd !== null ? "HD " + z.hd : null, z.hp !== null ? "HP " + z.hp : null, "AC " + (z.ac === null ? "none" : z.ac),
        z.atk === null ? "no attack" : "atk " + signed(z.atk) + " " + z.dmg, z.move_m === null ? null : "move " + z.move_m + " m",
        "morale " + z.morale, "skill " + z.skill, "save " + z.save].filter(Boolean).join(" · ");
      card.appendChild(h("p", "lead", stat));
      card.appendChild(h("p", "", z.text));
      need(typeof z.behaviour === "string" && z.behaviour, "bestiary: no behaviour note for " + z.id);
      card.appendChild(h("p", "hint", "Behaviour: " + z.behaviour));
      card.appendChild(h("p", "hint", "In light: " + BestiaryLink.lightLine(z)));
      grid.appendChild(card);
    });
    p.appendChild(grid);
  }

  // ---- party and world overview (everything below is read from the published GM exports, nothing is authored here) ----
  function pcList(cs) {
    var pcs = cs.characters.filter(function (c) { return c.status === "pc"; });
    pcs.forEach(function (c) { need(c.attributes && c.hp && c.stress && c.system_strain && c.saves && typeof c.location === "string" && Array.isArray(c.readied), "PC " + c.id + " lacks stats"); });
    return pcs;
  }
  function siteOf(loc, id) { var s = loc.sites.filter(function (x) { return x.id === id; })[0]; need(s, "locations.json: no site " + id); return s; }
  function zlabel(ward, loc) { var a = loc.split(":"); return a[0] + " " + a[1] + " (" + zoneName(ward, a[0], a[1]) + ")"; }

  // The party: one row per PC with the basic sheet numbers.
  function partyPanel(cs, ward) {
    var p = panel("The party (" + cs.length + " PCs)");
    if (!cs.length) { p.appendChild(h("p", "bad", "No claimed PCs in characters.json: the party is empty.")); return; }
    p.appendChild(table(["PC", "Lv", "Where", "HP", "Strain", "Stress", "AC", "Atk", "Saves P/E/M/L", "STR", "DEX", "CON", "INT", "WIS", "CHA", "Skills", "Gear", "Wounds"], cs.map(function (c) {
      var nm = h("a", "", c.name); nm.href = "characters.html?id=" + encodeURIComponent(c.id);
      var who = h("span"); who.appendChild(nm); who.appendChild(document.createTextNode(" (" + c.player + ")"));
      var hp = h("span", c.hp.max && c.hp.current / c.hp.max <= 0.34 ? "bad" : "", c.hp.current + "/" + c.hp.max);
      var wounds = c.major_injuries.concat(c.conditions);
      var gear = c.readied.map(function (i) { return i.item + (i.qty > 1 ? " x" + i.qty : ""); }).join(", ");
      return [who, String(c.level), zlabel(ward, c.location), hp, (c.system_strain.current + c.system_strain.permanent) + "/" + c.system_strain.max,
        c.stress.current + "/" + c.stress.max, String(c.ac), signed(c.base_attack),
        SAVES.map(function (k) { return c.saves[k] + "+"; }).join(" "),
        ].concat(ATTRS.map(function (a) { return c.attributes[a].score + " (" + signed(c.attributes[a].mod) + ")"; })).concat([
        Object.keys(c.skills).filter(function (k) { return c.skills[k] > 0; }).sort().map(function (k) { return k + " " + c.skills[k]; }).join(", ") || "none",
        gear || "nothing readied", wounds.length ? h("span", "bad", wounds.join("; ")) : "none"]);
    }), [1, 3, 4, 5, 6]));
    p.appendChild(h("p", "hint", "HP, strain (current + permanent) and stress as current/max. AC and attack are from the character export; wounds are major injuries and conditions."));
  }

  // Where the party is: place, room, threats at that place, ward support, and the table-map button.
  function herePanel(loc, ward, k) {
    var s = siteOf(loc, loc.party.site_id), z = s.zombies;
    var p = panel("Where they are", true);
    p.appendChild(h("p", "lead", s.name + " (" + s.id + ") · room " + loc.party.zone + " (" + loc.party.zone_name + ")"));
    p.appendChild(h("p", "", s.category + " · " + s.region.name + (s.region.county ? ", " + s.region.county : "")));
    p.appendChild(h("p", "", z ? "Zombies here: " + z.groups + " groups; " + z.dormant + " dormant, " + z.awake + " awake." : "No zombie setup recorded for this place."));
    var site = ward.sites.filter(function (x) { return x.site_id === s.id; })[0];
    if (site) {
      need(site.clocks && "support_status" in site.clocks && "maintenance_due_day" in site.clocks, "ward.json: site " + s.id + " lacks support_status/maintenance_due_day");
      p.appendChild(h("p", "", "Ward support: " + site.clocks.support_status + "; maintenance due day " + site.clocks.maintenance_due_day + " (" + (site.clocks.maintenance_due_day - k.day) + " days from now). Rooms visited: " + k.visited.join(", ") + "."));
    }
    var tm = h("a", "", "Open table map"); tm.href = "table.html?site=" + encodeURIComponent(s.id);
    tm.style.cssText = "display:inline-block;background:var(--gm);color:#1a1200;font:700 1rem 'SF Mono',Menlo,monospace;padding:10px 18px;text-decoration:none";
    p.appendChild(tm);
  }

  // World numbers: day and date, the people count, zombie count and place/threat tallies.
  function worldPanel(e, loc, weather, newsEx) {
    var p = panel("The world in numbers", true), P = e.population;
    var known = loc.sites.filter(function (x) { return x.known_day !== null; }).length, visited = loc.sites.filter(function (x) { return x.visited_day !== null; }).length;
    var tracked = loc.sites.filter(function (x) { return x.zombies; }), groups = 0, dormant = 0, awake = 0;
    tracked.forEach(function (x) { groups += x.zombies.groups; dormant += x.zombies.dormant; awake += x.zombies.awake; });
    var day = newsEx.days.filter(function (d) { return d.day === e.day; })[0];
    var newsLine = day ? day.items.filter(function (i) { return i.approved; }).length + " of " + day.items.length + " approved" : "no items drafted";
    p.appendChild(table(["Quantity", "Value"], [
      ["Campaign day", e.day + (weather.loaded ? " (" + weather.today.weekday + " " + weather.today.date + ")" : "")],
      ["Population before the outbreak", String(P.original)], ["Living (uninfected + bitten)", String(P.living_uninfected_plus_bitten)],
      ["Organized / dispersed living", P.organized + " / " + P.dispersed], ["Zombies (total)", String(P.zombies_total)], ["Permanently dead", String(P.permanently_dead)],
      ["Places: known / travelled to / in play area", known + " / " + visited + " / " + loc.sites.length],
      ["Where the party is now", loc.party.site_id + " (counts as known, not as travelled to: a visit is recorded only when the party moves to another place)"],
      ["Zombie groups at prepared places", groups + " in " + tracked.length + " places (" + dormant + " dormant, " + awake + " awake)"],
      ["Enclaves", String(e.enclaves.length)], ["Today's news (day " + e.day + ")", newsLine]
    ], [1]));
    var allOk = e.validators.every(function (v) { return v.ok; });
    p.appendChild(h("p", allOk ? "ok" : "bad", allOk ? "Population validators pass." : "VALIDATOR FAILURE - do not trust the numbers above."));
  }

  function clocksPanel(e) {
    var pc = panel("Outside clocks (0-" + CLOCK_MAX + ")", true);
    Object.keys(e.external.clocks).forEach(function (name) {
      var v = e.external.clocks[name], row = h("div", "clock");
      row.appendChild(h("span", "", name.replace("_", " ")));
      var b = bar(v, CLOCK_MAX);
      if (v / CLOCK_MAX >= 0.5) b.className = "bar low";
      row.appendChild(b);
      row.appendChild(h("span", "n", v + "/" + CLOCK_MAX));
      pc.appendChild(row);
    });
    pc.appendChild(h("h3", "", "External strands"));
    pc.appendChild(table(["Strand", "Influence", "Goal"], e.external.strands.map(function (s) { return [s.id, String(s.influence), s.goal]; }), [1]));
    pc.appendChild(h("p", "hint", "Outside: power " + e.external.power + ", cohesion " + e.external.cohesion + ", dominion " + e.external.dominion + ", trouble " + e.external.trouble));
  }

  function enclavesPanel(e) {
    var pe = panel("Enclaves (" + e.enclaves.length + ")");
    pe.appendChild(table(["Enclave", "Pop", "Power", "Cohesion", "Trouble", "Problems", "Goal"], e.enclaves.map(function (x) {
      return [x.name, String(x.population), x.power + " (d" + x.action_die + ")", String(x.cohesion), String(x.trouble),
        x.problems.map(function (p) { return p.name + " " + p.points; }).join("; ") || "none", x.goal];
    }), [1, 2, 3, 4]));
  }

  // What's next: dated things coming up, all computed from the exports (maintenance, sleeper cohorts, weather, news to approve).
  function nextPanel(e, loc, ward, k, weather, newsEx) {
    var p = panel("What's next"), items = [];
    var site = ward.sites.filter(function (x) { return x.site_id === loc.party.site_id; })[0];
    if (site) items.push([site.clocks.maintenance_due_day, "Ward maintenance due at " + loc.party.site_id + " (support " + site.clocks.support_status + ")"]);
    Object.keys(e.cohorts).forEach(function (id) {
      var c = e.cohorts[id];
      if (c.scheduled_day !== null && c.scheduled_day >= e.day) items.push([c.scheduled_day, "Sleeper cohort " + id + " scheduled (" + (c.pregens ? c.pregens.length + " pregens" : c.population) + ")"]);
    });
    if (weather.loaded) weather.lookahead.forEach(function (d) { items.push([d.day, d.summary + ", " + Math.round(d.hi_f) + "/" + Math.round(d.lo_f) + " F, sunset " + clk(d.sunset) + ", moon " + d.moon_phase]); });
    items.sort(function (a, b) { return a[0] - b[0]; });
    p.appendChild(table(["Day", "In days", "What"], items.map(function (i) { return [String(i[0]), String(i[0] - e.day), i[1]]; }), [0, 1]));
    var open = 0;
    newsEx.days.forEach(function (d) { d.items.forEach(function (i) { if (!i.optional && !i.approved && d.day >= e.day) open++; }); });
    p.appendChild(h("p", open ? "tag" : "ok", open ? open + " required news item(s) for day " + e.day + " onward not yet approved (see Daily news below)." : "No required news items waiting for approval."));
  }

  function dashboard(by) {
    var e = by.enclaves, log = by.log, ward = by.ward, k = mainParty(ward).knowledge, loc = by.locations;
    need(loc.party && typeof loc.party.site_id === "string" && Array.isArray(loc.sites), "locations.json: party/sites missing");
    need(loc.party.day === k.day && loc.party.site_id === k.site_id, "locations.json party (" + loc.party.site_id + " day " + loc.party.day + ") disagrees with ward.json (" + k.site_id + " day " + k.day + ")");
    var pcs = pcList(by.characters);
    setClock(ward, "party in " + loc.party.zone_name + ", " + siteOf(loc, loc.party.site_id).name + (by.weather.loaded ? " · " + by.weather.today.weekday + " " + by.weather.today.date : ""));
    partyPanel(pcs, ward);
    herePanel(loc, ward, k);
    worldPanel(e, loc, by.weather, by.news);
    weatherPanel(by.weather);
    clocksPanel(e);
    enclavesPanel(e);
    nextPanel(e, loc, ward, k, by.weather, by.news);

    // Reference and logs: kept, but out of the way.
    section("Daily news (all items, GM view)", function () { newsPanel(by.news); });
    section("Turns (enclave months, outside weeks)", function () { turnsPanel(by.turns); });
    section("Sleeper cohorts and population detail", function () {
      var pw = panel("Sleeper cohorts");
      pw.appendChild(table(["Cohort", "Scheduled day", "People", "Status", "Support"], Object.keys(e.cohorts).sort().map(function (id) {
        var c = e.cohorts[id];
        var pop = c.pregens ? c.pregens.length + " pregens" : c.population;
        return [id, c.scheduled_day === null ? h("span", "unk", UNKNOWN) : String(c.scheduled_day), String(pop),
          c.status === undefined ? "awake" : c.status, c.support === undefined ? "—" : c.support];
      }), [1, 2]));
      var pp = panel("Population conservation"), P = e.population;
      pp.appendChild(table(["Quantity", "Value"], [
        ["Original", P.original], ["Escaped", P.escaped], ["Living (uninfected + bitten)", P.living_uninfected_plus_bitten],
        ["Bitten subset", unknownOr(P.bitten_subset)], ["Zombies total", P.zombies_total], ["Zombie age buckets", unknownOr(P.zombie_age_buckets)],
        ["Permanently dead", P.permanently_dead], ["New arrivals", P.new_arrivals], ["Organized", P.organized], ["Dispersed", P.dispersed]
      ].map(function (r) { return [r[0], r[1] instanceof Node ? r[1] : String(r[1])]; }), [1]));
      pp.appendChild(table(["Check", "Verdict", "Detail"], e.validators.map(function (v) {
        return [v.name, h("span", v.ok ? "ok" : "bad", v.ok ? "PASS" : "FAIL"), JSON.stringify(v.detail)];
      })));
    });
    section("Recent rolls and events (session log)", function () { logPanels(log); });
    section("Bestiary (zombie profiles)", function () { need(Array.isArray(by.bestiary.profiles), "bestiary.json: profiles missing"); bestiaryPanel(by.bestiary); });
    section("House rules", function () { need(Array.isArray(by.house_rules.rules), "house_rules.json: rules missing"); houseRulesPanel(by.house_rules); });
  }

  // Last 50 rolls and events from log.json.
  function logPanels(log) {
    var pr = panel("Recent rolls (last 50)", true);
    var rolls = log.rolls.slice(-50).reverse();
    pr.appendChild(rolls.length ? table(["#", "When", "Expr", "Dice", "Total", "Label", "Source"], rolls.map(function (r) {
      return [String(r.id), r.ts, r.expr, JSON.stringify(r.dice), String(r.total), r.label || "", h("span", "tag src-" + r.source, r.source)];
    }), [0, 4]) : h("p", "hint", "No rolls logged."));
    var pv = panel("Recent events (last 50)", true);
    // Events from the demo party (ward/city demo runs) are tagged "demo" and greyed; hidden by default.
    var demoCount = log.events.filter(function (x) { return x.party === "demo"; }).length;
    var tog = h("label", "hint");
    var cb = h("input");
    cb.type = "checkbox";
    cb.checked = true;
    tog.appendChild(cb);
    tog.appendChild(document.createTextNode(" hide demo (" + demoCount + " demo-party event" + (demoCount === 1 ? "" : "s") + ")"));
    pv.appendChild(tog);
    var evBox = h("div");
    pv.appendChild(evBox);
    function drawEvents() {
      evBox.textContent = "";
      var list = log.events.filter(function (x) { return !(cb.checked && x.party === "demo"); }).slice(-50).reverse();
      if (!list.length) { evBox.appendChild(h("p", "hint", "No events to show.")); return; }
      var t = table(["#", "When", "Day", "Command", "Args", "Party"], list.map(function (x) {
        var party = x.party === "demo" ? h("span", "tag demo", "demo") : document.createTextNode(x.party || "");
        return [String(x.id), x.ts, String(x.day), x.cmd, JSON.stringify(x.args), party];
      }), [0, 2]);
      var trs = t.querySelectorAll("tr");
      list.forEach(function (x, i) { if (x.party === "demo") trs[i + 1].className = "demo-row"; });
      evBox.appendChild(t);
    }
    cb.addEventListener("change", drawEvents);
    drawEvents();
    pv.appendChild(h("p", "hint", "Events carry no source tag in the database; the source tag (script / player_reported / web) is recorded on rolls."));
  }

  // ---------------- characters ----------------
  function gmField(parent, label, text) {
    var d = h("div", "gmfield");
    d.appendChild(h("b", "", label));
    d.appendChild(h("span", "badge", "GM"));
    d.appendChild(h("div", "notes", text));
    parent.appendChild(d);
  }
  function sect(parent, title) { parent.appendChild(h("h3", "", title)); }
  function items(list) {
    return table(["Item", "Qty", "Enc"], list.length ? list.map(function (i) { return [i.item, String(i.qty), String(i.enc * i.qty)]; }) : [["nothing", "", ""]], [1, 2]);
  }

  var portraits = {};   // id -> {path, caption} from the player data/portraits.json (relative to the site root)

  function showSheet(c, ward) {
    var s = document.getElementById("sheet");
    s.textContent = "";
    var t = h("h2", "", c.name);
    t.appendChild(h("span", "badge", "GM"));
    s.appendChild(t);
    var ident = [c.gender ? c.gender.charAt(0).toUpperCase() + c.gender.slice(1) : "", c.race_ethnicity || "", c.pronouns || ""].filter(Boolean).join(" \u00b7 ");
    if (ident) s.appendChild(h("p", "lead identity", ident));
    if (portraits[c.id]) {
      var fig = h("figure", "portrait");
      fig.appendChild(Portrait.element(portraits[c.id], "../", "", c.name));
      fig.appendChild(h("figcaption", "", portraits[c.id].caption));
      fig.addEventListener("click", function () { Portrait.lightbox(portraits[c.id], "../", c.name); });
      s.appendChild(fig);
    }
    s.appendChild(h("p", "lead", "Level " + c.level + " " + c.background + " / " + c.occupation_text + ", age " + c.age + ", XP " + c.xp +
      " - " + (c.player ? "played by " + c.player : c.status)));
    var site = c.location.split(":")[0], zone = c.location.split(":")[1];
    s.appendChild(h("p", "lead", "Location: " + c.location + " (" + zoneName(ward, site, zone) + ") · status: " + c.status + " · id: " + c.id));

    sect(s, "Secrets");
    var secrets = Object.keys(c.gm_secrets || {});
    secrets.forEach(function (k) { gmField(s, k, String(c.gm_secrets[k])); });
    if (!secrets.length) s.appendChild(h("p", "hint", "None recorded."));
    sect(s, "GM notes");
    if (c.notes_gm) gmField(s, "notes_gm", c.notes_gm); else s.appendChild(h("p", "hint", "None."));

    sect(s, "Attributes");
    var g = h("div", "grid attrs");
    ATTRS.forEach(function (a) {
      var st = h("div", "stat");
      st.appendChild(h("b", "", String(c.attributes[a].score)));
      st.appendChild(h("span", "", a.toUpperCase() + " " + signed(c.attributes[a].mod)));
      g.appendChild(st);
    });
    s.appendChild(g);

    sect(s, "Condition");
    var v = h("div", "grid vitals");
    [["Hit points", c.hp.current, c.hp.max], ["System strain", c.system_strain.current + c.system_strain.permanent, c.system_strain.max],
      ["Stress", c.stress.current, c.stress.max]].forEach(function (x) {
      var d = h("div", "vital"), lab = h("div", "lab");
      lab.appendChild(h("span", "", x[0]));
      lab.appendChild(h("span", "", x[1] + " / " + x[2]));
      d.appendChild(lab);
      d.appendChild(bar(x[1], x[2]));
      v.appendChild(d);
    });
    s.appendChild(v);
    if (c.conditions.length) s.appendChild(h("p", "over", "Conditions: " + c.conditions.join(", ")));
    if (c.major_injuries.length) s.appendChild(h("p", "over", "Major injuries: " + c.major_injuries.join(", ")));

    sect(s, "Defence and saves");
    var d = h("div", "grid attrs");
    [["AC", c.ac], ["Base attack", signed(c.base_attack)]].concat(
      SAVES.map(function (k) { return [k + " save", c.saves[k] + "+"]; })).forEach(function (p) {
      var st = h("div", "stat");
      st.appendChild(h("b", "", String(p[1])));
      st.appendChild(h("span", "", p[0]));
      d.appendChild(st);
    });
    s.appendChild(d);

    sect(s, "Skills, edges, foci");
    Object.keys(c.skills).sort().forEach(function (k) { s.appendChild(h("span", "pill", k + " " + c.skills[k])); });
    s.appendChild(h("br"));
    c.edges.forEach(function (e) { s.appendChild(h("span", "pill", e)); });
    var fu = h("ul", "plain");
    c.foci.forEach(function (f) { fu.appendChild(h("li", "", f.name + " " + f.level + (f.text ? " - " + f.text : ""))); });
    s.appendChild(fu);

    sect(s, "Weapons");
    s.appendChild(table(["Weapon", "Attack", "Damage", "Shock"], c.weapons.map(function (w) {
      return [w.name + (w.range ? " (" + w.range + ")" : "") + (w.ammo ? " ammo " + w.ammo : ""), signed(w.attack_bonus), w.damage, w.shock];
    }), [1, 2, 3, 4]));
    GMAttack.mount(s, c);   // GM-only roller with the situational modifiers (gm_attack.js); rolls go to the roll tray
    sect(s, "Readied");
    s.appendChild(items(c.readied));
    sect(s, "Stowed");
    s.appendChild(items(c.stowed));
    s.appendChild(h("p", "lead", "Money: " + c.money));
    if (c.important_people.length) { sect(s, "Important people"); s.appendChild(h("p", "", c.important_people.join("; "))); }
    sect(s, "Player notes");
    s.appendChild(h("div", "notes", c.notes_player || ""));
    sect(s, "Provenance");
    s.appendChild(h("p", "hint", JSON.stringify(c.provenance)));
  }

  function characters(cs, ward) {
    setClock(ward, cs.characters.length + " characters (PCs, NPCs and unclaimed)");
    DiceUI.mountTray();   // GM roll tray (dice.js + dice_ui.js); a missing script throws into the FAILED banner
    main.textContent = "";
    var roster = h("section"), sheet = h("section");
    roster.id = "roster"; sheet.id = "sheet";
    main.appendChild(roster); main.appendChild(sheet);
    var cards = [];
    // Claimed PCs first, then NPCs, then unclaimed; export order kept within each group.
    var rank = { pc: 0, npc: 1, unclaimed: 2 };
    cs.characters = cs.characters.map(function (c, i) { return [c, i]; }).sort(function (a, b) {
      return ((rank[a[0].status] ?? 3) - (rank[b[0].status] ?? 3)) || (a[1] - b[1]);
    }).map(function (p) { return p[0]; });
    cs.characters.forEach(function (c) {
      need(typeof c.id === "string" && c.attributes && c.hp && c.saves && c.location && c.gm_secrets !== undefined, "character " + c.id + " lacks required GM fields");
      var b = h("button", "card");
      b.type = "button";
      if (portraits[c.id]) b.appendChild(Portrait.element(portraits[c.id], "../", "thumb", c.name));
      b.appendChild(h("span", "nm", c.name));
      b.appendChild(h("span", "sub", c.occupation_text));
      b.appendChild(h("span", "tag " + (c.status === "pc" ? "pc" : ""), c.status === "pc" ? c.player : c.status));
      if (c.gm_secrets && c.gm_secrets.immune) b.appendChild(h("span", "badge", "GM: immune"));
      b.appendChild(bar(c.hp.current, c.hp.max));
      b.addEventListener("click", function () {
        cards.forEach(function (x) { x.classList.remove("selected"); });
        b.classList.add("selected");
        showSheet(c, ward);
      });
      cards.push(b);
      roster.appendChild(b);
    });
    var want = new URLSearchParams(location.search).get("id");
    var idx = want ? cs.characters.map(function (c) { return c.id; }).indexOf(want) : 0;
    if (idx < 0) throw new Error("no character with id " + want);
    cards[idx].click();
  }

  // ---------------- boot ----------------
  var page = document.body.getAttribute("data-page");
  var jobs = { index: ["enclaves", "log", "ward", "news", "turns", "bestiary", "house_rules", "weather", "characters", "locations"], characters: ["characters", "ward"] }[page];
  if (!jobs) { fail("unknown page " + page); return; }
  Promise.all(jobs.map(getJSON)).then(function (r) {
    var by = {};
    jobs.forEach(function (n, i) { by[n] = r[i]; });
    need(Array.isArray(by.ward.sites) && Array.isArray(by.ward.parties), "ward.json: sites/parties missing");
    if (page === "index") { validateEnclaves(by.enclaves); need(Array.isArray(by.log.events) && Array.isArray(by.log.rolls), "log.json: events/rolls missing"); need(Array.isArray(by.turns.enclave_months) && Array.isArray(by.turns.outside_weeks) && Array.isArray(by.turns.clock_history), "turns.json: enclave_months/outside_weeks/clock_history missing"); need(Array.isArray(by.characters.characters), "characters.json: characters missing"); dashboard(by); }
    else if (page === "characters") { need(Array.isArray(by.characters.characters), "characters.json: characters missing"); return Portrait.load("../data/portraits.json").then(function (p) { portraits = p; characters(by.characters, by.ward); }); }
    else fail("unknown page " + page);
  }).catch(function (e) { fail(e.message); });
})();
