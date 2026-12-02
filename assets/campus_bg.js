// Interior map background (player and GM pages share it): building blocks, street labels and bands of one site.
// Draws ONLY what the site's layout data says (export field `background`, built from gm/sites/<site>_layout.json by
// tools/layouts.py): nothing about any particular site lives here. A block is drawn only when at least one of its
// listed zones is on the map being rendered (the player export already lists only exported zones), and a street label
// only when its position falls inside the current view. Coordinates are the 1800x1100 schematic canvas (north up).
// A malformed background throws (the page shows a FAILED banner); a missing one is an error, never a silent blank.
(function (root) {
  "use strict";
  var SVGNS = "http://www.w3.org/2000/svg";
  function el(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function checkBackground(bg) {
    need(bg && (bg.layout_source === "file" || bg.layout_source === "auto") && Array.isArray(bg.blocks) && Array.isArray(bg.streets) && Array.isArray(bg.bands),
      "background must be {layout_source, blocks, streets, bands}");
  }
  // svg: target element; ids: {zoneId: true} of the zones on this map; view: {x0, y0, x1, y1} of the viewBox; bg: the background object.
  function draw(svg, ids, view, bg) {
    checkBackground(bg);
    var g = el("g", { "class": "campus-bg", "aria-hidden": "true" });
    function inView(x, y) { return x >= view.x0 && x <= view.x1 && y >= view.y0 && y <= view.y1; }
    bg.bands.forEach(function (b) {   // drawn first, clipped to the view
      var x0 = Math.max(view.x0, b.x), x1 = Math.min(view.x1, b.x + b.w), y0 = Math.max(view.y0, b.y), y1 = Math.min(view.y1, b.y + b.h);
      if (x1 > x0 && y1 > y0) g.appendChild(el("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: "#0c1a1d" }));
    });
    bg.blocks.forEach(function (b) {
      if (!b.zones.some(function (z) { return ids[z]; })) return;
      g.appendChild(el("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 10, fill: "#0a1417", stroke: "#22363a", "stroke-width": 2, "stroke-dasharray": "10 6" }));
      g.appendChild(el("text", { x: b.label_x !== undefined ? b.label_x : b.x + 14, y: b.label_y !== undefined ? b.label_y : b.y + 22, fill: "#4b6a6d", "font-size": 16, "font-style": "italic", "font-family": "Georgia, serif" }, b.label));
      if (b.glyph) {   // dome with a spire: centre x, base line y, radius
        var d = b.glyph;
        need(d.kind === "dome", "unknown glyph " + d.kind);
        g.appendChild(el("path", { d: "M" + (d.cx - d.r) + "," + d.base + " A" + d.r + "," + d.r + " 0 0 1 " + (d.cx + d.r) + "," + d.base + " Z", fill: "#14262a", stroke: "#4b6a6d", "stroke-width": 2 }));
        g.appendChild(el("line", { x1: d.cx, y1: d.base - d.r, x2: d.cx, y2: d.base - d.r - 44, stroke: "#4b6a6d", "stroke-width": 2 }));
        g.appendChild(el("rect", { x: d.cx - d.r - 14, y: d.base, width: 2 * d.r + 28, height: 12, fill: "#14262a", stroke: "#4b6a6d", "stroke-width": 2 }));
      }
    });
    bg.streets.forEach(function (s) {
      if (!inView(s.x, s.y)) return;
      var t = el("text", { x: s.x, y: s.y, fill: "#5d7f82", "font-size": 16, "letter-spacing": 4, "text-anchor": "middle", "font-family": "Gill Sans, Helvetica, sans-serif" }, s.text);
      if (s.rot) t.setAttribute("transform", "rotate(" + s.rot + " " + s.x + " " + s.y + ")");
      g.appendChild(t);
    });
    svg.appendChild(g);
  }
  root.CampusBg = { draw: draw, check: checkBackground };
})(window);
