// GM interior "module" for ANY site that has zones: a fully lit zone map (no fog) with a click-through room panel. Used by
// interior.html and embedded in the Locations page (locations.js). Reads ONLY one per-site GM export,
// data/interiors/<site>.json (inside695.gm.interior/1: site, parties, rooms, background), already fetched and
// schema-checked by the caller; this file re-checks the pieces it uses.
// Party state is overlay only: party marker, visited/seen badge, live counts. Every text goes through textContent.
// Connectors come from the shared ../assets/ward_layout.js (same code as the player map). Optional floor-plan view
// (../assets/floorplan.js, toggle "Floor plan" | "Connections"). Any contract violation
// throws; the caller shows a FAILED banner.
(function (root) {
  "use strict";
  var SVGNS = "http://www.w3.org/2000/svg";

  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function se(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  // Greedy word wrap; returns at most maxLines lines, the last ending in an ellipsis when text was cut.
  function wrapLines(text, maxChars, maxLines) {
    var words = String(text).split(/\s+/), line = "", lines = [];
    words.forEach(function (w) {
      if ((line + " " + w).trim().length > maxChars && line) { lines.push(line); line = w; } else line = (line + " " + w).trim();
    });
    if (line) lines.push(line);
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…"; }
    return lines;
  }
  function linkOrText(parent, text) {
    var m = /^(https:\/\/\S+)(.*)$/.exec(text);
    if (m) { var a = h("a", "", m[1]); a.href = m[1]; a.target = "_blank"; a.rel = "noopener"; parent.appendChild(a); parent.appendChild(document.createTextNode(m[2])); }
    else parent.appendChild(document.createTextNode(text));
  }

  // ---- floor plan (optional per site): data/floorplans/<site>.json, schema inside695.gm.floorplan/1 (tools/floorplan.py).
  // loadPlan resolves to the export, or to null ONLY when the file does not exist (404: the site has no plan). Any other
  // failure (HTTP error, bad JSON, wrong schema, wrong site) rejects, so a broken plan is a visible FAILED, never a silent fallback.
  var PLAN_SCHEMA = "inside695.gm.floorplan/1", VIEW_KEY = "inside695.interior.view";
  function loadPlan(siteId) {
    return fetch("data/floorplans/" + encodeURIComponent(siteId) + ".json", { cache: "no-store" }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/floorplans/" + siteId + ".json");
      return r.json();
    }).then(function (d) {
      if (d === null) return null;
      need(d && d.schema === PLAN_SCHEMA, "floorplans/" + siteId + ".json: expected schema " + PLAN_SCHEMA);
      need(d.site_id === siteId, "floorplans/" + siteId + ".json describes " + d.site_id);
      return d;
    });
  }
  function checkPlan(plan, site) {
    need(window.FloorPlan, "floorplan.js is not loaded on this page");
    var have = {};
    plan.zones.forEach(function (z) { have[z.zone_id] = z; });
    var missing = site.zones.filter(function (z) { return !have[z.id]; }).map(function (z) { return z.id; });
    need(!missing.length, "floor plan of " + site.site_id + " has no room for zone(s) " + missing.join(", "));
    return have;
  }
  // Saved choice of view (per viewer, this browser). Storage may be blocked; then the page simply forgets the choice.
  function savedView() { try { var v = localStorage.getItem(VIEW_KEY); return v === "plan" || v === "connections" ? v : null; } catch (e) { return null; } }
  function saveView(v) { try { localStorage.setItem(VIEW_KEY, v); } catch (e) { /* blocked storage: choice is not remembered */ } }

  function checkRooms(rooms, site) {
    need(rooms && rooms.schema === "inside695.gm.rooms/1", "interior rooms: expected schema inside695.gm.rooms/1");
    need(rooms.site_id === site.site_id, "interior rooms describe site " + rooms.site_id + ", not " + site.site_id);
    need(rooms.zones.length > 0, "no room descriptions are imported for " + site.site_id + ": run ward.py --site " + site.site_id + " import-descriptions FILE, then tools/publish.py");
    var by = {};
    rooms.zones.forEach(function (z) {
      need(typeof z.id === "string" && typeof z.name === "string" && typeof z.read_aloud === "string", "interior rooms: zone without id/name/read_aloud");
      ["look_closer", "sounds", "exits"].forEach(function (k) { need(Array.isArray(z[k]), "interior rooms zone " + z.id + ": " + k + " must be an array"); });
      var g = z.gm_only;
      need(g && Array.isArray(g.groups) && Array.isArray(g.locks) && Array.isArray(g.keys) && Array.isArray(g.notes) && Array.isArray(g.noise) &&
           Array.isArray(g.earshot_in) && Array.isArray(g.earshot_out) && Array.isArray(g.inventory), "interior rooms zone " + z.id + ": bad gm_only");
      by[z.id] = z;
    });
    // Loud failure: no blank panels. Every zone and every zone named by an edge needs a description row.
    var want = {};
    site.zones.forEach(function (z) { want[z.id] = true; });
    site.edges.forEach(function (e) { want[e[0]] = true; want[e[1]] = true; });
    var missing = Object.keys(want).filter(function (id) { return !by[id]; });
    need(!missing.length, "zone(s) " + missing.join(", ") + " of " + site.site_id + " have no description row (run ward.py --site " + site.site_id + " import-descriptions, then publish)");
    return by;
  }

  // mount(host, opts): opts = {interior (inside695.gm.interior/1), hash: {read(): zoneId|null, write(zoneId|null), onChange(fn)}, partyId, printBase,
//   floorplan (inside695.gm.floorplan/1 from loadPlan, or null/absent = no plan: Connections only, no toggle),
//   view ("plan"|"connections"|absent: explicit request, beats the saved choice; "plan" without a floorplan throws)}
  function mount(host, opts) {
    var interior = opts.interior;
    need(interior && interior.schema === "inside695.gm.interior/1", "expected an inside695.gm.interior/1 export");
    var site = interior.site, ward = { parties: interior.parties };
    need(site && site.site_id === interior.site_id, "interior export has no site " + interior.site_id);
    need(ward.parties.length > 0, "interior export: no parties");
    window.CampusBg.check(interior.background);
    var roomBy = checkRooms(interior.rooms, site);
    need(window.Scene && typeof window.Scene.picker === "function", "assets/scene.js must be loaded before ward_module.js (scene variants)");
    var scenePick = window.Scene.picker(interior.rooms, function () { drawPanel(); });   // null when the site has no variants
    var zoneBy = {};
    site.zones.forEach(function (z) { zoneBy[z.id] = z; });
    var printBase = opts.printBase || ("rooms.html?site=" + encodeURIComponent(site.site_id));
    var hash = opts.hash;
    var plan = opts.floorplan || null, planZones = plan ? checkPlan(plan, site) : null;
    need(opts.view === undefined || opts.view === null || opts.view === "plan" || opts.view === "connections", "view must be plan or connections, got " + opts.view);
    need(!(opts.view === "plan" && !plan), "view=plan requested but " + site.site_id + " has no floor plan");
    // Default: the floor plan when the site has one, else Connections. An explicit request beats the saved choice.
    var view = !plan ? "connections" : (opts.view || savedView() || "plan");
    var fp = null, planSheet = null;

    host.textContent = "";
    var bar = h("div", "wm-bar");
    var sel = h("select"); sel.setAttribute("aria-label", "Party");
    ward.parties.forEach(function (p) { var o = h("option", "", "party: " + p.id); o.value = p.id; sel.appendChild(o); });
    sel.value = opts.partyId || "main";
    need(ward.parties.some(function (p) { return p.id === sel.value; }), "no party " + sel.value);
    bar.appendChild(sel);
    var viewBtns = {};
    if (plan) {
      var tg = h("span", "wm-viewtoggle"); tg.setAttribute("role", "group"); tg.setAttribute("aria-label", "View");
      [["plan", "Floor plan"], ["connections", "Connections"]].forEach(function (v) {
        var b = h("button", "wm-view", v[1]); b.type = "button"; b.dataset.view = v[0];
        b.addEventListener("click", function () { setView(v[0]); });
        tg.appendChild(b); viewBtns[v[0]] = b;
      });
      bar.appendChild(tg);
    }
    var totals = h("span", "wm-totals"); bar.appendChild(totals);
    host.appendChild(bar);
    if (interior.background.layout_source === "auto") host.appendChild(h("p", "wm-autonote", "auto layout: no gm/sites/" + site.site_id + "_layout.json, so the rooms sit on a grid and there is no campus background."));
    var hint = h("p", "hint"); host.appendChild(hint);
    var HINTS = {
      connections: "Every room is shown lit. Overlays only: green dot = party here, visited / seen badge, live counts. Click a room for its module panel (Esc closes). Padlock = locked entry; dashed line = reachable only through a lock.",
      plan: "Module-style floor plan: every room is shown, nothing is fogged. P = party here, red number = zombies, found a/b = discoverables the selected party has found. Click a room for its module panel (Esc closes); click a stair or bridge symbol to jump to its sheet."
    };
    var body = h("div", "wm-body");
    var mapWrap = h("div", "wm-map"), panel = h("aside", "wm-panel");
    panel.setAttribute("id", "wm-panel"); panel.setAttribute("aria-live", "polite");
    body.appendChild(mapWrap); body.appendChild(panel); host.appendChild(body);

    var selected = null;

    function party() { return ward.parties.filter(function (p) { return p.id === sel.value; })[0]; }
    // Per-party overlay state (never changes the layout). knowledge.party_location is null when that party is elsewhere.
    function stateOf() {
      var k = party().knowledge, visited = {}, seen = {};
      need(k.site_id === site.site_id, "party " + sel.value + " knowledge describes " + k.site_id + ", not " + site.site_id);
      k.visited.forEach(function (v) { visited[v] = true; });
      site.edges.forEach(function (e) { if (visited[e[0]]) seen[e[1]] = true; if (visited[e[1]]) seen[e[0]] = true; });
      return { k: k, visited: visited, seen: seen };
    }
    function zombieCounts(r) {
      var dormant = 0, awake = 0;
      r.gm_only.groups.forEach(function (g) { if (g.count > 0) { if (g.phase === "dormant") dormant += g.count; else awake += g.count; } });
      return { dormant: dormant, awake: awake };
    }
    // Zones behind a lock that has no key (forced / trusted only) and zones reachable only through one.
    function lockTopology() {
      var hard = {}, zoneLocks = {};
      site.zones.forEach(function (z) {
        roomBy[z.id].gm_only.locks.forEach(function (l) {
          if (l.scope === "zone") { (zoneLocks[z.id] = zoneLocks[z.id] || []).push(l); if (!l.key) hard[z.id] = true; }
        });
      });
      var start = interior.rooms.zones.slice().sort(function (a, b) { return a.walk_order - b.walk_order; })[0].id;
      var reach = {}, queue = [start]; reach[start] = true;
      while (queue.length) {
        var c = queue.shift();
        site.edges.forEach(function (e) {
          var n = e[0] === c ? e[1] : e[1] === c ? e[0] : null;
          if (n && !reach[n] && !hard[n]) { reach[n] = true; queue.push(n); }
        });
      }
      var behind = {};
      site.zones.forEach(function (z) { if (!reach[z.id] && !hard[z.id]) behind[z.id] = true; });
      return { hard: hard, behind: behind, zoneLocks: zoneLocks };
    }

    var routes = window.WardLayout.route(site.zones, site.edges);
    var topo = lockTopology();

    function padlock(x, y, cls) {
      var g = se("g", { "class": "wm-lock " + (cls || ""), transform: "translate(" + (x - 8) + "," + (y - 9) + ")" });
      g.appendChild(se("path", { d: "M4,8 V5 A4,4 0 0 1 12,5 V8", fill: "none", "stroke-width": 2 }));
      g.appendChild(se("rect", { x: 1, y: 8, width: 14, height: 10, rx: 2 }));
      return g;
    }

    // Totals line, identical in both views.
    function updateTotals() {
      var st = stateOf(), counts = { dormant: 0, awake: 0 };
      site.zones.forEach(function (z) { var zc = zombieCounts(roomBy[z.id]); counts.dormant += zc.dormant; counts.awake += zc.awake; });
      totals.textContent = "zombies in the building: " + counts.dormant + " dormant, " + counts.awake + " awake" +
        (st.k.party_location ? " · party in " + st.k.party_location + " · Day " + st.k.day + " " + st.k.time_of_day : " · party is not at this site");
    }

    // The plan export with the selected party's overlays: party token on its zone, found counts from its knowledge.
    function planForParty() {
      var k = stateOf().k, zoneOf = k.party_location ? planZones[k.party_location] : null;
      var d = Object.assign({}, plan);
      d.party = { id: sel.value, zone: zoneOf ? zoneOf.zone_id : null, sheet: zoneOf ? zoneOf.sheet : null };
      d.zones = plan.zones.map(function (pz) {
        var sz = zoneBy[pz.zone_id], c = Object.assign({}, pz);
        c.discoverables = { total: sz.discoverables.length, found: sz.discoverables.filter(function (x) { return k.found.indexOf(x.id) >= 0; }).length };
        return c;
      });
      return d;
    }
    function drawPlan() {
      mapWrap.textContent = "";
      var box = h("div", "wm-plan"); mapWrap.appendChild(box);
      fp = window.FloorPlan.render(box, planForParty(), {
        view: "gm", sheet: planSheet || undefined, select: selected || undefined,
        onZoneClick: function (id) { choose(id, true); },
        onSheet: function (id) { planSheet = id; }
      });
    }
    function setView(v) {
      need(v === "plan" || v === "connections", "unknown view " + v);
      need(v === "connections" || plan, "no floor plan for " + site.site_id);
      view = v; saveView(v); drawMap();
    }

    function drawMap() {
      hint.textContent = HINTS[view];
      Object.keys(viewBtns).forEach(function (k) { viewBtns[k].classList.toggle("on", k === view); viewBtns[k].setAttribute("aria-pressed", k === view ? "true" : "false"); });
      updateTotals();
      if (view === "plan") { drawPlan(); return; }
      fp = null;
      mapWrap.textContent = "";
      var st = stateOf();
      var bx0 = Infinity, by0 = Infinity, bx1 = 0, by1 = 0;
      site.zones.forEach(function (z) {
        var l = z.layout;
        bx0 = Math.min(bx0, l.x); by0 = Math.min(by0, l.y); bx1 = Math.max(bx1, l.x + l.w); by1 = Math.max(by1, l.y + l.h);
      });
      var svg = se("svg", { id: "gmmap", viewBox: (bx0 - 30) + " " + (by0 - 30) + " " + (bx1 - bx0 + 60) + " " + (by1 - by0 + 60), role: "img", "aria-label": "Interior map, all rooms shown" });
      var all = {}; site.zones.forEach(function (z) { all[z.id] = true; });
      window.CampusBg.draw(svg, all, { x0: bx0 - 30, y0: by0 - 30, x1: bx1 + 30, y1: by1 + 30 }, interior.background);
      routes.forEach(function (r) {
        var forced = topo.behind[r.a] || topo.behind[r.b] || topo.hard[r.a] || topo.hard[r.b];
        svg.appendChild(se("path", { d: window.WardLayout.pathD(r.pts), "class": "edge" + (forced ? " forced" : ""), fill: "none" }));
        [[r.a, r.pts[0]], [r.b, r.pts[r.pts.length - 1]]].forEach(function (pair) {
          if (topo.zoneLocks[pair[0]]) svg.appendChild(padlock(pair[1][0], pair[1][1], topo.hard[pair[0]] ? "hard" : ""));
        });
      });
      site.zones.forEach(function (z) {
        var l = z.layout, r = roomBy[z.id], zc = zombieCounts(r), state = st.visited[z.id] ? "visited" : st.seen[z.id] ? "seen" : "";
        var g = se("g", { "class": "wm-zone", tabindex: 0, role: "button", "data-zone": z.id, "aria-label": "Room " + z.id + " " + z.name });
        g.appendChild(se("rect", { x: l.x, y: l.y, width: l.w, height: l.h, rx: 6, "class": "room" + (state ? " " + state : "") + (selected === z.id ? " selected" : "") }));
        g.appendChild(se("text", { x: l.x + 12, y: l.y + 25, "class": "zid" }, z.id));
        var nameLines = wrapLines(z.name, Math.floor((l.w - 60) / 9.4), 2), y = l.y + 25;
        nameLines.forEach(function (t, i) { g.appendChild(se("text", { x: l.x + 38, y: y + i * 19, "class": "zname" }, t)); });
        y += (nameLines.length - 1) * 19 + 22;
        var locks = r.gm_only.locks, bottom = l.y + l.h - 42 - (locks.length ? 17 : 0);
        wrapLines(z.scene_feature, Math.floor((l.w - 24) / 7.4), Math.max(1, Math.floor((bottom - y) / 16)))
          .forEach(function (t, i) { g.appendChild(se("text", { x: l.x + 12, y: y + i * 16, "class": "zfeat" }, t)); });
        if (locks.length) {
          var open = locks.every(function (q) { return q.open; });
          var lt = locks.length > 1 ? locks.length + " locks (" + (open ? "open" : "see panel") + ")" : locks[0].id + (open ? " (open)" : "");
          g.appendChild(se("text", { x: l.x + 12, y: l.y + l.h - 44, "class": "zlock" + (open ? " open" : "") }, "\u25A0 " + lt));
        }
        if (topo.hard[z.id]) g.appendChild(se("text", { x: l.x + l.w - 10, y: l.y + l.h - 44, "class": "zlock", "text-anchor": "end" }, "FORCED ONLY"));
        if (topo.behind[z.id]) g.appendChild(se("text", { x: l.x + l.w - 10, y: l.y + l.h - 44, "class": "zlock", "text-anchor": "end" }, "VIA LOCKED ROOM"));
        var found = z.discoverables.filter(function (d) { return st.k && st.k.found.indexOf(d.id) >= 0; }).length;
        g.appendChild(se("text", { x: l.x + 12, y: l.y + l.h - 22, "class": "zflag" },
          (zc.dormant || zc.awake ? "Z " + zc.dormant + " dormant / " + zc.awake + " awake" : "no zombies")));
        g.appendChild(se("text", { x: l.x + 12, y: l.y + l.h - 8, "class": "zflag" }, "found " + found + "/" + z.discoverables.length));
        if (state) g.appendChild(se("text", { x: l.x + l.w - 12, y: l.y + 24, "class": "zbadge " + state, "text-anchor": "end" }, state));
        if (st.k && st.k.party_location === z.id) {
          g.appendChild(se("circle", { cx: l.x + l.w - 18, cy: l.y + l.h - 18, r: 9, "class": "token" }));
          g.appendChild(se("text", { x: l.x + l.w - 34, y: l.y + l.h - 13, "class": "zflag", "text-anchor": "end" }, "PARTY"));
        }
        g.addEventListener("click", function () { choose(z.id, true); });
        g.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); choose(z.id, true); } });
        svg.appendChild(g);
      });
      mapWrap.appendChild(svg);
    }

    function sect(parent, title, cls) { var s = h("section", cls || "wm-sec"); s.appendChild(h("h3", "", title)); parent.appendChild(s); return s; }
    function ul(parent, items) {
      var u = h("ul"); items.forEach(function (t) { var li = h("li"); if (t instanceof Node) li.appendChild(t); else linkOrText(li, t); u.appendChild(li); }); parent.appendChild(u); return u;
    }
    function tag(cls, text) { return h("span", "wm-tag " + cls, text); }

    function drawPanel() {
      panel.textContent = "";
      if (!selected) { panel.appendChild(h("p", "hint", "Click a room on the map to open its module panel.")); return; }
      var st = stateOf(), z = zoneBy[selected], r = roomBy[selected], g = r.gm_only;
      var head = h("div", "wm-head");
      var t = h("h2"); t.appendChild(h("span", "zid", z.id)); t.appendChild(document.createTextNode(" " + z.name)); head.appendChild(t);
      var close = h("button", "wm-close", "close (Esc)"); close.type = "button"; close.addEventListener("click", function () { choose(null, true); });
      head.appendChild(close); panel.appendChild(head);
      var meta = h("p", "wm-meta");
      meta.appendChild(tag(st.visited[z.id] ? "ok" : st.seen[z.id] ? "seen" : "dim", st.visited[z.id] ? "visited" : st.seen[z.id] ? "seen" : "not seen"));
      if (st.k && st.k.party_location === z.id) meta.appendChild(tag("ok", "PARTY HERE"));
      var pc = h("a", "wm-print", "print card"); pc.href = printBase + "#" + z.id; meta.appendChild(pc);
      panel.appendChild(meta);

      var s = sect(panel, "Read aloud");
      if (scenePick) s.appendChild(scenePick.el);
      s.appendChild(h("p", "readaloud", scenePick ? scenePick.text(r) : r.read_aloud));
      if (scenePick) s.appendChild(scenePick.note(r));

      s = sect(panel, "Look closer");
      ul(s, r.look_closer.map(function (b) {
        var n = h("span"); n.appendChild(document.createTextNode(b.text + " "));
        if (b.discoverable) {
          var f = st.k && st.k.found.indexOf(b.discoverable.id) >= 0;
          n.appendChild(tag(f ? "ok" : "warn", "discoverable " + b.discoverable.id + (f ? " FOUND" : " not found")));
        }
        if (b.item) n.appendChild(tag(b.item.qty === 0 ? "dim" : "", "item " + b.item.name + ": " + b.item.qty + " " + b.item.unit + " left" + (b.item.taken ? ", " + b.item.taken + " taken" : "")));
        if (b.gate.kind === "lock") n.appendChild(tag("lock", "LOCK " + b.gate.lock_id));
        if (b.gate.kind === "check") n.appendChild(tag("lock", "CHECK: " + b.gate.detail));
        // The item's own GM note sits directly under it (Louis: do not separate the item description from its note). The note is the
        // tied discoverable's gm_note; a stock-only line has no note field in the export, so it shows none.
        if (!b.discoverable) return n;
        var wrap = h("span", "wm-lc-item");
        wrap.appendChild(n);
        var gn = h("div", "wm-itemnote"); gn.appendChild(tag("gm", "GM")); gn.appendChild(document.createTextNode(" " + b.discoverable.gm_note));
        wrap.appendChild(gn);
        return wrap;
      }));

      s = sect(panel, "Sounds from here");
      ul(s, r.sounds.length ? r.sounds.map(function (x) { return "From " + x.zone + " (" + x.zone_id + "): " + x.text; }) : ["Nothing recorded."]);

      s = sect(panel, "Exits");
      var ex = h("ul", "wm-exits");
      r.exits.forEach(function (x) {
        need(zoneBy[x.zone_id], "exit of " + z.id + " names unknown zone " + x.zone_id);
        var li = h("li"), b = h("button", "wm-exit", x.zone_id + " → " + x.zone); b.type = "button";
        b.addEventListener("click", function () { choose(x.zone_id, true); });
        li.appendChild(b); li.appendChild(document.createTextNode(" " + x.text));
        var lk = roomBy[x.zone_id].gm_only.locks.filter(function (q) { return q.scope === "zone"; });
        if (lk.length) li.appendChild(tag("lock", "locked: " + lk.map(function (q) { return q.id + (q.open ? " (open)" : ""); }).join(", ")));
        ex.appendChild(li);
      });
      s.appendChild(ex);

      var gm = h("section", "wm-sec gmonly");
      var gh = h("h3"); gh.appendChild(tag("gm", "GM ONLY")); gh.appendChild(document.createTextNode(" live state, hazards, notes")); gm.appendChild(gh);
      panel.appendChild(gm);

      gm.appendChild(h("h4", "", "Zombie groups"));
      if (g.groups.length) {
        var tb = h("table", "wm-table"), hr = h("tr");
        ["Kind", "Count", "State", "AC", "Wakes (d6 ≤)"].forEach(function (c) { hr.appendChild(h("th", "", c)); }); tb.appendChild(hr);
        g.groups.forEach(function (q) {
          var tr = h("tr"), wake = h("td");
          if (q.wake && q.wake.length) wake.textContent = q.wake.map(function (w) { return w.d6 + " " + w.level + " from " + w.from + (w.via === "same zone" ? "" : " (" + w.via + ")"); }).join("; ");
          else wake.textContent = q.state === "dormant" ? "none recorded" : "already awake";
          var stc = h("td"); stc.appendChild(tag(q.phase === "dormant" ? "dim" : "bad", q.phase === "dormant" ? "dormant" : "AWAKE: " + q.phase));
          [BestiaryLink.link(q.profile), String(q.count), stc, q.ac ? String(q.ac) : "none"].forEach(function (c) { var td = h("td"); if (c instanceof Node) td.appendChild(c); else td.textContent = c; tr.appendChild(td); });
          tr.appendChild(wake); tb.appendChild(tr);
          if (q.note) { var nr = h("tr"), nt = h("td", "wm-note", q.note); nt.colSpan = 5; nr.appendChild(nt); tb.appendChild(nr); }
        });
        gm.appendChild(tb);
      } else gm.appendChild(h("p", "hint", "None in this room."));
      if (g.mask) gm.appendChild(h("p", "", "Noise masked up to " + g.mask.masks_up_to + ": " + g.mask.note));

      if (g.locks.length || g.keys.length) {
        gm.appendChild(h("h4", "", "Locks and keys"));
        var items = g.locks.map(function (l) {
          var n = h("span"); n.appendChild(tag(l.open ? "ok" : "lock", l.open ? "OPEN" + (l.open_how ? " (" + l.open_how + ")" : "") : "LOCKED"));
          n.appendChild(document.createTextNode(" " + l.id + " [" + (l.scope || "?") + "]: " + l.description + (l.key ? " Key: item " + l.key.id + " (" + l.key.name + ")." : " No key exists.")));
          return n;
        });
        g.keys.forEach(function (k) { items.push("Key item " + k.id + " is here: " + k.name + "; opens " + k.opens.join(", ") + "."); });
        ul(gm, items);
      }
      if (g.survivor) {
        gm.appendChild(h("h4", "", "Survivor"));
        var npc = z.npcs.filter(function (n) { return n.id === g.survivor.id; })[0];
        var sv = [g.survivor.name + ", " + g.survivor.age + ", " + g.survivor.job + "."];
        if (npc) sv = sv.concat(["Wants: " + npc.want, "Fears: " + npc.fear, "True: " + npc.true_fact, "Mistaken belief: " + npc.mistaken_belief, "Cooperates because: " + npc.reason_to_cooperate, npc.gm_notes]);
        ul(gm, sv);
      }
      if (g.inventory.length) {
        gm.appendChild(h("h4", "", "Items here"));
        ul(gm, g.inventory.map(function (i) { return i.name + ": " + i.qty + " " + i.unit + " left" + (i.taken ? " (" + i.taken + " taken by the party)" : "") + (i.qty === 0 ? " — all taken" : ""); }));
      }
      if (z.discoverables.length) {
        gm.appendChild(h("h4", "", "Discoverables (selected party)"));
        ul(gm, z.discoverables.map(function (d) {
          var f = st.k && st.k.found.indexOf(d.id) >= 0, n = h("span");
          n.appendChild(tag(f ? "ok" : "warn", f ? "FOUND" : "not found")); n.appendChild(document.createTextNode(" " + d.id + ": " + d.gm_note)); return n;
        }));
      }
      var haz = (z.hazards || []);
      if (haz.length) {
        gm.appendChild(h("h4", "", "Hazards and noise"));
        ul(gm, haz.map(function (x) { return x.kind + (x.state && x.state !== "none" ? " (" + x.state + ")" : "") + ": " + x.summary + " Noise: " + (x.noise_trigger || "n/a") + " Avoid: " + x.avoidance; }));
      }
      var noise = g.noise.slice();
      g.earshot_out.forEach(function (e) { noise.push("Noise here at " + e.min_level + " or louder is heard in " + e.zone + " (" + e.zone_id + "): " + e.note); });
      g.earshot_in.forEach(function (e) { noise.push("Hears noise from " + e.zone + " (" + e.zone_id + ") at " + e.min_level + " or louder."); });
      if (noise.length) { gm.appendChild(h("h4", "", "Noise rules")); ul(gm, noise); }
      if (z.gm_notes) { gm.appendChild(h("h4", "", "GM notes")); gm.appendChild(h("p", "wm-note", z.gm_notes)); }
      if (g.notes.length) { gm.appendChild(h("h4", "", "Room notes")); ul(gm, g.notes); }
      gm.appendChild(h("h4", "", "Suggested complication")); gm.appendChild(h("p", "", g.complication));
      if ((g.sources || []).length) { gm.appendChild(h("h4", "", "Sources")); ul(gm, g.sources); }
      (z.exits || []).forEach(function (e) { gm.appendChild(h("p", "wm-note", "Exit to the city: " + e.destination + ". " + e.gm_note)); });
    }

    // Select a zone (or null); `write` updates the URL hash through the host page's scheme.
    function choose(id, write) {
      need(id === null || zoneBy[id], "unknown zone " + id);
      selected = id;
      if (view === "plan" && fp) fp.selectZone(id); else drawMap();   // plan: keep the current sheet and zoom, just move the highlight
      drawPanel();
      if (write) hash.write(id);
    }
    sel.addEventListener("change", function () { drawMap(); drawPanel(); });
    function onKey(ev) {
      if (!host.isConnected) { document.removeEventListener("keydown", onKey); return; }   // page was rebuilt; this module is stale
      if (ev.key === "Escape" && selected) choose(null, true);
    }
    document.addEventListener("keydown", onKey);
    hash.onChange(function () { if (!host.isConnected) return; var z = hash.read(); if (z !== selected) { selected = null; if (z) { need(zoneBy[z], "unknown zone in URL: #" + z); } choose(z, false); } });

    var initial = hash.read();
    need(initial === null || zoneBy[initial], "unknown zone in URL: #" + initial);
    selected = initial;
    drawMap(); drawPanel();
    return { select: function (id) { choose(id, true); } };
  }

  root.WardModule = { mount: mount, loadPlan: loadPlan };
})(window);
