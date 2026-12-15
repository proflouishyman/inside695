// GM room cards for any site: rooms.html?site=poi_NNN. Reads ONLY that site's data/interiors/<site>.json (via interior_data.js; its
// `rooms` object is inside695.gm.rooms/1), checks its shape, and renders one printable card per zone.
// A mismatch or fetch failure shows a visible FAILED banner and renders nothing. All text goes through textContent.
(function () {
  "use strict";
  var SCHEMA = "inside695.gm.rooms/1";
  var main = document.getElementById("main");

  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED: " + msg;
    document.getElementById("clock").textContent = "no data";
    main.textContent = "";
    document.getElementById("jump").textContent = "";
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function list(items) { var ul = h("ul"); items.forEach(function (t) { ul.appendChild(typeof t === "string" ? h("li", "", t) : t); }); return ul; }
  function li(text, tie, gate) {
    var n = h("li", "", text);
    if (tie) { n.appendChild(document.createTextNode(" ")); n.appendChild(h("span", "tie", "[" + tie + "]")); }
    if (gate) { n.appendChild(document.createTextNode(" ")); n.appendChild(h("span", "gate", "[" + gate + "]")); }
    return n;
  }

  function validate(d) {
    need(d && d.schema === SCHEMA, "expected schema " + SCHEMA);
    need(typeof d.site_id === "string" && typeof d.title === "string" && typeof d.generated_at === "string", "site_id/title/generated_at missing");
    need(Array.isArray(d.zones), "zones must be an array");
    d.zones.forEach(function (z) {
      need(typeof z.id === "string" && typeof z.name === "string" && typeof z.read_aloud === "string", "zone without id/name/read_aloud");
      ["look_closer", "sounds", "exits"].forEach(function (k) { need(Array.isArray(z[k]), "zone " + z.id + ": " + k + " must be an array"); });
      var g = z.gm_only;
      need(g && Array.isArray(g.groups) && Array.isArray(g.noise) && Array.isArray(g.locks) && Array.isArray(g.keys) && Array.isArray(g.notes) &&
           Array.isArray(g.earshot_out) && Array.isArray(g.earshot_in) && Array.isArray(g.inventory) && typeof g.complication === "string", "zone " + z.id + ": bad gm_only");
    });
  }

  var siteId = null, scenePick = null;
  function card(z) {
    var s = h("section", "zone"); s.id = z.id;
    var t = h("h2"); t.appendChild(h("span", "zid", z.id)); t.appendChild(document.createTextNode(z.name));
    var back = h("a", "backmap", "show on map"); back.href = "interior.html?site=" + encodeURIComponent(siteId) + "#" + z.id; t.appendChild(back); s.appendChild(t);
    s.appendChild(h("h3", "", "Read aloud"));
    s.appendChild(h("p", "readaloud", scenePick ? scenePick.text(z) : z.read_aloud));
    if (scenePick) s.appendChild(scenePick.note(z));

    s.appendChild(h("h3", "", "Look closer"));
    s.appendChild(list(z.look_closer.map(function (b) {
      var tie = [];
      if (b.discoverable) tie.push("discoverable " + b.discoverable.id);
      if (b.item) tie.push("item " + b.item.id + ": " + b.item.name + ", " + b.item.qty + " " + b.item.unit);
      var gate = b.gate.kind === "lock" ? "LOCK " + b.gate.lock_id : b.gate.kind === "check" ? "CHECK: " + b.gate.detail : "";
      return li(b.text, tie.join("; ") || "no discoverable or item in this zone", gate);
    })));

    s.appendChild(h("h3", "", "Sounds from here"));
    s.appendChild(list(z.sounds.map(function (x) { return "From " + x.zone + " (" + x.zone_id + "): " + x.text; })));
    s.appendChild(h("h3", "", "Exits"));
    s.appendChild(list(z.exits.map(function (x) { return x.zone + " (" + x.zone_id + "): " + x.text; })));

    var g = z.gm_only, box = h("div", "gmonly");
    var hd = h("h3"); hd.appendChild(h("span", "tag", "GM ONLY")); hd.appendChild(document.createTextNode(" hazards, noise, locks"));
    box.appendChild(hd);
    var items = [];
    if (g.groups.length) g.groups.forEach(function (q) {
      var li = h("li"); li.appendChild(document.createTextNode("Zombies " + q.id + ": " + q.count + " x ")); li.appendChild(BestiaryLink.link(q.profile));
      li.appendChild(document.createTextNode("; home " + q.state + ", now " + q.phase + "; " + (q.ac ? "AC " + q.ac : "AC none") + (q.note ? ". " + q.note : ""))); items.push(li);
    }); else items.push("Zombies: none recorded in this zone.");
    g.noise.forEach(function (n) { items.push("Noise: " + n); });
    if (g.mask) items.push("Masked up to " + g.mask.masks_up_to + ": " + g.mask.note);
    g.earshot_out.forEach(function (e) { items.push("Noise here at " + e.min_level + " or louder is heard in " + e.zone + " (" + e.zone_id + "): " + e.note); });
    g.earshot_in.forEach(function (e) { items.push("Hears noise from " + e.zone + " (" + e.zone_id + ") at " + e.min_level + " or louder."); });
    g.locks.forEach(function (l) { items.push("Lock " + l.id + ": " + l.description + (l.key ? " Key: item " + l.key.id + " (" + l.key.name + ")." : " No key exists.")); });
    g.keys.forEach(function (k) { items.push("Key item " + k.id + " here: " + k.name + "; opens " + k.opens.join(", ") + "."); });
    if (g.survivor) items.push("Survivor: " + g.survivor.name + ", " + g.survivor.age + ", " + g.survivor.job + ". Full record on the interior page.");
    if (g.inventory.length) items.push("Stock here: " + g.inventory.map(function (i) { return i.name + " x" + i.qty + " " + i.unit; }).join("; ") + ".");
    g.notes.forEach(function (n) { items.push(n); });
    (g.sources || []).forEach(function (u) { items.push("Source: " + u); });
    box.appendChild(list(items));
    box.appendChild(h("p", "complication", "Suggested complication: " + g.complication));
    s.appendChild(box);
    return s;
  }

  window.InteriorData.load()
    .then(function (r) {
      var d = r.interior.rooms;
      siteId = r.interior.site_id;
      validate(d);
      need(d.zones.length > 0, "no room descriptions are imported for " + siteId + ": run ward.py --site " + siteId + " import-descriptions FILE, then tools/publish.py");
      var zs = d.zones.slice().sort(function (a, b) { return a.walk_order - b.walk_order; });
      document.title = "GM - Room cards - " + d.title;
      document.getElementById("clock").textContent = siteId + " · " + zs.length + " rooms in walking order · " + d.title;
      var jump = document.getElementById("jump");
      zs.forEach(function (z) { var a = h("a", "", z.id); a.href = "#" + z.id; a.title = z.name; jump.appendChild(a); });
      scenePick = window.Scene.picker(d, function () { main.textContent = ""; zs.forEach(function (z) { main.appendChild(card(z)); }); });
      if (scenePick) main.parentNode.insertBefore(scenePick.el, main);
      zs.forEach(function (z) { main.appendChild(card(z)); });
      // Deep links: rooms.html?site=poi_001#O (and the older #zone-O). The cards are built after load, so scroll once they exist.
      var want = decodeURIComponent(location.hash.slice(1)).replace(/^zone-/, "");
      if (want) { var tgt = document.getElementById(want); need(tgt && tgt.classList.contains("zone"), "no room card for #" + want); tgt.scrollIntoView(); }
    })
    .catch(function (e) { fail(e.message); });
})();
