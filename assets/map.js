// City map with fog of war (Leaflet, own GeoJSON layers, no tile server).
// Reads data/city.json (or ?data=<name> -> data/<name>.json + data/<name>_fog.geojson) and the static layers.
// An optional window.MAP_EXT object (see EXT below) can replace the data contract and add overlays; the player page sets none.
// Any contract violation or load failure shows a visible error banner; nothing is defaulted.
(function () {
  "use strict";
  var CFG = window.MAP_CONFIG;
  // Optional extension hooks (all optional): schema(city), view(city), noFog, title, regionStyle(st, id, rev),
  // afterRegions(ctx), showAllSites, siteStyle(site, opts), afterSites(ctx), regionPanel(ctx, props), sitePanel(ctx, site) -> bool,
  // afterBuild(ctx). ctx = {map, view, h, need, $, reset, notes, dl, panel, regionLayer, restyle}.
  var EXT = window.MAP_EXT || null;
  var PLAYER_SCHEMA = "inside695.city.player/1";
  var NAME_RE = /^[A-Za-z0-9_-]+$/;

  function $(id) { return document.getElementById(id); }
  function fail(msg) {
    var el = $("error");
    el.hidden = false;
    el.textContent = "FAILED to load map: " + msg;
    $("clock").textContent = "no data";
  }
  function need(cond, msg) { if (!cond) throw new Error("schema: " + msg); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }
  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + " -> HTTP " + r.status);
      return r.json();
    });
  }
  // Text-only DOM builder: notes and names are never parsed as HTML.
  function h(tag, text, cls) {
    var n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }

  // Mirrors validate_player in tools/citymap.py.
  function validatePlayer(d) {
    need(d && d.schema === PLAYER_SCHEMA, "expected schema " + PLAYER_SCHEMA);
    need(isInt(d.day) && typeof d.time_of_day === "string", "day/time_of_day");
    need(d.party && typeof d.party.site_id === "string" && typeof d.party.lat === "number", "party");
    ["revealed_regions", "known_sites", "trail"].forEach(function (k) { need(Array.isArray(d[k]), k + " must be an array"); });
    d.known_sites.forEach(function (s) {
      need(typeof s.id === "string" && typeof s.name === "string" && typeof s.lat === "number" && typeof s.lon === "number" &&
        typeof s.visited === "boolean" && Array.isArray(s.notes), "known site " + s.id);
    });
    d.revealed_regions.forEach(function (r) { need(typeof r.id === "string" && Array.isArray(r.notes), "revealed region"); });
    // Optional: present only once the party knows about the line; the label texts come from the data, not from this file.
    if (d.boundary !== undefined) {
      var m = d.boundary;
      need(m && typeof m.label === "string" && typeof m.outside_label === "string" && Array.isArray(m.notes), "boundary");
    }
  }

  // Normalised view the renderer works from.
  function viewFromPlayer(d) {
    var notes = {};
    d.known_sites.forEach(function (s) { notes[s.id] = s.notes; });
    var revealed = {};
    d.revealed_regions.forEach(function (r) { revealed[r.id] = r.notes; });
    return { day: d.day, time: d.time_of_day, loc: d.party.site_id, revealed: revealed,
      sites: d.known_sites.map(function (s) { return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, visited: s.visited, known: true, notes: s.notes }; }),
      trail: d.trail, line: d.boundary || null };
  }
  function layerStyleFns() {
    var motorway = { color: "#5d7f88", weight: 2 };
    return {
      // The ring's own stroke is never drawn: the marked line (if the party knows of it) is a separate overlay.
      ring: { fillColor: "#16262d", fillOpacity: 1, stroke: false },
      parks: { fillColor: "#1b4a32", fillOpacity: 0.95, stroke: false },
      water: function (f) {
        var line = /LineString/.test(f.geometry.type);
        return line ? { color: "#14486a", weight: 2, fill: false } : { fillColor: "#0f3a58", fillOpacity: 1, stroke: false };
      },
      rail: { color: "#3c545a", weight: 1, dashArray: "3 3" },
      roads: function (f) {
        var k = f.properties.kind;
        return k === "motorway" ? motorway : k === "trunk" ? { color: "#4d6a72", weight: 1.5 } : { color: "#3b5359", weight: 1 };
      },
      i695: motorway   // an ordinary highway, like the other motorways
    };
  }

  // The marked line: the ring outline dashed amber, closure segments (GM data only) emphasised, and a label on the
  // mask outside the ring. Everything shown comes from line = {label, outside_label, closures?}.
  function drawLine(map, ringLayer, ringFC, line) {
    var coords = ringFC.features[0].geometry.coordinates[0].map(function (c) { return [c[1], c[0]]; });
    L.polyline(coords, { pane: "line", renderer: L.svg({ pane: "line" }), interactive: false, color: "#ff9a2e", weight: 3,
      dashArray: "10 6", opacity: 0.95 }).addTo(map);
    (line.closures || []).forEach(function (c) {
      L.polyline(c.coordinates.map(function (p) { return [p[1], p[0]]; }), { pane: "line", renderer: L.svg({ pane: "line" }),
        color: "#ff4d4d", weight: 5, opacity: 0.95 })
        .bindTooltip(c.name, { permanent: true, direction: "right", className: "lineTip" }).addTo(map);
    });
    var b = ringLayer.getBounds(), c = b.getCenter();
    [[b.getNorth() + 0.01, c.lng], [b.getSouth() - 0.014, c.lng - 0.07], [c.lat, b.getEast() + 0.03], [c.lat, b.getWest() - 0.03]].forEach(function (p) {
      L.marker(p, { pane: "labels", interactive: false, keyboard: false,
        icon: L.divIcon({ className: "", html: h("div", line.outside_label, "beyond"), iconSize: [0, 0] }) }).addTo(map);
    });
    var lg = $("legend");
    if (!lg) {
      lg = h("div", null, "map-legend");
      lg.id = "legend";
      document.querySelector(".map-wrap").appendChild(lg);
    }
    var sw = h("i", null, "line-swatch");
    lg.appendChild(sw);
    lg.appendChild(h("span", line.label));
  }

  function build(res) {
    var layers = res.layers, regionsFC = res.regions;
    var view = EXT && EXT.view ? EXT.view(res.city) : viewFromPlayer(res.city);
    var ctx = { map: null, view: view, h: h, need: need, $: $ };
    var map = L.map("map", { zoomSnap: 0.25, minZoom: 9, maxZoom: 16 });
    ctx.map = map;
    [["base", 250], ["fog", 300], ["labels", 460], ["regions", 350], ["trail", 400], ["line", 420], ["sites", 450]].forEach(function (p) {
      map.createPane(p[0]).style.zIndex = p[1];
    });
    map.getPane("labels").style.pointerEvents = "none";
    var canvas = L.canvas({ pane: "base" });
    var S = layerStyleFns();
    var ringLayer;
    ["ring", "parks", "water", "rail", "roads", "i695"].forEach(function (k) {
      var l = L.geoJSON(layers[k], { pane: "base", renderer: canvas, interactive: false, style: S[k] }).addTo(map);
      if (k === "ring") ringLayer = l;
    });
    map.fitBounds(ringLayer.getBounds(), { padding: [20, 20] });
    map.attributionControl.setPrefix("");
    map.attributionControl.addAttribution("&copy; OpenStreetMap contributors; US Census Bureau; Baltimore City");

    // Outside the Beltway ring nothing is on the map: one uniform opaque mask hides the basemap layers' clipped bounding
    // boxes (they end in straight edges), so the ring reads as the whole world.
    var hole = layers.ring.features[0].geometry.coordinates[0].map(function (c) { return [c[1], c[0]]; });
    L.polygon([[[30.0, -90.0], [30.0, -65.0], [50.0, -65.0], [50.0, -90.0]], hole], { pane: "fog", renderer: L.svg({ pane: "fog" }),
      interactive: false, stroke: false, fillColor: "#05080a", fillOpacity: 1 }).addTo(map);
    if (view.line) drawLine(map, ringLayer, layers.ring, view.line);
    if (!(EXT && EXT.noFog)) {
      // Fog = ring minus the revealed regions, at about 58% so the basemap stays legible underneath.
      L.geoJSON(res.fog, { pane: "fog", renderer: L.svg({ pane: "fog" }), interactive: false,
        style: { fillColor: "#02050a", fillOpacity: 0.58, stroke: false } }).addTo(map);
    }

    // Regions: transparent clickable polygons.
    function regionStyle(f) {
      var id = f.properties.id, rev = Object.prototype.hasOwnProperty.call(view.revealed, id);
      var st = { color: rev ? "#3dff9a" : "#142126", weight: rev ? 1.2 : 0.6, opacity: rev ? 1 : 0.6,
        fillColor: rev ? "#3dff9a" : "#000", fillOpacity: rev ? 0.08 : 0 };
      if (EXT && EXT.regionStyle) EXT.regionStyle(st, id, rev);
      return st;
    }
    var selected = null;
    var labels = [];
    var labelGroup = L.layerGroup().addTo(map);
    var regionLayer = L.geoJSON(regionsFC, {
      pane: "regions", renderer: L.svg({ pane: "regions" }), style: regionStyle,
      onEachFeature: function (f, layer) {
        var id = f.properties.id, rev = Object.prototype.hasOwnProperty.call(view.revealed, id);
        layer.on("click", function () {
          if (selected) regionLayer.resetStyle(selected);
          selected = layer;
          layer.setStyle({ weight: 3, color: "#3dff9a", opacity: 1 });
          showRegion(f.properties, rev);
        });
        labels.push({ kind: "region", ll: layer.getBounds().getCenter(), rev: rev, name: f.properties.name });
      }
    }).addTo(map);
    ctx.regionLayer = regionLayer;
    ctx.restyle = function () { regionLayer.setStyle(regionStyle); };
    if (EXT && EXT.afterRegions) EXT.afterRegions(ctx);
    // Labels with collision avoidance. Known-site labels are always attempted, in priority order (party location,
    // visited, known), each tried right / left / above / below its marker; one that fits nowhere is skipped and stays
    // available as the hover tooltip. Region names (revealed from zoom 11, all from zoom 13) fill what space is left.
    var measureCtx = document.createElement("canvas").getContext("2d");
    function textWidth(t, px) { measureCtx.font = px + "px Georgia, serif"; return Math.ceil(measureCtx.measureText(t).width) + 4; }
    function overlaps(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
    function layoutLabels() {
      labelGroup.clearLayers();
      var z = map.getZoom(), placed = [], dots = [];
      // Every marker dot is an obstacle, so a label never hides another site's dot.
      labels.forEach(function (l) {
        if (l.kind !== "site") return;
        var q = map.latLngToContainerPoint(l.ll);
        var r = l.prio === 0 ? 14 : 7;  // the party token is larger than a site dot
        l.dot = { x: q.x - r, y: q.y - r, w: 2 * r, h: 2 * r };
        dots.push(l.dot);
      });
      function emit(l, box, cls) {
        var tl = map.containerPointToLatLng(L.point(box.x, box.y));
        labelGroup.addLayer(L.marker(tl, { pane: "labels", interactive: false, keyboard: false,
          icon: L.divIcon({ className: "", html: h("div", l.name, "lbl " + cls), iconSize: [0, 0] }) }));
        placed.push(box);
      }
      function free(box, ownDot) {
        return !placed.some(function (b) { return overlaps(box, b); }) &&
          !dots.some(function (d) { return d !== ownDot && overlaps(box, d); });
      }
      labels.filter(function (l) { return l.kind === "site"; }).sort(function (a, b) { return a.prio - b.prio; }).forEach(function (l) {
        var q = map.latLngToContainerPoint(l.ll), w = textWidth(l.name, 12), hh = 15;
        var o = l.prio === 0 ? 16 : 9;  // clear the larger party token
        var cands = [{ x: q.x + o, y: q.y - hh / 2 }, { x: q.x - o - w, y: q.y - hh / 2 }, { x: q.x - w / 2, y: q.y - o - hh }, { x: q.x - w / 2, y: q.y + o }];
        var ok = null;
        cands.forEach(function (c) { var b = { x: c.x, y: c.y, w: w, h: hh }; if (!ok && free(b, l.dot)) ok = b; });
        if (ok) emit(l, ok, "site" + (l.visited ? " visited" : ""));
      });
      labels.forEach(function (l) {
        if (l.kind !== "region" || z < (l.rev ? 11 : 13)) return;
        var q = map.latLngToContainerPoint(l.ll), w = textWidth(l.name, 12), hh = 14;
        var b = { x: q.x - w / 2, y: q.y - hh / 2, w: w, h: hh };
        if (free(b)) emit(l, b, l.rev ? "rev" : "");
      });
    }
    map.on("zoomend", layoutLabels);

    // Trail: from the ward through each visit, with the day at every stop.
    var byId = {};
    view.sites.forEach(function (s) { byId[s.id] = s; });
    var pts = [];
    if (view.trail.length && byId["poi_001"]) pts.push([byId["poi_001"].lat, byId["poi_001"].lon]);  // the route starts at the ward
    view.trail.forEach(function (t) {
      var s = byId[t.site_id];
      need(s, "trail site " + t.site_id + " has no coordinates");
      pts.push([s.lat, s.lon]);
      L.circleMarker([s.lat, s.lon], { pane: "trail", radius: 3, color: "#3dff9a", fillOpacity: 1 })
        .bindTooltip("Day " + t.day, { direction: "top", offset: [0, -4] }).addTo(map);
    });
    if (pts.length > 1) L.polyline(pts, { pane: "trail", color: "#3dff9a", weight: 2, dashArray: "2 6", opacity: 0.8, lineCap: "round" }).addTo(map);

    // Sites.
    var sitesRenderer = L.svg({ pane: "sites" });
    view.sites.forEach(function (s) {
      if (!s.known && !(EXT && EXT.showAllSites)) return;
      var o = { pane: "sites", renderer: sitesRenderer, radius: s.visited ? 6 : 5, color: "#3dff9a", weight: 2, fillColor: "#3dff9a",
        fillOpacity: s.visited ? 1 : 0.1, opacity: 1 };
      if (EXT && EXT.siteStyle) EXT.siteStyle(s, o);
      var m = L.circleMarker([s.lat, s.lon], o).bindTooltip(s.name, { direction: "top" }).addTo(map);
      m.on("click", function () { showSite(s); });
      if (s.known || s.label) labels.push({ kind: "site", ll: L.latLng(s.lat, s.lon), name: s.name, visited: s.visited, prio: s.visited ? 1 : 2 });
    });
    if (EXT && EXT.afterSites) EXT.afterSites(ctx);
    var loc = byId[view.loc];
    need(loc, "party location " + view.loc + " has no coordinates");
    labels.forEach(function (l) { if (l.kind === "site" && l.name === loc.name) l.prio = 0; });
    layoutLabels();
    L.marker([loc.lat, loc.lon], { pane: "sites", zIndexOffset: 1000, icon: L.divIcon({ className: "", html: '<div class="token"></div>', iconSize: [0, 0] }) })
      .bindTooltip("Party: " + loc.name, { direction: "top", offset: [0, -12] }).addTo(map);

    // Header and panel.
    $("title").textContent = EXT && EXT.title ? EXT.title : "Baltimore";
    $("clock").textContent = "Day " + view.day + " · " + view.time;
    $("location").textContent = "party at " + loc.name;
    var panel = $("panel");
    function reset(title, sub) {
      panel.textContent = "";
      panel.appendChild(h("h2", title));
      if (sub) panel.appendChild(h("p", sub, "sub"));
    }
    function notes(list, heading) {
      if (!list || !list.length) return;
      panel.appendChild(h("h3", heading || "What the party knows"));
      var ul = h("ul");
      list.forEach(function (t) { ul.appendChild(h("li", t)); });
      panel.appendChild(ul);
    }
    function dl(rows) {
      var d = h("dl");
      rows.forEach(function (r) { d.appendChild(h("dt", r[0])); d.appendChild(h("dd", r[1])); });
      panel.appendChild(d);
    }
    function showRegion(p, rev) {
      reset(p.name, rev ? "current information" : "no current information");
      if (!rev) panel.appendChild(h("p", "The party has no current information about this area.", "hint"));
      notes(view.revealed[p.id]);
      if (rev && !(view.revealed[p.id] || []).length) panel.appendChild(h("p", "Nothing specific recorded yet.", "hint"));
      if (EXT && EXT.regionPanel) EXT.regionPanel(ctx, p);
    }
    function showSite(s) {
      reset(s.name, s.id + (s.visited ? " · visited" : s.known ? " · known" : ""));
      notes(s.notes);
      if (EXT && EXT.sitePanel && EXT.sitePanel(ctx, s)) return;
      if (!s.notes.length) {
        panel.appendChild(h("p", s.visited ? "Nothing specific recorded yet." : "You know of this place, but little more.", "hint"));
      }
    }
    ctx.panel = panel; ctx.reset = reset; ctx.notes = notes; ctx.dl = dl;

    if (EXT && EXT.afterBuild) EXT.afterBuild(ctx);
    document.body.setAttribute("data-ready", "1");
  }

  function main() {
    var name = "city";
    if (!EXT) {
      var q = /[?&]data=([^&]*)/.exec(location.search);
      if (q) {
        name = decodeURIComponent(q[1]);
        if (!NAME_RE.test(name)) { fail("bad data name"); return; }
      }
    }
    var geo = CFG.geo;
    var names = ["ring", "roads", "i695", "rail", "water", "parks"];
    var jobs = names.map(function (n) { return getJSON(geo + n + ".geojson"); });
    jobs.push(getJSON(geo + "regions.geojson"));
    jobs.push(getJSON(EXT ? CFG.data : CFG.data + name + ".json"));
    if (!(EXT && EXT.noFog)) jobs.push(getJSON(CFG.data + name + "_fog.geojson"));
    Promise.all(jobs).then(function (r) {
      var layers = {};
      names.forEach(function (n, i) { layers[n] = r[i]; });
      var city = r[names.length + 1];
      if (EXT && EXT.schema) EXT.schema(city); else validatePlayer(city);
      build({ layers: layers, regions: r[names.length], city: city, fog: EXT && EXT.noFog ? null : r[names.length + 2] });
    }).catch(function (e) { fail(e.message || String(e)); });
  }
  main();
})();
