/* Module-style floor plan renderer (SVG). Reusable on GM and player pages.
 *
 *   const fp = FloorPlan.render(container, data, { view: 'gm' | 'player', sheet: 's3', select: 'K', onZoneClick(zoneId, zone) {} });
 *
 * data: a floor-plan export, schema inside695.gm.floorplan/1 (view 'gm') or inside695.site.floorplan.player/1 (view 'player').
 * Returns { selectSheet(id), selectZone(id | null to clear), current(), destroy() }. Throws (loudly) on a schema/view mismatch or a missing field.
 * All geometry is in 5-ft grid squares (x east, y south); one SVG user unit = one square. */
(function (global) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var SCHEMAS = { gm: 'inside695.gm.floorplan/1', player: 'inside695.site.floorplan.player/1' };

  function el(name, attrs, parent, text) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function need(cond, msg) { if (!cond) throw new Error('FloorPlan: ' + msg); }
  function pts(poly) { return poly.map(function (p) { return p[0] + ',' + p[1]; }).join(' '); }
  function inPoly(p, poly) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  /* First of the four inset corners of the bbox that lies inside the zone (so a badge never sits on an arm or outside). */
  function cornerInside(z, b) {
    var cands = [], ins = [.9, 2.2];
    ins.forEach(function (k) { cands.push([b.x1 - k, b.y0 + k], [b.x0 + k, b.y0 + k], [b.x1 - k, b.y1 - k], [b.x0 + k, b.y1 - k]); });
    for (var i = 0; i < cands.length; i++) if (z.polygons.some(function (pl) { return inPoly(cands[i], pl) && inPoly([cands[i][0] - .8, cands[i][1]], pl) && inPoly([cands[i][0] + .8, cands[i][1]], pl); })) return cands[i];
    return z.label_at;
  }
  function bbox(polys) {
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    polys.forEach(function (poly) { poly.forEach(function (p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }); });
    return { x0: x0, y0: y0, x1: x1, y1: y1, w: x1 - x0, h: y1 - y0 };
  }
  /* Greedy word wrap by an estimated glyph width (0.52 em for Georgia). */
  function wrap(text, fs, maxw) {
    var per = Math.max(4, Math.floor(maxw / (fs * 0.52))), lines = [], cur = '';
    text.split(' ').forEach(function (w) {
      if (cur && (cur + ' ' + w).length > per) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
    });
    if (cur) lines.push(cur);
    return lines;
  }

  /* ---- symbols, drawn for a wall running along x at the origin; vertical walls rotate the group by 90 degrees */
  function doorSymbol(g, kind, w) {
    var ink = 'fp-ink';
    function leaf(x, dir, len) {
      el('line', { x1: x, y1: 0, x2: x, y2: -len, class: 'fp-leaf' }, g);
      el('path', { d: 'M' + x + ',' + (-len) + ' A' + len + ',' + len + ' 0 0 ' + (dir > 0 ? 1 : 0) + ' ' + (x + dir * len) + ',0', class: 'fp-swing' }, g);
    }
    if (kind === 'archway') {
      el('line', { x1: -w / 2, y1: -.55, x2: -w / 2, y2: .55, class: 'fp-jamb' }, g);
      el('line', { x1: w / 2, y1: -.55, x2: w / 2, y2: .55, class: 'fp-jamb' }, g);
    } else if (kind === 'window') {            // a glass partition between rooms
      el('rect', { x: -w / 2, y: -.22, width: w, height: .44, class: 'fp-glass' }, g);
      el('line', { x1: -w / 2, y1: 0, x2: w / 2, y2: 0, class: 'fp-glassline' }, g);
    } else if (kind === 'grille') {
      el('line', { x1: -w / 2, y1: 0, x2: w / 2, y2: 0, class: 'fp-grille' }, g);
    } else if (kind === 'secret') {
      el('text', { x: 0, y: .35, class: 'fp-secret', 'text-anchor': 'middle' }, g, 'S');
    } else if (kind === 'double') {
      leaf(-w / 2, 1, w / 2); leaf(w / 2, -1, w / 2);
    } else {                                    // door and locked
      leaf(-w / 2, 1, w);
    }
    if (kind === 'locked') padlock(g, 0, 0);
  }
  function padlock(g, x, y) {
    var p = el('g', { class: 'fp-lock', transform: 'translate(' + x + ',' + y + ')' }, g);
    el('path', { d: 'M-.22,-.05 v-.28 a.22,.22 0 0 1 .44,0 v.28', class: 'fp-shackle' }, p);
    el('rect', { x: -.36, y: -.05, width: .72, height: .55, rx: .08, class: 'fp-lockbody' }, p);
  }
  function stairIcon(g, kind) {
    if (kind === 'stairs') {
      el('rect', { x: -.9, y: -.7, width: 1.8, height: 1.4, class: 'fp-stairbox' }, g);
      for (var i = -.5; i <= .6; i += .35) el('line', { x1: -.9, y1: i, x2: .9, y2: i, class: 'fp-stairline' }, g);
    } else if (kind === 'bridge') {
      el('rect', { x: -.9, y: -.5, width: 1.8, height: 1, class: 'fp-stairbox' }, g);
      el('line', { x1: -.9, y1: -.2, x2: .9, y2: -.2, class: 'fp-stairline' }, g);
      el('line', { x1: -.9, y1: .2, x2: .9, y2: .2, class: 'fp-stairline' }, g);
    } else if (kind === 'elevator') {
      el('rect', { x: -.7, y: -.7, width: 1.4, height: 1.4, class: 'fp-stairbox' }, g);
      el('text', { x: 0, y: .3, class: 'fp-elev', 'text-anchor': 'middle' }, g, 'E');
    } else {
      el('rect', { x: -.9, y: -.55, width: 1.8, height: 1.1, class: 'fp-stairbox' }, g);
      el('path', { d: 'M-.5,0 H.4 M.05,-.3 L.45,0 L.05,.3', class: 'fp-arrow' }, g);
    }
  }

  /* ---- house sheets (ui_scale < 1): auto-fit plan + legend strip, collision-free labels, badges and door swings.
   * Every symbol that takes space is registered as an obstacle (plan coordinates, squares) before the next one is placed:
   * doors (swing box chosen among both sides / hinges, else a sliding symbol), stair icons, then room labels, then badges.
   * Anything that still cannot be placed without overlap is pushed onto state.problems (the test fails on any). */
  function rectsHit(a, b, pad) { return a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad; }
  function rectOf(pts) {
    var r = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
    pts.forEach(function (p) { r.x0 = Math.min(r.x0, p[0]); r.y0 = Math.min(r.y0, p[1]); r.x1 = Math.max(r.x1, p[0]); r.y1 = Math.max(r.y1, p[1]); });
    return r;
  }
  function polyArea(poly) { var a = 0; for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); }
  function boxInZone(r, z, grow) {          // the whole box lies inside the zone (all four corners in one polygon)
    var c = [[r.x0 + grow, r.y0 + grow], [r.x1 - grow, r.y0 + grow], [r.x1 - grow, r.y1 - grow], [r.x0 + grow, r.y1 - grow]];
    return z.polygons.some(function (pl) { return c.every(function (p) { return inPoly(p, pl); }); });
  }


  // ---- props: simple top-down furniture symbols (optional data.props, GM export only; docs/tools/battlemap.md "Props") ---------------------
  // A prop is {id, sheet, symbol, x, y, w, h, rot, container, items}: x, y = top-left square, w, h = footprint ALREADY rotated by rot. Symbols are drawn
  // for the unrotated footprint (w and h swapped back for 90/270) and turned. Drawn on both maps (the player-view render hides only .fp-propgm:
  // the container flag and the count of items inside). An unknown symbol throws instead of drawing a stand-in.
  var PROP_SYMBOLS = {
    rect_pillow: function (g, w, h) { el('rect', { x: .12, y: .12, width: Math.min(.7, w / 3), height: h - .24, rx: .12, class: 'fp-propd' }, g); el('line', { x1: w * .55, y1: .12, x2: w * .55, y2: h - .12, class: 'fp-propl' }, g); },
    rect_doors: function (g, w, h) { el('line', { x1: w / 2, y1: .1, x2: w / 2, y2: h - .1, class: 'fp-propl' }, g); el('circle', { cx: w / 2 - .12, cy: h / 2, r: .05, class: 'fp-propd' }, g); el('circle', { cx: w / 2 + .12, cy: h / 2, r: .05, class: 'fp-propd' }, g); },
    rect_lid: function (g, w, h) { el('rect', { x: .12, y: .12, width: w - .24, height: h - .24, rx: .08, class: 'fp-propl fp-propnofill' }, g); el('line', { x1: .12, y1: h * .4, x2: w - .12, y2: h * .4, class: 'fp-propl' }, g); },
    rect_drawers: function (g, w, h) { [1, 2].forEach(function (i) { el('line', { x1: w * (i / 3), y1: .12, x2: w * (i / 3), y2: h - .12, class: 'fp-propl' }, g); }); },
    rect_lines: function (g, w, h) { var long = h >= w; for (var i = 1; i < 4; i++) el('line', long ? { x1: .12, y1: h * i / 4, x2: w - .12, y2: h * i / 4, class: 'fp-propl' } : { x1: w * i / 4, y1: .12, x2: w * i / 4, y2: h - .12, class: 'fp-propl' }, g); },
    rect_long: function (g, w, h) { el('rect', { x: .1, y: .1, width: w - .2, height: h - .2, class: 'fp-propl fp-propnofill' }, g); },
    rect_door: function (g, w, h) { el('line', { x1: w - .2, y1: h * .3, x2: w - .2, y2: h * .6, class: 'fp-propl' }, g); },
    rect_plain: function () {},
    rect_back: function (g, w, h) { el('rect', { x: .06, y: .06, width: w - .12, height: Math.min(.3, h / 3), class: 'fp-propd' }, g); },
    car_top: function (g, w, h) { el('rect', { x: w * .62, y: h * .12, width: w * .12, height: h * .76, class: 'fp-propglass' }, g); el('rect', { x: w * .18, y: h * .12, width: w * .1, height: h * .76, class: 'fp-propglass' }, g); },
    van_top: function (g, w, h) { el('rect', { x: w * .78, y: h * .12, width: w * .1, height: h * .76, class: 'fp-propglass' }, g); },
    van_cross: function (g, w, h) { el('rect', { x: w * .78, y: h * .12, width: w * .1, height: h * .76, class: 'fp-propglass' }, g); el('line', { x1: w * .4, y1: h * .25, x2: w * .4, y2: h * .75, class: 'fp-propcross' }, g); el('line', { x1: w * .4 - h * .25, y1: h / 2, x2: w * .4 + h * .25, y2: h / 2, class: 'fp-propcross' }, g); },
    hatch: function (g, w, h) { for (var x = .3; x < w - .1; x += .4) el('line', { x1: x, y1: .1, x2: x, y2: h - .1, class: 'fp-propl' }, g); el('line', { x1: .1, y1: .1, x2: w - .1, y2: h - .1, class: 'fp-propl' }, g); },
    body_top: function (g, w, h) { el('circle', { cx: w * .3, cy: h / 2, r: Math.min(w, h) * .16, class: 'fp-propd' }, g); el('ellipse', { cx: w * .62, cy: h / 2, rx: w * .26, ry: h * .17, class: 'fp-propd' }, g); },
    rect_x: function (g, w, h) { el('line', { x1: .1, y1: .1, x2: w - .1, y2: h - .1, class: 'fp-propl' }, g); el('line', { x1: w - .1, y1: .1, x2: .1, y2: h - .1, class: 'fp-propl' }, g); },
    rect_dial: function (g, w, h) { el('circle', { cx: w / 2, cy: h / 2, r: Math.min(w, h) * .22, class: 'fp-propl fp-propnofill' }, g); },
    rect_glass: function (g, w, h) { el('rect', { x: w * .15, y: h * .12, width: w * .5, height: h * .76, class: 'fp-propglass' }, g); },
    rect_bolt: function (g, w, h) { el('polyline', { points: [[w * .55, h * .15], [w * .35, h * .55], [w * .52, h * .55], [w * .42, h * .88]].map(function (p) { return p.join(','); }).join(' '), class: 'fp-propl fp-propnofill' }, g); },
    rect_oval: function (g, w, h) { el('ellipse', { cx: w / 2, cy: h / 2, rx: w * .32, ry: h * .3, class: 'fp-propl fp-propnofill' }, g); },
    rubble: function (g, w, h) { [[.2, .25, .3], [.55, .2, .22], [.35, .6, .28], [.7, .65, .2]].forEach(function (c) { el('polygon', { points: [[c[0] * w - c[2], c[1] * h], [c[0] * w, c[1] * h - c[2] * .8], [c[0] * w + c[2], c[1] * h + .05], [c[0] * w, c[1] * h + c[2] * .8]].map(function (p) { return p.join(','); }).join(' '), class: 'fp-propd' }, g); }); },
    // new in the preset round: bus, pew, cart, locker bank, pump, boiler, altar, gurney, curtain, wheelchair, dumpster, student desk, stove, pallet, confessional
    bus_top: function (g, w, h) { el('rect', { x: w - .42, y: h * .12, width: .3, height: h * .76, class: 'fp-propglass' }, g); [.28, .5].forEach(function (f) { el('rect', { x: w * f, y: h * .3, width: .55, height: h * .4, rx: .05, class: 'fp-propl fp-propnofill' }, g); }); el('line', { x1: .55, y1: .15, x2: .55, y2: h - .15, class: 'fp-propl' }, g); el('line', { x1: .85, y1: .15, x2: .85, y2: h - .15, class: 'fp-propl' }, g); for (var i = 1; i < Math.floor(w) - 1; i++) el('line', { x1: i + .5, y1: .12, x2: i + .5, y2: .26, class: 'fp-propl' }, g); },
    pew_top: function (g, w, h) { el('rect', { x: .06, y: .06, width: w - .12, height: Math.min(.28, h / 3), class: 'fp-propd' }, g); [.08, w - .18].forEach(function (x) { el('rect', { x: x, y: .06, width: .1, height: h - .12, class: 'fp-propd' }, g); }); },
    cart_top: function (g, w, h) { el('rect', { x: .22, y: .22, width: w - .44, height: h - .44, rx: .05, class: 'fp-propl fp-propnofill' }, g); [[.14, .14], [w - .14, .14], [.14, h - .14], [w - .14, h - .14]].forEach(function (c) { el('circle', { cx: c[0], cy: c[1], r: .07, class: 'fp-propd' }, g); }); el('line', { x1: .22, y1: h / 2, x2: w - .22, y2: h / 2, class: 'fp-propl' }, g); },
    locker_bank: function (g, w, h) { var long = w >= h, n = Math.max(1, Math.round(long ? w : h)); for (var i = 1; i < n; i++) el('line', long ? { x1: i, y1: .08, x2: i, y2: h - .08, class: 'fp-propl' } : { x1: .08, y1: i, x2: w - .08, y2: i, class: 'fp-propl' }, g); for (var k = 0; k < n; k++) el('circle', long ? { cx: k + .5, cy: h * .62, r: .05, class: 'fp-propd' } : { cx: w * .62, cy: k + .5, r: .05, class: 'fp-propd' }, g); },
    pump_top: function (g, w, h) { el('rect', { x: w * .3, y: h * .14, width: w * .4, height: h * .72, rx: .05, class: 'fp-propl fp-propnofill' }, g); el('circle', { cx: w / 2, cy: h * .36, r: Math.min(w, h) * .1, class: 'fp-propd' }, g); el('line', { x1: w / 2, y1: h * .55, x2: w / 2, y2: h * .78, class: 'fp-propl' }, g); },
    boiler_top: function (g, w, h) { var r = Math.min(w, h) * .36; el('circle', { cx: w / 2, cy: h / 2, r: r, class: 'fp-propl fp-propnofill' }, g); el('circle', { cx: w / 2, cy: h / 2, r: r * .45, class: 'fp-propd' }, g); el('line', { x1: w / 2 + r, y1: h / 2, x2: w - .1, y2: h / 2, class: 'fp-propl' }, g); el('line', { x1: w / 2, y1: h / 2 - r, x2: w / 2, y2: .1, class: 'fp-propl' }, g); },
    altar_top: function (g, w, h) { el('rect', { x: .14, y: .14, width: w - .28, height: h - .28, class: 'fp-propl fp-propnofill' }, g); el('line', { x1: w / 2, y1: .26, x2: w / 2, y2: h - .26, class: 'fp-propl' }, g); el('line', { x1: w / 2 - .18, y1: h * .4, x2: w / 2 + .18, y2: h * .4, class: 'fp-propl' }, g); },
    gurney_top: function (g, w, h) { el('rect', { x: .12, y: .2, width: Math.min(.55, w / 3), height: h - .4, rx: .1, class: 'fp-propd' }, g); el('line', { x1: .1, y1: .16, x2: w - .1, y2: .16, class: 'fp-propl' }, g); el('line', { x1: .1, y1: h - .16, x2: w - .1, y2: h - .16, class: 'fp-propl' }, g); [[w - .2, .09], [w - .2, h - .09]].forEach(function (c) { el('circle', { cx: c[0], cy: c[1], r: .05, class: 'fp-propd' }, g); }); },
    curtain_top: function (g, w, h) { var pts = [], x = .1, up = true; while (x < w - .05) { pts.push([x, h / 2 + (up ? -.1 : .1)]); x += .25; up = !up; } el('polyline', { points: pts.map(function (p) { return p.join(','); }).join(' '), class: 'fp-propl fp-propnofill' }, g); },
    wheelchair_top: function (g, w, h) { el('circle', { cx: w * .42, cy: h * .2, r: Math.min(w, h) * .17, class: 'fp-propl fp-propnofill' }, g); el('circle', { cx: w * .42, cy: h * .8, r: Math.min(w, h) * .17, class: 'fp-propl fp-propnofill' }, g); el('rect', { x: w * .3, y: h * .32, width: w * .36, height: h * .36, class: 'fp-propd' }, g); },
    dumpster_top: function (g, w, h) { el('rect', { x: .14, y: .14, width: w - .28, height: h - .28, class: 'fp-propl fp-propnofill' }, g); el('line', { x1: w / 2, y1: .14, x2: w / 2, y2: h - .14, class: 'fp-propl' }, g); el('line', { x1: .14, y1: h / 2, x2: w - .14, y2: h / 2, class: 'fp-propl' }, g); },
    desk_chair: function (g, w, h) { el('rect', { x: .14, y: .12, width: w - .28, height: h * .42, class: 'fp-propl fp-propnofill' }, g); el('circle', { cx: w / 2, cy: h * .76, r: Math.min(w, h) * .13, class: 'fp-propd' }, g); },
    stove_top: function (g, w, h) { var r = Math.min(w, h) * .14; [.27, .73].forEach(function (fx) { [.3, .7].forEach(function (fy) { el('circle', { cx: w * fx, cy: h * fy, r: r, class: 'fp-propl fp-propnofill' }, g); }); }); },
    pallet_top: function (g, w, h) { el('rect', { x: .14, y: .14, width: w - .28, height: h - .28, class: 'fp-propl fp-propnofill' }, g); for (var i = 1; i < 4; i++) el('line', { x1: .14, y1: h * i / 4, x2: w - .14, y2: h * i / 4, class: 'fp-propl' }, g); },
    confess_top: function (g, w, h) { el('rect', { x: .12, y: .12, width: w - .24, height: h - .24, class: 'fp-propl fp-propnofill' }, g); [w * .34, w * .66].forEach(function (x) { el('line', { x1: x, y1: .12, x2: x, y2: h - .12, class: 'fp-propl' }, g); }); el('circle', { cx: w * .17, cy: h / 2, r: .05, class: 'fp-propd' }, g); el('circle', { cx: w * .83, cy: h / 2, r: .05, class: 'fp-propd' }, g); }
  };
  function drawProps(svg, data, sheet) {
    var list = (data.props || []).filter(function (p) { return p.sheet === sheet.id; });
    if (!list.length) return;
    var layer = el('g', { class: 'fp-props' }, svg);
    list.forEach(function (p) {
      need(PROP_SYMBOLS[p.symbol], 'prop ' + p.id + ' has unknown symbol ' + p.symbol);
      var turned = p.rot === 90 || p.rot === 270, lw = turned ? p.h : p.w, lh = turned ? p.w : p.h;
      var tr = p.rot === 90 ? 'translate(' + (p.x + p.w) + ',' + p.y + ') rotate(90)' : p.rot === 180 ? 'translate(' + (p.x + p.w) + ',' + (p.y + p.h) + ') rotate(180)' :
        p.rot === 270 ? 'translate(' + p.x + ',' + (p.y + p.h) + ') rotate(270)' : 'translate(' + p.x + ',' + p.y + ')';
      var g = el('g', { class: 'fp-prop k-' + p.symbol, 'data-prop': p.id, transform: tr }, layer);
      el('rect', { x: .06, y: .06, width: lw - .12, height: lh - .12, rx: .1, class: 'fp-propbody' }, g);
      PROP_SYMBOLS[p.symbol](g, lw, lh);
      if (p.container) {                       // GM only: a small corner mark; amber when it holds items
        var m = el('g', { class: 'fp-propgm' }, layer);
        el('circle', { cx: p.x + p.w - .22, cy: p.y + .22, r: .16, class: p.items > 0 ? 'fp-propitems' : 'fp-propempty' }, m);
      }
    });
  }

  function drawHouseSheet(host, data, sheet, opts, state) {
    var gm = opts.view === 'gm', V = sheet.view, K = sheet.ui_scale;
    var problems = state.problems = state.problems || [];
    var svg = el('svg', { viewBox: V.x + ' ' + V.y + ' ' + V.w + ' ' + V.h, class: 'fp-svg fp-house', role: 'img', 'aria-label': 'Floor plan: ' + (sheet.title || 'sheet ' + sheet.order) }, host);
    var defs = el('defs', {}, svg);
    function hatch(id, bg, ln) {
      var p = el('pattern', { id: id, width: 1.2, height: 1.2, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
      el('rect', { width: 1.2, height: 1.2, fill: bg }, p);
      el('line', { x1: 0, y1: 0, x2: 0, y2: 1.2, stroke: ln, 'stroke-width': .18 }, p);
    }
    hatch('fp-hatchc-' + sheet.id, '#ece1be', '#d8c89d');     // neighbours: pale context
    hatch('fp-hatcho-' + sheet.id, '#e7d9b3', '#cdb98a');     // own footprint beyond the modelled rooms
    var clip = el('clipPath', { id: 'fp-clip-' + sheet.id }, defs);
    el('rect', { x: V.x, y: V.y, width: V.w, height: V.h }, clip);
    var paper = el('rect', { x: V.x, y: V.y, width: V.w, height: V.h, class: 'fp-paper' }, svg);
    var world = el('g', { 'clip-path': 'url(#fp-clip-' + sheet.id + ')' }, svg);
    var grid = el('g', { class: 'fp-grid' }, world);
    for (var gx = Math.ceil(V.x); gx <= V.x + V.w; gx++) el('line', { x1: gx, y1: V.y, x2: gx, y2: V.y + V.h, class: gx % 5 === 0 ? 'fp-g5' : 'fp-g1' }, grid);
    for (var gy = Math.ceil(V.y); gy <= V.y + V.h; gy++) el('line', { x1: V.x, y1: gy, x2: V.x + V.w, y2: gy, class: gy % 5 === 0 ? 'fp-g5' : 'fp-g1' }, grid);
    (sheet.streets || []).forEach(function (st) { el('polyline', { points: pts(st.polyline), class: 'fp-street' }, world); });
    (sheet.streets || []).forEach(function (st) {
      if (st.label_at) el('text', { x: st.label_at[0], y: st.label_at[1], class: 'fp-streetname', 'text-anchor': 'middle', transform: 'rotate(' + st.label_angle + ' ' + st.label_at[0] + ' ' + st.label_at[1] + ')' }, world, st.name.toUpperCase());
    });
    var zones = data.zones.filter(function (z) { return z.sheet === sheet.id; });
    var byId = {}; data.zones.forEach(function (z) { byId[z.zone_id] = z; });
    zones.forEach(function (z) { z.bb = bbox(z.polygons); });
    // The house's own footprint = the building footprint holding the most room label points; yards sit on invented 'bridge' footprints.
    var feet = sheet.footprints || [], hits = feet.map(function (f) { return f.role === 'building' ? zones.filter(function (z) { return inPoly(z.label_at, f.polygon); }).length : -1; });
    var own = hits.indexOf(Math.max.apply(null, hits));
    feet.forEach(function (f, i) {
      if (f.role !== 'building') return;
      el('polygon', { points: pts(f.polygon), class: 'fp-foot ' + (i === own ? 'own' : 'ctx'), fill: 'url(#' + (i === own ? 'fp-hatcho-' : 'fp-hatchc-') + sheet.id + ')' }, world);
    });
    function zoneKind(z) {
      if (sheet.solid_walls) return 'in';   // real-plan interiors have no OSM footprint: every room is indoor, so solid walls (not dashed open ground)
      var fi = -1; feet.forEach(function (f, i) { if (f.role === 'building' && inPoly(z.label_at, f.polygon)) fi = i; });
      return fi === own ? 'in' : fi >= 0 ? 'neigh' : 'outdoor';
    }
    var isKnown = function (z) { return gm || z.state === 'visited'; };
    zones.forEach(function (z) {
      var kn = isKnown(z);
      var g = el('g', { class: 'fp-zone ' + (gm ? 'gm' : z.state) + ' ' + zoneKind(z) + (kn ? ' clickable' : ''), 'data-zone': z.zone_id, tabindex: kn ? 0 : -1 }, svg);
      z.polygons.forEach(function (poly) { el('polygon', { points: pts(poly), class: 'fp-room' }, g); });
      state.zoneEls[z.zone_id] = g;
      if (kn) {
        var act = function () { state.selectZone(z.zone_id, true); };
        g.addEventListener('click', act);
        g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
      }
    });
    drawProps(svg, data, sheet);
    function zoneAt(p) { return zones.filter(function (z) { return z.polygons.some(function (pl) { return inPoly(p, pl); }); })[0] || null; }

    // ---- obstacles (plan coordinates) and the door/opening pass
    var obst = [];
    function plan(d, lx, ly) { return d.axis === 'v' ? [d.at[0] - ly, d.at[1] + lx] : [d.at[0] + lx, d.at[1] + ly]; }
    function localBox(d, w, side, depth) {      // local box x in [-w/2, w/2], y in [-depth, 0] (side +1) or [0, depth] (side -1), in plan coordinates
      var y0 = side > 0 ? -depth : 0, y1 = side > 0 ? 0 : depth;
      return rectOf([plan(d, -w / 2, y0), plan(d, w / 2, y0), plan(d, w / 2, y1), plan(d, -w / 2, y1)]);
    }
    var walls = el('g', { class: 'fp-doors' }, svg);
    function swing(g, hx, dirx, len, side) {
      var s = side > 0 ? 1 : -1;
      el('line', { x1: hx, y1: 0, x2: hx, y2: -s * len, class: 'fp-leaf' }, g);
      el('path', { d: 'M' + hx + ',' + (-s * len) + ' A' + len + ',' + len + ' 0 0 ' + (dirx * s > 0 ? 1 : 0) + ' ' + (hx + dirx * len) + ',0', class: 'fp-swing' }, g);
    }
    function slide(g, w, side) {                // sliding / pocket symbol: a thin panel beside the opening, with an arrow
      var s = side > 0 ? 1 : -1;
      el('line', { x1: -w / 2, y1: -s * .28, x2: w / 2, y2: -s * .28, class: 'fp-slideline' }, g);
      el('path', { d: 'M' + (-w * .2) + ',' + (-s * .28) + ' H' + (w * .2) + ' M' + (w * .08) + ',' + (-s * .4) + ' L' + (w * .2) + ',' + (-s * .28) + ' L' + (w * .08) + ',' + (-s * .16), class: 'fp-slidearrow' }, g);
    }
    // Place one door-like item. `item` = {id, at, axis, width, kind, label, lock, lock_open, home (zone it must swing into, or null), cls}
    function placeDoor(item) {
      var w = item.width, kind = item.kind, g = el('g', { class: item.cls + ' k-' + kind, 'data-door': item.id, transform: 'translate(' + item.at[0] + ',' + item.at[1] + ')' + (item.axis === 'v' ? ' rotate(90)' : '') }, walls);
      var gapBox = localBox(item, w, 1, .33), gapBox2 = localBox(item, w, -1, .33);
      var gap = { x0: Math.min(gapBox.x0, gapBox2.x0), y0: Math.min(gapBox.y0, gapBox2.y0), x1: Math.max(gapBox.x1, gapBox2.x1), y1: Math.max(gapBox.y1, gapBox2.y1) };
      el('rect', { x: -w / 2, y: -.17, width: w, height: .34, class: 'fp-gap' }, g);   // paper-coloured: opens the wall for the door
      var swings = kind === 'door' || kind === 'locked' || kind === 'double', done = false;
      if (swings) {
        var len = kind === 'double' ? w / 2 : w, cands = [];
        [1, -1].forEach(function (side) {
          var z = zoneAt(plan(item, 0, -side * w * .6));
          if (item.home && z !== item.home) return;
          cands.push({ side: side, z: z, area: z ? polyArea(z.polygons[0]) : 0 });
        });
        cands.sort(function (a, b) { return b.area - a.area; });
        for (var ci = 0; ci < cands.length && !done; ci++) {
          var c = cands[ci], hinges = kind === 'double' ? [1] : [1, -1];
          for (var hi = 0; hi < hinges.length && !done; hi++) {
            var box = localBox(item, w, c.side, len);
            var ok = c.z && boxInZone(box, c.z, .03) && !obst.some(function (o) { return rectsHit(box, o.r, -.02); });
            // hinge side decides which end of the box the leaf stands on; the box is the same, but choose the hinge away from a neighbouring door
            if (!ok) continue;
            if (kind === 'double') { swing(g, -w / 2, 1, len, c.side); swing(g, w / 2, -1, len, c.side); }
            else swing(g, -hinges[hi] * w / 2, hinges[hi], len, c.side);
            obst.push({ r: box, id: item.id }); done = true;
          }
        }
        if (!done) {                              // no clear swing on either side: sliding symbol
          var sb = localBox(item, w, 1, .35), sb2 = localBox(item, w, -1, .35);
          slide(g, w, 1); item.slid = true;
          obst.push({ r: gap, id: item.id });
          done = true;
        } else obst.push({ r: gap, id: item.id + '#gap' });
      } else {
        if (kind === 'archway') { el('line', { x1: -w / 2, y1: -.32, x2: -w / 2, y2: .32, class: 'fp-jamb' }, g); el('line', { x1: w / 2, y1: -.32, x2: w / 2, y2: .32, class: 'fp-jamb' }, g); }
        else if (kind === 'window') { el('rect', { x: -w / 2, y: -.2, width: w, height: .4, class: 'fp-glass' }, g); el('line', { x1: -w / 2, y1: 0, x2: w / 2, y2: 0, class: 'fp-glassline' }, g); }
        else if (kind === 'grille') el('line', { x1: -w / 2, y1: 0, x2: w / 2, y2: 0, class: 'fp-grille' }, g);
        else if (kind === 'secret') el('text', { x: 0, y: .3, class: 'fp-secret', 'text-anchor': 'middle', style: 'font-size:.8px' }, g, 'S');
        obst.push({ r: gap, id: item.id });
      }
      if (kind === 'locked' && gm) padlock(g, 0, 0);
      if (gm && item.label) el('title', {}, g, item.label + (item.lock ? ' [' + item.lock + (item.lock_open ? ', opened' : ', closed') + ']' : ''));
    }
    data.doors.filter(function (d) { return d.sheet === sheet.id; }).forEach(function (d) {
      placeDoor({ id: d.id, at: d.at, axis: d.axis, width: d.width, kind: d.kind, label: d.label, lock: d.lock, lock_open: d.lock_open, home: null, cls: 'fp-door' });
    });
    data.openings.filter(function (o) { return o.sheet === sheet.id; }).forEach(function (o) {
      var home = byId[o.zone];
      var isWin = o.kind === 'window';
      var it = { id: 'o:' + o.id, at: o.at, axis: o.axis, width: o.kind === 'double' ? 1.2 : o.kind === 'window' ? .6 : .7,   /* = make_house.OPEN_W */ kind: isWin ? 'window' : o.kind === 'double' ? 'double' : 'door', label: o.label, home: home, cls: 'fp-open' };
      if (isWin) {                              // windows: the glass sits in the wall; no swing, small obstacle
        placeDoor(it);
      } else placeDoor(it);
    });

    // ---- stair / passage icons (they may move inside their room to keep clear of swings)
    var orderOf = {}; data.sheets.forEach(function (s) { orderOf[s.id] = s.order; });
    var trans = el('g', { class: 'fp-transs' }, svg);
    var IS = .62;   // house stair icons are drawn at 0.62 of the sheet scale so they fit a 1-square stair hall
    function iconBox(kind) { return kind === 'elevator' ? [.7 * K * IS, .7 * K * IS] : [.9 * K * IS, (kind === 'stairs' ? .7 : kind === 'bridge' ? .5 : .55) * K * IS]; }
    data.transitions.forEach(function (t) {
      [[t.sheet_from, t.at_a, t.sheet_to, t.zone_b, t.zone_a], [t.sheet_to, t.at_b, t.sheet_from, t.zone_a, t.zone_b]].forEach(function (e) {
        if (e[0] !== sheet.id) return;
        var z = byId[e[4]], hb = iconBox(t.kind), hw = hb[0], hh = hb[1];
        var pos = null, best = 1e9, wb = z.bb;
        for (var x = wb.x0 + hw + .15; x <= wb.x1 - hw - .15 + 1e-6; x += .05) for (var y = wb.y0 + hh + .15; y <= wb.y1 - hh - .15 + 1e-6; y += .05) {
          var r = { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
          if (!boxInZone(r, z, 0) || obst.some(function (o) { return rectsHit(r, o.r, .04); })) continue;
          var dd = Math.hypot(x - e[1][0], y - e[1][1]);
          if (dd < best) { best = dd; pos = [x, y]; }
        }
        if (!pos) { pos = e[1]; problems.push('sheet ' + sheet.id + ': no clear spot for the ' + t.kind + ' icon in ' + z.zone_id); }
        obst.push({ r: { x0: pos[0] - hw, y0: pos[1] - hh, x1: pos[0] + hw, y1: pos[1] + hh }, id: t.id });
        var same = e[2] === sheet.id;
        var g = el('g', { class: 'fp-trans k-' + t.kind + (same ? '' : ' link'), 'data-trans': t.id, transform: 'translate(' + pos[0] + ',' + pos[1] + ') scale(' + (K * IS) + ')' }, trans);
        stairIcon(g, t.kind);
        if (t.lock && gm) padlock(g, -.95, -.55);
        if (!same) {
          g.setAttribute('tabindex', 0);
          var go = function () { state.selectSheet(e[2], true); };
          g.addEventListener('click', go);
          g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') go(); });
          el('title', {}, g, t.label + ' - open sheet ' + orderOf[e[2]] + ' (zone ' + e[3] + ')');
        } else el('title', {}, g, t.label);
      });
    });

    // ---- labels (id + name inside the room when they fit clear of everything), then badges in free corners.
    // What does not fit inside its room becomes a callout: a small circle outside the plan's rooms with a leader line to the room.
    var FS_NAME = [.42, .36, .3], OPTIONS = [[.62, FS_NAME[0]], [.62, FS_NAME[1]], [.58, FS_NAME[2]], [.62, null], [.5, null], [.4, null]];
    var labelsG = el('g', { class: 'fp-labels', 'pointer-events': 'none' }, svg);
    var callouts = [];                           // boxes of callouts placed so far (outside every room)
    function buildLabel(z, idFs, nameFs) {       // a group at the origin, measured by the browser; null when the name needs more than 3 lines
      var g = el('g', { class: 'fp-label' }, labelsG), y = idFs * .85;
      el('text', { x: 0, y: y, class: 'fp-zid', 'text-anchor': 'middle', style: 'font-size:' + idFs + 'px' }, g, z.zone_id);
      if (nameFs) {
        var lines = wrap(z.name || '', nameFs, z.bb.w - .45);
        if (lines.length > 3) { labelsG.removeChild(g); return null; }
        lines.forEach(function (ln, i) { el('text', { x: 0, y: y + (i + 1) * nameFs * 1.2 + .06, class: 'fp-name', 'text-anchor': 'middle', style: 'font-size:' + nameFs + 'px' }, g, ln); });
      }
      var b = g.getBBox();
      need(b.width > 0 && b.height > 0, 'label of zone ' + z.zone_id + ' has no measurable size (is the plan hidden?)');
      return { g: g, w: b.width, h: b.height, ox: b.x + b.width / 2, oy: b.y + b.height / 2 };
    }
    function findSpot(z, w, h, ctr, extra) {    // nearest free axis-aligned box of w x h inside the zone, or null
      var wb = z.bb, best = null, bd = 1e9;
      for (var x = wb.x0 + w / 2 + .2; x <= wb.x1 - w / 2 - .2 + 1e-6; x += .1) for (var y = wb.y0 + h / 2 + .2; y <= wb.y1 - h / 2 - .2 + 1e-6; y += .1) {
        var r = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
        if (!boxInZone(r, z, 0)) continue;
        if (obst.some(function (o) { return rectsHit(r, o.r, .1); }) || extra.some(function (o) { return rectsHit(r, o, .08); })) continue;
        var dd = Math.hypot(x - ctr[0], y - ctr[1]);
        if (dd < bd) { bd = dd; best = [x, y]; }
      }
      return best;
    }
    function findOutside(z, w, h) {              // nearest free box of w x h on paper that is inside no room of this sheet, or null
      var best = null, bd = 1e9, c = z.label_at;
      for (var x = V.x + w / 2 + .15; x <= V.x + V.w - w / 2 - .15; x += .1) for (var y = V.y + h / 2 + .15; y <= V.y + V.h - h / 2 - .15; y += .1) {
        var r = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
        if (zones.some(function (q) { return rectsHit(r, q.bb, -.0) && q.polygons.some(function (pl) { return rectsHit(r, rectOf(pl), 0); }); })) continue;
        if (obst.some(function (o) { return rectsHit(r, o.r, .05); }) || callouts.some(function (o) { return rectsHit(r, o, .05); })) continue;
        var dd = Math.hypot(x - c[0], y - c[1]);
        if (dd < bd) { bd = dd; best = [x, y]; }
      }
      return best;
    }
    function callout(z, text, cls, r) {          // circle with `text` outside the rooms, leader line to the room's centre; returns false when no free paper is left
      var sp = findOutside(z, r * 2, r * 2);
      if (!sp) return false;
      callouts.push({ x0: sp[0] - r, y0: sp[1] - r, x1: sp[0] + r, y1: sp[1] + r });
      var g = el('g', { class: 'fp-label callout ' + cls }, labelsG);
      el('line', { x1: sp[0], y1: sp[1], x2: z.label_at[0], y2: z.label_at[1], class: 'fp-leader' }, g);
      el('circle', { cx: sp[0], cy: sp[1], r: r, class: 'fp-callcirc' }, g);
      el('text', { x: sp[0], y: sp[1] + r * .36, class: cls === 'zb' ? 'fp-zbadgen' : 'fp-zid', 'text-anchor': 'middle', style: 'font-size:' + (r * 1.0) + 'px' + (cls === 'zb' ? ';fill:#fff' : '') }, g, text);
      return true;
    }
    var legendRows = [];
    zones.forEach(function (z) {
      if (!isKnown(z)) return;
      var wantZ = gm && z.zombies > 0, hasTok = data.party && data.party.sheet === sheet.id && data.party.zone === z.zone_id;
      var done = null, firstFit = null;
      for (var oi = 0; oi < OPTIONS.length && !done; oi++) {
        var lab = buildLabel(z, OPTIONS[oi][0], OPTIONS[oi][1]);
        if (!lab) continue;
        var spot = findSpot(z, lab.w, lab.h, z.label_at, []), keep = false;
        if (spot) {
          var extra = [{ x0: spot[0] - lab.w / 2, y0: spot[1] - lab.h / 2, x1: spot[0] + lab.w / 2, y1: spot[1] + lab.h / 2 }], badge = {}, ok = true;
          [['z', wantZ, .6 * K], ['t', hasTok, .65 * K]].forEach(function (b) {
            if (!b[1]) return;
            var s2 = findSpot(z, b[2] * 2, b[2] * 2, [z.bb.x1, z.bb.y0], extra);
            if (!s2) { ok = false; return; }
            badge[b[0]] = s2; extra.push({ x0: s2[0] - b[2], y0: s2[1] - b[2], x1: s2[0] + b[2], y1: s2[1] + b[2] });
          });
          if (ok) { done = { lab: lab, spot: spot, badge: badge, extra: extra, named: !!OPTIONS[oi][1] }; keep = true; }
          else if (!firstFit) { firstFit = { lab: lab, spot: spot, named: !!OPTIONS[oi][1] }; keep = true; }
        }
        if (!keep) labelsG.removeChild(lab.g);
        else if (firstFit && !done && firstFit.lab !== lab) labelsG.removeChild(lab.g);
      }
      if (done && firstFit && firstFit.lab !== done.lab) labelsG.removeChild(firstFit.lab.g);
      var use = done || (firstFit && { lab: firstFit.lab, spot: firstFit.spot, badge: {}, extra: [{ x0: firstFit.spot[0] - firstFit.lab.w / 2, y0: firstFit.spot[1] - firstFit.lab.h / 2, x1: firstFit.spot[0] + firstFit.lab.w / 2, y1: firstFit.spot[1] + firstFit.lab.h / 2 }], named: firstFit.named });
      var badges = {};
      if (use) {
        use.lab.g.setAttribute('transform', 'translate(' + (use.spot[0] - use.lab.ox) + ',' + (use.spot[1] - use.lab.oy) + ')');
        z.named = use.named; badges = use.badge;
        if (!done) {                              // the label fits but its badges do not: try each badge again alone around the label, else callout
          [['z', wantZ, .6 * K], ['t', hasTok, .65 * K]].forEach(function (b) {
            if (!b[1]) return;
            var s2 = findSpot(z, b[2] * 2, b[2] * 2, [z.bb.x1, z.bb.y0], use.extra);
            if (s2) { badges[b[0]] = s2; use.extra.push({ x0: s2[0] - b[2], y0: s2[1] - b[2], x1: s2[0] + b[2], y1: s2[1] + b[2] }); }
          });
        }
      } else if (!callout(z, z.zone_id, 'id', .42)) problems.push('sheet ' + sheet.id + ': room ' + z.zone_id + ' has no room for its id inside or beside the plan');
      if (wantZ && !badges.z && !callout(z, z.zombies, 'zb', .34)) problems.push('sheet ' + sheet.id + ': no room for the zombie badge of ' + z.zone_id);
      if (hasTok && !badges.t) problems.push('sheet ' + sheet.id + ': no room for the party token in ' + z.zone_id);
      if (badges.z) { var gz = el('g', { class: 'fp-badge' }, svg); el('circle', { cx: badges.z[0], cy: badges.z[1], r: .6 * K, class: 'fp-zbadge' }, gz); el('text', { x: badges.z[0], y: badges.z[1] + .3 * K * .8, class: 'fp-zbadgen', 'text-anchor': 'middle', style: 'font-size:' + (K * .8) + 'px' }, gz, z.zombies); el('title', {}, gz, z.zombies + ' zombies'); }
      if (badges.t) { var tk = el('g', { class: 'fp-token', transform: 'translate(' + badges.t[0] + ',' + badges.t[1] + ') scale(' + (K * .65) + ')', 'pointer-events': 'none' }, svg); el('circle', { r: 1, class: 'fp-tokenring' }, tk); el('text', { y: .38, class: 'fp-tokentext', 'text-anchor': 'middle' }, tk, 'P'); el('title', {}, tk, 'The party is here'); }
      legendRows.push(z);
    });

    // ---- legend: every room's id and name (the name is also inside the room when it fits), north arrow, true-length scale bar.
    // Tall plans get the legend as a strip on the right, wide plans get it in columns below, so the plan keeps most of the width either way.
    var FS_L = .5, LH = .62, LW = 6.6, IDW = Math.max(1.4, .32 * Math.max.apply(null, legendRows.map(function (z) { return z.zone_id.length; }).concat([0])) + .3) /* IDW widens for long readable ids (make_building) */, GAP = .4, right = V.h >= V.w * .95;
    var leg = el('g', { class: 'fp-legendstrip' }, svg);
    var rows = legendRows.map(function (z) {
      var lines = wrap(z.name || '', FS_L, LW - IDW), meta = [];
      if (gm && z.discoverables && z.discoverables.total > 0) meta.push(['fp-found' + (z.discoverables.found === z.discoverables.total ? ' all' : ''), 'found ' + z.discoverables.found + '/' + z.discoverables.total]);
      if (gm && z.zombies > 0) meta.push(['fp-legz', 'zombies ' + z.zombies]);
      return { z: z, lines: lines, meta: meta, h: lines.length * LH + (meta.length ? .52 : 0) + GAP };
    });
    function drawRow(r, x, y) {
      var t = el('text', { x: x, y: y, class: 'fp-zid', style: 'font-size:' + FS_L + 'px' }, leg, r.z.zone_id);
      r.lines.forEach(function (ln, i) { el('text', { x: x + IDW, y: y + i * LH, class: 'fp-legrow', style: 'font-size:' + FS_L + 'px' }, leg, ln); });
      if (r.meta.length) {
        var m = el('text', { x: x + IDW, y: y + (r.lines.length - 1) * LH + .52 }, leg);
        r.meta.forEach(function (c, i) { el('tspan', { class: c[0], dx: i ? .6 : 0, style: 'font-size:' + (FS_L * .82) + 'px' }, m, c[1]); });
      }
    }
    function arrow(x, y) {
      var na = el('g', { class: 'fp-north', 'data-rot': sheet.plan_rotation_deg || 0, transform: 'translate(' + x + ',' + y + ') scale(.5)' }, svg);
      var ng = el('g', { transform: 'rotate(' + (sheet.plan_rotation_deg || 0) + ')' }, na);   // plan_rotation_deg: the building is off the north grid, so the arrow turns, not the walls
      el('circle', { r: 2.4, class: 'fp-ncircle' }, na);
      el('path', { d: 'M0,-2 L1,.8 L0,.2 L-1,.8 Z', class: 'fp-narrow' }, ng);
      el('text', { y: -2.9, class: 'fp-nt', 'text-anchor': 'middle' }, ng, 'N');
    }
    function scalebar(x, y) {                 // 4 squares = 20 ft, drawn at true length
      var sb = el('g', { class: 'fp-scale', transform: 'translate(' + x + ',' + y + ')' }, svg);
      for (var i = 0; i < 4; i++) el('rect', { x: i, y: 0, width: 1, height: .35, class: i % 2 ? 'fp-sb1' : 'fp-sb0' }, sb);
      el('text', { x: 0, y: -.3, class: 'fp-sbt', 'text-anchor': 'middle', style: 'font-size:.5px' }, sb, '0');
      el('text', { x: 4, y: -.3, class: 'fp-sbt', 'text-anchor': 'middle', style: 'font-size:.5px' }, sb, '20 ft');
      el('text', { x: 0, y: 1.25, class: 'fp-sbt', style: 'font-size:.46px' }, sb, 'one square = 5 ft');
    }
    var W2, H2;
    if (right) {
      var LX = V.x + V.w + 1, y = V.y + 2.2;
      el('text', { x: LX, y: V.y + 1.1, class: 'fp-legh', style: 'font-size:.46px' }, leg, 'ROOMS ON THIS LEVEL');
      rows.forEach(function (r) { drawRow(r, LX, y); y += r.h; });
      H2 = Math.max(V.h, y - V.y + 4.2); W2 = V.w + 1 + IDW + LW + .4;
      scalebar(LX, V.y + H2 - 2.2); arrow(LX + 7, V.y + H2 - 2.3);
      el('line', { x1: V.x + V.w + .5, y1: V.y, x2: V.x + V.w + .5, y2: V.y + H2, class: 'fp-stripline' }, svg);
    } else {
      var CW = IDW + LW + .4, cols = Math.max(1, Math.floor(V.w / CW)), per = Math.ceil(rows.length / cols), by = V.y + V.h + 1.8, ey = by;
      el('text', { x: V.x + .5, y: V.y + V.h + 1, class: 'fp-legh', style: 'font-size:.46px' }, leg, 'ROOMS ON THIS LEVEL');
      for (var c = 0; c < cols; c++) {
        var cy = by;
        rows.slice(c * per, (c + 1) * per).forEach(function (r) { drawRow(r, V.x + .5 + c * CW, cy); cy += r.h; });
        ey = Math.max(ey, cy);
      }
      H2 = ey - V.y + 3.4; W2 = V.w;
      scalebar(V.x + .5, V.y + H2 - 1.5); arrow(V.x + V.w - 2.2, V.y + H2 - 1.6);
      el('line', { x1: V.x, y1: V.y + V.h + .1, x2: V.x + V.w, y2: V.y + V.h + .1, class: 'fp-stripline' }, svg);
    }
    svg.setAttribute('viewBox', V.x + ' ' + V.y + ' ' + W2 + ' ' + H2);
    paper.setAttribute('width', W2); paper.setAttribute('height', H2);
    return svg;
  }

  /* ---- room label placement (plans drawn at full scale; houses use their own placement in drawHouseSheet).
   * A label block (code, wrapped name, "found a/b") is tried at 0.5-square offsets around the room's label_at, nearest first (ties: down,
   * then left), and taken where its padded box lies wholly inside the room and clear of the obstacle boxes (transition icon + "-> sheet n"
   * text, door swings, padlocks, exterior openings) and of the labels already placed. Rooms go smallest first (area, then id) so cramped
   * rooms keep their default spot. If nothing is clear at full size the same search repeats with a smaller name, then with the code alone
   * (LBL_STEPS). A room that still has no spot is drawn code-only at label_at and reported in problems(). Sizes and the box arithmetic
   * are mirrored by tools/battlemap.py label_layouts()/label_box(): change both together (tools/test_label_layout.py checks parity). */
  var LBL_STEPS = [[1, 1, true], [1, .8, true], [.85, .7, true], [1, 1, false], [.8, 1, false], [.65, 1, false]];   // [code scale, name scale, keep name]
  function labelSpec(z, b, step, gm) {
    var name = z.name || '', cx = z.label_at[0], thin = Math.min(b.w, b.h) < 4;
    var fsL0 = thin ? 1.3 : Math.min(2.1, Math.max(1.4, Math.min(b.w, b.h) / 4.2)), fsN0 = thin ? 1.05 : Math.max(.85, Math.min(1.2, fsL0 * .6, b.h / 7.5));
    var fsL = fsL0 * step[0], fsN = step[2] ? Math.max(.6, fsN0 * step[1]) : fsN0;
    var fnd = step[2] && gm && z.discoverables && z.discoverables.total > 0 ? 'found ' + z.discoverables.found + '/' + z.discoverables.total : null;
    var lines = thin || !step[2] ? [] : wrap(name, fsN, Math.max(4, 2 * Math.min(cx - b.x0, b.x1 - cx) - 3.2)).slice(0, 6);
    var thinTxt = thin && step[2] ? '  ' + name + (fnd ? '  (' + z.discoverables.found + '/' + z.discoverables.total + ' found)' : '') : '';
    return { thin: thin, fsL: fsL, fsN: fsN, lines: lines, fnd: fnd, nm: step[2], zid: z.zone_id, thinTxt: thinTxt };
  }
  function labelBox(sp, cx, cy) {                 // [x0, y0, x1, y1], padded by 0.2
    if (sp.thin) {
      var half = (sp.zid.length * sp.fsL * .65 + sp.thinTxt.length * sp.fsN * .52) / 2;
      return [cx - half - .2, cy + .38 - sp.fsL - .2, cx + half + .2, cy + .38 + .3 + .2];
    }
    var rows = sp.lines.concat(sp.fnd ? [sp.fnd] : []), n = rows.length, total = sp.fsL + n * sp.fsN * 1.15, y = cy - total / 2 + sp.fsL * .85 - .5;
    var top = y - sp.fsL * .85, bottom = y + sp.fsL * .25 + n * sp.fsN * 1.15 + (n ? sp.fsN * .25 : sp.fsL * .2);
    var half2 = Math.max.apply(null, [sp.zid.length * sp.fsL * .65].concat(rows.map(function (t) { return t.length * sp.fsN * .52; }))) / 2;
    return [cx - half2 - .2, top - .2, cx + half2 + .2, bottom + .2];
  }
  function localBox(axis, at, l) {                // a box given in a door/icon's local frame (wall along x, swing toward -y) -> sheet squares
    return axis === 'v' ? [at[0] - l[3], at[1] + l[0], at[0] - l[1], at[1] + l[2]] : [at[0] + l[0], at[1] + l[1], at[0] + l[2], at[1] + l[3]];
  }
  function doorLocal(kind, w) {                   // keep-out of the symbol: leaf + quarter-circle swing (door/locked), two half swings (double)
    var h = w / 2;
    if (kind === 'double') return [-h - .15, -h - .15, h + .15, .3];
    if (kind === 'archway') return [-h - .1, -.6, h + .1, .6];
    if (kind === 'window' || kind === 'grille' || kind === 'secret') return [-h - .1, -.4, h + .1, .4];
    return [-h - .15, -w - .15, Math.max(h, .45) + .15, kind === 'locked' ? .65 : .3];
  }
  function obstacleBoxes(data, sheet) {
    var out = [];
    data.doors.forEach(function (d) { if (d.sheet === sheet.id) out.push(localBox(d.axis, d.at, doorLocal(d.kind, d.width))); });
    data.openings.forEach(function (o) { if (o.sheet === sheet.id) out.push(localBox(o.axis, o.at, o.kind === 'window' ? [-1.1, -.4, 1.1, .4] : doorLocal(o.kind === 'double' ? 'double' : 'door', 2))); });
    var orderOf = {}; data.sheets.forEach(function (s) { orderOf[s.id] = s.order; });
    data.transitions.forEach(function (t) {
      [[t.sheet_from, t.at_a, t.sheet_to, t.zone_b], [t.sheet_to, t.at_b, t.sheet_from, t.zone_a]].forEach(function (e) {
        if (e[0] !== sheet.id) return;
        var at = e[1], txt = '→ ' + (e[2] === sheet.id ? e[3] : 'sheet ' + orderOf[e[2]]);
        out.push([at[0] - (t.lock ? 1.4 : 1.05), at[1] - .9, at[0] + 1.05, at[1] + .9]);                 // icon (and its padlock)
        out.push([at[0] + 1.05, at[1] - .8, at[0] + 1.15 + txt.length * .6 + .3, at[1] + .8]);            // the "-> sheet n" text
      });
    });
    return out;
  }
  function boxesTouch(a, b) { return Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1e-6 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1e-6; }
  function boxInPolys(bx, polys) {
    return polys.some(function (pl) {
      var mx = (bx[0] + bx[2]) / 2, my = (bx[1] + bx[3]) / 2;
      var pts8 = [[bx[0], bx[1]], [bx[2], bx[1]], [bx[2], bx[3]], [bx[0], bx[3]], [mx, bx[1]], [mx, bx[3]], [bx[0], my], [bx[2], my]];
      return pts8.every(function (p) { return inPoly(p, pl); }) && !pl.some(function (v) { return v[0] > bx[0] && v[0] < bx[2] && v[1] > bx[1] && v[1] < bx[3]; });
    });
  }
  function layoutLabels(data, sheet, zs, gm) {
    var obs = obstacleBoxes(data, sheet), placed = [], by = {}, problems = [];
    var order = zs.map(function (z) { var b = bbox(z.polygons); return { z: z, b: b, area: b.w * b.h }; });
    order.sort(function (p, q) { return p.area - q.area || (p.z.zone_id < q.z.zone_id ? -1 : p.z.zone_id > q.z.zone_id ? 1 : 0); });
    order.forEach(function (o) {
      var z = o.z, b = o.b, cx0 = z.label_at[0], cy0 = z.label_at[1], hit = null, i, k;
      var offs = [];
      for (var dx = Math.ceil((b.x0 - cx0) * 2) / 2; dx <= b.x1 - cx0; dx += .5) for (var dy = Math.ceil((b.y0 - cy0) * 2) / 2; dy <= b.y1 - cy0; dy += .5) offs.push([dx, dy]);
      offs.sort(function (p, q) { return (p[0] * p[0] + p[1] * p[1]) - (q[0] * q[0] + q[1] * q[1]) || q[1] - p[1] || p[0] - q[0]; });
      for (i = 0; i < LBL_STEPS.length && !hit; i++) {
        var sp = labelSpec(z, b, LBL_STEPS[i], gm);
        for (k = 0; k < offs.length; k++) {
          var cx = cx0 + offs[k][0], cy = cy0 + offs[k][1], bx = labelBox(sp, cx, cy);
          if (boxInPolys(bx, z.polygons) && !obs.some(function (r) { return boxesTouch(bx, r); }) && !placed.some(function (r) { return boxesTouch(bx, r); })) { hit = { spec: sp, cx: cx, cy: cy, box: bx }; break; }
        }
      }
      if (!hit) {
        var sp2 = labelSpec(z, b, LBL_STEPS[LBL_STEPS.length - 1], gm);
        hit = { spec: sp2, cx: cx0, cy: cy0, box: labelBox(sp2, cx0, cy0) };
        problems.push('sheet ' + sheet.id + ': room ' + z.zone_id + ' has no clear spot for its label (drawn code-only at its default point)');
      }
      placed.push(hit.box); by[z.zone_id] = hit;
    });
    return { by: by, problems: problems };
  }
  /* A street name is kept wholly inside the sheet: its centre is clamped so the rotated text (about 1.05 squares per letter) fits. */
  function streetLabelAt(st, V, name) {
    var a = (st.label_angle || 0) * Math.PI / 180, w = name.length * 1.05, hx = Math.abs(Math.cos(a)) * w / 2 + Math.abs(Math.sin(a)) * 1, hy = Math.abs(Math.sin(a)) * w / 2 + Math.abs(Math.cos(a)) * 1;
    var x = Math.min(Math.max(st.label_at[0], V.x + hx + .3), V.x + V.w - hx - .3), y = Math.min(Math.max(st.label_at[1], V.y + hy + .3), V.y + V.h - hy - .3);
    return [hx * 2 + .6 > V.w ? V.x + V.w / 2 : x, hy * 2 + .6 > V.h ? V.y + V.h / 2 : y];
  }

  function drawSheet(host, data, sheet, opts, state) {
    if ((sheet.ui_scale || 1) < 1) return drawHouseSheet(host, data, sheet, opts, state);   // houses: see above
    var view = opts.view, gm = view === 'gm', V = sheet.view, K = sheet.ui_scale || 1;   // K < 1: small plans (houses) shrink labels and symbols
    var svg = el('svg', { viewBox: V.x + ' ' + V.y + ' ' + V.w + ' ' + V.h, class: 'fp-svg', role: 'img', 'aria-label': 'Floor plan: ' + (sheet.title || 'sheet ' + sheet.order) }, host);
    var defs = el('defs', {}, svg);
    var pat = el('pattern', { id: 'fp-hatch-' + sheet.id, width: 1.2, height: 1.2, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    el('rect', { width: 1.2, height: 1.2, class: 'fp-hatchbg' }, pat);
    el('line', { x1: 0, y1: 0, x2: 0, y2: 1.2, class: 'fp-hatchline' }, pat);
    el('rect', { x: V.x, y: V.y, width: V.w, height: V.h, class: 'fp-paper' }, svg);
    var grid = el('g', { class: 'fp-grid' }, svg);
    for (var gx = Math.ceil(V.x); gx <= V.x + V.w; gx++) el('line', { x1: gx, y1: V.y, x2: gx, y2: V.y + V.h, class: gx % 5 === 0 ? 'fp-g5' : 'fp-g1' }, grid);
    for (var gy = Math.ceil(V.y); gy <= V.y + V.h; gy++) el('line', { x1: V.x, y1: gy, x2: V.x + V.w, y2: gy, class: gy % 5 === 0 ? 'fp-g5' : 'fp-g1' }, grid);
    // streets (context): a pale band with a label
    (sheet.streets || []).forEach(function (st) {
      el('polyline', { points: pts(st.polyline), class: 'fp-street' }, svg);
    });
    (sheet.streets || []).forEach(function (st) {
      if (!st.label_at) return;
      var sl = streetLabelAt(st, V, st.name);
      el('text', { x: sl[0], y: sl[1], class: 'fp-streetname', 'text-anchor': 'middle', transform: 'rotate(' + st.label_angle + ' ' + sl[0] + ' ' + sl[1] + ')' }, svg, st.name.toUpperCase());
    });
    // building footprints: hatched "not modelled" interior, heavy outline
    (sheet.footprints || []).forEach(function (f) {
      el('polygon', { points: pts(f.polygon), class: 'fp-foot', fill: 'url(#fp-hatch-' + sheet.id + ')' }, svg);
    });
    var zones = data.zones.filter(function (z) { return z.sheet === sheet.id; });
    var byId = {}; data.zones.forEach(function (z) { byId[z.zone_id] = z; });
    // rooms
    zones.forEach(function (z) {
      var known = gm || z.state === 'visited';
      var g = el('g', { class: 'fp-zone ' + (gm ? 'gm' : z.state) + (known ? ' clickable' : ''), 'data-zone': z.zone_id, tabindex: known ? 0 : -1 }, svg);
      z.polygons.forEach(function (poly) { el('polygon', { points: pts(poly), class: 'fp-room' }, g); });
      state.zoneEls[z.zone_id] = g;
      if (known) {
        var act = function () { state.selectZone(z.zone_id, true); };
        g.addEventListener('click', act);
        g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
      }
    });
    drawProps(svg, data, sheet);
    // doors: cover the wall, then the symbol
    var walls = el('g', { class: 'fp-doors' }, svg);
    data.doors.filter(function (d) { return d.sheet === sheet.id; }).forEach(function (d) {
      var g = el('g', { class: 'fp-door k-' + d.kind, 'data-door': d.id, transform: 'translate(' + d.at[0] + ',' + d.at[1] + ')' + (d.axis === 'v' ? ' rotate(90)' : '') }, walls);
      el('rect', { x: -d.width / 2, y: -.3, width: d.width, height: .6, class: 'fp-gap' }, g);
      doorSymbol(g, d.kind, d.width);
      if (gm && d.label) el('title', {}, g, d.label + (d.lock ? ' [' + d.lock + (d.lock_open ? ', opened' : ', closed') + ']' : ''));
    });
    // exterior openings
    data.openings.filter(function (o) { return o.sheet === sheet.id; }).forEach(function (o) {
      var g = el('g', { class: 'fp-open k-' + o.kind, transform: 'translate(' + o.at[0] + ',' + o.at[1] + ')' + (o.axis === 'v' ? ' rotate(90)' : '') }, walls);
      if (o.kind === 'window') {
        el('rect', { x: -1, y: -.26, width: 2, height: .52, class: 'fp-glass' }, g);
        el('line', { x1: -1, y1: 0, x2: 1, y2: 0, class: 'fp-glassline' }, g);
      } else {
        el('rect', { x: -1, y: -.3, width: 2, height: .6, class: 'fp-gap' }, g);
        doorSymbol(g, o.kind === 'double' ? 'double' : 'door', 2);
      }
      if (gm && o.label) el('title', {}, g, o.label);
    });
    // labels: placed by layoutLabels() (clear of walls, door swings, stair/elevator icons and each other), drawn where it says
    var lay = layoutLabels(data, sheet, zones.filter(function (z) { return gm || z.state === 'visited'; }), gm);
    lay.problems.forEach(function (p) { state.problems.push(p); });
    zones.forEach(function (z) {
      var known = gm || z.state === 'visited';
      if (!known) return;
      var L = lay.by[z.zone_id], sp = L.spec, cx = L.cx, cy = L.cy, b = bbox(z.polygons), fsL = sp.fsL, fsN = sp.fsN, lines = sp.lines, fnd = sp.fnd, name = z.name || '';
      var g = el('g', { class: 'fp-label', 'pointer-events': 'none' }, svg);
      if (sp.thin) {
        var tt = el('text', { x: cx, y: cy + .38, class: 'fp-name', 'text-anchor': 'middle', 'font-size': fsN }, g);
        el('tspan', { class: 'fp-zid', 'font-size': fsL }, tt, z.zone_id);
        if (sp.nm) tt.appendChild(document.createTextNode('  ' + name + (fnd ? '  (' + z.discoverables.found + '/' + z.discoverables.total + ' found)' : '')));
      } else {
        var total = fsL + (lines.length + (fnd ? 1 : 0)) * fsN * 1.15, y = cy - total / 2 + fsL * .85 - .5;
        el('text', { x: cx, y: y, class: 'fp-zid', 'text-anchor': 'middle', 'font-size': fsL }, g, z.zone_id);
        lines.forEach(function (ln, i) { el('text', { x: cx, y: y + fsL * .25 + (i + 1) * fsN * 1.15, class: 'fp-name', 'text-anchor': 'middle', 'font-size': fsN }, g, ln); });
        if (fnd) el('text', { x: cx, y: y + fsL * .25 + (lines.length + 1) * fsN * 1.15, class: 'fp-found' + (z.discoverables.found === z.discoverables.total ? ' all' : ''), 'text-anchor': 'middle' }, g, fnd);
      }
      if (gm) {                                   // live overlays: zombies (red) and discoverables found/total (amber)
        if (z.zombies > 0) {
          var cn = sp.thin ? [b.x0 + 1.2, (b.y0 + b.y1) / 2] : cornerInside(z, b), zx = cn[0], zy = cn[1];
          el('circle', { cx: zx, cy: zy, r: .75 * K, class: 'fp-zbadge' }, g);
          el('text', { x: zx, y: zy + .33 * K, class: 'fp-zbadgen', 'text-anchor': 'middle' }, g, z.zombies);
        }
      }
    });
    // transitions
    var orderOf = {}; data.sheets.forEach(function (s) { orderOf[s.id] = s.order; });
    data.transitions.forEach(function (t) {
      [[t.sheet_from, t.at_a, t.sheet_to, t.zone_b], [t.sheet_to, t.at_b, t.sheet_from, t.zone_a]].forEach(function (e, idx) {
        if (e[0] !== sheet.id) return;
        drawTransition(idx);
        function drawTransition(i) {
          var here = i === 0 ? t.at_a : t.at_b, otherSheet = i === 0 ? t.sheet_to : t.sheet_from, otherZone = i === 0 ? t.zone_b : t.zone_a;
          var same = otherSheet === sheet.id;
          var g = el('g', { class: 'fp-trans k-' + t.kind + (same ? '' : ' link'), 'data-trans': t.id, transform: 'translate(' + here[0] + ',' + here[1] + ')' + (K < 1 ? ' scale(' + K + ')' : '') }, svg);
          stairIcon(g, t.kind);
          if (t.lock && gm) padlock(g, -.95, -.55);
          var txt = '\u2192 ' + (same ? otherZone : 'sheet ' + orderOf[otherSheet]);
          if (K >= 1) el('text', { x: 1.15, y: .33, class: 'fp-translabel', 'text-anchor': 'start' }, g, txt);   // small plans: the symbol and its tooltip are enough
          if (!same) {
            g.setAttribute('tabindex', 0);
            var go = function () { state.selectSheet(otherSheet, true); };
            g.addEventListener('click', go);
            g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') go(); });
            el('title', {}, g, t.label + ' - open sheet ' + orderOf[otherSheet] + ' (zone ' + otherZone + ')');
          }
        }
      });
    });
    // party token
    if (data.party && data.party.sheet === sheet.id && data.party.zone) {
      var pz = byId[data.party.zone], pb = bbox(pz.polygons);
      var tx = pb.w >= 5 ? pb.x0 + 1.3 : K < 1 ? pb.x0 + .5 : pz.label_at[0], ty = pb.h >= 4 ? pb.y0 + 1.3 : K < 1 ? pb.y0 + .5 : pz.label_at[1] - .0;
      var tk = el('g', { class: 'fp-token', transform: 'translate(' + tx + ',' + ty + ')' + (K < 1 ? ' scale(' + K + ')' : ''), 'pointer-events': 'none' }, svg);
      el('circle', { r: 1, class: 'fp-tokenring' }, tk);
      el('text', { y: .38, class: 'fp-tokentext', 'text-anchor': 'middle' }, tk, 'P');
      el('title', {}, tk, 'The party is here');
    }
    // scale bar (10 squares = 50 ft) and north arrow
    var sx = V.x + 3, sy = V.y + V.h - 3;
    var sb = el('g', { class: 'fp-scale', transform: 'translate(' + sx + ',' + sy + ')' + (K < 1 ? ' scale(' + K + ')' : '') }, svg);
    el('rect', { x: -1.2, y: -1.8, width: 17, height: 4.4, class: 'fp-scalebg' }, sb);
    for (var i = 0; i < 10; i++) el('rect', { x: i, y: 0, width: 1, height: .5, class: i % 2 ? 'fp-sb1' : 'fp-sb0' }, sb);
    el('text', { x: 0, y: -.45, class: 'fp-sbt', 'text-anchor': 'middle' }, sb, '0');
    el('text', { x: 10, y: -.45, class: 'fp-sbt', 'text-anchor': 'middle' }, sb, '50 ft');
    el('text', { x: 0, y: 1.9, class: 'fp-sbt' }, sb, 'one square = 5 ft');
    var na = el('g', { class: 'fp-north', transform: 'translate(' + (V.x + V.w - 4 * K) + ',' + (V.y + 5 * K) + ')' + (K < 1 ? ' scale(' + K + ')' : '') }, svg);
    el('circle', { r: 2.4, class: 'fp-ncircle' }, na);
    var ng2 = el('g', { transform: 'rotate(' + (sheet.plan_rotation_deg || 0) + ')' }, na);   // see plan_rotation_deg in docs
    na.setAttribute('data-rot', sheet.plan_rotation_deg || 0);
    el('path', { d: 'M0,-2 L1,.8 L0,.2 L-1,.8 Z', class: 'fp-narrow' }, ng2);
    el('text', { y: -2.9, class: 'fp-nt', 'text-anchor': 'middle' }, ng2, 'N');
    return svg;
  }

  function render(container, data, options) {
    options = options || {};
    var view = options.view;
    need(view === 'gm' || view === 'player', "options.view must be 'gm' or 'player'");
    need(data && data.schema === SCHEMAS[view], 'data.schema must be ' + SCHEMAS[view] + ' for view ' + view + ', got ' + (data && data.schema));
    ['sheets', 'zones', 'doors', 'transitions', 'openings', 'party'].forEach(function (k) { need(data[k] !== undefined, 'data.' + k + ' is missing'); });
    need(data.sheets.length > 0, 'data has no sheets');
    container.innerHTML = '';
    container.classList.add('fp', 'fp-' + view);
    var sheets = data.sheets.slice().sort(function (a, b) { return a.order - b.order; });
    var tabs = document.createElement('div'); tabs.className = 'fp-tabs'; tabs.setAttribute('role', 'tablist');
    container.appendChild(tabs);
    var body = document.createElement('div'); body.className = 'fp-body'; container.appendChild(body);
    var state = { zoneEls: {}, sheet: null, zone: null, problems: [] };
    var tabEls = {};
    sheets.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'fp-tab'; b.setAttribute('role', 'tab'); b.dataset.sheet = s.id;
      b.textContent = s.order + '. ' + (s.title || 'Sheet ' + s.order);
      b.addEventListener('click', function () { state.selectSheet(s.id, true); });
      tabs.appendChild(b); tabEls[s.id] = b;
    });
    state.selectSheet = function (id, user) {
      var s = sheets.filter(function (x) { return x.id === id; })[0];
      need(s, 'unknown sheet ' + id);
      state.sheet = id; state.zoneEls = {}; state.problems = [];
      body.innerHTML = '';
      drawSheet(body, data, s, { view: view }, state);
      sheets.forEach(function (x) { tabEls[x.id].setAttribute('aria-selected', x.id === id ? 'true' : 'false'); tabEls[x.id].classList.toggle('on', x.id === id); });
      if (state.zone && state.zoneEls[state.zone]) state.zoneEls[state.zone].classList.add('selected');
      if (options.onSheet) options.onSheet(id, !!user);
    };
    state.selectZone = function (zid, user) {
      if (zid === null) {                         // clear the selection
        Object.keys(state.zoneEls).forEach(function (k) { state.zoneEls[k].classList.remove('selected'); });
        state.zone = null;
        return;
      }
      var z = data.zones.filter(function (x) { return x.zone_id === zid; })[0];
      need(z, 'unknown zone ' + zid);
      if (z.sheet !== state.sheet) state.selectSheet(z.sheet, false);
      Object.keys(state.zoneEls).forEach(function (k) { state.zoneEls[k].classList.remove('selected'); });
      state.zone = zid;
      if (state.zoneEls[zid]) state.zoneEls[zid].classList.add('selected');
      if (options.onZoneClick && user) options.onZoneClick(zid, z);
    };
    var legend = document.createElement('p'); legend.className = 'fp-legend';
    legend.textContent = 'Thick lines are walls (hatched = rest of the building, not modelled). Gap with a swing arc = door; red padlock = locked; blue bar = window or glass. Boxed symbol with \u2192 = stair, bridge or passage that continues on another sheet (click it). P = party.' + (view === 'gm' ? ' Red number = zombies; "found a/b" = discoverables found.' : '');
    if (data.sheets.some(function (s) { return (s.ui_scale || 1) < 1; })) legend.textContent += ' House plans: pale thin outlines are neighbouring buildings (context only); dashed rooms are open ground; a circled id outside the walls with a dotted leader is a callout for a room too small to hold its label.';
    container.appendChild(legend);
    var first = options.sheet || (data.party && data.party.sheet) || sheets[0].id;
    state.selectSheet(first, false);
    if (options.select) state.selectZone(options.select, false);
    return { selectSheet: function (id) { state.selectSheet(id, false); }, selectZone: function (z) { state.selectZone(z, false); },
             current: function () { return { sheet: state.sheet, zone: state.zone }; }, problems: function () { return state.problems.slice(); }, destroy: function () { container.innerHTML = ''; } };
  }

  global.FloorPlan = { render: render, SCHEMAS: SCHEMAS, layoutLabels: layoutLabels };   // layoutLabels: exposed for tools/test_label_layout.py
})(window);
