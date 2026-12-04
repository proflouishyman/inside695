/* Table map: one floor-plan sheet as a battle map on the 5 ft grid (shared by site/table.html and the GM copy of this page).
 *
 * <body class="tbl" data-mode="player|gm" data-root="" | "../">   data-root = path from the page to the site root.
 * Reads (all relative to the page): data/interiors/index.json, data/floorplans/<site>.json, data/characters.json, the portraits map
 * at <root>data/portraits.json; GM mode also data/interiors/<site>.json (zombie groups) and data/bestiary.json (profiles).
 * Player mode only opens sites listed in the player interiors index (= the party has been inside) and never loads a GM file.
 *
 * Saved state (localStorage "inside695.table.v1:<mode>:<site>"), schema inside695.table/1:
 *   { schema, site_id, mode, next (int, next token number),
 *     tokens: [{ id, kind: "pc"|"npc"|"zombie", label, title, img (site-root path | null), sheet (sheet id), cx, cy (integer grid cell),
 *                dormant (bool, zombie only) }] }
 * Loud failure: any bad input shows a FAILED banner naming the cause; nothing falls back silently. */
(function () {
  'use strict';
  var SCHEMA = 'inside695.table/1', NS = 'http://www.w3.org/2000/svg';
  var body = document.body, GM = body.dataset.mode === 'gm', MODE = GM ? 'gm' : 'player', ROOT = body.dataset.root || '';
  var $ = function (id) { return document.getElementById(id); };
  var S = { site: null, fpData: null, fp: null, sheet: null, st: null, vb: null, fit: null, ruler: false, rl: null, sel: null, chars: [], portraits: {}, profiles: [], zoneOf: {} };

  function fail(msg) {
    var e = $('error'); e.hidden = false; e.textContent = 'FAILED: ' + msg;
    throw new Error(msg);
  }
  function warn(msg) { var w = $('warn'); w.hidden = false; w.textContent = msg; }
  function el(name, attrs, parent, text) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function getJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
      return r.json();
    });
  }
  function inPoly(p, poly) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }

  /* ---------- persistence ---------- */
  function key() { return 'inside695.table.v1:' + MODE + ':' + S.site; }
  function validState(d) {
    if (!d || d.schema !== SCHEMA || d.site_id !== S.site || d.mode !== MODE || !Array.isArray(d.tokens) || typeof d.next !== 'number') return 'not an ' + SCHEMA + ' file for ' + MODE + ' ' + S.site;
    for (var i = 0; i < d.tokens.length; i++) {
      var t = d.tokens[i];
      if (!t || typeof t.id !== 'string' || ['pc', 'npc', 'zombie'].indexOf(t.kind) < 0 || typeof t.label !== 'string' || typeof t.sheet !== 'string' ||
          !Number.isInteger(t.cx) || !Number.isInteger(t.cy)) return 'token #' + i + ' is malformed';
      if (!S.fpData.sheets.some(function (s) { return s.id === t.sheet; })) return 'token ' + t.id + ' is on unknown sheet ' + t.sheet;
    }
    return null;
  }
  function save() {
    try { localStorage.setItem(key(), JSON.stringify(S.st)); } catch (e) { warn('Browser storage is unavailable: positions are NOT being saved. Use Export JSON to keep this setup.'); }
  }
  function loadSaved() {
    var raw = null;
    try { raw = localStorage.getItem(key()); } catch (e) { warn('Browser storage is unavailable: positions will not be saved. Use Export JSON.'); }
    if (raw === null) return null;
    var d, why;
    try { d = JSON.parse(raw); why = validState(d); } catch (e) { why = 'unparseable JSON'; }
    if (why) { warn('Saved setup ignored (' + why + '); a fresh one was built. Saving overwrites it.'); return null; }
    return d;
  }

  /* ---------- tokens ---------- */
  /* Footprint in grid squares: every token fills exactly one 5 ft square, except a group token ("xN", zombie) which fills 2x2.
     Derived from the label, so the saved-state schema is unchanged. cx, cy is the top-left square of the footprint. */
  function tokSize(t) { return t.kind === 'zombie' && /^x\d+$/.test(t.label) ? 2 : 1; }
  /* True when a size x size footprint with top-left (cx, cy) overlaps another token's footprint on the sheet. */
  function occupied(sheet, cx, cy, skip, size) {
    size = size || 1;
    return S.st.tokens.some(function (t) {
      if (t === skip || t.sheet !== sheet) return false;
      var ts = tokSize(t);
      return cx < t.cx + ts && t.cx < cx + size && cy < t.cy + ts && t.cy < cy + size;
    });
  }
  /* Nearest free cell to (cx, cy) by growing square rings; `ok(cx, cy)` may further restrict (e.g. inside a room). Null when none within 14 rings. */
  function freeCell(sheet, cx, cy, skip, ok, size) {
    for (var r = 0; r <= 14; r++) for (var dx = -r; dx <= r; dx++) for (var dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      var x = cx + dx, y = cy + dy;
      if (!occupied(sheet, x, y, skip, size) && (!ok || ok(x, y))) return [x, y];
    }
    return null;
  }
  function zoneCellTest(zone) { return function (x, y) { return zone.polygons.some(function (pl) { return inPoly([x + .5, y + .5], pl); }); }; }
  function sheetById(id) { return S.fpData.sheets.filter(function (s) { return s.id === id; })[0]; }
  function firstName(c) { return (c.player || c.name || c.id).split(' ')[0]; }
  function portrait(c) { var p = S.portraits[c.id]; return p ? ROOT + p.path : null; }
  function addToken(t, near, zone) {
    var sz = tokSize(t), cell = freeCell(t.sheet, near[0], near[1], null, zone ? zoneCellTest(zone) : null, sz) || freeCell(t.sheet, near[0], near[1], null, null, sz);
    if (!cell) fail('no free square near (' + near + ') on sheet ' + t.sheet);
    t.id = 't' + (S.st.next++); t.cx = cell[0]; t.cy = cell[1];
    S.st.tokens.push(t);
    return t;
  }
  function pcToken(c, sheet) { return { kind: 'pc', label: firstName(c), title: c.name, img: portrait(c), sheet: sheet }; }
  function zombieLabel(profile) {
    var ini = profile.charAt(0).toUpperCase(), n = 1;
    S.st.tokens.forEach(function (t) { if (t.kind === 'zombie' && t.title.indexOf(profile) === 0) n++; });
    return ini + n;
  }
  function viewCenter() { var v = S.vb; return [Math.floor(v.x + v.w / 2), Math.floor(v.y + v.h / 2)]; }

  /* A fresh setup: one token per PC in the party's room (or the middle of the first sheet), and in GM mode every zombie group's
     members in its room. A group over 8 is one token labelled with its count (a number of loose dots is not a usable map). */
  function freshState() {
    S.st = { schema: SCHEMA, site_id: S.site, mode: MODE, next: 1, tokens: [] };
    var d = S.fpData, pz = d.party && d.party.zone ? d.zones.filter(function (z) { return z.zone_id === d.party.zone; })[0] : null;
    var first = d.sheets.slice().sort(function (a, b) { return a.order - b.order; })[0];
    S.chars.filter(function (c) { return c.status === 'pc'; }).forEach(function (c) {
      if (pz) addToken(pcToken(c, pz.sheet), [Math.floor(pz.label_at[0]), Math.floor(pz.label_at[1])], pz);
      else { var v = first.view; addToken(pcToken(c, first.id), [Math.floor(v.x + v.w / 2), Math.floor(v.y + v.h / 2)], null); }
    });
    if (GM && S.interior) {
      S.interior.rooms.zones.forEach(function (rz) {
        var z = d.zones.filter(function (x) { return x.zone_id === rz.id; })[0];
        if (!z) return;
        rz.gm_only.groups.forEach(function (g) {
          var many = g.count > 8, n = many ? 1 : g.count;
          for (var i = 0; i < n; i++) {
            var lab = many ? 'x' + g.count : zombieLabel(g.profile);
            addToken({ kind: 'zombie', label: lab, title: g.profile + (many ? ' group of ' + g.count : '') + ' (' + g.id + (g.note ? ': ' + g.note : '') + ')', img: null, sheet: z.sheet, dormant: g.state === 'dormant' },
              [Math.floor(z.label_at[0]), Math.floor(z.label_at[1])], z);
          }
        });
      });
    }
  }

  /* ---------- drawing ---------- */
  function planSvg() { return $('plan').querySelector('svg.fp-svg'); }
  function setVB() { var v = S.vb; planSvg().setAttribute('viewBox', v.x + ' ' + v.y + ' ' + v.w + ' ' + v.h); hud(); }
  function hud() { $('hud').textContent = 'Zoom ' + Math.round(100 * S.fit.w / S.vb.w) + '%  |  1 square = 5 ft'; }
  function toSvg(ev) {
    var svg = planSvg(), p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  }
  /* True when another token on the sheet has a footprint in grid row y within one square either side of token t (where its label would sit). */
  function rowTaken(t, y) {
    return S.st.tokens.some(function (o) {
      var os = tokSize(o);
      return o !== t && o.sheet === t.sheet && y >= o.cy && y < o.cy + os && o.cx < t.cx + tokSize(t) + 1 && t.cx - 1 < o.cx + os;
    });
  }
  function drawTokens() {
    var svg = planSvg(); if (!svg) return;
    var old = svg.querySelector('#tokens'); if (old) old.remove();
    var g = el('g', { id: 'tokens' }, svg), defs = el('defs', {}, g);
    var here = S.st.tokens.filter(function (t) { return t.sheet === S.sheet; }), labels = [];
    here.forEach(function (t) {
      var sz = tokSize(t), r = sz / 2;       // circle diameter = the footprint: exactly one square (2 for a group) at every zoom
      var tg = el('g', { class: 'tk ' + t.kind + (t.dormant ? ' dormant' : '') + (S.sel === t.id ? ' selected' : ''), 'data-id': t.id, transform: 'translate(' + (t.cx + r) + ',' + (t.cy + r) + ')' }, g);
      el('title', {}, tg, t.title || t.label);
      el('circle', { class: 'body', r: r }, tg);
      if (t.img) {
        var cp = el('clipPath', { id: 'cp-' + t.id }, defs); el('circle', { r: r - .04 }, cp);
        el('image', { href: t.img, x: -r, y: -r, width: sz, height: sz, 'clip-path': 'url(#cp-' + t.id + ')', preserveAspectRatio: 'xMidYMid slice' }, tg);
      } else el('text', { class: 'ini', y: .17 * sz, style: 'font-size:' + (.5 * sz) + 'px' }, tg, t.label.length > 3 ? t.label.slice(0, 3) : t.label);
      el('circle', { class: 'sel', r: r + .1 }, tg);
      tg.addEventListener('pointerdown', function (ev) { startDrag(ev, t, tg); });
      // Name label sits under the token; if that row is taken by another token it goes above instead, so labels never cover a neighbour.
      var below = !rowTaken(t, t.cy + sz) || rowTaken(t, t.cy - 1);
      labels.push({ t: t, sz: sz, y: below ? sz / 2 + .3 : -sz / 2 - .3 });
    });
    // Labels are a separate layer on top so a neighbouring portrait never hides a name.
    var lg = el('g', { id: 'toklabels' }, svg);
    labels.forEach(function (l) {
      var w = l.t.label.length * .27 + .24, c = l.sz / 2;
      var lb = el('g', { class: 'tl', 'data-id': l.t.id, transform: 'translate(' + (l.t.cx + c) + ',' + (l.t.cy + c) + ')' }, lg);
      el('rect', { x: -w / 2, y: l.y - .25, width: w, height: .5, rx: .12 }, lb);
      el('text', { class: 'lab', y: l.y + .14 }, lb, l.t.label);
    });
    var rl = el('g', { class: 'rl', id: 'rl' }, svg); S.rlEl = rl; drawRuler();
  }
  function drawRuler() {
    if (!S.rlEl) return;
    S.rlEl.innerHTML = '';
    var r = S.rl; if (!r) return;
    var ax = r.a[0] + .5, ay = r.a[1] + .5, bx = r.b[0] + .5, by = r.b[1] + .5;
    el('line', { x1: ax, y1: ay, x2: bx, y2: by }, S.rlEl); el('circle', { cx: ax, cy: ay, r: .15 }, S.rlEl); el('circle', { cx: bx, cy: by, r: .15 }, S.rlEl);
    var n = Math.max(Math.abs(r.b[0] - r.a[0]), Math.abs(r.b[1] - r.a[1]));
    el('text', { x: (ax + bx) / 2, y: (ay + by) / 2 - .5 }, S.rlEl, n + ' sq = ' + n * 5 + ' ft');
  }

  /* ---------- interaction ---------- */
  function startDrag(ev, t, tg) {
    if (S.ruler || ev.button > 0) return;
    ev.stopPropagation(); ev.preventDefault();
    S.sel = t.id;
    Array.prototype.forEach.call(planSvg().querySelectorAll('.tk'), function (n) { n.classList.toggle('selected', n === tg); });
    tg.classList.add('dragging');
    var svg = planSvg(); svg.setPointerCapture(ev.pointerId);
    var tl = svg.querySelector('.tl[data-id="' + t.id + '"]');
    function move(e) { var p = toSvg(e), tr = 'translate(' + p.x + ',' + p.y + ')'; tg.setAttribute('transform', tr); if (tl) tl.setAttribute('transform', tr); }
    function up(e) {
      svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up);
      var p = toSvg(e), sz = tokSize(t), cell = freeCell(t.sheet, Math.floor(p.x - sz / 2 + .5), Math.floor(p.y - sz / 2 + .5), t, null, sz);
      if (cell) { t.cx = cell[0]; t.cy = cell[1]; save(); }
      drawTokens();
    }
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  }
  function wireSvg() {
    var svg = planSvg(); svg.classList.toggle('ruler', S.ruler);
    svg.addEventListener('pointerdown', function (ev) {
      if (ev.button > 0) return;
      var start = toSvg(ev);
      if (S.ruler) {
        S.rl = { a: [Math.floor(start.x), Math.floor(start.y)], b: [Math.floor(start.x), Math.floor(start.y)] }; drawRuler();
        svg.setPointerCapture(ev.pointerId);
        var mv = function (e) { var p = toSvg(e); S.rl.b = [Math.floor(p.x), Math.floor(p.y)]; drawRuler(); };
        var upr = function () { svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', upr); };
        svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', upr);
        return;
      }
      S.sel = null; Array.prototype.forEach.call(svg.querySelectorAll('.tk.selected'), function (n) { n.classList.remove('selected'); });
      svg.setPointerCapture(ev.pointerId);
      var last = { x: ev.clientX, y: ev.clientY };
      var pan = function (e) {                      // move the viewBox by the pointer delta, converted to square units
        var a = toSvgXY(last.x, last.y), b = toSvgXY(e.clientX, e.clientY);
        S.vb.x -= b.x - a.x; S.vb.y -= b.y - a.y; last = { x: e.clientX, y: e.clientY }; setVB();
      };
      var upp = function () { svg.removeEventListener('pointermove', pan); svg.removeEventListener('pointerup', upp); };
      svg.addEventListener('pointermove', pan); svg.addEventListener('pointerup', upp);
    });
    svg.addEventListener('wheel', function (ev) { ev.preventDefault(); zoomAt(ev.deltaY < 0 ? 1 / 1.2 : 1.2, toSvg(ev)); }, { passive: false });
  }
  function toSvgXY(x, y) { return toSvg({ clientX: x, clientY: y }); }
  /* Scale the view by f (< 1 zooms in) keeping the point p fixed on screen; clamped to between 6 squares and 3x the sheet. */
  function zoomAt(f, p) {
    var v = S.vb, w = Math.min(Math.max(v.w * f, 6), S.fit.w * 3), k = w / v.w;
    S.vb = { x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k, w: w, h: v.h * k }; setVB();
  }
  function fitSheet() { S.vb = { x: S.fit.x, y: S.fit.y, w: S.fit.w, h: S.fit.h }; setVB(); }
  function focusTokens() {
    var ts = S.st.tokens.filter(function (t) { return t.sheet === S.sheet; });
    var pcs = ts.filter(function (t) { return t.kind === 'pc'; });
    if (pcs.length) ts = pcs;      // frame the party: framing every token (a far-off zombie) makes each 5 ft square a few pixels wide
    if (!ts.length) return fitSheet();
    var x0 = Math.min.apply(null, ts.map(function (t) { return t.cx; })) - 4, x1 = Math.max.apply(null, ts.map(function (t) { return t.cx; })) + 5;
    var y0 = Math.min.apply(null, ts.map(function (t) { return t.cy; })) - 4, y1 = Math.max.apply(null, ts.map(function (t) { return t.cy; })) + 5;
    var w = Math.max(x1 - x0, 12), hh = Math.max(y1 - y0, 12 * S.fit.h / S.fit.w), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    var asp = S.fit.w / S.fit.h; if (w / hh < asp) w = hh * asp; else hh = w / asp;
    S.vb = { x: cx - w / 2, y: cy - hh / 2, w: w, h: hh }; setVB();
  }

  /* ---------- sheets, controls ---------- */
  function onSheet(id) {
    S.sheet = id;
    var svg = planSvg(); if (!svg) return;
    var V = sheetById(id).view;     // the sheet's own view: house sheets widen the SVG viewBox for a legend strip that fp-clean hides
    S.fit = { x: V.x, y: V.y, w: V.w, h: V.h };
    S.vb = { x: V.x, y: V.y, w: V.w, h: V.h };
    wireSvg(); drawTokens();
    Array.prototype.forEach.call(document.querySelectorAll('.sheetbtn'), function (b) { b.classList.toggle('on', b.dataset.sheet === id); });
    var s = sheetById(id), u = new URL(location.href); u.searchParams.set('site', S.site); u.searchParams.set('sheet', String(s.order));
    history.replaceState(null, '', u.pathname + u.search);
    setMapLinks(s);
    obrOpen(s);
    if (S.st && S.st.tokens.some(function (t) { return t.sheet === id; })) focusTokens(); else setVB();
  }
  /* GM table page only: the one-click "Open in Owlbear" floor buttons for this place (assets/obr_open.js; shown only when the maps index has the place). */
  function obrOpen(s) {
    var host = $('obropen'); if (!GM || !host || !window.Inside695Obr) return;
    host.innerHTML = ''; host.hidden = true;
    window.Inside695Obr.attach(host, S.site, s.order).then(function (box) { host.hidden = !box && !host.firstChild; });
  }
  function setMapLinks(s) {
    var a = $('dl'), base = 'assets/maps/' + S.site + '_s' + s.order;
    a.className = 'btn disabled'; a.removeAttribute('href'); a.textContent = 'Download for Owlbear (70 px grid)';
    getJSON(base + '.json').then(function (m) {
      if (m.schema !== 'inside695.battlemap/1' || m.px_per_square !== 70) throw new Error('bad sidecar ' + base + '.json');
      a.href = 'assets/maps/' + m.file; a.setAttribute('download', m.file); a.className = 'btn primary';
      a.title = m.width_px + ' x ' + m.height_px + ' px, ' + m.squares.w + ' x ' + m.squares.h + ' squares, 70 px per 5 ft square';
    }).catch(function () { a.textContent = 'Owlbear map not built yet (run tools/battlemap.py)'; });
  }
  function buildControls() {
    var sw = $('sheets'); sw.innerHTML = '';
    S.fpData.sheets.slice().sort(function (a, b) { return a.order - b.order; }).forEach(function (s) {
      var b = h('button', 'sheetbtn', s.order + '. ' + (s.title || 'Sheet ' + s.order)); b.type = 'button'; b.dataset.sheet = s.id;
      b.addEventListener('click', function () { S.fp.selectSheet(s.id); });
      sw.appendChild(b);
    });
    var sel = $('addwhat'); sel.innerHTML = '';
    S.chars.filter(function (c) { return c.status === 'pc'; }).forEach(function (c) { sel.appendChild(new Option('PC: ' + firstName(c), 'pc:' + c.id)); });
    if (GM) S.profiles.forEach(function (p) { sel.appendChild(new Option('Zombie: ' + p.name, 'zombie:' + p.name)); });
    else sel.appendChild(new Option('Zombie', 'zombie:Zombie'));
    sel.appendChild(new Option('NPC', 'npc:'));
    $('btn-add').onclick = function () {
      var kind = sel.value.split(':')[0], arg = sel.value.slice(kind.length + 1), nm = $('addname').value.trim();
      var t, near = viewCenter();
      if (kind === 'pc') { var c = S.chars.filter(function (x) { return x.id === arg; })[0]; t = pcToken(c, S.sheet); }
      else if (kind === 'zombie') t = { kind: 'zombie', label: zombieLabel(arg), title: arg, img: null, sheet: S.sheet, dormant: false };
      else { if (!nm) { warn('Type a name for the NPC first.'); return; } t = { kind: 'npc', label: nm, title: nm, img: null, sheet: S.sheet }; }
      var added = addToken(t, near, null); S.sel = added.id; $('addname').value = ''; save(); drawTokens();
    };
    $('btn-del').onclick = function () {
      if (!S.sel) { warn('Click a token first, then Remove.'); return; }
      S.st.tokens = S.st.tokens.filter(function (t) { return t.id !== S.sel; }); S.sel = null; save(); drawTokens();
    };
    $('btn-here').onclick = function () {
      var t = S.st.tokens.filter(function (x) { return x.id === S.sel; })[0];
      if (!t) { warn('Click a token first, then "Move to this sheet".'); return; }
      t.sheet = S.sheet; var c = freeCell(S.sheet, viewCenter()[0], viewCenter()[1], t, null, tokSize(t)); t.cx = c[0]; t.cy = c[1]; save(); drawTokens();
    };
    $('btn-ruler').onclick = function () { S.ruler = !S.ruler; $('btn-ruler').classList.toggle('on', S.ruler); planSvg().classList.toggle('ruler', S.ruler); if (!S.ruler) { S.rl = null; drawRuler(); } };
    $('z-in').onclick = function () { var v = S.vb; zoomAt(1 / 1.3, { x: v.x + v.w / 2, y: v.y + v.h / 2 }); };
    $('z-out').onclick = function () { var v = S.vb; zoomAt(1.3, { x: v.x + v.w / 2, y: v.y + v.h / 2 }); };
    $('z-fit').onclick = fitSheet; $('z-tok').onclick = focusTokens;
    $('btn-tv').onclick = function () { body.classList.add('tv'); }; $('tvback').onclick = function () { body.classList.remove('tv'); };
    $('btn-reset').onclick = function () { if (confirm('Discard this saved setup and rebuild the starting tokens?')) { try { localStorage.removeItem(key()); } catch (e) { /* reported by save() */ } freshState(); save(); drawTokens(); focusTokens(); } };
    $('btn-export').onclick = function () {
      var a = h('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S.st, null, 2)], { type: 'application/json' }));
      a.download = 'table_' + MODE + '_' + S.site + '.json'; document.body.appendChild(a); a.click(); a.remove();
    };
    $('file-import').onchange = function (ev) {
      var f = ev.target.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        var d, why; try { d = JSON.parse(rd.result); why = validState(d); } catch (e) { why = 'not valid JSON'; }
        if (why) { warn('Import rejected: ' + why); return; }
        S.st = d; S.sel = null; save(); drawTokens(); focusTokens();
      };
      rd.readAsText(f); ev.target.value = '';
    };
    document.addEventListener('keydown', function (ev) { if ((ev.key === 'Delete' || ev.key === 'Backspace') && S.sel && document.activeElement === document.body) $('btn-del').click(); });
  }

  /* ---------- start ---------- */
  function start() {
    var q = new URLSearchParams(location.search), want = q.get('site');
    var list;
    return getJSON('data/interiors/index.json').then(function (idx) {
      if (GM) { if (idx.schema !== 'inside695.gm.interiors/1') fail('GM interiors index: unexpected schema ' + idx.schema); list = idx.sites.map(function (s) { return { id: s.site_id, title: s.title, current: s.current }; }); }
      else { if (idx.schema !== 'inside695.site.interiors/1') fail('interiors index: unexpected schema ' + idx.schema); list = idx.places.map(function (p) { return { id: p.site_id, title: p.title, current: p.current }; }); }
      if (!list.length) { $('title').textContent = 'Table map'; fail('No place is open yet: the party has not been inside anywhere.'); }
      if (!want) want = (list.filter(function (x) { return x.current; })[0] || list[0]).id;
      if (!/^poi_\d{3}$/.test(want)) fail('bad ?site= value ' + JSON.stringify(want));
      var here = list.filter(function (x) { return x.id === want; })[0];
      if (!here) fail(want + ' is not available' + (GM ? '' : ': the party has not reached it, so its map is not shown') + '.');
      S.site = want;
      var sel = $('sitepick'); sel.innerHTML = '';
      list.forEach(function (x) { sel.appendChild(new Option(x.title + (x.current ? ' (party here)' : ''), x.id, false, x.id === want)); });
      sel.onchange = function () { location.href = 'table.html?site=' + sel.value; };
      $('title').firstChild.textContent = here.title + ' ';
      document.title = (GM ? 'GM - ' : '') + 'Table map - ' + here.title;
      var jobs = [getJSON('data/floorplans/' + want + '.json'), getJSON('data/characters.json'), getJSON(ROOT + 'data/portraits.json')];
      if (GM) jobs.push(getJSON('data/interiors/' + want + '.json'), getJSON('data/bestiary.json'));
      return Promise.all(jobs);
    }).then(function (r) {
      S.fpData = r[0];
      if (r[1].schema.indexOf('inside695.') !== 0 || !Array.isArray(r[1].characters)) fail('characters.json: unexpected shape');
      S.chars = r[1].characters;
      if (r[2].schema !== 'inside695.portraits/1') fail('portraits.json: unexpected schema ' + r[2].schema);
      S.portraits = r[2].portraits;
      if (GM) { S.interior = r[3]; S.profiles = r[4].profiles; }
      S.st = loadSaved(); if (!S.st) { freshState(); save(); }
      var plan = $('plan'); plan.classList.add('fp-clean');
      var pick = new URLSearchParams(location.search).get('sheet'), startSheet;
      if (pick) {
        startSheet = S.fpData.sheets.filter(function (s) { return String(s.order) === pick || s.id === pick; })[0];
        if (!startSheet) fail('this site has no sheet ' + JSON.stringify(pick));
      }
      buildControls();
      S.fp = FloorPlan.render(plan, S.fpData, { view: MODE, sheet: startSheet ? startSheet.id : undefined, onSheet: onSheet });
      window.TableMap = { state: function () { return S.st; }, current: function () { return S.sheet; } };
      document.body.dataset.ready = '1';
    }).catch(function (e) { if ($('error').hidden) { $('error').hidden = false; $('error').textContent = 'FAILED: ' + e.message; } throw e; });
  }
  start().catch(function () { /* already shown in the banner */ });
})();
