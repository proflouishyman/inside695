// GM Locations: index of every site + a run-sheet page per site (hash #poi_NNN, interior room #poi_NNN/O).
// Reads ONLY GM exports: locations.json (inside695.gm.locations/1) and, for a site with zones, that site's
// data/interiors/<site>.json (inside695.gm.interior/1, fetched when its run sheet opens). Every export is schema-checked; any
// mismatch shows a FAILED banner. All text goes through textContent.
(function () {
  "use strict";
  var main = document.getElementById("main");
  var SCHEMAS = { locations: "inside695.gm.locations/1", interior: "inside695.gm.interior/1" };
  var SECTION_KEYS = ["at_a_glance", "approach", "threats", "people", "salvage", "interior", "secrets_leads", "consequences", "party_record", "exits"];
  var data = {}, bySite = {}, mapObj = null, geoCache = null;

  function fail(msg) {
    var e = document.getElementById("error"); e.hidden = false; e.textContent = "FAILED: " + msg;
    document.getElementById("clock").textContent = "no data"; main.textContent = "";
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function h(tag, cls, text) {
    var n = document.createElement(tag); if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text; return n;
  }
  function getJSON(name, path) {
    return fetch("data/" + (path || name) + ".json", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/" + name + ".json");
      return r.json();
    }).then(function (d) { need(d && d.schema === SCHEMAS[name], name + ".json: expected schema " + SCHEMAS[name]); return d; });
  }
  function getInterior(id) { return getJSON("interior", "interiors/" + encodeURIComponent(id)).then(function (d) { need(d.site_id === id, "interiors/" + id + ".json describes " + d.site_id); return d; }); }
  function link(text, href, cls) { var a = h("a", cls || "", text); a.href = href; return a; }
  function siteLink(id) { var s = bySite[id]; need(s, "link to missing site " + id); return link(id + " " + s.name, "#" + id); }
  function tag(cls, t) { return h("span", "wm-tag " + cls, t); }
  // Prep text is a string or {text, invented: true}. rich() returns a string, or a node with a small "invented" tag.
  function rich(v) {
    if (v === null || v === undefined || typeof v === "string" || v instanceof Node) return v;
    need(v && typeof v.text === "string" && v.invented === true, "bad prep text item " + JSON.stringify(v));
    var sp = h("span"); sp.appendChild(document.createTextNode(v.text + " ")); sp.appendChild(tag("invented", "invented")); return sp;
  }
  function tx(v) { return typeof v === "string" ? v : v.text; }
  function para(cls, v) { var r = rich(v), p = h("p", cls); if (r instanceof Node) p.appendChild(r); else p.textContent = r; return p; }
  function statusBadge(st) { return tag(st === "reviewed" ? "ok" : st === "draft" ? "seen" : "lock", st ? "status: " + st : "status unknown"); }
  // Photo strip for section 2: thumbnail (click to enlarge in a dialog) with a visible credit line under each.
  var LIC_OK = /^(CC0|PD|CC-BY-\d(\.\d)*|CC-BY-SA-\d(\.\d)*)$/;
  function creditLine(p) {
    var c = h("figcaption", "photo-credit");
    c.appendChild(h("span", "photo-caption", p.caption + " "));
    c.appendChild(document.createTextNode("Photo: " + p.author + ", "));
    c.appendChild(link(p.license, p.license_url)); c.lastChild.target = "_blank"; c.lastChild.rel = "noopener";
    c.appendChild(document.createTextNode(", "));
    c.appendChild(link("source", p.source_page)); c.lastChild.target = "_blank"; c.lastChild.rel = "noopener";
    c.appendChild(document.createTextNode(" (" + p.capture_date + ")"));
    return c;
  }
  function photoStrip(parent, photos) {
    var strip = h("div", "photo-strip");
    photos.forEach(function (p) {
      need(LIC_OK.test(p.license) && typeof p.file === "string" && p.file, "photo " + p.file + ": bad license or file");
      var fig = h("figure", "photo " + p.role), img = h("img"), b = h("button", "photo-btn");
      img.src = p.file; img.alt = p.caption; img.loading = "lazy";
      img.addEventListener("error", function () { fail("photo " + p.file + " did not load"); });
      b.type = "button"; b.title = "Click to enlarge"; b.appendChild(img);
      b.addEventListener("click", function () {
        var dlg = h("dialog", "photo-dlg"), big = h("img"), f2 = h("figure"), x = h("button", "photo-close", "Close");
        big.src = p.file; big.alt = p.caption; f2.appendChild(big); f2.appendChild(creditLine(p));
        x.type = "button"; x.addEventListener("click", function () { dlg.close(); });
        dlg.addEventListener("close", function () { dlg.remove(); });
        dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
        dlg.appendChild(f2); dlg.appendChild(x); document.body.appendChild(dlg); dlg.showModal();
      });
      fig.appendChild(b); fig.appendChild(creditLine(p)); strip.appendChild(fig);
    });
    parent.appendChild(strip);
  }
  function list(parent, items) {
    var u = h("ul"); items.forEach(function (t) { var li = h("li"); t = rich(t); if (t instanceof Node) li.appendChild(t); else li.textContent = t; u.appendChild(li); }); parent.appendChild(u); return u;
  }
  // Event kinds -> [short label, maintenance?, summary(args)]. Play kinds are always shown; maintenance kinds
  // (imports, migrations, prune/apply scripts, data edits) sit behind a toggle. Unknown kinds fall through to a
  // generic label and are counted in the section heading.
  function n(x) { return x === undefined || x === null ? "?" : x; }
  function cnt(a) { return Array.isArray(a) ? a.length : n(a); }
  // "renamed X → Y" / "brief edited" / "category X → Y" from the event's stored before/after values (locations.json adds them to
  // site_edit events). An event without both values, or one that changed nothing we can name, is a loud failure
  // (the row shows "(summary failed: ...)"), never a generic line.
  function siteEditSummary(a, e) {
    var b = e.before, af = e.after, parts = [];
    if (!b || !af) throw new Error("site_edit event #" + e.id + " has no before/after values");
    if (b.name !== af.name) parts.push("renamed " + b.name + " → " + af.name);
    if (b.brief !== af.brief) parts.push("brief edited");
    if (b.category !== undefined && af.category !== undefined && b.category !== af.category) parts.push("category " + b.category + " → " + af.category);
    if (!parts.length) throw new Error("site_edit event #" + e.id + " changed no name, brief or category");
    return parts.join("; ") + (a.source ? " (" + a.source + ")" : "");
  }
  var EVENT_KINDS = {
    move: ["Move", false, function (a) { return "party moved " + (Array.isArray(a) ? "to " + a.join(", ") : "(" + JSON.stringify(a) + ")"); }],
    find: ["Find", false, function (a) { return "found " + (Array.isArray(a) ? a.join(", ") : JSON.stringify(a)); }],
    ward_take: ["Take", false, function (a) { return "took " + n(a.qty) + " " + n(a.item) + (a.zone ? " from zone " + a.zone : ""); }],
    roll_tag: ["Roll", false, function (a) { return "roll " + n(a.roll) + " tagged \"" + n(a.tag) + "\"" + (a.reason ? " (" + a.reason + ")" : ""); }],
    site_edit: ["Site edit", true, siteEditSummary],
    site_add: ["Site added", true, function (a) { return "added site " + n(a.site) + (a.osm ? " from " + a.osm : ""); }],
    site_locate: ["Site located", true, function (a) { return "placed " + n(a.site) + " on the map" + (a.osm ? " (" + a.osm + ")" : ""); }],
    hospital_real_apply: ["Hospital re-ground", true, function (a) { return "hospital re-grounded on real JHH (" + cnt(a.zones) + " zones, " + cnt(a.patches) + " patches)"; }],
    hospital_prune_rotunda_edges: ["Hospital edit", true, function (a) { return "pruned " + cnt(a.edges) + " rotunda edges"; }],
    make_house_apply: ["House built", true, function (a) { return "house generated: " + cnt(a.zones) + " zones, " + n(a.edges) + " edges"; }],
    make_house_relayout: ["House layout", true, function (a) { return "house zone boxes re-laid out: " + n(a.zones) + " zones"; }],
    make_house_reset: ["House reset", true, function (a) { return "house rows deleted for a rebuild"; }],
    import_zones: ["Import", true, function (a) { return "imported zones " + cnt(a.zones) + " zones, " + n(a.edges) + " edges"; }],
    import_descriptions: ["Import", true, function (a) { return "imported room descriptions: " + n(a.zones) + " zones"; }],
    import_locks: ["Import", true, function (a) { return "imported " + cnt(a.locks) + " locks"; }],
    import_geo: ["Import", true, function (a) { return "imported " + n(a.features) + " map features, " + cnt(a.unresolved) + " unresolved"; }],
    import_site_prep: ["Import", true, function (a) { return "imported site prep, " + cnt(a.filled) + " sections filled"; }],
    import_state: ["Import", true, function (a) { return "imported campaign state" + (a.counts ? ": " + n(a.counts.sites) + " sites" : ""); }],
    zombies_import_setup: ["Import", true, function (a) { return "imported zombie setup: " + cnt(a.groups) + " groups, " + n(a.earshot) + " earshot, " + n(a.masks) + " masks"; }],
    zombies_group_add: ["Zombie group", true, function (a) { return n(a.count) + " " + n(a.state) + " in zone " + n(a.zone) + " (" + n(a.group) + ")"; }],
    city_assign_regions: ["Regions", true, function (a) { return "assigned " + n(a.regions) + " regions"; }],
    city_init: ["City init", true, function (a) { return "city map initialised"; }],
    enclave_link: ["Enclave link", true, function (a) { return "linked enclave " + n(a.enclave) + " to " + n(a.site); }],
    enclave_feature_edit: ["Enclave edit", true, function (a) { return "edited features of " + cnt(a.enclaves) + " enclaves"; }],
    stock_set: ["Stock set", true, function (a) { return n(a.holder) + " " + n(a.unit) + " = " + n(a.value); }],
    headcount_set: ["Headcount", true, function (a) { return n(a.holder) + " headcount " + n(a.value); }]
  };
  // Wake events are play events; matched by prefix because their exact cmd names vary.
  function eventKind(cmd) {
    if (EVENT_KINDS[cmd]) return EVENT_KINDS[cmd];
    if (/^(visit|zombie_wake|wake|ward_)/.test(cmd)) return [cmd.replace(/_/g, " "), false, null];
    return null;
  }
  function recentEvents(pr, s) {
    var rows = s.events.map(function (e) {
      var k = eventKind(e.cmd);
      return { e: e, known: !!k, label: k ? k[0] : "Other: " + e.cmd, maint: e.maintenance === true,
        text: k && k[2] ? (function () { try { return k[2](e.args, e); } catch (x) { return "(summary failed: " + x.message + ")"; } })() : "(no summary for this kind; see details)" };
    });
    var maintN = rows.filter(function (r) { return r.maint; }).length, unk = rows.filter(function (r) { return !r.known; }).length;
    pr.appendChild(h("h3", "", "Recent events (" + s.events.length + " of " + s.event_count + ")"));
    var lab = h("label", "ev-toggle"), cb = h("input"); cb.type = "checkbox";
    lab.appendChild(cb); lab.appendChild(document.createTextNode(" show maintenance events (" + maintN + " hidden by default)"));
    if (unk) lab.appendChild(document.createTextNode("; " + unk + " of unknown kind shown with a generic label"));
    pr.appendChild(lab);
    var box = h("div", "ev-list"); pr.appendChild(box);
    function draw() {
      box.textContent = "";
      var shown = rows.filter(function (r) { return cb.checked || !r.maint; });
      if (!shown.length) { box.appendChild(h("p", "hint", s.events.length ? "Only maintenance events; tick the box to see them." : "None.")); return; }
      list(box, shown.map(function (r) {
        var li = h("span", "ev-row");
        li.appendChild(h("span", "ev-day", "Day " + r.e.day)); li.appendChild(document.createTextNode(" "));
        li.appendChild(tag(r.maint ? "ev-maint" : "ev-play", r.label)); li.appendChild(document.createTextNode(" " + r.text + (r.e.party ? " [" + r.e.party + "]" : "")));
        var d = h("details", "ev-details"); d.appendChild(h("summary", "", "details #" + r.e.id));
        d.appendChild(h("pre", "", JSON.stringify(r.e.args, null, 2))); li.appendChild(d); return li;
      }));
    }
    cb.addEventListener("change", draw); draw();
  }
  function kv(parent, rows) {
    var dl = h("dl", "kv");
    rows.forEach(function (r) { if (r[1] === null || r[1] === undefined) return; dl.appendChild(h("dt", "", r[0])); var dd = h("dd"); if (r[1] instanceof Node) dd.appendChild(r[1]); else dd.textContent = String(r[1]); dl.appendChild(dd); });
    parent.appendChild(dl);
  }
  function notPrepped(parent, what) {
    var d = h("div", "notprepped"); d.appendChild(h("strong", "", "Not prepped")); d.appendChild(document.createTextNode(what ? " — " + what : "")); parent.appendChild(d);
  }
  function fmtDemo(d) {
    return "pop " + Math.round(d.pop2020) + ", " + Math.round(d.pop_density_km2) + "/km², no vehicle " + d.pct_hh_no_vehicle + "%, poverty " + d.poverty_rate + "%";
  }

  function validate(d) {
    need(Array.isArray(d.sites) && d.sites.length, "locations.json: no sites");
    need(d.party && bySite !== null && typeof d.party.site_id === "string", "locations.json: no party");
    need(Array.isArray(d.sections) && d.sections.map(function (s) { return s.key; }).join() === SECTION_KEYS.join(), "locations.json: sections do not match the ten run-sheet keys");
    d.sites.forEach(function (s) {
      ["id", "name", "category", "brief", "status"].forEach(function (k) { need(typeof s[k] === "string", "site " + (s.id || "?") + ": missing " + k); });
      need(Array.isArray(s.enclaves) && Array.isArray(s.events) && Array.isArray(s.news) && Array.isArray(s.map_notes) && Array.isArray(s.salvage), "site " + s.id + ": list fields missing");
      need(s.prep && Array.isArray(s.prep.filled) && s.prep.sections && (s.prep.status === null || s.prep.status === "draft" || s.prep.status === "reviewed"), "site " + s.id + ": prep missing");
      SECTION_KEYS.forEach(function (k) { need(k in s.prep.sections, "site " + s.id + ": prep.sections." + k + " missing"); });
    });
    d.sites.forEach(function (s) {
      if (s.parent_site) need(bySite[s.parent_site], "site " + s.id + " names missing parent " + s.parent_site);
    });
  }

  // ---------------- index ----------------
  function indexView() {
    main.textContent = "";
    var d = data.locations, cur = bySite[d.party.site_id];
    need(cur, "party is at unknown site " + d.party.site_id);
    document.title = "GM - Locations";
    document.getElementById("clock").textContent = "Day " + d.party.day + " · " + d.party.time_of_day + " · " + d.sites.length + " sites";
    var card = h("section", "panel curcard");
    card.appendChild(h("p", "eyebrow", "Current location · Day " + d.party.day + " " + d.party.time_of_day));
    var t = h("h2", "big"); t.appendChild(link(cur.name, "#" + cur.id)); card.appendChild(t);
    var sub = "Site " + cur.id + (d.party.zone ? " · zone " + d.party.zone : "");
    if (d.party.zone && d.party.zone_name) sub += " (" + d.party.zone_name + ")";
    card.appendChild(h("p", "", sub + " · " + cur.category));
    card.appendChild(h("p", "hint", cur.brief));
    var row = h("p", "actions");
    row.appendChild(link("Open table map", "table.html?site=" + encodeURIComponent(cur.id), "btn"));
    row.appendChild(link("Open the run sheet", "#" + cur.id, "btn"));
    if (cur.has_interior) {
      row.appendChild(link("Open the interior module" + (d.party.zone ? " at room " + d.party.zone : ""), "#" + cur.id + (d.party.zone ? "/" + d.party.zone : ""), "btn"));
      row.appendChild(link("Open interior full-screen" + (d.party.zone ? " at room " + d.party.zone : ""), "interior.html?site=" + encodeURIComponent(cur.id) + (d.party.zone ? "#" + encodeURIComponent(d.party.zone) : ""), "btn"));
    }
    card.appendChild(row);
    main.appendChild(card);

    var idx = h("section", "panel");
    idx.appendChild(h("h2", "", "All locations"));
    var bar = h("div", "filters");
    var q = h("input"); q.type = "search"; q.placeholder = "search name, id, brief, region"; q.setAttribute("aria-label", "Search locations"); q.id = "loc-search";
    function select(id, label, values) {
      var s = h("select"); s.id = id; s.setAttribute("aria-label", label);
      var o = h("option", "", label + ": any"); o.value = ""; s.appendChild(o);
      values.forEach(function (v) { var o2 = h("option", "", v); o2.value = v; s.appendChild(o2); }); return s;
    }
    var regions = []; d.sites.forEach(function (s) { if (s.region && regions.indexOf(s.region.name) < 0) regions.push(s.region.name); }); regions.sort();
    var cat = select("loc-cat", "category", d.categories), sta = select("loc-status", "status", ["current", "visited", "known", "unknown"]),
        reg = select("loc-region", "region", regions), line = select("loc-line", "line", ["inside the line", "beyond the line"]),
        prep = select("loc-prep", "prep", ["has prep", "not prepped"]),
        pst = select("loc-pstatus", "prep status", ["draft", "reviewed", "status unknown"]);
    [q, cat, sta, reg, line, prep, pst].forEach(function (x) { bar.appendChild(x); });
    var count = h("span", "hint"); bar.appendChild(count);
    idx.appendChild(bar);
    var wrap = h("div", "tscroll"), tb = h("table", "idx"), head = h("tr");
    ["ID", "Name", "Category", "Region", "Status", "Distance", "Enclave", "Prep", "Prep status"].forEach(function (c) { head.appendChild(h("th", "", c)); });
    tb.appendChild(head); wrap.appendChild(tb); idx.appendChild(wrap); main.appendChild(idx);
    var rows = d.sites.map(function (s) {
      var tr = h("tr", s.id === cur.id ? "here" : "");
      tr.appendChild(h("td", "", s.id));
      var td = h("td"); td.appendChild(link(s.name, "#" + s.id)); tr.appendChild(td);
      tr.appendChild(h("td", "", s.category));
      tr.appendChild(h("td", "", s.region ? s.region.name : "—"));
      var st = h("td"); st.appendChild(tag(s.status === "current" ? "ok" : s.status === "visited" ? "ok" : s.status === "known" ? "seen" : "dim", s.status));
      if (s.beyond_line) st.appendChild(tag("bad", "beyond the line"));
      tr.appendChild(st);
      tr.appendChild(h("td", "", s.distance ? s.distance.km + " km · " + s.distance.walk_minutes + " min" : "—"));
      tr.appendChild(h("td", "", s.enclaves.map(function (e) { return e.name; }).join(", ")));
      var pt = h("td", "", s.prep.filled.length + "/10"); pt.title = s.prep.authored_sections.length + " authored, " + s.prep.derived_sections.length + " derived from the database";
      if (s.prep.authored_sections.length) pt.className = "prepped"; tr.appendChild(pt);
      var ps = h("td"); if (s.prep.authored_sections.length) ps.appendChild(statusBadge(s.prep.status)); else ps.textContent = "—"; tr.appendChild(ps);
      tb.appendChild(tr);
      return { s: s, tr: tr, hay: (s.id + " " + s.name + " " + s.brief + " " + (s.region ? s.region.name : "") + " " + s.category).toLowerCase() };
    });
    function apply() {
      var n = 0, text = q.value.trim().toLowerCase();
      rows.forEach(function (r) {
        var s = r.s, ok = (!text || r.hay.indexOf(text) >= 0) && (!cat.value || s.category === cat.value) && (!sta.value || s.status === sta.value) &&
          (!reg.value || (s.region && s.region.name === reg.value)) && (!line.value || (line.value === "beyond the line") === s.beyond_line) &&
          (!prep.value || (prep.value === "has prep") === (s.prep.authored_sections.length > 0)) &&
          (!pst.value || (s.prep.authored_sections.length > 0 && (s.prep.status || "status unknown") === pst.value));
        r.tr.hidden = !ok; if (ok) n++;
      });
      count.textContent = n + " of " + rows.length + " shown";
    }
    [q, cat, sta, reg, line, prep, pst].forEach(function (x) { x.addEventListener(x === q ? "input" : "change", apply); });
    apply();
  }

  // ---------------- location page ----------------
  function sec(parent, key, n, title, status) {
    var s = h("section", "panel runsec"); s.id = "sec-" + key;
    var hd = h("h2"); hd.appendChild(h("span", "num", String(n))); hd.appendChild(document.createTextNode(" " + title));
    if (status) hd.appendChild(tag(status === "authored" ? "ok" : status === "derived" ? "seen" : "lock", status === "none" ? "not prepped" : status));
    s.appendChild(hd); parent.appendChild(s); return s;
  }
  function secStatus(s, key) {
    return s.prep.authored_sections.indexOf(key) >= 0 ? "authored" : s.prep.derived_sections.indexOf(key) >= 0 ? "derived" : "none";
  }

  function locationView(s, zone) {
    main.textContent = "";
    document.title = "GM - " + s.name;
    document.getElementById("clock").textContent = s.id + " · " + s.category + " · prep " + s.prep.filled.length + "/10";
    var top = h("p", "crumbs"); top.appendChild(link("← All locations", "#")); main.appendChild(top);
    var title = h("h2", "locname", s.name + " "); if (s.prep.authored_sections.length) title.appendChild(statusBadge(s.prep.status)); main.appendChild(title);
    var toc = h("nav", "toc"); toc.setAttribute("aria-label", "Run sheet sections");
    data.locations.sections.forEach(function (x, i) { toc.appendChild(link((i + 1) + " " + x.title, "#" + s.id + "/sec-" + x.key, "")); });
    main.appendChild(toc);
    var tmRow = h("p", "actions"); tmRow.appendChild(link("Open table map", "table.html?site=" + encodeURIComponent(s.id), "btn")); main.appendChild(tmRow);
    var P = s.prep.sections;
    // 1 At a glance
    var a = sec(main, "at_a_glance", 1, "At a glance", secStatus(s, "at_a_glance")), cols = h("div", "glance"), left = h("div"), mapBox = h("div", "locmap");
    cols.appendChild(left); cols.appendChild(mapBox); a.appendChild(cols);
    var g = P.at_a_glance;
    if (g) left.appendChild(h("p", "hook", g.hook)); else notPrepped(left, "hook, status, holder, threat level, address");
    var here = bySite[data.locations.party.site_id];
    kv(left, [["Category", s.category], ["Status", g ? g.status : null], ["Held by", g ? rich(g.held_by) : null], ["Threat level", g ? g.threat_level : null],
      ["Address", g && g.address ? g.address : null], ["Address source", g && g.address_source ? g.address_source : null],
      ["Brief", s.brief], ["Coordinates", s.lat === null ? "not placed on the map yet" : s.lat.toFixed(5) + ", " + s.lon.toFixed(5) + (s.fictional_placement ? " (fictional placement)" : "")],
      ["Region", s.region ? s.region.name + " (" + s.region.kind + ", " + (s.region.county || "?") + ")" : "no region (no coordinates, or outside the ring)"],
      ["Region context", s.region ? fmtDemo(s.region.demographics) : null],
      ["Line", s.beyond_line ? "BEYOND the Red Line (boundary v2): not visitable in play" : "inside the line"],
      ["Party knowledge", s.status === "current" ? "the party is here" : s.status === "visited" ? "visited (day " + s.visited_day + ")" : s.status === "known" ? "known since day " + s.known_day : "unknown to the party"],
      ["From the party (" + here.id + ")", s.distance ? s.distance.km + " km straight line, about " + s.distance.walk_minutes + " min on foot (x1.3 detour, 4.5 km/h)" : "no coordinates"]]);
    var rel = h("p");
    if (s.parent_site) { rel.appendChild(document.createTextNode("Part of: ")); rel.appendChild(siteLink(s.parent_site)); rel.appendChild(document.createTextNode(" ")); }
    if (s.child_sites.length) { rel.appendChild(document.createTextNode("Contains: ")); s.child_sites.forEach(function (c) { rel.appendChild(siteLink(c)); rel.appendChild(document.createTextNode(" ")); }); }
    if (rel.childNodes.length) left.appendChild(rel);
    buildMap(mapBox, s);

    // 2 Approach
    var ap = sec(main, "approach", 2, "Approach", secStatus(s, "approach")), A = P.approach;
    if (!A) notPrepped(ap, "exterior read-aloud, routes and blockers, sightlines, what is seen or heard, time and weather");
    else {
      ap.appendChild(h("h3", "", "Exterior read-aloud")); ap.appendChild(para("readaloud", A.exterior_read_aloud));
      if (A.photos && A.photos.length) photoStrip(ap, A.photos);
      ap.appendChild(h("h3", "", "Routes and what blocks them"));
      list(ap, A.routes.map(function (r) {
        var sp = h("span"); sp.appendChild(document.createTextNode(r.route + (r.blocked_by ? " — BLOCKED BY: " : " — open")));
        if (r.blocked_by) { var b = rich(r.blocked_by); sp.appendChild(b instanceof Node ? b : document.createTextNode(b)); } return sp; }));
      kv(ap, [["Sightlines and cover", rich(A.sightlines)], ["Seen or heard from outside", rich(A.seen_heard_from_outside)], ["Time of day and weather", rich(A.time_weather)]]);
    }

    // 3 Threats
    var th = sec(main, "threats", 3, "Threats", secStatus(s, "threats")), T = P.threats;
    if (s.zombies) th.appendChild(h("p", "", "Live: " + s.zombies.dormant + " dormant and " + s.zombies.awake + " awake zombies in " + s.zombies.groups + " groups" + (s.has_interior ? " (per room in the interior module below)." : ".")));
    if (!T) notPrepped(th, "zombie presence and noise sensitivity, hazards, hostile survivors, complications, book page refs");
    else {
      th.appendChild(h("h3", "", "Zombies")); th.appendChild(para("", T.zombies));
      var zl = h("p", "legend"), za = h("a", "", "Zombie stat blocks and what a horde is"); za.href = "zombies.html"; zl.appendChild(za); th.appendChild(zl);
      if (T.hazards.length) { th.appendChild(h("h3", "", "Hazards")); list(th, T.hazards); }
      if (T.survivors) kv(th, [["Hostile or wary survivors", rich(T.survivors)]]);
      if (T.complications.length) { th.appendChild(h("h3", "", "Likely complications")); list(th, T.complications); }
      if (T.book_refs.length) kv(th, [["Rules (page refs only)", T.book_refs.map(function (r) { return "bk " + r.bk + " " + r.topic; }).join("; ")]]);
    }

    // 4 People
    var pe = sec(main, "people", 4, "People", secStatus(s, "people")), PE = P.people;
    if (PE) {
      PE.npcs.forEach(function (n) {
        var b = h("div", "npc"); var h3 = h("h3"); h3.appendChild(document.createTextNode(tx(n.name) + " — " + tx(n.role) + " ")); if (typeof n.name !== "string" || typeof n.role !== "string") h3.appendChild(tag("invented", "invented")); b.appendChild(h3);
        kv(b, [["Wants", rich(n.want)], ["Fears", rich(n.fear)], ["Secret", rich(n.secret)], ["Attitude to the party", rich(n.attitude)], ["Will trade", rich(n.trade)]]); pe.appendChild(b);
      });
      if (PE.enclave_relationships) pe.appendChild(para("", PE.enclave_relationships));
    }
    s.enclaves.forEach(function (e) {
      var b = h("div", "npc"); b.appendChild(h("h3", "", "Enclave: " + e.name + " (live)"));
      kv(b, [["Population", e.population], ["Power", e.power], ["Action die", "d" + e.action_die], ["Cohesion / Dominion / Trouble", e.cohesion + " / " + e.dominion + " / " + e.trouble],
        ["Goal", e.goal], ["Features", e.features.join("; ")],
        ["Problems", e.problems.map(function (p) { return p.name + " (" + p.points + ")"; }).join("; ") || "none"],
        ["Interest (relationships to other enclaves)", Object.keys(e.interest).length ? Object.keys(e.interest).map(function (k) { return k + ": " + JSON.stringify(e.interest[k]); }).join("; ") : "none recorded"],
        ["Stock", Object.keys(e.stock).map(function (k) { return k + " " + e.stock[k]; }).join(", ")]]);
      pe.appendChild(b);
    });
    if (!PE) { if (s.enclaves.length) notPrepped(pe, "NPCs and relationships (the enclave above is live from the database)"); else notPrepped(pe, "NPCs present, enclave, relationships"); }

    // 5 Salvage
    var sv = sec(main, "salvage", 5, "Salvage", secStatus(s, "salvage")), S = P.salvage;
    if (s.salvage.length) {
      var tw = h("div", "tscroll"), t = h("table", "idx"), hr = h("tr");
      ["Where", "Item", "Left", "Unit", "Taken"].forEach(function (c) { hr.appendChild(h("th", "", c)); }); t.appendChild(hr);
      s.salvage.forEach(function (i) { var tr = h("tr"); [i.zone || "—", i.item, String(i.qty), i.unit, String(i.taken)].forEach(function (c) { tr.appendChild(h("td", "", c)); }); t.appendChild(tr); });
      tw.appendChild(t); sv.appendChild(tw);
    }
    if (!S) notPrepped(sv, s.salvage.length ? "search time, checks, encumbrance notes (stock above is live)" : "what can be found, search time, checks, encumbrance");
    else { sv.appendChild(para("", S.notes)); kv(sv, [["Search time", S.search && rich(S.search.time)], ["Check", S.search && rich(S.search.check)], ["Difficulty", S.search && rich(S.search.difficulty)], ["Encumbrance", rich(S.encumbrance)]]); }

    // 6 Interior
    var it = sec(main, "interior", 6, "Interior", secStatus(s, "interior")), host = h("div", "interior");
    if (s.has_interior) {
      if (P.interior) it.appendChild(para("", P.interior.note));
      if (P.interior && P.interior.intro_sequence && P.interior.intro_sequence.length) { it.appendChild(h("h3", "", "Intro sequence (run sheet)")); list(it, P.interior.intro_sequence); }
      var lk = h("p", "actions");
      lk.appendChild(link("Open table map", "table.html?site=" + encodeURIComponent(s.id), "btn"));
      lk.appendChild(link("Open interior full-screen", "interior.html?site=" + encodeURIComponent(s.id), "btn"));
      lk.appendChild(link("Print room cards", "rooms.html?site=" + encodeURIComponent(s.id), "btn"));
      it.appendChild(lk);
      it.appendChild(host);
      host.appendChild(h("p", "hint", "Loading the interior of " + s.id + "…"));
      Promise.all([getInterior(s.id), window.WardModule.loadPlan(s.id)]).then(function (got) {
        var interior = got[0];
        if (!host.isConnected) return;   // the GM navigated to another run sheet while this loaded
        window.WardModule.mount(host, { interior: interior, floorplan: got[1], printBase: "rooms.html?site=" + encodeURIComponent(s.id),
          hash: { read: function () { var z = currentRoute().zone; return z && z.indexOf("sec-") === 0 ? null : z; },
                  write: function (z) { history.replaceState(null, "", "#" + s.id + (z ? "/" + z : "")); },
                  onChange: function (fn) { window.addEventListener("hashchange", function () { var r = currentRoute(); if (r.id === s.id) { try { fn(); } catch (e) { fail(e.message); } } }); } } });
      }).catch(function (e) { fail("interior of " + s.id + ": " + e.message); });
    } else notPrepped(it, "no interior map yet");

    // 7 Secrets
    var sc = sec(main, "secrets_leads", 7, "Secrets and leads", secStatus(s, "secrets_leads")), X = P.secrets_leads;
    if (!X) notPrepped(sc, "clues here, where they lead, GM secrets");
    else {
      sc.appendChild(h("h3", "", "Clues and where they lead"));
      list(sc, X.clues.map(function (c) { var n = h("span"); var ct = rich(c.text); n.appendChild(ct instanceof Node ? ct : document.createTextNode(ct + " ")); if (ct instanceof Node) n.appendChild(document.createTextNode(" ")); if (c.leads_to_site) { n.appendChild(document.createTextNode("→ ")); n.appendChild(siteLink(c.leads_to_site)); } return n; }));
      var gm = h("div", "gmfield"); gm.appendChild(tag("gm", "GM ONLY")); gm.appendChild(h("h3", "", "Secrets")); list(gm, X.gm_secrets); sc.appendChild(gm);
    }

    // 8 Consequences
    var co = sec(main, "consequences", 8, "Consequences", secStatus(s, "consequences")), C = P.consequences;
    if (!C) notPrepped(co, "what changes if the party loots, fights, makes noise, leaves or returns; clocks; passive change");
    else {
      kv(co, [["If they loot", C.loot], ["If they fight", C.fight], ["If they make noise", C.noise], ["If they leave", C.leave], ["If they return", C.return]]);
      if (C.clocks.length) { co.appendChild(h("h3", "", "Clocks and Problems it can move")); list(co, C.clocks); }
      if (C.passive.length) { co.appendChild(h("h3", "", "Happens on its own as days pass")); list(co, C.passive); }
    }

    // 9 Party record
    var pr = sec(main, "party_record", 9, "Party record", secStatus(s, "party_record"));
    kv(pr, [["Known", s.known_day !== null ? "since day " + s.known_day : "not yet known to the party"], ["Visited", s.visited_day !== null ? "day " + s.visited_day : s.status === "current" ? "the party is here now (the city-map visit is recorded when they leave)" : "not visited"]]);
    pr.appendChild(h("h3", "", "Map notes"));
    if (s.map_notes.length) list(pr, s.map_notes.map(function (n) { return "Day " + n.day + ": " + n.text; })); else pr.appendChild(h("p", "hint", "None."));
    pr.appendChild(h("h3", "", "News mentioning this site"));
    if (s.news.length) list(pr, s.news.map(function (n) { return "Day " + n.day + " " + n.id + (n.approved ? " (approved)" : " (draft)") + ": " + (n.player_text || n.gm_text || "(empty)"); })); else pr.appendChild(h("p", "hint", "None."));
    recentEvents(pr, s);
    if (P.party_record) pr.appendChild(h("p", "", P.party_record.note));

    // 10 Exits
    var ex = sec(main, "exits", 10, "Exits and escape", secStatus(s, "exits")), E = P.exits;
    if (!E) notPrepped(ex, "ways out and where they lead");
    else list(ex, E.exits.map(function (e) {
      var n = h("span"); n.appendChild(document.createTextNode(e.way + " → "));
      if (e.leads_to_site) n.appendChild(siteLink(e.leads_to_site)); if (e.leads_to_text) n.appendChild(document.createTextNode(e.leads_to_text));
      if (e.note) n.appendChild(document.createTextNode(" (" + e.note + ")")); return n;
    }));
    // A section anchor in the hash (#poi_001/sec-threats) scrolls to the section.
    if (zone && zone.indexOf("sec-") === 0) { var t2 = document.getElementById(zone); if (t2) t2.scrollIntoView(); }
  }

  // Small Leaflet map centred on the site, no fog: basemap layers, the I-695 ring, other sites as dots, enclaves as diamonds.
  function buildMap(box, s) {
    if (s.lat === null) { box.appendChild(h("p", "hint", "No map position yet for this site.")); return; }
    var el = h("div"); el.id = "locmap"; box.appendChild(el);
    if (typeof L === "undefined") throw new Error("Leaflet did not load (network needed for cdnjs.cloudflare.com)");
    var map = L.map(el, { zoomSnap: 0.25, minZoom: 9, maxZoom: 17 }).setView([s.lat, s.lon], s.has_interior ? 15 : 14);
    var S = { ring: { fillColor: "#16262d", fillOpacity: 1, stroke: false }, parks: { fillColor: "#1b4a32", fillOpacity: 0.95, stroke: false },
      water: function (f) { return /LineString/.test(f.geometry.type) ? { color: "#14486a", weight: 2, fill: false } : { fillColor: "#0f3a58", fillOpacity: 1, stroke: false }; },
      rail: { color: "#3c545a", weight: 1, dashArray: "3 3" },
      roads: function (f) { var k = f.properties.kind; return k === "motorway" ? { color: "#5d7f88", weight: 2 } : k === "trunk" ? { color: "#4d6a72", weight: 1.5 } : { color: "#3b5359", weight: 1 }; } };
    var canvas = L.canvas();
    var names = ["ring", "parks", "water", "rail", "roads"];
    (geoCache ? Promise.resolve(geoCache) : Promise.all(names.map(function (n) {
      return fetch("../data/geo/" + n + ".geojson", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/geo/" + n + ".geojson"); return r.json(); });
    })).then(function (r) { geoCache = r; return r; })).then(function (layers) {
      names.forEach(function (n, i) { L.geoJSON(layers[i], { renderer: canvas, interactive: false, style: S[n] }).addTo(map); });
      data.locations.sites.forEach(function (o) {
        if (o.lat === null || o.id === s.id) return;
        L.circleMarker([o.lat, o.lon], { radius: 4, color: o.beyond_line ? "#ff6b6b" : "#8a8a8a", weight: 1, fillOpacity: 0.7 }).bindTooltip(o.id + " " + o.name).on("click", function () { location.hash = "#" + o.id; }).addTo(map);
      });
      L.circleMarker([s.lat, s.lon], { radius: 10, color: "#ffb000", weight: 3, fillColor: "#ffb000", fillOpacity: 0.5 }).bindTooltip(s.name, { permanent: false }).addTo(map);
      s.enclaves.forEach(function () { L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "", html: "<div class='dia'></div>", iconSize: [14, 14] }) }).addTo(map); });
    }).catch(function (e) { fail("map: " + e.message); });
  }

  // #poi_001 | #poi_001/O | #poi_001/sec-threats | "" (index)
  function currentRoute() {
    var m = /^#(poi_\d{3})(?:\/([A-Za-z0-9_-]+))?$/.exec(location.hash);
    if (!m) return { id: null, zone: null };
    return { id: m[1], zone: m[2] || null };
  }
  function route() {
    var r = currentRoute();
    if (location.hash.length > 1 && !r.id) throw new Error("unknown location link " + location.hash);
    if (!r.id) { indexView(); return; }
    var s = bySite[r.id];
    need(s, "no site " + r.id + " in locations.json");
    locationView(s, r.zone);
  }

  getJSON("locations").then(function (r) {
    data.locations = r;
    data.locations.sites.forEach(function (s) { bySite[s.id] = s; });
    validate(data.locations);
    var prevId = null;
    function go() {
      var cur = currentRoute();
      try {
        // Within one site, changing only the room (the module handles that itself) must not rebuild the page.
        if (cur.id && cur.id === prevId && (!cur.zone || cur.zone.indexOf("sec-") !== 0)) return;
        prevId = cur.id; route();
      } catch (e) { fail(e.message); }
    }
    window.addEventListener("hashchange", go);
    go();
  }).catch(function (e) { fail(e.message); });
})();
