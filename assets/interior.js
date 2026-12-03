// Renders one place's player interior export (data/interiors/<site>.json, chosen by ?site=poi_NNN) as an SVG fog-of-war map.
// The page reads ONLY that export; a missing or unknown ?site=, or any contract violation, shows a visible error.
(function () {
  "use strict";
  var SVGNS = "http://www.w3.org/2000/svg";
  var SCHEMA = "inside695.site.player/2";
  var SITE_RE = /^poi_\d{3}$/;
  var PLAN_SCHEMA = "inside695.site.floorplan.player/1", VIEW_KEY = "inside695.interior.view";

  function fail(msg) {
    var el = document.getElementById("error");
    el.hidden = false;
    el.textContent = "FAILED to load map: " + msg;
    document.getElementById("clock").textContent = "no data";
  }

  function need(cond, msg) { if (!cond) throw new Error("schema: " + msg); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }

  // Mirrors the export contract in tools/ward.py validate_export.
  function validate(d) {
    need(d && typeof d === "object", "root is not an object");
    need(d.schema === SCHEMA, "expected schema " + SCHEMA);
    ["site_id", "title", "time_of_day", "generated_at"].forEach(function (k) {
      need(typeof d[k] === "string" && d[k], "missing string " + k);
    });
    need(typeof d.current === "boolean", "current must be a boolean");
    need(d.current ? typeof d.party_location === "string" : d.party_location === null, "party_location must be a zone id when current, else null");
    window.CampusBg.check(d.background);
    need(isInt(d.day), "day must be an integer");
    need(Array.isArray(d.zones) && Array.isArray(d.edges), "zones/edges must be arrays");
    var ids = {};
    d.zones.forEach(function (z) {
      need(typeof z.id === "string", "zone without id");
      need(z.state === "visited" || z.state === "seen", "zone " + z.id + ": bad state");
      var l = z.layout;
      need(l && isInt(l.x) && isInt(l.y) && isInt(l.w) && isInt(l.h), "zone " + z.id + ": bad layout");
      if (z.state === "visited") need(typeof z.name === "string" && typeof z.scene_feature === "string", "zone " + z.id + ": visited needs name/feature");
      need(z.read_aloud === null || (typeof z.read_aloud === "string" && z.state === "visited"), "zone " + z.id + ": read_aloud must be null, or a string for a visited zone");
      need(Array.isArray(z.found), "zone " + z.id + ": found must be an array");
      ids[z.id] = true;
    });
    need(!d.current || ids[d.party_location], "party_location not among zones");
    d.edges.forEach(function (e) { need(Array.isArray(e) && ids[e[0]] && ids[e[1]], "edge references missing zone"); });
  }

  function el(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // Greedy word wrap into tspans so feature text stays inside its room.
  function wrap(parent, text, x, y, maxChars, lineH, cls, maxLines) {
    var words = text.split(/\s+/), line = "", lines = [];
    words.forEach(function (w) {
      if ((line + " " + w).trim().length > maxChars) { lines.push(line); line = w; } else { line = (line + " " + w).trim(); }
    });
    if (line) lines.push(line);
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += "…"; }
    lines.forEach(function (t, i) { parent.appendChild(el("text", { x: x, y: y + i * lineH, "class": cls }, t)); });
  }

  function showPanel(z) {
    var p = document.getElementById("panel");
    p.textContent = "";
    var h = document.createElement("h2"); h.textContent = z.name; p.appendChild(h);
    // The read-aloud description (when one exists) replaces the one-line scene feature.
    var f = document.createElement("p"); f.className = z.read_aloud ? "readaloud" : ""; f.textContent = z.read_aloud || z.scene_feature; p.appendChild(f);
    var h3 = document.createElement("p"); h3.className = "hint";
    h3.textContent = z.found.length ? "Found here:" : "Nothing found here yet.";
    p.appendChild(h3);
    if (z.found.length) {
      var ul = document.createElement("ul");
      z.found.forEach(function (c) { var li = document.createElement("li"); li.textContent = c.player_text; ul.appendChild(li); });
      p.appendChild(ul);
    }
  }

  function render(d) {
    document.title = d.title;
    document.getElementById("title").textContent = d.title;
    document.getElementById("tablemap").href = "table.html?site=" + encodeURIComponent(d.site_id);
    document.getElementById("clock").textContent = "Day " + d.day + " · " + d.time_of_day;
    var by = {};
    d.zones.forEach(function (z) { by[z.id] = z; });
    document.getElementById("location").textContent = d.current ? "Party in " + by[d.party_location].name : "The party is not here now";

    var svg = document.getElementById("map");
    svg.textContent = "";
    // Fit the view to the bounding box of the exported (visited + seen) rooms, so the map grows as the party explores.
    var PAD = 40, x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
    d.zones.forEach(function (z) {
      x0 = Math.min(x0, z.layout.x); y0 = Math.min(y0, z.layout.y);
      x1 = Math.max(x1, z.layout.x + z.layout.w); y1 = Math.max(y1, z.layout.y + z.layout.h);
    });
    svg.setAttribute("viewBox", (x0 - PAD) + " " + (y0 - PAD) + " " + (x1 - x0 + 2 * PAD) + " " + (y1 - y0 + 2 * PAD));
    var defs = el("defs");
    var g = el("radialGradient", { id: "fog" });
    g.appendChild(el("stop", { offset: "0%", "stop-color": "#101a1c" }));
    g.appendChild(el("stop", { offset: "100%", "stop-color": "#050808" }));
    defs.appendChild(g);
    svg.appendChild(defs);

    var onMap = {};
    d.zones.forEach(function (z) { onMap[z.id] = true; });
    window.CampusBg.draw(svg, onMap, { x0: x0 - PAD, y0: y0 - PAD, x1: x1 + PAD, y1: y1 + PAD }, d.background);

    function center(z) { return [z.layout.x + z.layout.w / 2, z.layout.y + z.layout.h / 2]; }
    // Connectors come from the shared router (same code as the GM map): box edge to box edge, never through a room.
    window.WardLayout.route(d.zones, d.edges).forEach(function (r) { // drawn first so rooms sit on top
      svg.appendChild(el("path", { d: window.WardLayout.pathD(r.pts), "class": "edge", fill: "none" }));
    });

    var rects = {};
    // Select a visited room (connections view): highlight, panel and URL hash. Shared with the floor-plan view.
    function pick(id, writeHash) {
      Object.keys(rects).forEach(function (k) { rects[k].classList.remove("selected"); });
      if (rects[id]) rects[id].classList.add("selected");
      showPanel(by[id]);
      if (writeHash) { try { history.replaceState(null, "", "#" + encodeURIComponent(id)); } catch (e) { /* URL not updatable: harmless */ } }
    }
    d.zones.forEach(function (z) {
      var l = z.layout, grp = el("g");
      var r = el("rect", { x: l.x, y: l.y, width: l.w, height: l.h, rx: 6, "class": "room " + z.state });
      grp.appendChild(r);
      rects[z.id] = r;
      if (z.state === "visited") {
        grp.appendChild(el("text", { x: l.x + 14, y: l.y + 28, "class": "zid" }, z.id));
        // Long names shrink so they stay inside the room (about 10.5 px per character at 20 px).
        var nameSize = Math.min(20, Math.floor(20 * (l.w - 54) / Math.max(1, z.name.length * 10.5)));
        grp.appendChild(el("text", { x: l.x + 40, y: l.y + 28, "class": "zname", style: "font-size:" + nameSize + "px" }, z.name));
        wrap(grp, z.scene_feature, l.x + 14, l.y + 56, Math.floor(l.w / 7.2), 18, "zfeat", 4);
        if (z.found.length) grp.appendChild(el("text", { x: l.x + 14, y: l.y + l.h - 12, "class": "zid" }, "● " + z.found.length + " found"));
        grp.addEventListener("click", function () { pick(z.id, true); });
      } else {
        grp.appendChild(el("text", { x: l.x + l.w / 2, y: l.y + l.h / 2 + 6, "text-anchor": "middle", "class": "zunk" }, "Unexplored"));
      }
      svg.appendChild(grp);
    });

    if (d.current) {
      var pc = center(by[d.party_location]);
      svg.appendChild(el("circle", { cx: pc[0] + by[d.party_location].layout.w / 2 - 28, cy: pc[1] + by[d.party_location].layout.h / 2 - 28, r: 11, "class": "token" }));
      showPanel(by[d.party_location]);
    }
    return { by: by, pick: pick };
  }

  // ---- floor plan (optional per site): data/floorplans/<site>.json, fogged export inside695.site.floorplan.player/1.
  // Resolves to the export, or null ONLY on 404 (this site has no plan, or the party has not entered it). Anything else rejects.
  function loadPlan(site) {
    return fetch("data/floorplans/" + site + ".json", { cache: "no-store" }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/floorplans/" + site + ".json");
      return r.json();
    }).then(function (p) {
      if (p === null) return null;
      need(p && p.schema === PLAN_SCHEMA, "floorplans/" + site + ".json: expected schema " + PLAN_SCHEMA);
      need(p.site_id === site, "floorplans/" + site + ".json describes " + p.site_id);
      return p;
    });
  }
  function savedView() { try { var v = localStorage.getItem(VIEW_KEY); return v === "plan" || v === "connections" ? v : null; } catch (e) { return null; } }
  function saveView(v) { try { localStorage.setItem(VIEW_KEY, v); } catch (e) { /* blocked storage: choice is not remembered */ } }

  // Wire the "Floor plan" | "Connections" toggle and the plan host. ?view= (explicit) beats the saved choice; default is the plan.
  // Without a plan the toggle stays hidden and the connections map is the only view; ?view=plan then fails loudly.
  function setupPlan(d, plan, ctx) {
    var q = new URLSearchParams(location.search).get("view");
    need(q === null || q === "plan" || q === "connections", "invalid ?view= value " + JSON.stringify(q) + " (plan or connections)");
    need(!(q === "plan" && !plan), "view=plan requested but no floor plan is available for " + d.site_id);
    if (!plan) return;
    need(window.FloorPlan, "floorplan.js is not loaded");
    var known = {};
    d.zones.forEach(function (z) { known[z.id] = true; });
    plan.zones.forEach(function (pz) { need(known[pz.zone_id], "floor plan zone " + pz.zone_id + " is not in the interior export"); });
    var bar = document.getElementById("viewbar"), planBox = document.getElementById("plan"), map = document.getElementById("map"), fp = null;
    bar.hidden = false;
    var view = q || savedView() || "plan";
    var hz = location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null;
    var sel = hz || (d.current ? d.party_location : null);
    function select(id) { ctx.pick(id, true); if (fp) fp.selectZone(id); }
    function show(v, user) {
      view = v; if (user) saveView(v);
      Array.prototype.forEach.call(bar.querySelectorAll("button"), function (b) { b.classList.toggle("on", b.dataset.view === v); b.setAttribute("aria-pressed", b.dataset.view === v ? "true" : "false"); });
      if (v === "plan") {
        map.style.display = "none"; planBox.hidden = false;
        if (!fp) fp = window.FloorPlan.render(planBox, plan, { view: "player", select: sel || undefined, onZoneClick: function (id) { sel = id; ctx.pick(id, true); } });
        else if (sel) fp.selectZone(sel);
      } else { map.style.display = ""; planBox.hidden = true; if (sel) ctx.pick(sel, false); }
    }
    Array.prototype.forEach.call(bar.querySelectorAll("button"), function (b) { b.addEventListener("click", function () { show(b.dataset.view, true); }); });
    show(view, false);
  }

  var site = new URLSearchParams(location.search).get("site");
  if (!site) { fail("no ?site= given; open a place from the Places page"); return; }
  if (!SITE_RE.test(site)) { fail("invalid ?site= value " + JSON.stringify(site)); return; }
  fetch("data/interiors/" + site + ".json", { cache: "no-store" })
    .then(function (r) {
      if (r.status === 404) throw new Error("the party has not been inside " + site + " (no interior is published for it)");
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/interiors/" + site + ".json");
      return r.json();
    })
    .then(function (d) {
      validate(d); need(d.site_id === site, "file describes " + d.site_id + ", not " + site);
      var ctx = render(d), hz = location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null;
      // A deep link #ROOM must name a room the party has visited; the panel opens on it.
      if (hz !== null) { need(ctx.by[hz] && ctx.by[hz].state === "visited", "no visited room " + JSON.stringify(hz) + " to open (#" + hz + ")"); ctx.pick(hz, false); }
      return loadPlan(site).then(function (plan) { setupPlan(d, plan, ctx); });
    })
    .catch(function (e) { fail(e.message); });
})();
