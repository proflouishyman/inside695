// GM pages (index, characters, ward). Reads ONLY the GM exports in data/ written by tools/publish.py:
//   characters.json, enclaves.json, log.json, ward.json (schemas inside695.gm.*/1).
// Every export is schema-checked on read; any mismatch or fetch failure shows a visible FAILED banner and renders nothing.
// All text goes through textContent (never innerHTML).
(function () {
  "use strict";
  var SCHEMAS = { characters: "inside695.gm.characters/1", enclaves: "inside695.gm.enclaves/1", log: "inside695.gm.log/1", ward: "inside695.gm.ward/1", news: "inside695.gm.news/1", turns: "inside695.gm.turns/1" };
  var UNKNOWN = "—unknown—";
  var ATTRS = ["str", "dex", "con", "int", "wis", "cha"];
  var SAVES = ["physical", "evasion", "mental", "luck"];
  var CLOCK_MAX = 12;
  var main = document.getElementById("main");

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
    main.appendChild(p);
    return p;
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

  function dashboard(e, log, ward, newsEx, turnsEx) {
    var k = mainParty(ward).knowledge;
    setClock(ward, "party in " + k.party_location + " (" + zoneName(ward, k.site_id, k.party_location) + ")");

    var pc = panel("Outside clocks (0–" + CLOCK_MAX + ")", true);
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

    var pp = panel("Population conservation", true);
    var P = e.population;
    pp.appendChild(table(["Quantity", "Value"], [
      ["Original", P.original], ["Escaped", P.escaped], ["Living (uninfected + bitten)", P.living_uninfected_plus_bitten],
      ["Bitten subset", unknownOr(P.bitten_subset)], ["Zombies total", P.zombies_total], ["Zombie age buckets", unknownOr(P.zombie_age_buckets)],
      ["Permanently dead", P.permanently_dead], ["New arrivals", P.new_arrivals], ["Organized", P.organized], ["Dispersed", P.dispersed]
    ].map(function (r) { return [r[0], r[1] instanceof Node ? r[1] : String(r[1])]; }), [1]));
    pp.appendChild(h("h3", "", "Validators"));
    pp.appendChild(table(["Check", "Verdict", "Detail"], e.validators.map(function (v) {
      return [v.name, h("span", v.ok ? "ok" : "bad", v.ok ? "PASS" : "FAIL"), JSON.stringify(v.detail)];
    })));
    var allOk = e.validators.every(function (v) { return v.ok; });
    pp.appendChild(h("p", allOk ? "ok" : "bad", allOk ? "All validators pass." : "VALIDATOR FAILURE - do not trust the numbers above."));

    var pe = panel("Enclaves (" + e.enclaves.length + ")");
    pe.appendChild(table(["Enclave", "Pop", "Power", "Cohesion", "Trouble", "Problems", "Features", "Goal", "Stocks"], e.enclaves.map(function (x) {
      var stock = h("span");
      if (x.stock === null || x.stock === undefined) stock.appendChild(h("span", "unk", UNKNOWN));
      else Object.keys(x.stock).forEach(function (s, i) {
        if (i) stock.appendChild(document.createTextNode("; "));
        stock.appendChild(document.createTextNode(s.replace(/_/g, " ") + ": "));
        stock.appendChild(unknownOr(x.stock[s]));
      });
      return [x.name, String(x.population), x.power + " (d" + x.action_die + ")", String(x.cohesion), String(x.trouble),
        x.problems.map(function (p) { return p.name + " " + p.points; }).join("; "), x.features.join("; "), x.goal, stock];
    }), [1, 2, 3, 4]));

    turnsPanel(turnsEx);

    var pw = panel("Sleeper cohorts and ward support", true);
    var site = ward.sites.filter(function (s) { return s.site_id === k.site_id; })[0];
    need(site && site.clocks && "support_status" in site.clocks && "maintenance_due_day" in site.clocks, "ward.json: site " + k.site_id + " lacks support_status/maintenance_due_day");
    pw.appendChild(h("p", "", "Ward support: " + site.clocks.support_status + "; maintenance due day " + site.clocks.maintenance_due_day +
      " (" + (site.clocks.maintenance_due_day - k.day) + " days from now)"));
    pw.appendChild(table(["Cohort", "Scheduled day", "People", "Status", "Support"], Object.keys(e.cohorts).sort().map(function (id) {
      var c = e.cohorts[id];
      var pop = c.pregens ? c.pregens.length + " pregens" : c.population;
      return [id, c.scheduled_day === null ? h("span", "unk", UNKNOWN) : String(c.scheduled_day), String(pop),
        c.status === undefined ? "awake" : c.status, c.support === undefined ? "—" : c.support];
    }), [1, 2]));

    newsPanel(newsEx);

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

  function showSheet(c, ward) {
    var s = document.getElementById("sheet");
    s.textContent = "";
    var t = h("h2", "", c.name);
    t.appendChild(h("span", "badge", "GM"));
    s.appendChild(t);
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
    [["AC", c.ac], ["Base attack", signed(c.base_attack)], ["Trauma target", c.trauma_target]].concat(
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
    s.appendChild(table(["Weapon", "Attack", "Damage", "Shock", "Trauma"], c.weapons.map(function (w) {
      return [w.name + (w.range ? " (" + w.range + ")" : "") + (w.ammo ? " ammo " + w.ammo : ""), signed(w.attack_bonus), w.damage, w.shock, w.trauma_die + " x" + w.trauma_mult];
    }), [1, 2, 3, 4]));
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
    main.textContent = "";
    var roster = h("section"), sheet = h("section");
    roster.id = "roster"; sheet.id = "sheet";
    main.appendChild(roster); main.appendChild(sheet);
    var cards = [];
    cs.characters.forEach(function (c) {
      need(typeof c.id === "string" && c.attributes && c.hp && c.saves && c.location && c.gm_secrets !== undefined, "character " + c.id + " lacks required GM fields");
      var b = h("button", "card");
      b.type = "button";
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

  // ---------------- ward ----------------
  var SVGNS = "http://www.w3.org/2000/svg";
  function se(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function wardPage(ward) {
    need(ward.sites.length > 0 && ward.parties.length > 0, "ward.json: no sites or parties");
    setClock(ward);
    var sel = h("select");
    sel.setAttribute("aria-label", "Party");
    ward.parties.forEach(function (p) { var o = h("option", "", p.id); o.value = p.id; sel.appendChild(o); });
    sel.value = "main";
    var holder = h("section", "panel");
    holder.appendChild(h("h2", "", "Party view"));
    holder.appendChild(sel);
    holder.appendChild(h("p", "hint", "Solid amber = visited by the party. Dashed green = seen (what the player map shows as unexplored). Grey outline = fogged, unknown to the party."));
    var svgWrap = h("div");
    holder.appendChild(svgWrap);
    main.appendChild(holder);
    var detail = h("section", "panel");
    main.appendChild(detail);

    function draw() {
      var party = ward.parties.filter(function (p) { return p.id === sel.value; })[0];
      var kn = party.knowledge;
      var site = ward.sites.filter(function (s) { return s.site_id === kn.site_id; })[0];
      need(site, "no site " + kn.site_id + " for party " + party.id);
      svgWrap.textContent = "";
      // The GM sees every zone, so fit the view to the bounding box of all of them.
      var bx0 = Infinity, by0 = Infinity, bx1 = 0, by1 = 0;
      site.zones.forEach(function (z) {
        bx0 = Math.min(bx0, z.layout.x); by0 = Math.min(by0, z.layout.y);
        bx1 = Math.max(bx1, z.layout.x + z.layout.w); by1 = Math.max(by1, z.layout.y + z.layout.h);
      });
      var svg = se("svg", { id: "gmmap", viewBox: (bx0 - 30) + " " + (by0 - 30) + " " + (bx1 - bx0 + 60) + " " + (by1 - by0 + 60), role: "img", "aria-label": "Hospital map with fog" });
      var by = {}, allIds = {};
      site.zones.forEach(function (z) { by[z.id] = z; allIds[z.id] = true; });
      window.CampusBg.draw(svg, allIds, { x0: bx0 - 30, y0: by0 - 30, x1: bx1 + 30, y1: by1 + 30 });
      var visited = {}, seen = {};
      kn.visited.forEach(function (v) { visited[v] = true; });
      site.edges.forEach(function (e) { if (visited[e[0]]) seen[e[1]] = true; if (visited[e[1]]) seen[e[0]] = true; });
      function ctr(z) { return [z.layout.x + z.layout.w / 2, z.layout.y + z.layout.h / 2]; }
      site.edges.forEach(function (e) {
        var a = ctr(by[e[0]]), b = ctr(by[e[1]]);
        svg.appendChild(se("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], "class": "edge" }));
      });
      site.zones.forEach(function (z) {
        var l = z.layout, state = visited[z.id] ? "visited" : seen[z.id] ? "seen" : "fogged";
        var g = se("g");
        g.appendChild(se("rect", { x: l.x, y: l.y, width: l.w, height: l.h, rx: 6, "class": "room " + (state === "visited" ? "" : state) }));
        g.appendChild(se("text", { x: l.x + 12, y: l.y + 24, "class": "zid" }, z.id));
        g.appendChild(se("text", { x: l.x + 38, y: l.y + 24 }, z.name));
        var found = z.discoverables.filter(function (d) { return kn.found.indexOf(d.id) >= 0; }).length;
        g.appendChild(se("text", { x: l.x + 12, y: l.y + l.h - 12, "class": "zflag" },
          state + " · " + found + "/" + z.discoverables.length + " found" + (kn.party_location === z.id ? " · PARTY" : "")));
        svg.appendChild(g);
      });
      var pz = by[kn.party_location];
      need(pz, "party_location " + kn.party_location + " not a zone");
      svg.appendChild(se("circle", { cx: pz.layout.x + pz.layout.w - 24, cy: pz.layout.y + 24, r: 10, "class": "token" }));
      svgWrap.appendChild(svg);

      detail.textContent = "";
      detail.appendChild(h("h2", "", site.title + " · Day " + kn.day + " " + kn.time_of_day));
      detail.appendChild(h("p", "", "Ward support: " + site.clocks.support_status + "; maintenance due day " + site.clocks.maintenance_due_day));
      site.zones.forEach(function (z) {
        var state = visited[z.id] ? "visited" : seen[z.id] ? "seen" : "fogged";
        detail.appendChild(h("h3", "", z.id + " — " + z.name + " [" + state + "]"));
        detail.appendChild(h("p", "", z.scene_feature));
        if (z.gm_notes) gmField(detail, "gm_notes", z.gm_notes);
        if (z.discoverables.length) detail.appendChild(table(["Discoverable", "State", "Player text", "GM note"], z.discoverables.map(function (d) {
          var f = kn.found.indexOf(d.id) >= 0;
          return [d.id, h("span", "disc " + (f ? "found" : "unfound"), f ? "FOUND" : "unfound"), d.player_text, d.gm_note];
        })));
        else detail.appendChild(h("p", "hint", "No discoverables."));
        if (z.inventory.length) detail.appendChild(table(["Inventory", "Qty", "Unit", "Provisional"], z.inventory.map(function (i) {
          return [i.item, String(i.qty), i.unit, i.provisional ? "yes" : "no"];
        }), [1]));
        // Hazards, survivors and exits exist only for expansion zones (optional keys in the GM export).
        (z.hazards || []).forEach(function (hz) {
          var counts = Object.keys(hz.counts).map(function (t) { return hz.counts[t] + " " + t; }).join(", ");
          gmField(detail, "hazard (" + hz.kind + (hz.state !== "none" ? ", " + hz.state : "") + (counts ? ": " + counts : "") + ")",
            hz.summary + " | noise: " + (hz.noise_trigger || "n/a") + " | avoid: " + hz.avoidance + (hz.stat_ref ? " | stats: " + hz.stat_ref : ""));
        });
        (z.npcs || []).forEach(function (n) {
          gmField(detail, "survivor", n.name + ", " + n.age + ", " + n.job + ". Want: " + n.want + " Fear: " + n.fear +
            " True: " + n.true_fact + " Mistaken: " + n.mistaken_belief + " Cooperates because: " + n.reason_to_cooperate + " " + n.gm_notes);
        });
        (z.exits || []).forEach(function (e) { gmField(detail, "exit to the city", e.destination + ". " + e.gm_note); });
      });
    }
    sel.addEventListener("change", draw);
    draw();
  }

  // ---------------- boot ----------------
  var page = document.body.getAttribute("data-page");
  var jobs = { index: ["enclaves", "log", "ward", "news", "turns"], characters: ["characters", "ward"], ward: ["ward"] }[page];
  if (!jobs) { fail("unknown page " + page); return; }
  Promise.all(jobs.map(getJSON)).then(function (r) {
    var by = {};
    jobs.forEach(function (n, i) { by[n] = r[i]; });
    need(Array.isArray(by.ward.sites) && Array.isArray(by.ward.parties), "ward.json: sites/parties missing");
    if (page === "index") { validateEnclaves(by.enclaves); need(Array.isArray(by.log.events) && Array.isArray(by.log.rolls), "log.json: events/rolls missing"); need(Array.isArray(by.turns.enclave_months) && Array.isArray(by.turns.outside_weeks) && Array.isArray(by.turns.clock_history), "turns.json: enclave_months/outside_weeks/clock_history missing"); dashboard(by.enclaves, by.log, by.ward, by.news, by.turns); }
    else if (page === "characters") { need(Array.isArray(by.characters.characters), "characters.json: characters missing"); characters(by.characters, by.ward); }
    else wardPage(by.ward);
  }).catch(function (e) { fail(e.message); });
})();
