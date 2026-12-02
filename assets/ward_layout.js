// Shared connector routing for the hospital ward map (player ward.js and GM gm.js use the same code, so the two
// maps cannot drift apart). Given the zone boxes {id, layout:{x,y,w,h}} and edges [[a,b],...] it returns, for every
// edge, an orthogonal polyline that leaves one box edge and enters the other WITHOUT crossing any box.
// Method: A* on a 5 px grid whose points inside (or on the wall of) any box are blocked; start/goal are ports on the
// box sides. Turns and hugging boxes cost extra, and cells already used by another connector cost extra, so lanes
// run in the gutters and are spread apart. Every route is re-checked against all boxes; any failure throws
// (never falls back to a straight centre-to-centre line).
(function (root) {
  "use strict";
  var STEP = 5;
  var DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

  function Heap() { this.a = []; }
  Heap.prototype.push = function (k, v) {
    var a = this.a, i = a.length; a.push([k, v]);
    while (i > 0) { var p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; var t = a[p]; a[p] = a[i]; a[i] = t; i = p; }
  };
  Heap.prototype.pop = function () {
    var a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last; var i = 0;
      for (;;) {
        var l = 2 * i + 1, r = l + 1, m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        var t = a[m]; a[m] = a[i]; a[i] = t; i = m;
      }
    }
    return top;
  };
  Heap.prototype.size = function () { return this.a.length; };

  function snap(v) { return Math.round(v / STEP) * STEP; }

  // Does the axis-aligned segment p-q pass through the OPEN interior of box l? (Touching the wall is allowed.)
  function segHitsBox(p, q, l) {
    var x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
    return x1 > l.x && x0 < l.x + l.w && y1 > l.y && y0 < l.y + l.h;
  }

  // Candidate ports of a box: every 10 px along each side (20 px clear of the corners), with the outward direction
  // index into DIRS and a small cost `c` that prefers the middle of the side. Dense ports let facing boxes line up
  // into a straight connector instead of a jog.
  function ports(l) {
    var out = [];
    function side(len, mk) {
      for (var o = 20; o <= len - 20; o += 10) { var p = mk(o); p.c = Math.abs(o - len / 2) / STEP * 0.05; out.push(p); }
    }
    side(l.w, function (o) { return { x: l.x + o, y: l.y, d: 3 }; });
    side(l.w, function (o) { return { x: l.x + o, y: l.y + l.h, d: 1 }; });
    side(l.h, function (o) { return { x: l.x, y: l.y + o, d: 2 }; });
    side(l.h, function (o) { return { x: l.x + l.w, y: l.y + o, d: 0 }; });
    return out;
  }

  function route(zones, edges) {
    var by = {}, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    zones.forEach(function (z) {
      var l = z.layout; by[z.id] = l;
      minX = Math.min(minX, l.x); minY = Math.min(minY, l.y); maxX = Math.max(maxX, l.x + l.w); maxY = Math.max(maxY, l.y + l.h);
    });
    var ox = snap(minX) - 60, oy = snap(minY) - 60;
    var W = Math.ceil((maxX + 60 - ox) / STEP) + 1, H = Math.ceil((maxY + 60 - oy) / STEP) + 1;
    var blocked = new Uint8Array(W * H), near = new Uint8Array(W * H), used = new Uint16Array(W * H);
    zones.forEach(function (z) {
      var l = z.layout;
      for (var gy = Math.floor((l.y - 12 - oy) / STEP); gy <= Math.ceil((l.y + l.h + 12 - oy) / STEP); gy++) {
        for (var gx = Math.floor((l.x - 12 - ox) / STEP); gx <= Math.ceil((l.x + l.w + 12 - ox) / STEP); gx++) {
          if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
          var X = ox + gx * STEP, Y = oy + gy * STEP;
          if (X >= l.x && X <= l.x + l.w && Y >= l.y && Y <= l.y + l.h) blocked[gy * W + gx] = 1; else near[gy * W + gx] = 1;
        }
      }
    });
    var usedPorts = {};
    function portKey(id, p) { return id + ":" + p.x + "," + p.y; }
    function portFree(id, p) {
      return !(usedPorts[id] || []).some(function (q) { return Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 40; });
    }
    function outCell(p) { return [Math.round((p.x - ox) / STEP) + DIRS[p.d][0], Math.round((p.y - oy) / STEP) + DIRS[p.d][1]]; }

    function search(ea, eb) {
      var la = by[ea], lb = by[eb];
      var pa = ports(la).filter(function (p) { return portFree(ea, p); }), pb = ports(lb).filter(function (p) { return portFree(eb, p); });
      if (!pa.length) pa = ports(la);
      if (!pb.length) pb = ports(lb);
      var goal = {}; pb.forEach(function (p) { var c = outCell(p); goal[c[0] + "," + c[1]] = p; });
      var gcx = (lb.x + lb.w / 2 - ox) / STEP, gcy = (lb.y + lb.h / 2 - oy) / STEP;
      var best = {}, prev = {}, heap = new Heap();
      function h(gx, gy) { return Math.max(0, Math.abs(gx - gcx) - lb.w / STEP / 2) + Math.max(0, Math.abs(gy - gcy) - lb.h / STEP / 2); }
      pa.forEach(function (p) {
        var c = outCell(p), idx = c[1] * W + c[0];
        if (c[0] < 0 || c[1] < 0 || c[0] >= W || c[1] >= H || blocked[idx]) return;
        var k = c[0] + "," + c[1] + "," + p.d;
        best[k] = p.c; prev[k] = { start: p };
        heap.push(p.c + h(c[0], c[1]), [c[0], c[1], p.d, p.c]);
      });
      while (heap.size()) {
        var cur = heap.pop()[1], gx = cur[0], gy = cur[1], d = cur[2], g = cur[3];
        var ck = gx + "," + gy + "," + d;
        if (g > best[ck]) continue;
        var gp = goal[gx + "," + gy];
        if (gp) {
          var pts = [[ox + gx * STEP, oy + gy * STEP]], k = ck;
          while (prev[k] && !prev[k].start) { k = prev[k].from; var q = k.split(","); pts.push([ox + +q[0] * STEP, oy + +q[1] * STEP]); }
          pts.reverse();
          return { pts: [[prev[k].start.x, prev[k].start.y]].concat(pts, [[gp.x, gp.y]]), sp: prev[k].start, gp: gp };
        }
        for (var nd = 0; nd < 4; nd++) {
          if (nd === (d + 2) % 4) continue;
          var nx = gx + DIRS[nd][0], ny = gy + DIRS[nd][1];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || blocked[ny * W + nx]) continue;
          var idx = ny * W + nx;
          var cost = g + 1 + (nd !== d ? 6 : 0) + (near[idx] ? 0.6 : 0) + used[idx] * 4;
          var nk = nx + "," + ny + "," + nd;
          if (best[nk] === undefined || cost < best[nk]) { best[nk] = cost; prev[nk] = { from: ck }; heap.push(cost + h(nx, ny), [nx, ny, nd, cost]); }
        }
      }
      return null;
    }

    function simplify(pts) {
      var out = [pts[0]];
      for (var i = 1; i < pts.length - 1; i++) {
        var a = out[out.length - 1], b = pts[i], c = pts[i + 1];
        if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) continue;
        out.push(b);
      }
      out.push(pts[pts.length - 1]);
      return out;
    }

    // Short, direct connections first so they get the clean lanes; long corridors take what is left.
    var order = edges.map(function (e, i) {
      var a = by[e[0]], b = by[e[1]];
      return { e: e, i: i, d: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) };
    }).sort(function (p, q) { return p.d - q.d || p.i - q.i; });
    var result = new Array(edges.length);
    order.forEach(function (o) {
      var a = o.e[0], b = o.e[1];
      need(by[a] && by[b], "edge " + a + "-" + b + " names a zone with no layout");
      var r = search(a, b);
      need(r, "no clear connector route from " + a + " to " + b);
      var pts = simplify(r.pts);
      for (var i = 0; i < pts.length - 1; i++) {
        zones.forEach(function (z) {
          need(z.id === a || z.id === b || !segHitsBox(pts[i], pts[i + 1], z.layout), "connector " + a + "-" + b + " crosses zone " + z.id);
        });
        need(!segHitsBox(pts[i], pts[i + 1], by[a]) && !segHitsBox(pts[i], pts[i + 1], by[b]), "connector " + a + "-" + b + " runs inside its own box");
      }
      r.pts.forEach(function (p) { var idx = Math.round((p[1] - oy) / STEP) * W + Math.round((p[0] - ox) / STEP); used[idx] = Math.min(used[idx] + 1, 60000); });
      (usedPorts[a] = usedPorts[a] || []).push(r.sp); (usedPorts[b] = usedPorts[b] || []).push(r.gp);
      result[o.i] = { a: a, b: b, pts: pts };
    });
    return result;
  }
  function need(c, m) { if (!c) throw new Error("ward layout: " + m); }

  // SVG path "d" string for a polyline.
  function pathD(pts) { return pts.map(function (p, i) { return (i ? "L" : "M") + p[0] + "," + p[1]; }).join(" "); }

  var api = { route: route, pathD: pathD, segHitsBox: segHitsBox };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.WardLayout = api;
})(typeof window !== "undefined" ? window : globalThis);
