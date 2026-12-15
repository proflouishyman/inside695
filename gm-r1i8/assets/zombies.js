// GM zombie stat blocks page (zombies.html). Reads data/bestiary.json (schema inside695.gm.bestiary/2, exported from the zombie_profiles table).
// Layout: filter box, one-screen comparison table, then sections: ordinary zombies, special types, hordes (with a plain-words explainer).
// Every profile card has id="<profile id>" so other GM pages link to zombies.html#<id>. All text goes through textContent.
// Any failure (bad schema, a profile missing a field, a #hash naming no profile) is a visible FAILED banner.
(function () {
  "use strict";
  var main = document.getElementById("main");
  var ORDINARY = ["sprinter", "walker", "shambler", "dormant"];   // kinds that are the everyday zombie states
  var REQUIRED = ["id", "name", "kind", "hd", "hp", "ac", "atk", "dmg", "move_m", "morale", "skill", "save", "specials", "text", "behaviour", "book_page"];

  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false; e.textContent = "FAILED: " + msg;
    main.textContent = "";
  }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function isNil(v) { return v === null || v === undefined || v === ""; }
  function val(v) { return isNil(v) ? "-" : String(v); }
  function hdhp(p) {
    var b = [];
    if (!isNil(p.hd)) b.push("HD " + p.hd);
    if (!isNil(p.hp)) b.push(p.hp + " HP");
    return b.join(", ") || "-";
  }
  function acText(p) { return isNil(p.ac) ? "none (hit automatically)" : String(p.ac); }
  function specials(sp) {
    if (!sp || typeof sp !== "object") return "";
    return Object.keys(sp).map(function (k) {
      var v = sp[k];
      if (v && typeof v === "object") v = Object.keys(v).map(function (j) { return j.replace(/_/g, " ") + " " + v[j]; }).join("; ");
      return k.replace(/_/g, " ") + ": " + v;
    }).join(" | ");
  }
  function group(p) { return p.kind === "horde" ? "horde" : (ORDINARY.indexOf(p.kind) >= 0 ? "ordinary" : "special"); }

  function validate(d) {
    if (!d || d.schema !== "inside695.gm.bestiary/2" || !Array.isArray(d.profiles)) throw new Error("data/bestiary.json: unexpected schema " + (d && d.schema));
    if (!d.profiles.length) throw new Error("data/bestiary.json has no profiles");
    var seen = {};
    d.profiles.forEach(function (p) {
      REQUIRED.forEach(function (k) { if (!(k in p)) throw new Error("profile " + JSON.stringify(p.id) + " has no field " + k); });
      if (typeof p.id !== "string" || !/^[a-z0-9_]+$/.test(p.id)) throw new Error("profile id " + JSON.stringify(p.id) + " is not a plain id (anchors would break)");
      if (seen[p.id]) throw new Error("duplicate profile id " + p.id);
      seen[p.id] = true;
    });
  }

  // ---- comparison table -------------------------------------------------------------------------------------------------------
  function compareTable(profiles) {
    var box = h("section", "zsec"); box.id = "compare";
    box.appendChild(h("h2", "", "All profiles at a glance"));
    var sc = h("div", "tscroll"), t = h("table", "ztable"), head = h("tr");
    ["Profile", "HD / HP", "AC", "Atk", "Dmg", "Move", "Morale", "Skill", "Save", "Book"].forEach(function (c) { head.appendChild(h("th", "", c)); });
    t.appendChild(head);
    [["ordinary", "Ordinary zombies"], ["special", "Special types"], ["horde", "Hordes"]].forEach(function (g) {
      var rows = profiles.filter(function (p) { return group(p) === g[0]; });
      if (!rows.length) return;
      var gr = h("tr", "zgroup"), gc = h("td", "", g[1]); gc.colSpan = 11; gr.appendChild(gc); gr.setAttribute("data-zgroup", g[0]); t.appendChild(gr);
      rows.forEach(function (p) {
        var tr = h("tr"), name = h("td"), a = h("a", "beastlink", p.name);
        a.href = "#" + p.id; name.appendChild(a); tr.appendChild(name);
        [hdhp(p), isNil(p.ac) ? "none" : p.ac, isNil(p.atk) ? "-" : "+" + p.atk, val(p.dmg), isNil(p.move_m) ? "-" : p.move_m + " m", val(p.morale), val(p.skill), val(p.save), val(p.book_page)]
          .forEach(function (c) { tr.appendChild(h("td", "", String(c))); });
        tr.setAttribute("data-row", p.id); tr.setAttribute("data-zgroup", g[0]);
        t.appendChild(tr);
      });
    });
    sc.appendChild(t); box.appendChild(sc);
    box.appendChild(h("p", "legend", "AC none = every attack hits, no d20 (sprinters and armored kinds roll against their AC). Traumatic Hits are off: a natural 20 doubles damage. Move is metres per round; hordes are scene-level and have no Move."));
    return box;
  }

  // ---- stat block card --------------------------------------------------------------------------------------------------------
  function card(p) {
    var c = h("article", "zcard"); c.id = p.id; c.setAttribute("data-profile", p.id);
    var t = h("h3", "", p.name); t.appendChild(h("small", "", p.kind));
    c.appendChild(t);
    var dl = h("dl");
    [["HD / HP", hdhp(p)], ["AC", acText(p)], ["Attack", isNil(p.atk) ? "-" : "+" + p.atk], ["Damage", val(p.dmg)],
     ["Move", isNil(p.move_m) ? "-" : p.move_m + " m"], ["Morale", val(p.morale)], ["Skill", val(p.skill)], ["Save", val(p.save)],
     ["Specials", specials(p.specials)], ["Behaviour", p.behaviour], ["In light", BestiaryLink.lightLine(p)], ["What it is", p.text], ["Book", p.book_page]].forEach(function (r) {
      if (isNil(r[1])) return;
      dl.appendChild(h("dt", "", r[0])); dl.appendChild(h("dd", "", String(r[1])));
    });
    c.appendChild(dl);
    var back = h("p", "back"), a = h("a", "", "back to the table"); a.href = "#compare"; back.appendChild(a); c.appendChild(back);
    return c;
  }

  // ---- horde explainer (our own words; numbers come from the data fields) -----------------------------------------------------
  function explainer(hordes) {
    var ex = h("div", "explain"); ex.id = "horde-explainer";
    function sec(title, paras) {
      ex.appendChild(h("h3", "", title));
      paras.forEach(function (x) {
        if (Array.isArray(x)) { var ul = h("ul"); x.forEach(function (li) { ul.appendChild(h("li", "", li)); }); ex.appendChild(ul); }
        else ex.appendChild(h("p", "", x));
      });
    }
    sec("What a horde is", ["A horde is a crowd of zombies so big that we stop counting bodies and run it as ONE creature: one stat block, one position on the map, one morale check, one thing the party is running from. It is a scene, not a fight you win blow by blow."]);
    ex.appendChild(h("h3", "", "How big: small, medium, large"));
    var t = h("table"), hr = h("tr");
    ["Size", "Fills", "HD", "Attack", "Damage", "Save", "Book"].forEach(function (c) { hr.appendChild(h("th", "", c)); }); t.appendChild(hr);
    var FILLS = { horde_small: "a large room or a small building", horde_medium: "a whole street, or rings a city block", horde_large: "a neighbourhood: a sea of them" };
    hordes.forEach(function (p) {
      if (!FILLS[p.id]) throw new Error("horde profile " + p.id + " has no size description on the page; add it to FILLS in assets/zombies.js");
      var tr = h("tr");
      [p.name, FILLS[p.id], val(p.hd), isNil(p.atk) ? "-" : "+" + p.atk, val(p.dmg), val(p.save), val(p.book_page)].forEach(function (c) { tr.appendChild(h("td", "", String(c))); });
      t.appendChild(tr);
    });
    ex.appendChild(t);
    sec("When it reaches you", ["A horde has no armor class and is one creature, so what it does to the people in its reach is three separate things. Ravenous: everyone in reach takes 1d8 automatically each round (no roll, no crit). Savage: one attack roll against every victim in reach; a natural 20 doubles the damage. Grasping: moving through it means an opposed grapple check vs 2d6+3."]);
    sec("What cannot hurt it", ["Single-target weapons: a bullet, a blade, a bat, a shot at one body. It is a crowd, so removing one zombie changes nothing. The attack command refuses a horde as a target on purpose (bk 223); resolve it as a scene."]);
    sec("What does work", [["Area effects: explosions, grenades, spreading fire. They hit the mass, not one body (how much of it falls is GM judgement).",
      "Light and fire as a deterrent: no damage, but the whole mass makes ONE morale check, and a failure means it backs off or turns away.",
      "Blocking: a horde fills streets and doorways, so a shut door or a barricade holds it for a while (the Roadblock special on the stat block is the same idea from its side).",
      "Running: get out of its way before it arrives. The far_horde clock below gives the party minutes of warning.",
      "Hiding in the dark: quiet, unlit, out of the street or inside a building, a passing horde usually does not notice you (see the contact rule below)."]]);
    sec("Light and morale", ["House rule for all zombies, hordes included: they avoid light and see only in the dark, so full bright light (room lights on with power, daylight) or open flame makes it fail the check automatically, with no roll, and it backs off. A flashlight or strong beam forces a check only when it is trained on the horde's front, not otherwise. The stat blocks keep Morale 12 for every horde; light does not change it. For a beam the check takes a penalty by how strong the light is: roll 2d6, and the horde fails (backs off or turns away) when the roll is higher than Morale minus the penalty. A horde pushed from behind still shoves through at the front even after backing off, so light buys time, not safety. By day a horde is packed into a dark building; it spills out together at dusk."]);
    var lm = hordes[0] && hordes[0].light_morale;
    if (!lm || !lm.tiers) throw new Error("horde profile " + (hordes[0] && hordes[0].id) + " has no light_morale data");
    if (lm.draft) ex.appendChild(h("p", "legend", "DRAFT: these penalties are a first guess for Louis to tune (gm/rules_config.json light_morale)."));
    var lt = h("table"), lh = h("tr");
    ["Light", "Penalty", "Morale for the check", "Fails on 2d6", "Fail chance"].forEach(function (c) { lh.appendChild(h("th", "", c)); }); lt.appendChild(lh);
    hordes.forEach(function (hp) {
      if (hp.morale !== hordes[0].morale) throw new Error("hordes list different Morale; the explainer table assumes one value");
    });
    lm.tiers.forEach(function (t) {
      var tr = h("tr");
      (t.auto_fail ? [t.label, "automatic", "no roll", "automatic", "100%"] : [t.label + (t.needs_face ? " (only on the face)" : ""), "-" + t.penalty, String(hordes[0].morale) + " - " + t.penalty + " = " + t.morale, t.fail_on === null ? "never" : t.fail_on + " or more", t.fail_pct + "%"]).forEach(function (c) { tr.appendChild(h("td", "", c)); });
      lt.appendChild(tr);
    });
    ex.appendChild(lt);
    sec("How our encounters use it", [
      "On the street-encounter page a horde shows up as the far_horde event, only at dusk, night or dawn and only in medium-density or denser places. It is a clock, not an attack: it is heard a block over and will cross the next street in a rolled number of minutes (10 to 60). When the clock runs out the street is full of it for about ten minutes, one exploration turn.",
      "Which size: a small horde at medium density, a medium horde at dense or packed density.",
      "Contact rule: loud noise (gunfire, engines, shouting) or a light or fire within about 100 m of its route and it turns toward the source. Quiet and unlit, in a building or off the street, it passes in about ten minutes without noticing.",
      "In a prepped site, a crowd of dormant zombies that wakes from an extreme noise becomes a small or medium horde once the GM has telegraphed it."]);
    return ex;
  }

  // ---- filter -----------------------------------------------------------------------------------------------------------------
  function applyFilter(q, profiles) {
    var needle = q.trim().toLowerCase(), shown = 0;
    profiles.forEach(function (p) {
      var hay = [p.id, p.name, p.kind, p.text, p.behaviour, p.book_page, specials(p.specials)].join(" ").toLowerCase();
      var hit = !needle || hay.indexOf(needle) >= 0;
      if (hit) shown++;
      document.querySelectorAll('[data-row="' + p.id + '"], article[data-profile="' + p.id + '"]').forEach(function (n) { n.classList.toggle("hidden-by-filter", !hit); });
    });
    ["ordinary", "special", "horde"].forEach(function (g) {
      var any = profiles.some(function (p) { return group(p) === g && !document.getElementById(p.id).classList.contains("hidden-by-filter"); });
      document.querySelectorAll('tr.zgroup[data-zgroup="' + g + '"]').forEach(function (n) { n.classList.toggle("hidden-by-filter", !any); });
      var s = document.getElementById("sec-" + g); if (s) s.classList.toggle("hidden-by-filter", !any);
    });
    var ex = document.getElementById("horde-explainer");
    if (ex) ex.classList.toggle("hidden-by-filter", !!needle && document.getElementById("sec-horde").classList.contains("hidden-by-filter"));
    document.getElementById("zcount").textContent = shown + " of " + profiles.length + " profiles shown" + (shown ? "" : " - nothing matches");
  }

  function build(d) {
    var profiles = d.profiles;
    var bar = h("div", "zbar");
    var inp = h("input"); inp.id = "zfilter"; inp.type = "search"; inp.placeholder = "Filter: name, kind, word (horde, armored, AC 15, light...)"; inp.setAttribute("aria-label", "Filter profiles");
    bar.appendChild(inp);
    var cnt = h("span", "zcount"); cnt.id = "zcount"; bar.appendChild(cnt);
    main.appendChild(bar);
    main.appendChild(compareTable(profiles));
    [["ordinary", "Ordinary zombies", "The everyday states of a zombie, by how recently it fed, plus the always-active runner."],
     ["special", "Special types", "Armored, callers and the drowned. AC for armored kinds comes from the book armor table."],
     ["horde", "Hordes", ""]].forEach(function (g) {
      var rows = profiles.filter(function (p) { return group(p) === g[0]; });
      if (!rows.length) return;
      var s = h("section", "zsec"); s.id = "sec-" + g[0];
      s.appendChild(h("h2", "", g[1]));
      if (g[2]) s.appendChild(h("p", "legend", g[2]));
      if (g[0] === "horde") s.appendChild(explainer(rows));
      var grid = h("div", "zcards"); rows.forEach(function (p) { grid.appendChild(card(p)); }); s.appendChild(grid);
      main.appendChild(s);
    });
    inp.addEventListener("input", function () { applyFilter(inp.value, profiles); });
    applyFilter("", profiles);
    // a link to a profile that is not in the export must be loud, not a page that silently shows the top
    var id = decodeURIComponent(location.hash.replace(/^#/, ""));
    if (id && id !== "compare" && !profiles.some(function (p) { return p.id === id; }) && !document.getElementById(id)) throw new Error("the link points at profile " + JSON.stringify(id) + ", which is not in data/bestiary.json");
    if (id && document.getElementById(id)) document.getElementById(id).scrollIntoView();
  }

  fetch("data/bestiary.json").then(function (r) { if (!r.ok) throw new Error("data/bestiary.json: HTTP " + r.status); return r.json(); }).then(function (d) { validate(d); build(d); })
    .catch(function (err) { fail(err && err.message ? err.message : String(err)); });
})();
