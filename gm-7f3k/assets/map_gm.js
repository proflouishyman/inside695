// GM overlay for the city map (loaded before ../../assets/map.js by gm-7f3k/map.html; sets window.MAP_EXT).
// Reads the GM city.json: the fog is not drawn, unrevealed regions are hatched outlines, every site is shown coloured by
// category, enclaves are diamonds, and the panels add the GM brief, enclave stats and tract demographics.
(function () {
  "use strict";
  var GM_SCHEMA = "inside695.city.gm/1";
  var CATEGORY_COLORS = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#ffffff", "#999999", "#44AA99"];
  var RAMP = ["#1b3a4b", "#2c6e7f", "#4fa38f", "#9fd36f", "#f2e94e"];
  var CHORO = [["density", "pop_density_km2"], ["novehicle", "pct_hh_no_vehicle"], ["poverty", "poverty_rate"]];
  var mode = "none";
  var scales = {};
  var cats = [];
  var view = null;

  function need(cond, msg) { if (!cond) throw new Error("schema: " + msg); }

  function quantileScale(values) {
    var s = values.filter(function (v) { return v !== null; }).sort(function (a, b) { return a - b; });
    return function (v) {
      if (v === null) return "#444";
      var i = 0;
      while (i < RAMP.length - 1 && v > s[Math.floor(s.length * (i + 1) / RAMP.length)]) i++;
      return RAMP[i];
    };
  }

  function validateGM(d) {
    need(d && d.schema === GM_SCHEMA, "expected schema " + GM_SCHEMA);
    ["regions", "sites", "enclaves", "parties"].forEach(function (k) { need(Array.isArray(d[k]), k + " must be an array"); });
    need(d.parties.some(function (p) { return p.id === "main"; }), "no main party");
    need(d.cordon && typeof d.cordon.label === "string" && typeof d.cordon.outside_label === "string" &&
      Array.isArray(d.cordon.closure_segments), "cordon");
  }

  function viewFromGM(d) {
    var p = d.parties.filter(function (x) { return x.id === "main"; })[0];
    var notes = {};
    p.notes.forEach(function (n) { (notes[n.ref] = notes[n.ref] || []).push(n.text); });
    var revealed = {};
    p.revealed_regions.forEach(function (r) { revealed[r] = notes[r] || []; });
    var enc = {};
    d.enclaves.forEach(function (e) { if (e.site_id) (enc[e.site_id] = enc[e.site_id] || []).push(e); });
    var sites = d.sites.filter(function (s) { return s.lat !== null; }).map(function (s) {
      return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, brief: s.brief, category: s.category, region: s.region_id,
        enclaves: enc[s.id] || [], beyond: !!s.beyond_line, status: s.boundary_status, label: !!s.beyond_line, known: p.known_sites.indexOf(s.id) >= 0, visited: p.visited_sites.indexOf(s.id) >= 0,
        notes: notes[s.id] || [] };
    });
    var info = {};
    d.regions.forEach(function (r) { info[r.id] = r; });
    view = { day: p.day, time: p.time_of_day, loc: p.site_id, revealed: revealed, sites: sites, trail: p.trail, enclaves: d.enclaves,
      regionInfo: info, unplaced: d.sites.length - sites.length,
      line: { label: d.cordon.label, outside_label: d.cordon.outside_label, closures: d.cordon.closure_segments },
      v1: Array.isArray(d.cordon.v1_ring) ? d.cordon.v1_ring : [] };   // v1 = the old full-Beltway ring, drawn faint for comparison
    CHORO.forEach(function (m) {
      scales[m[0]] = { key: m[1], fn: quantileScale(Object.keys(info).map(function (id) { return info[id].demographics[m[1]]; })) };
    });
    sites.forEach(function (s) { if (cats.indexOf(s.category) < 0) cats.push(s.category); });
    cats.sort();
    return view;
  }

  function fmt(v, suffix) { return v === null ? "n/a" : (Math.round(v * 10) / 10).toLocaleString() + (suffix || ""); }

  function enclaveRows(ctx, e) {
    ctx.dl([["population", String(e.population)], ["power", String(e.power)], ["cohesion", String(e.cohesion)],
      ["dominion", String(e.dominion)], ["trouble", String(e.trouble)], ["goal", e.goal]]);
  }

  window.MAP_EXT = {
    schema: validateGM,
    view: viewFromGM,
    noFog: true,
    showAllSites: true,
    title: "Baltimore - GM view",

    regionStyle: function (st, id, rev) {
      if (!rev) st.color = "#2a4046";
      if (mode !== "none") {
        st.fillColor = scales[mode].fn(view.regionInfo[id].demographics[scales[mode].key]);
        st.fillOpacity = 0.6;
      } else if (!rev) {
        st.fillColor = "url(#hatch)";
        st.fillOpacity = 1;
      }
    },

    // Hatch pattern for unrevealed regions, defined inside the regions' own SVG element.
    afterRegions: function (ctx) {
      var layers = ctx.regionLayer.getLayers();
      var svg = layers.length ? layers[0]._renderer._container : null;
      if (!svg) return;
      var defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
      defs.innerHTML = '<pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
        '<line x1="0" y1="0" x2="0" y2="7" stroke="#3a5a60" stroke-width="1.6"/></pattern>';
      svg.insertBefore(defs, svg.firstChild);
      ctx.restyle();
    },

    siteStyle: function (s, o) {
      var color = CATEGORY_COLORS[cats.indexOf(s.category) % CATEGORY_COLORS.length];
      var dim = !s.known;
      if (s.beyond) color = "#8a8a8a";   // beyond the Red Line: grey
      o.color = color;
      o.fillColor = color;
      o.weight = s.enclaves.length ? 3 : 2;
      o.fillOpacity = s.visited ? 1 : (dim ? 0.25 : 0.6);
      o.opacity = dim ? 0.7 : 1;
    },

    afterSites: function (ctx) {
      view.enclaves.forEach(function (e) {
        if (e.lat === null) return;
        L.marker([e.lat, e.lon], { pane: "sites", icon: L.divIcon({ className: "", iconSize: [0, 0],
          html: '<div style="width:12px;height:12px;margin:-6px 0 0 -6px;background:#ff4d4d;transform:rotate(45deg);border:1px solid #000"></div>' }) })
          .bindTooltip("Enclave: " + e.name, { direction: "top" })
          .on("click", function () { ctx.reset("Enclave: " + e.name, e.id); enclaveRows(ctx, e); }).addTo(ctx.map);
      });
    },

    regionPanel: function (ctx, p) {
      var r = view.regionInfo[p.id], d = r.demographics;
      ctx.panel.appendChild(ctx.h("h3", "GM: tract demographics (area-weighted)"));
      ctx.dl([["kind", r.kind + ", " + r.county], ["population (2020)", fmt(d.pop2020)], ["households", fmt(d.households)],
        ["density /km2", fmt(d.pop_density_km2)], ["no vehicle", fmt(d.pct_hh_no_vehicle, "%")], ["poverty", fmt(d.poverty_rate, "%")]]);
    },

    sitePanel: function (ctx, s) {
      ctx.panel.appendChild(ctx.h("h3", "GM: brief"));
      ctx.panel.appendChild(ctx.h("p", s.brief, "brief"));
      if (s.beyond) ctx.panel.appendChild(ctx.h("p", "BEYOND THE RED LINE (boundary v2). Status: " + (s.status || "unclassified") +
        (s.status === "ignored" ? " - kept in the database but excluded from play lists." : " - kept in play lists pending GM review.") +
        " Never visitable; a natural military staging or picket point.", "brief"));
      ctx.dl([["category", s.category], ["region", s.region ? (view.regionInfo[s.region] || {}).name : "none (outside regions)"]]);
      s.enclaves.forEach(function (e) { ctx.panel.appendChild(ctx.h("h3", "Enclave: " + e.name)); enclaveRows(ctx, e); });
      return true;
    },

    afterBuild: function (ctx) {
      var tools = ctx.$("tools");
      [["none", "no choropleth"], ["density", "population density"], ["novehicle", "% no vehicle"], ["poverty", "poverty rate"]].forEach(function (m, i) {
        var lab = document.createElement("label"), inp = document.createElement("input");
        inp.type = "radio"; inp.name = "choro"; inp.value = m[0]; inp.checked = i === 0;
        inp.addEventListener("change", function () { mode = m[0]; ctx.restyle(); });
        lab.appendChild(inp); lab.appendChild(document.createTextNode(" " + m[1]));
        tools.appendChild(lab);
      });
      var lg = ctx.$("legend");
      cats.forEach(function (c, i) {
        var dot = ctx.h("i"); dot.style.background = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
        lg.appendChild(dot); lg.appendChild(ctx.h("span", c));
      });
      var bd = ctx.h("i"); bd.style.background = "#8a8a8a";
      lg.appendChild(bd); lg.appendChild(ctx.h("span", "beyond the Red Line (" + view.sites.filter(function (s) { return s.beyond; }).length + " sites, grey)"));
      if (view.v1.length) {   // v1 ring, faint dotted grey (the line itself is drawn by map.js from the v2 ring layer)
        L.polyline(view.v1.map(function (c) { return [c[1], c[0]]; }), { pane: "line", renderer: L.svg({ pane: "line" }), interactive: false,
          color: "#8a8a8a", weight: 1.5, dashArray: "2 5", opacity: 0.55 }).addTo(ctx.map);
        lg.appendChild(ctx.h("div", "faint dotted grey: v1 full-Beltway ring (kept for reference)"));
      }
      if (view.unplaced) lg.appendChild(ctx.h("div", view.unplaced + " sites have no coordinates and are not shown."));
    }
  };
})();
