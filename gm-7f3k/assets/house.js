// GM rolled-house page: house.html?seed=N[&rr=ROOM:COUNT,...]. Reads data/house_tables.json (schema inside695.gm.house_tables/1, the
// DB export), rolls with house_roll.js (same seed, same house; no LLM) and draws the floor plan from the layout rects.
// If the export holds LLM-polished prose for this seed (and no room has been re-rolled) it is shown, table fragments one click away.
// All text goes through textContent. Any failure is a visible FAILED banner.
(function () {
  "use strict";
  var main = document.getElementById("main");
  var NS = "http://www.w3.org/2000/svg";
  var CELL = 40, PAD = 28;

  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false; e.textContent = "FAILED: " + msg;
    document.getElementById("clock").textContent = "no data";
    main.textContent = "";
  }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function s(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function panel(title) {
    var p = h("section", "hpanel");
    p.appendChild(h("h2", "", title));
    return p;
  }
  function parseRerolls(q) {
    var out = {};
    if (!q) return out;
    q.split(",").forEach(function (part) {
      var m = /^([a-z0-9_]+):(\d+)$/.exec(part);
      if (!m) throw new Error("bad rr= value " + JSON.stringify(part) + " (use ROOM:COUNT,...)");
      out[m[1]] = parseInt(m[2], 10);
    });
    return out;
  }
  function rrString(rr) {
    return Object.keys(rr).sort().filter(function (k) { return rr[k] > 0; }).map(function (k) { return k + ":" + rr[k]; }).join(",");
  }

  // shared wall of two rects on one sheet: {axis, at, lo, hi} or null
  function shared(a, b) {
    var ax0 = a[0], ax1 = a[0] + a[2], ay0 = a[1], ay1 = a[1] + a[3], bx0 = b[0], bx1 = b[0] + b[2], by0 = b[1], by1 = b[1] + b[3];
    var lo, hi;
    if (ax1 === bx0 || bx1 === ax0) {
      lo = Math.max(ay0, by0); hi = Math.min(ay1, by1);
      if (hi - lo > 0) return { axis: "v", at: ax1 === bx0 ? ax1 : ax0, lo: lo, hi: hi };
    }
    if (ay1 === by0 || by1 === ay0) {
      lo = Math.max(ax0, bx0); hi = Math.min(ax1, bx1);
      if (hi - lo > 0) return { axis: "h", at: ay1 === by0 ? ay1 : ay0, lo: lo, hi: hi };
    }
    return null;
  }

  function profileLine(p) {
    if (!p) return "";
    var bits = [];
    if (p.hd !== null && p.hd !== undefined) bits.push("HD " + p.hd); else if (p.hp !== null && p.hp !== undefined) bits.push(p.hp + " HP");
    if (p.ac !== null && p.ac !== undefined) bits.push("AC " + p.ac);
    if (p.atk !== null && p.atk !== undefined) bits.push("atk +" + p.atk);
    if (p.dmg) bits.push(p.dmg);
    return bits.join(", ");
  }

  function render(data, seed, rr, t0) {
    var T = data.tables, profiles = {};
    data.profiles.forEach(function (p) { profiles[p.id] = p; });
    var t1 = performance.now();
    var rl = HouseRoll.roll(T, seed, rr);
    var ms = performance.now() - t1;
    var fam = T.layouts, lay = null;
    Object.keys(fam).forEach(function (f) { fam[f].forEach(function (v) { if (v.id === rl.layout.id) lay = v; }); });
    if (!lay) throw new Error("layout " + rl.layout.id + " missing from the tables");
    var polish = Object.keys(rr).filter(function (k) { return rr[k] > 0; }).length === 0 ? data.polish[String(seed)] : null;
    var showPolish = polish && !(window.__showFragments);
    var sel = window.__sel && lay.rooms.some(function (r) { return r.id === window.__sel; }) ? window.__sel : lay.entry;
    var sheet = window.__sheet && lay.sheets.some(function (x) { return x.key === window.__sheet; }) ? window.__sheet : lay.sheets[0].key;
    var byId = {};
    rl.rooms.forEach(function (r) { byId[r.id] = r; });
    var zombRooms = {};
    rl.threats.zombies.forEach(function (z) { zombRooms[z.room] = true; });
    main.textContent = "";
    document.getElementById("title").firstChild.textContent = rl.type.name + " ";
    document.getElementById("clock").textContent = "seed " + seed + " · " + rl.state.name + " · " + rl.looted.name;
    document.title = "GM - House " + seed;

    // controls
    var bar = h("div", "hbar");
    bar.appendChild(h("span", "seed", "Seed " + seed));
    var again = h("button", "", "Re-roll");
    again.id = "reroll";
    again.addEventListener("click", function () { window.__sel = null; window.__sheet = null; window.__showFragments = false; go(Math.floor(Math.random() * 1000000), {}); });
    var room = h("button", "alt", "Re-roll this room (" + sel + ")");
    room.id = "reroll-room";
    room.addEventListener("click", function () { var n = Object.assign({}, rr); n[sel] = (n[sel] || 0) + 1; go(seed, n); });
    var tm = h("a", "btn", "Open table map");
    tm.id = "table-map"; tm.href = "table.html"; tm.hidden = true;
    fetch("table.html", { method: "HEAD" }).then(function (r) { tm.hidden = !r.ok; }).catch(function () { tm.hidden = true; });
    var link = h("button", "alt", "Copy link");
    link.addEventListener("click", function () { if (navigator.clipboard) navigator.clipboard.writeText(location.href); });
    [again, room, tm, link].forEach(function (x) { bar.appendChild(x); });
    bar.appendChild(h("span", "rolltime", "rolled in " + ms.toFixed(1) + " ms"));
    main.appendChild(bar);
    var tags = h("div", "tags");
    [["", rl.type.name], ["t-state", rl.state.name], ["", rl.looted.name], ["", "layout " + rl.layout.id + " (" + rl.layout.w * 5 + " x " + rl.layout.d * 5 + " ft, " + rl.layout.floors + " storeys)"]].forEach(function (t) { tags.appendChild(h("span", "tag2 " + t[0], t[1])); });
    if (Object.keys(rl.rerolls).length) tags.appendChild(h("span", "tag2", "re-rolled: " + rrString(rl.rerolls)));
    main.appendChild(tags);

    // read-aloud
    var rd = h("div", "read");
    rd.id = "readaloud";
    var lines = showPolish ? (Array.isArray(polish.read_aloud) ? polish.read_aloud : [polish.read_aloud]) : rl.read_aloud;
    lines.forEach(function (l) { rd.appendChild(h("p", "", l)); });
    rd.appendChild(h("span", "src", showPolish ? "polished prose (" + polish.model + ") - " : "table fragments - "));
    if (polish) {
      var tg = h("button", "alt rbtn", showPolish ? "show table fragments" : "show polished prose");
      tg.addEventListener("click", function () { window.__showFragments = showPolish; draw(); });
      rd.appendChild(tg);
    }
    main.appendChild(rd);

    var grid = h("div", "hgrid");
    var left = h("div"), right = h("div");
    grid.appendChild(left); grid.appendChild(right);
    main.appendChild(grid);

    // floor plan
    var pl = panel("Floor plan (click a room; street at the bottom)");
    var tabs = h("div", "sheets");
    lay.sheets.forEach(function (sh) {
      var b = h("button", "", sh.title);
      b.setAttribute("aria-pressed", String(sh.key === sheet));
      b.dataset.sheet = sh.key;
      b.addEventListener("click", function () { window.__sheet = sh.key; draw(); });
      tabs.appendChild(b);
    });
    pl.appendChild(tabs);
    var W = lay.w, D = lay.d;
    var svg = s("svg", { "class": "plan", viewBox: "0 0 " + (W * CELL + 2 * PAD) + " " + (D * CELL + 2 * PAD + 14), role: "img", "aria-label": "Floor plan of the rolled house" });
    svg.appendChild(s("rect", { x: PAD, y: PAD, width: W * CELL, height: D * CELL, fill: "none", stroke: "#3a2c12", "stroke-dasharray": "3 4" }));
    var inSheet = lay.rooms.filter(function (r) { return r.sheet === sheet; });
    inSheet.forEach(function (r) {
      var q = byId[r.id], cls = "room" + (r.out ? " out" : "") + (zombRooms[r.id] ? " zomb" : "") + (r.id === sel ? " sel" : "");
      var rect = s("rect", { "class": cls, x: PAD + r.rect[0] * CELL, y: PAD + r.rect[1] * CELL, width: r.rect[2] * CELL, height: r.rect[3] * CELL, "data-room": r.id });
      rect.addEventListener("click", function () { window.__sel = r.id; draw(); });
      svg.appendChild(rect);
      var cx = PAD + (r.rect[0] + r.rect[2] / 2) * CELL, cy = PAD + (r.rect[1] + r.rect[3] / 2) * CELL;
      svg.appendChild(s("text", { "class": "rid", x: cx, y: cy - 4, "text-anchor": "middle" }, r.id));
      var nm = q.name.length > r.rect[2] * 7 ? q.name.slice(0, Math.max(3, r.rect[2] * 7 - 1)) + "." : q.name;
      svg.appendChild(s("text", { "class": "rname", x: cx, y: cy + 10, "text-anchor": "middle" }, nm));
      var badge = [];
      if (zombRooms[r.id]) badge.push("Z");
      if (q.loot.length) badge.push(String(q.loot.length) + "L");
      if (badge.length) svg.appendChild(s("text", { "class": "badge2", x: PAD + r.rect[0] * CELL + 5, y: PAD + r.rect[1] * CELL + 14, fill: zombRooms[r.id] ? "#ff7a6b" : "#3dff9a" }, badge.join(" ")));
    });
    lay.links.forEach(function (lk) {
      var a = lay.rooms.filter(function (x) { return x.id === lk[0]; })[0], b = lay.rooms.filter(function (x) { return x.id === lk[1]; })[0];
      if (a.sheet !== sheet && b.sheet !== sheet) return;
      if (a.sheet !== b.sheet) {
        var here = a.sheet === sheet ? a : b, other = a.sheet === sheet ? b : a;
        svg.appendChild(s("text", { "class": "stairs", x: PAD + (here.rect[0] + here.rect[2] / 2) * CELL, y: PAD + (here.rect[1] + here.rect[3]) * CELL - 6, "text-anchor": "middle" }, "stairs to " + other.id));
        return;
      }
      var w = shared(a.rect, b.rect);
      if (!w) return;
      var mid = (w.lo + w.hi) / 2, half = lk[2] === "archway" || lk[2] === "double" ? 0.9 : 0.45;
      var x1, y1, x2, y2;
      if (w.axis === "v") { x1 = x2 = PAD + w.at * CELL; y1 = PAD + (mid - half) * CELL; y2 = PAD + (mid + half) * CELL; }
      else { y1 = y2 = PAD + w.at * CELL; x1 = PAD + (mid - half) * CELL; x2 = PAD + (mid + half) * CELL; }
      svg.appendChild(s("line", { "class": "door", x1: x1, y1: y1, x2: x2, y2: y2 }));
      svg.appendChild(s("line", { "class": "doorm", x1: x1, y1: y1, x2: x2, y2: y2, "stroke-dasharray": lk[2] === "archway" ? "3 3" : "none" }));
    });
    svg.appendChild(s("text", { "class": "street", x: PAD + W * CELL / 2, y: PAD * 2 + D * CELL + 4, "text-anchor": "middle" }, "S T R E E T"));
    pl.appendChild(svg);
    pl.appendChild(h("p", "legend", "Z = zombies here, nL = items to find. Green marks are doors, dashed = open archways. Rooms with a dashed outline are outdoors."));
    left.appendChild(pl);

    // selected room
    var rp = panel("Room " + sel + ": " + byId[sel].name);
    rp.id = "roompanel";
    var q = byId[sel];
    var polishRoom = showPolish && polish.rooms && polish.rooms[sel];
    rp.appendChild(h("p", "", polishRoom ? polishRoom : q.look));
    if (polishRoom) rp.appendChild(h("p", "legend", "(Polished prose. Table look: " + q.look + ")"));
    var ul = h("ul");
    q.loot.forEach(function (l) { var li = h("li", "k-" + l.kind, l.text); ul.appendChild(li); });
    if (!q.loot.length) ul.appendChild(h("li", "unk", "Nothing useful left."));
    rp.appendChild(ul);
    if (q.picked_over) rp.appendChild(h("p", "legend", q.picked_over + " thing(s) that would be here have already been taken (looted)."));
    rl.threats.zombies.filter(function (z) { return z.room === sel; }).forEach(function (z) {
      var zp = h("p", "zbad", "Zombies here: " + z.count + " x "); zp.appendChild(BestiaryLink.link(z.profile, profiles[z.profile] ? profiles[z.profile].name : z.profile)); zp.appendChild(document.createTextNode(" (" + z.state + ")")); rp.appendChild(zp);
    });
    [["trap", "Trap"], ["dog", "Dog"]].forEach(function (k) { if (rl.threats[k[0]] && rl.threats[k[0]].room === sel) rp.appendChild(h("p", "", k[1] + ": " + rl.threats[k[0]].text)); });
    if (rl.threats.survivor && rl.threats.survivor.room === sel) rp.appendChild(h("p", "", "Survivor here: " + rl.threats.survivor.name));
    if (rl.hook.room === sel) rp.appendChild(h("p", "", "Hook: " + rl.hook.clue));
    var rb = h("button", "rbtn alt", "Re-roll this room");
    rb.addEventListener("click", function () { room.click(); });
    rp.appendChild(rb);
    left.appendChild(rp);

    // occupants and threats
    var op = panel("Who lived here");
    op.appendChild(h("p", "", rl.occupants.text + ". " + rl.occupants.fate));
    right.appendChild(op);
    var tp = panel("Threats");
    var tul = h("ul");
    rl.threats.zombies.forEach(function (z) {
      var p = profiles[z.profile];
      var zli = h("li", "zbad", z.count + " x "); zli.appendChild(BestiaryLink.link(z.profile, p ? p.name : z.profile)); zli.appendChild(document.createTextNode(" in " + z.room + " (" + byId[z.room].name + "), " + z.state + (p ? " [" + profileLine(p) + "]" : ""))); tul.appendChild(zli);
    });
    if (!rl.threats.zombies.length) tul.appendChild(h("li", "unk", "No zombies in or around the house."));
    if (rl.threats.trap) tul.appendChild(h("li", "", "Trap in " + rl.threats.trap.room + ": " + rl.threats.trap.text));
    if (rl.threats.dog) tul.appendChild(h("li", "", "Dog in " + rl.threats.dog.room + ": " + rl.threats.dog.text));
    var sv = rl.threats.survivor;
    if (sv) tul.appendChild(h("li", "", "Survivor in " + sv.room + ": " + sv.name + ", " + sv.age + ", " + sv.job + ". " + sv.attitude + ". " + (sv.gun ? "Armed with " + sv.gun + "." : "Unarmed.") + " Wants " + sv.want + "; fears " + sv.fear + "."));
    tp.appendChild(tul);
    right.appendChild(tp);
    var hp = panel("Hook (" + rl.hook.kind + ", found in " + rl.hook.room + ")");
    hp.appendChild(h("p", "", rl.hook.clue));
    hp.appendChild(h("p", "legend", "GM: " + rl.hook.gm + (rl.hook.lead !== "none" ? " Lead type: " + (T.nearby_words[rl.hook.lead] || rl.hook.lead) + "." : "")));
    right.appendChild(hp);
    var sp = panel("Sense details");
    var sul = h("ul");
    ["smell", "sound", "light"].forEach(function (k) { sul.appendChild(h("li", "", cap(k) + ": " + rl.sensory[k])); });
    sp.appendChild(sul);
    right.appendChild(sp);
    var lp = panel("Loot by room");
    var lul = h("ul");
    rl.rooms.forEach(function (r) {
      if (!r.loot.length) return;
      var li = h("li", "", r.id + " " + r.name + ": ");
      li.appendChild(document.createTextNode(r.loot.map(function (l) { return l.text; }).join("; ")));
      lul.appendChild(li);
    });
    if (!lul.childNodes.length) lul.appendChild(h("li", "unk", "Nothing to find in any room."));
    lp.appendChild(lul);
    right.appendChild(lp);
    var cp = panel("Make it a real site");
    var cmd = h("div", "cmd", "python3 tools/roll_house.py save --seed " + seed + " --near <poi_NNN or lat,lon> [--name \"...\"]" + Object.keys(rl.rerolls).map(function (k) { return " --reroll " + k + "=" + rl.rerolls[k]; }).join(""));
    cmd.id = "savecmd";
    cp.appendChild(cmd);
    right.appendChild(cp);
  }
  function cap(x) { return x.charAt(0).toUpperCase() + x.slice(1); }

  var DATA = null;
  var state = { seed: 0, rr: {} };
  function draw() {
    try { render(DATA, state.seed, state.rr); } catch (e) { fail(e.message); }
  }
  function go(seed, rr) {
    state.seed = seed; state.rr = rr;
    var q = "?seed=" + seed + (rrString(rr) ? "&rr=" + rrString(rr) : "");
    history.replaceState(null, "", location.pathname + q);
    draw();
  }

  var q = new URLSearchParams(location.search);
  fetch("data/house_tables.json", { cache: "no-store" }).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/house_tables.json");
    return r.json();
  }).then(function (d) {
    if (d.schema !== "inside695.gm.house_tables/1") throw new Error("house_tables.json has schema " + d.schema);
    if (!d.tables || d.tables.schema !== "inside695.house_tables/1" || !Array.isArray(d.profiles) || typeof d.polish !== "object") throw new Error("house_tables.json: tables/profiles/polish missing");
    DATA = d;
    var raw = q.get("seed");
    var seed = raw === null ? Math.floor(Math.random() * 1000000) : (/^\d+$/.test(raw) ? parseInt(raw, 10) : NaN);
    if (!(seed >= 0 && seed <= 4294967295)) throw new Error("bad ?seed= value " + JSON.stringify(raw) + " (use an integer 0..4294967295)");
    var rr = parseRerolls(q.get("rr"));
    state.seed = seed; state.rr = rr;
    if (raw === null) history.replaceState(null, "", location.pathname + "?seed=" + seed);
    draw();
  }).catch(function (e) { fail(e.message); });
})();
