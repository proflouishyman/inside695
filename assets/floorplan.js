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

  function drawSheet(host, data, sheet, opts, state) {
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
      if (st.label_at) el('text', { x: st.label_at[0], y: st.label_at[1], class: 'fp-streetname', 'text-anchor': 'middle', transform: 'rotate(' + st.label_angle + ' ' + st.label_at[0] + ' ' + st.label_at[1] + ')' }, svg, st.name.toUpperCase());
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
    // labels
    zones.forEach(function (z) {
      var known = gm || z.state === 'visited';
      if (!known) return;
      var b = bbox(z.polygons), cx = z.label_at[0], cy = z.label_at[1];
      var name = (gm ? z.name : z.name) || '';
      var g = el('g', { class: 'fp-label', 'pointer-events': 'none' }, svg);
      var small = K < 1, thin = !small && Math.min(b.w, b.h) < 4;
      var fsL = small ? Math.min(.8, Math.min(b.w, b.h) / 2.2) : thin ? 1.3 : Math.min(2.1, Math.max(1.4, Math.min(b.w, b.h) / 4.2)), fsN = small ? Math.min(.5, Math.max(.32, fsL * .6)) : thin ? 1.05 : Math.max(.85, Math.min(1.2, fsL * .6, b.h / 7.5));
      var fnd = gm && z.discoverables && z.discoverables.total > 0 ? 'found ' + z.discoverables.found + '/' + z.discoverables.total : null;
      var lines = thin ? [] : small ? (b.w >= 2.5 && b.h >= 2 ? wrap(name, fsN, b.w - .5).slice(0, 4) : []) : wrap(name, fsN, Math.max(4, 2 * Math.min(cx - b.x0, b.x1 - cx) - 3.2)).slice(0, 6);
      if (small && (b.w < 2.5 || b.h < 2)) fnd = null;
      if (thin) {
        var tt = el('text', { x: cx, y: cy + .38, class: 'fp-name', 'text-anchor': 'middle', 'font-size': fsN }, g);
        el('tspan', { class: 'fp-zid', 'font-size': fsL }, tt, z.zone_id);
        tt.appendChild(document.createTextNode('  ' + name + (fnd ? '  (' + z.discoverables.found + '/' + z.discoverables.total + ' found)' : '')));
      } else {
        var total = fsL + (lines.length + (fnd ? 1 : 0)) * fsN * 1.15, y = cy - total / 2 + fsL * .85 - .5;
        if (small && !lines.length && !fnd) y = cy + fsL * .35;   // id-only label of a small room: centre it
        el('text', { x: cx, y: y, class: 'fp-zid', 'text-anchor': 'middle', 'font-size': fsL, style: small ? 'font-size:' + fsL + 'px' : null }, g, z.zone_id);
        lines.forEach(function (ln, i) { el('text', { x: cx, y: y + fsL * .25 + (i + 1) * fsN * 1.15, class: 'fp-name', 'text-anchor': 'middle', 'font-size': fsN, style: small ? 'font-size:' + fsN + 'px' : null }, g, ln); });
        if (fnd) el('text', { x: cx, y: y + fsL * .25 + (lines.length + 1) * fsN * 1.15, class: 'fp-found' + (z.discoverables.found === z.discoverables.total ? ' all' : ''), 'text-anchor': 'middle', style: small ? 'font-size:' + (fsN * .9) + 'px' : null }, g, fnd);
      }
      if (gm) {                                   // live overlays: zombies (red) and discoverables found/total (amber)
        if (z.zombies > 0) {
          var cn = thin ? [b.x0 + 1.2, (b.y0 + b.y1) / 2] : cornerInside(z, b), zx = cn[0], zy = cn[1];
          el('circle', { cx: zx, cy: zy, r: .75 * K, class: 'fp-zbadge' }, g);
          el('text', { x: zx, y: zy + .33 * K, class: 'fp-zbadgen', 'text-anchor': 'middle', style: K < 1 ? 'font-size:' + K + 'px' : null }, g, z.zombies);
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
    el('path', { d: 'M0,-2 L1,.8 L0,.2 L-1,.8 Z', class: 'fp-narrow' }, na);
    el('text', { y: -2.9, class: 'fp-nt', 'text-anchor': 'middle' }, na, 'N');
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
    var state = { zoneEls: {}, sheet: null, zone: null };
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
      state.sheet = id; state.zoneEls = {};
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
    container.appendChild(legend);
    var first = options.sheet || (data.party && data.party.sheet) || sheets[0].id;
    state.selectSheet(first, false);
    if (options.select) state.selectZone(options.select, false);
    return { selectSheet: function (id) { state.selectSheet(id, false); }, selectZone: function (z) { state.selectZone(z, false); },
             current: function () { return { sheet: state.sheet, zone: state.zone }; }, destroy: function () { container.innerHTML = ''; } };
  }

  global.FloorPlan = { render: render, SCHEMAS: SCHEMAS };
})(window);
