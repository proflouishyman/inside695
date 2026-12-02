// Static campus background for the Johns Hopkins Hospital ward map (player and GM pages share it).
// Draws real, public things only: street names and the named building blocks the zones sit in. A block is drawn only
// when at least one of its zones is part of the map being rendered (so the fog never names a block the party has not
// seen), and a street label only when its position falls inside the current view. Coordinates are the 1800x1100
// schematic canvas of tools/ward.py (north up, west left); they are stylised, not surveyed.
// Sources: JHH campus map (hopkinsmedicine.org), OpenStreetMap street positions (see docs/tools/hospital.md).
(function (root) {
  "use strict";
  var SVGNS = "http://www.w3.org/2000/svg";
  function el(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  var BLOCKS = [
    { id: "billings", label: "Billings Building (1889)", x: 30, y: 40, w: 300, h: 360, zones: ["U"] },
    { id: "phipps", label: "Henry Phipps Psychiatric Clinic (1913)", x: 630, y: 36, w: 920, h: 380, zones: ["A", "B", "C", "D", "E", "F"] },
    { id: "nelson", label: "Nelson / Harvey patient floors", x: 630, y: 420, w: 920, h: 184, zones: ["G", "H", "I"] },
    { id: "zayed", label: "Zayed / Bloomberg main level", lx: 344, ly: 904, x: 330, y: 608, w: 1430, h: 318, zones: ["J", "K", "L", "M", "N", "O", "P", "Q"] },
    { id: "garage", label: "Orleans Street Garage and service block", x: 630, y: 950, w: 1130, h: 150, zones: ["R", "S", "T"] }
  ];
  var STREETS = [
    { text: "E MONUMENT ST", x: 900, y: 34, rot: 0 },
    { text: "N BROADWAY", x: 14, y: 520, rot: -90 },
    { text: "N WOLFE ST", x: 1786, y: 520, rot: 90 },
    { text: "ORLEANS ST", x: 1180, y: 943, rot: 0 }
  ];
  // svg: target element; ids: {zoneId: true} of the zones on this map; view: {x0, y0, x1, y1} of the viewBox.
  function draw(svg, ids, view) {
    var g = el("g", { "class": "campus-bg", "aria-hidden": "true" });
    function inView(x, y) { return x >= view.x0 && x <= view.x1 && y >= view.y0 && y <= view.y1; }
    BLOCKS.forEach(function (b) {
      if (!b.zones.some(function (z) { return ids[z]; })) return;
      g.appendChild(el("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 10, fill: "#0a1417", stroke: "#22363a", "stroke-width": 2, "stroke-dasharray": "10 6" }));
      g.appendChild(el("text", { x: b.lx || b.x + 14, y: b.ly || b.y + 22, fill: "#4b6a6d", "font-size": 16, "font-style": "italic", "font-family": "Georgia, serif" }, b.label));
      if (b.id === "billings") { // dome glyph with spire over the rotunda
        g.appendChild(el("path", { d: "M120,200 A60,60 0 0 1 240,200 Z", fill: "#14262a", stroke: "#4b6a6d", "stroke-width": 2 }));
        g.appendChild(el("line", { x1: 180, y1: 140, x2: 180, y2: 96, stroke: "#4b6a6d", "stroke-width": 2 }));
        g.appendChild(el("rect", { x: 106, y: 200, width: 148, height: 12, fill: "#14262a", stroke: "#4b6a6d", "stroke-width": 2 }));
      }
    });
    STREETS.forEach(function (s) {
      if (!inView(s.x, s.y)) return;
      var t = el("text", { x: s.x, y: s.y, fill: "#5d7f82", "font-size": 16, "letter-spacing": 4, "text-anchor": "middle", "font-family": "Gill Sans, Helvetica, sans-serif" }, s.text);
      if (s.rot) t.setAttribute("transform", "rotate(" + s.rot + " " + s.x + " " + s.y + ")");
      g.appendChild(t);
    });
    if (inView(1180, 940)) g.insertBefore(el("rect", { x: Math.max(view.x0, 0), y: 928, width: Math.min(view.x1, 1800) - Math.max(view.x0, 0), height: 20, fill: "#0c1a1d" }), g.firstChild);
    svg.appendChild(g);
  }
  root.CampusBg = { draw: draw };
})(window);
