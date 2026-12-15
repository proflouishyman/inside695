// GM session 1 table card (session1.html). Reads data/session1.json (schema inside695.gm.session1/1, built by tools/session1_card.py).
// All text goes through textContent. Any missing key or a wrong schema is a visible FAILED banner (never a half-rendered card).
(function () {
  "use strict";
  var main = document.getElementById("main");
  var KEYS = ["schema", "generated_at", "session", "beats", "hooks", "zones", "phones", "combat", "outside", "commands"];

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
  function card(title, cls) { var s = h("section", "card" + (cls ? " " + cls : "")); s.appendChild(h("h2", "", title)); main.appendChild(s); return s; }
  var shown = {};
  function cmd(c) { shown[c] = true; var x = h("code", "cmd", c); return x; }
  function cmdList(parent, rows) {
    rows.forEach(function (r) { parent.appendChild(h("div", "cl", r.label)); parent.appendChild(cmd(r.cmd)); });
  }
  function need(cond, msg) { if (!cond) throw new Error(msg); }
  function table(cols, rows, rowClass) {
    var t = h("table", "s1"), hd = h("tr");
    cols.forEach(function (c) { hd.appendChild(h("th", "", c)); });
    t.appendChild(hd);
    rows.forEach(function (r) {
      var tr = h("tr", rowClass ? rowClass(r) : "");
      r.cells.forEach(function (c) {
        var td = h("td", c.cls || "", (typeof c === "object" && !c.href) ? c.text : (typeof c === "object" ? null : c));
        // A cell with href renders as a link opening in a new tab (zone id/name -> that room on the interior page).
        if (typeof c === "object" && c.href) { var a = h("a", "", c.text); a.href = c.href; a.target = "_blank"; a.rel = "noopener"; td.appendChild(a); }
        tr.appendChild(td);
      });
      t.appendChild(tr);
    });
    return t;
  }
  function sign(n) { return n === 0 ? "0" : (n > 0 ? "-" + n : "+" + (-n)); }   // penalty n (positive number) shown as a modifier

  function validate(d) {
    need(d && d.schema === "inside695.gm.session1/1", "data/session1.json: unexpected schema " + (d && d.schema));
    KEYS.forEach(function (k) { need(k in d, "data/session1.json has no key " + k); });
    need(Array.isArray(d.zones) && d.zones.length, "data/session1.json has no zones");
    need(Array.isArray(d.session.pcs) && d.session.pcs.length, "data/session1.json has no PCs");
    d.zones.forEach(function (z) { ["id", "name", "light", "attack_light", "zombies", "locks"].forEach(function (k) { need(k in z, "zone " + z.id + " has no " + k); }); });
  }

  function render(d) {
    var s = d.session, c = d.combat;
    document.getElementById("meta").textContent = s.weekday + " " + s.date + " (Day " + s.day + "), PCs wake " + s.wake_time + " at " + s.site_name +
      ". Sunrise " + s.sunrise + ", sunset " + s.sunset + ", " + Math.round(s.hi_f) + "/" + Math.round(s.lo_f) + " F, " + s.sky + ". Power " + s.power.toUpperCase() + ". Data built " + d.generated_at + ".";

    // ---- the table at a glance
    var a = card("Opening beat sheet", "");
    a.appendChild(h("p", "big", "Wake " + s.wake_time + ", zone A, lit, " + s.pcs.length + " PCs. Nothing is awake in A-E."));
    a.appendChild(cmd(d.commands.opening[0].cmd));
    a.appendChild(h("p", "note", "Read-aloud pointer above (prints the boxed text). Beats from the run sheet (full text: Locations, poi_001, section 6):"));
    var ol = h("ol"); d.beats.forEach(function (b) { ol.appendChild(h("li", "", b.label)); }); a.appendChild(ol);
    a.appendChild(h("h3", "", "Hooks"));
    var ul = h("ul");
    [["Volunteers (A)", d.hooks.volunteers_A], ["Lanyard and key (E)", d.hooks.lanyard_key_E], ["Moaning door (G)", d.hooks.moaning_door_G], ["Incubation clues", d.hooks.incubation_clues]].forEach(function (p) {
      var li = h("li"); li.appendChild(h("b", "", p[0] + ": ")); li.appendChild(document.createTextNode(p[1])); ul.appendChild(li);
    });
    a.appendChild(ul);

    var pc = card("The party", "");
    var pp = h("div", "pcs");
    s.pcs.forEach(function (p) { pp.appendChild(h("span", "", p.name + " (" + p.player + ") HP " + p.hp + " AC " + p.ac + " Stress " + p.stress_max)); });
    pc.appendChild(pp);
    pc.appendChild(h("p", "note", "Everyone starts in a hospital gown, Unarmed. People grab what is to hand at once: arm them with --arm at start or `arm`. Alex's bag has the one phone charger."));
    cmdList(pc, d.commands.opening.slice(1, 3));

    var ph = card("Phones moment", "");
    ph.appendChild(h("p", "", "A phone comes on in play once it is charged. The phones, six clips and the Day 14 Post stay off the player site until then, then go all at once."));
    ph.appendChild(h("h3", "", "Charge points in the hospital"));
    var pu = h("ul"); d.phones.chargers.forEach(function (x) { pu.appendChild(h("li", "", "Zone " + x.zone + ": " + x.qty + " x " + x.item)); }); ph.appendChild(pu);
    ph.appendChild(h("p", "note", "Wall outlets in A-E work (power is on). " + s.pcs.length + " phones, so the GM rules who shares which charger. Phones on the lock screen: " +
      s.pcs.map(function (p) { return p.name.replace(/^Dr\.\s*/, "").split(" ")[0] + " " + p.phone_messages; }).join(", ") + " messages."));
    ph.appendChild(h("h3", "", "When the first charged phone comes on"));
    var ps = h("ol");
    ["Dry run first: it prints every problem and changes nothing.", "Then the real release with the in-game clock time (it publishes and deploys, about 13 minutes; run it in the background).", "If it will not pass, release one phone at a time (the Post stays off)."].forEach(function (t) { ps.appendChild(h("li", "", t)); });
    ph.appendChild(ps);
    cmdList(ph, d.commands.phones);

    // ---- zones
    var z = card("Zones at " + s.wake_time + ": light and zombies", "two");
    var rows = d.zones.map(function (r) {
      var zs = r.zombies.map(function (g) { return g.count + " " + g.kind.split(" (")[0].toLowerCase() + (g.state === "active" ? " (awake)" : ""); }).join(", ");
      var room = "interior.html?site=" + encodeURIComponent(s.site_id) + "#" + encodeURIComponent(r.id);   // opens the room card on the interior page
      return { id: r.id, cells: [{ text: r.id, href: room }, { text: r.name, href: room }, { text: r.light + (r.lights_switch ? " (" + r.lights_switch + ")" : ""), cls: r.light === "lit" ? "lit" : "dark" }, "--light " + r.attack_light, zs || "-", r.locks.join("; ") || "-"] };
    });
    z.appendChild(table(["Zone", "Name", "Light (switch)", "Combat", "Zombies", "Locked"], rows, function (r) { return "AB CDE".indexOf(r.id) >= 0 && r.id.length === 1 ? "ward" : ""; }));
    z.appendChild(h("p", "note", "Dark rooms with a wall switch light up bright when switched on (a dark-bound zombie in the room fails morale automatically); V stays dark. Dusk, " + s.sunset + ": dormant groups thump and shuffle, sound only."));

    var out = card("What is outside", "");
    var ou = h("ul"); d.outside.exits.forEach(function (e) { var li = h("li"); li.appendChild(h("b", "", e.way + ": ")); li.appendChild(document.createTextNode(e.note)); ou.appendChild(li); }); out.appendChild(ou);
    out.appendChild(h("p", "", d.outside.weather.summary + ", " + Math.round(d.outside.weather.hi_f) + "/" + Math.round(d.outside.weather.lo_f) + " F, wind " + d.outside.weather.wind_mph + " mph, dry, civil dusk " + d.outside.weather.civil_dusk + ", moonrise " + d.outside.weather.moonrise + "."));
    out.appendChild(h("h3", "", "Nearest sites (no prep beyond a draft: improvise)"));
    var nu = h("ul"); d.outside.nearest.forEach(function (n) { nu.appendChild(h("li", "", n.name + " (" + n.id + "), " + n.metres + " m, prep " + n.prep)); }); out.appendChild(nu);
    cmdList(out, d.commands.outside);
    out.appendChild(h("p", "note", "Street map: GM Map page; encounter roller: Encounters page."));

    // ---- combat
    var cb = card("Combat quick reference", "wide");
    var grid = h("div"); grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:4px 18px";
    function col() { var x = h("div"); grid.appendChild(x); return x; }

    var c1 = col();
    c1.appendChild(h("h3", "", "Attack and light"));
    c1.appendChild(h("p", "", c.initiative + ". " + c.attack + "."));
    c1.appendChild(table(["Light", "Attack", "Headshot"], c.light_modifiers.map(function (m) {
      var pen = m.penalty_ranged_far !== undefined ? sign(m.penalty) + " (ranged beyond 30 ft: " + sign(m.penalty_ranged_far) + ")" : sign(m.penalty);
      return { cells: [m.tier.replace("_", " "), pen, m.headshot] };
    })));
    c1.appendChild(h("p", "note", "Called shot to the head: declare first, " + sign(c.called_shot.penalty) + ", a hit kills a zombie (a helmeted armored one needs a natural 20). No AC, auto-hit: the penalty changes nothing. Light is judged per target; a target in the shooter's own beam counts as lit."));
    cmdList(c1, d.commands.calvin.slice(2, 6));

    var c2 = col();
    c2.appendChild(h("h3", "", "Morale vs light and fire"));
    c2.appendChild(table(["Cause", "Penalty", "Effect"], c.morale.tiers.map(function (m) {
      return { cells: [m.label, "-" + m.penalty, m.auto_fail ? "automatic fail, no roll" : (m.needs_face ? "roll; only on the face" : "roll")] };
    })));
    c2.appendChild(h("p", "note", c.morale.roll + ". A failed check: it backs off and any victim is released."));
    c2.appendChild(h("h3", "", "Noise (zombies.py disturb)"));
    c2.appendChild(table(["Level", "Group wakes on d6"], c.noise.map(function (n) { return { cells: [n.level, n.wakes_on_d6_at_most ? "1 to " + n.wakes_on_d6_at_most : "no check"] }; })));
    cmdList(c2, d.commands.combat.slice(1, 4).concat(d.commands.noise.slice(0, 2)));

    var c3 = col();
    c3.appendChild(h("h3", "", "Wounds, first aid, Stress"));
    var fa = c.first_aid, st = c.stabilize;
    var wl = h("ul");
    ["Zero HP: Mortally Wounded, dies at the end of round " + st.rounds_to_death + " after being downed. A " + c.major_injury.save + " save on every Mortal Wound; on a failure roll " + c.major_injury.die + " (below).",
     "First aid: " + fa.dice + " + Heal (" + sign(fa.no_heal_penalty) + " with no Heal skill), +" + fa.strain + " System Strain.",
     "Stabilize: Heal check at " + st.base + " + rounds since downed, +" + st.no_medkit + " without a medkit; stable means Frail, " + st.frail_hp + " HP after ten minutes.",
     "Stress: max = " + c.stress.max_is + ". " + c.stress.breakdown + ".",
     "Traumatic Hits: " + c.traumatic_hits + "."].forEach(function (t) { wl.appendChild(h("li", "", t)); });
    c3.appendChild(wl);
    c3.appendChild(h("p", "note", c.minimum_hp));
    cmdList(c3, d.commands.wounds);

    var c4 = col();
    c4.appendChild(h("h3", "", "Major Injuries (" + c.major_injury.die + ")"));
    c4.appendChild(table(["Roll", "Injury"], c.major_injury.table.map(function (r) { return { cells: [r.min === r.max ? String(r.min) : r.min + "-" + r.max, r.name + (r.fatal ? " (dead)" : "")] }; })));
    cb.appendChild(grid);

    // ---- Calvin
    var cv = card("The first fight: Calvin (supply closet V)", "wide");
    cv.appendChild(h("p", "", "He always plays the scare: lurches to the light line and stops. Dice only decide whether someone in reach is grabbed. Walker for his first round (grab first, no AC, 1d8), then a full Sprinter (AC 15). Never advance him out of the dark; a PC who steps back into lit G is out of reach."));
    var g2 = h("div"); g2.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:0 18px";
    d.commands.calvin.forEach(function (r) { var w = h("div"); w.appendChild(h("div", "cl", r.label)); w.appendChild(cmd(r.cmd)); g2.appendChild(w); });
    cv.appendChild(g2);

    var more = [];
    Object.keys(d.commands).forEach(function (g) { d.commands[g].forEach(function (r) { if (!shown[r.cmd]) more.push(r); }); });
    if (more.length) {
      var mc = card("More commands", "wide"), g3 = h("div"); g3.style.cssText = g2.style.cssText;
      more.forEach(function (r) { var w = h("div"); w.appendChild(h("div", "cl", r.label)); w.appendChild(cmd(r.cmd)); g3.appendChild(w); });
      mc.appendChild(g3);
    }
  }

  fetch("data/session1.json", { cache: "no-store" }).then(function (r) {
    if (!r.ok) throw new Error("data/session1.json: HTTP " + r.status + " (run tools/publish.py or tools/session1_card.py write)");
    return r.json();
  }).then(function (d) { validate(d); render(d); }).catch(function (e) { fail(e.message || String(e)); });
})();
