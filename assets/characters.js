// Renders the player export (data/characters.json, or ?data=<name>) as a roster and full sheets.
// The page reads ONLY the export (plus the day from data/interiors/index.json and zone names from data/interiors/<site>.json); any contract
// violation or fetch failure shows a visible error. Mirrors tools/campaign.py validate_export.
(function () {
  "use strict";
  var SCHEMA = "inside695.characters.player/1";
  var NAME_RE = /^[A-Za-z0-9_-]+$/;
  var ATTRS = ["str", "dex", "con", "int", "wis", "cha"];
  var SAVES = ["physical", "evasion", "mental", "luck"];
  var KEYS = ["id", "name", "player", "status", "age", "background", "occupation_text", "level", "xp", "attributes",
    "skills", "edges", "foci", "hp", "system_strain", "stress", "saves", "base_attack", "ac", "trauma_target",
    "weapons", "readied", "stowed", "money", "important_people", "notes_player", "major_injuries", "conditions", "location"];

  function fail(msg) {
    var el = document.getElementById("error");
    el.hidden = false;
    el.textContent = "FAILED to load characters: " + msg;
    document.getElementById("clock").textContent = "no data";
  }
  function need(cond, msg) { if (!cond) throw new Error("schema: " + msg); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }

  function validate(d) {
    need(d && typeof d === "object", "root is not an object");
    need(d.schema === SCHEMA, "expected schema " + SCHEMA);
    need(Array.isArray(d.characters), "characters must be an array");
    d.characters.forEach(function (c) {
      KEYS.forEach(function (k) { need(k in c, "character " + c.id + " missing " + k); });
      need(typeof c.id === "string" && typeof c.name === "string", "character without id/name");
      need(c.status === "pc" || c.status === "unclaimed", c.id + ": bad status");
      ATTRS.forEach(function (a) { need(c.attributes[a] && isInt(c.attributes[a].score) && isInt(c.attributes[a].mod), c.id + ": bad attribute " + a); });
      SAVES.forEach(function (s) { need(isInt(c.saves[s]), c.id + ": bad save " + s); });
      need(isInt(c.hp.max) && isInt(c.hp.current), c.id + ": bad hp");
      need(isInt(c.system_strain.current) && isInt(c.system_strain.max) && isInt(c.stress.current) && isInt(c.stress.max), c.id + ": bad strain/stress");
      need(Array.isArray(c.readied) && Array.isArray(c.stowed) && Array.isArray(c.weapons), c.id + ": bad gear");
    });
  }

  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function signed(n) { return n >= 0 ? "+" + n : String(n); }
  function used(items) { return items.reduce(function (s, i) { return s + i.enc * i.qty; }, 0); }

  function bar(cur, max) {
    var b = h("div", "bar" + (max && cur / max <= 0.34 ? " low" : ""));
    var i = h("i");
    i.style.width = (max ? Math.min(100, Math.max(0, cur / max * 100)) : 0) + "%";
    b.appendChild(i);
    return b;
  }

  function vital(label, cur, max, extra) {
    var v = h("div", "vital");
    var lab = h("div", "lab");
    lab.appendChild(h("span", "", label));
    var val = h("span", cur > max ? "over" : "", cur + " / " + max + (extra || ""));
    lab.appendChild(val);
    v.appendChild(lab);
    v.appendChild(bar(cur, max));
    return v;
  }

  function section(parent, title) { parent.appendChild(h("h3", "", title)); }

  function itemTable(items, limit) {
    var t = h("table");
    var head = h("tr");
    ["Item", "Qty", "Enc"].forEach(function (x, i) { head.appendChild(h("th", i ? "n" : "", x)); });
    t.appendChild(head);
    if (!items.length) {
      var r = h("tr"); var td = h("td", "", "nothing"); td.colSpan = 3; r.appendChild(td); t.appendChild(r);
    }
    items.forEach(function (i) {
      var r = h("tr");
      r.appendChild(h("td", "", i.item));
      r.appendChild(h("td", "n", String(i.qty)));
      r.appendChild(h("td", "n", String(i.enc * i.qty)));
      t.appendChild(r);
    });
    return t;
  }

  // ward = {day, places: {siteId: {title, zones}}} built from the interiors exports; a site the party has not entered
  // has no entry and shows its bare id.
  function locationText(loc, ward) {
    var parts = loc.split(":"), place = ward.places[parts[0]];
    var z = place && place.zones.filter(function (x) { return x.id === parts[1]; })[0];
    return (place ? place.title : parts[0]) + ", zone " + parts[1] + (z && z.name ? " (" + z.name + ")" : "");
  }

  // ---- dice (needs dice.js + dice_ui.js; without them the sheet is shown read-only) ----
  var rollsOn = !!(window.Dice && window.DiceUI);
  var DIFFS = [[6, "6 simple"], [8, "8 competent"], [10, "10 expert"], [12, "12 master"], [14, "14 extreme"]];

  function rollButton(text, fn) {
    var b = h("button", "roll-btn", text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  function select(opts, placeholder, label) {
    var sel = h("select");
    sel.setAttribute("aria-label", label);
    var p = h("option", "", placeholder); p.value = "";
    sel.appendChild(p);
    opts.forEach(function (o) { var op = h("option", "", o[1]); op.value = String(o[0]); sel.appendChild(op); });
    return sel;
  }

  // Skill checks (bk 39): attribute and difficulty are the player's choice each time, so they start blank
  // and a roll without them is refused (no assumed default). Skills not on the sheet are rolled untrained (-1).
  function skillTable(c) {
    var t = h("table", "rolltable");
    var head = h("tr");
    ["Skill", "Lvl", "Attribute", "Difficulty", ""].forEach(function (x, i) { head.appendChild(h("th", i === 1 ? "n" : "", x)); });
    t.appendChild(head);
    function row(nameCell, lvlText, level, picker) {
      var r = h("tr");
      var td0 = h("td"); if (typeof nameCell === "string") td0.textContent = nameCell; else td0.appendChild(nameCell);
      r.appendChild(td0);
      r.appendChild(h("td", "n", lvlText));
      var a = select(ATTRS.map(function (x) { return [x, x.toUpperCase() + " " + signed(c.attributes[x].mod)]; }), "attr...", "Attribute");
      var d = select(DIFFS, "diff...", "Difficulty");
      var ta = h("td"); ta.appendChild(a); r.appendChild(ta);
      var tdd = h("td"); tdd.appendChild(d); r.appendChild(tdd);
      var tb = h("td", "n");
      tb.appendChild(rollButton("Roll", function () {
        var skill = picker ? picker.value : nameCell;
        DiceUI.run(c.name, "Skill " + (skill || "?"), function () {
          if (!skill) throw new Error("choose a skill");
          if (!a.value) throw new Error("choose an attribute for " + skill);
          if (!d.value) throw new Error("choose a difficulty for " + skill);
          var lvl = c.skills[skill] === undefined ? null : c.skills[skill];
          return Dice.skillCheck({ skill: skill, skillLevel: lvl, attr: a.value, attrMod: c.attributes[a.value].mod,
            difficulty: parseInt(d.value, 10) }, Dice.cryptoRng);
        });
      }));
      r.appendChild(tb);
      t.appendChild(r);
    }
    Object.keys(c.skills).sort().forEach(function (k) { row(k, String(c.skills[k]), c.skills[k], null); });
    var untrained = Dice.STANDARD_SKILLS.filter(function (k) { return c.skills[k] === undefined; });
    var pick = select(untrained.map(function (k) { return [k, k]; }), "untrained skill...", "Untrained skill");
    row(pick, "-1", null, pick);
    return t;
  }

  // Attack (bk 44-45). Target AC is required unless "auto-hit (no AC)" is ticked (GM-declared no-AC target, bk 222: no d20 is rolled);
  // Round 11: no Trauma Die; a natural 20 doubles damage. Sheet fields that are absent are reported as "not on sheet"
  // by dice.js, never defaulted here. The player rolls with the sheet bonus only: situational modifiers (light, headshot, visor,
  // target type) are applied by the GM on the GM site and are deliberately absent from this page.
  function rollAttack(c, w, acIn, autoIn) {
    DiceUI.run(c.name, "Attack: " + w.name, function () {
      var auto = autoIn.checked;
      if (!auto && acIn.value === "") throw new Error("enter the target's AC first (or tick auto-hit for a target with no AC)");
      return Dice.attack({ attackBonus: w.attack_bonus, targetAC: auto ? null : parseInt(acIn.value, 10), autoHit: auto,
        damage: w.damage, shock: w.shock }, Dice.cryptoRng);
    });
  }

  // "Woman · Black · she/her" from the optional identity fields; empty when none are recorded.
  function identityLine(c) {
    var parts = [];
    if (typeof c.gender === "string" && c.gender) parts.push(c.gender.charAt(0).toUpperCase() + c.gender.slice(1));
    if (typeof c.race_ethnicity === "string" && c.race_ethnicity) parts.push(c.race_ethnicity);
    if (typeof c.pronouns === "string" && c.pronouns) parts.push(c.pronouns);
    return parts.join(" \u00b7 ");
  }

  var portraits = {};   // id -> {path, caption} from data/portraits.json

  // ---- live state (Firebase feed, site/assets/live.js; contract docs/tools/live_feed.md) ----
  var shown = null;        // the character whose sheet is on screen
  var liveSnap = {};       // id -> latest validated snapshot
  var liveOn = false;      // live feed wanted (claimed characters, default data set only)
  var connected = false, grace = true, problems = {}, staticAt = "";
  var cardEls = {};        // id -> roster card button

  // The live-updated fields of c: the snapshot when one has arrived, else the static export. The snapshot's own encumbrance
  // limits replace the STR-derived ones (the sheet is the live source of truth).
  function liveView(c) {
    var sn = liveSnap[c.id];
    if (!sn) return { hp: c.hp, strain: c.system_strain, stress: c.stress, conditions: c.conditions, readied: c.readied, stowed: c.stowed,
      money: c.money, rmax: Math.floor(c.attributes.str.score / 2), smax: c.attributes.str.score, live: false };
    return { hp: sn.hp, strain: sn.system_strain, stress: sn.stress, conditions: sn.conditions, readied: sn.readied, stowed: sn.stowed,
      money: sn.money, rmax: sn.readied_limit, smax: sn.stowed_limit, live: true };
  }

  // Repaint ONLY the live blocks (vitals, conditions, gear, money) of the shown character; static content is untouched.
  function paintLive() {
    var c = shown, vEl = document.getElementById("live-vitals"), gEl = document.getElementById("live-gear");
    if (!c || !vEl || !gEl) return;
    var v = liveView(c), stale = liveOn && (!connected || Object.keys(problems).length > 0);
    vEl.textContent = ""; gEl.textContent = "";
    vEl.className = gEl.className = stale ? "stale" : "";
    if (stale) { vEl.style.opacity = gEl.style.opacity = "0.45"; } else { vEl.style.opacity = gEl.style.opacity = ""; }
    vEl.appendChild(h("h3", "", "Condition"));
    var g = h("div", "grid vitals");
    g.appendChild(vital("Hit points", v.hp.current, v.hp.max));
    var perm = v.strain.permanent ? " (+" + v.strain.permanent + " permanent)" : "";
    g.appendChild(vital("System strain", v.strain.current + v.strain.permanent, v.strain.max, perm));
    g.appendChild(vital("Stress", v.stress.current, v.stress.max));
    vEl.appendChild(g);
    if (v.conditions.length) vEl.appendChild(h("p", "over", "Conditions: " + v.conditions.join(", ")));
    var ru = used(v.readied), su = used(v.stowed);
    gEl.appendChild(h("h3", "", "Readied - " + ru + " / " + v.rmax + " enc"));
    gEl.appendChild(itemTable(v.readied));
    gEl.appendChild(h("h3", "", "Stowed - " + su + " / " + v.smax + " enc"));
    gEl.appendChild(itemTable(v.stowed));
    if (ru > v.rmax || su > v.smax) gEl.appendChild(h("p", "over", "Over the encumbrance limit."));
    gEl.appendChild(h("p", "lead", "Money: " + v.money));
  }

  function paintCard(id) {
    var b = cardEls[id], sn = liveSnap[id];
    if (!b || !sn) return;
    b.removeChild(b.lastChild);
    b.appendChild(bar(sn.hp.current, sn.hp.max));
  }

  // The status line and the red banner. Never shows stale data as live: while disconnected, or after a snapshot failed
  // validation, the banner says so with the time of the data on screen, and the live blocks are dimmed.
  // The time shown is the SHOWN character's own published_at (a fresh snapshot of another PC must not make this one look current).
  // A shown character with no snapshot is on static data (staticAt). With no sheet open, the OLDEST snapshot is shown (conservative).
  function lastAt() {
    if (shown) return liveSnap[shown.id] ? liveSnap[shown.id].published_at : staticAt;
    var ts = Object.keys(liveSnap).map(function (k) { return liveSnap[k].published_at; }).sort();
    return ts.length ? ts[0] : staticAt;
  }
  function when(iso) { var d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleString(); }
  function banner() {
    var b = document.getElementById("live-banner"), keys = Object.keys(problems);
    if (!b) {
      b = h("div"); b.id = "live-banner"; b.setAttribute("role", "alert");
      b.style.cssText = "position:sticky;top:0;z-index:50;padding:8px 12px;font-weight:bold;text-align:center";
      document.body.insertBefore(b, document.body.firstChild);
    }
    if (connected && !keys.length) {
      b.style.background = "#e6f4e6"; b.style.color = "#064";
      b.textContent = "LIVE \u2014 updated " + when(lastAt());
    } else if (grace && !keys.length) {
      b.style.background = "#eee"; b.style.color = "#333";
      b.textContent = "Connecting to live updates\u2026";
    } else {
      b.style.background = "#c00"; b.style.color = "#fff";
      b.textContent = "LIVE DISCONNECTED \u2014 showing data as of " + when(lastAt()) +
        (keys.length ? " (" + keys.map(function (k) { return k + ": " + problems[k]; }).join("; ") + ")" : "");
    }
    paintLive();
  }

  // Start the feed for the claimed characters. Any failure to load or run it is a visible red banner, never silence.
  function startLive(d) {
    var ids = d.characters.filter(function (c) { return c.status === "pc"; }).map(function (c) { return c.id; });
    if (!ids.length) return;
    liveOn = true; staticAt = d.generated_at || "";
    banner();
    setTimeout(function () { grace = false; banner(); }, 4000);
    import("./live.js?v=70674c2b3a65").then(function (m) {
      m.start({
        ids: ids,
        onConnection: function (ok) { connected = ok; banner(); },
        onSnapshot: function (id, sn) {
          delete problems[id]; liveSnap[id] = sn; paintCard(id);
          if (shown && shown.id === id) paintLive();
          banner();
        },
        onProblem: function (id, msg) { delete liveSnap[id]; problems[id] = msg; banner(); }
      });
    }).catch(function (e) { grace = false; problems.feed = "live feed failed to load (" + e.message + ")"; banner(); });
  }

  function showSheet(c, ward, day) {
    var s = document.getElementById("sheet");
    s.textContent = "";
    s.appendChild(h("h2", "", c.name));
    var ident = identityLine(c);
    if (ident) s.appendChild(h("p", "lead identity", ident));
    if (portraits[c.id]) {
      var fig = h("figure", "portrait");
      fig.appendChild(Portrait.element(portraits[c.id], "", "", c.name));
      fig.appendChild(h("figcaption", "", portraits[c.id].caption));
      fig.addEventListener("click", function () { Portrait.lightbox(portraits[c.id], "", c.name); });
      s.appendChild(fig);
    }
    s.appendChild(h("p", "lead", "Level " + c.level + " " + c.background + " / " + c.occupation_text + ", age " + c.age +
      (c.player ? " (played by " + c.player + ")" : " (available to choose)") + " - XP " + c.xp));
    s.appendChild(h("p", "lead", "Day " + day + " - " + locationText(c.location, ward)));

    section(s, "Attributes");
    var g = h("div", "grid attrs");
    ATTRS.forEach(function (a) {
      var st = h("div", "stat");
      st.appendChild(h("b", "", String(c.attributes[a].score)));
      st.appendChild(h("span", "", a.toUpperCase() + " " + signed(c.attributes[a].mod)));
      g.appendChild(st);
    });
    s.appendChild(g);

    // Live-updated blocks (HP, strain, stress, conditions; gear and money): filled by paintLive from the static export,
    // then repainted whenever the Firebase feed (live.js) delivers a validated snapshot for this character.
    s.appendChild(h("div", "", "")).id = "live-vitals";
    if (c.major_injuries.length) s.appendChild(h("p", "over", "Major injuries: " + c.major_injuries.join(", ")));

    section(s, "Defence and saves");
    var d = h("div", "grid attrs");
    [["AC", c.ac], ["Base attack", signed(c.base_attack)]].concat(
      SAVES.map(function (k) { return [k[0].toUpperCase() + k.slice(1) + " save", c.saves[k] + "+", k]; })).forEach(function (p) {
      var st = h("div", "stat");
      st.appendChild(h("b", "", String(p[1])));
      st.appendChild(h("span", "", p[0]));
      if (p[2] && rollsOn) st.appendChild(rollButton("Roll", function () {
        DiceUI.run(c.name, p[0], function () { return Dice.save({ kind: p[2], target: c.saves[p[2]] }, Dice.cryptoRng); });
      }));
      d.appendChild(st);
    });
    s.appendChild(d);

    section(s, "Skills");
    if (rollsOn) { var sw = h("div", "tscroll"); sw.appendChild(skillTable(c)); s.appendChild(sw); }
    else {
      var sk = h("div");
      Object.keys(c.skills).sort().forEach(function (k) { sk.appendChild(h("span", "pill", k + " " + c.skills[k])); });
      s.appendChild(sk);
    }

    section(s, "Edges");
    var ed = h("div");
    c.edges.forEach(function (e) { ed.appendChild(h("span", "pill", e)); });
    s.appendChild(ed);

    section(s, "Foci");
    var fu = h("ul", "plain");
    c.foci.forEach(function (f) { fu.appendChild(h("li", "", f.name + " " + f.level + (f.text ? " - " + f.text : ""))); });
    s.appendChild(fu);

    section(s, "Weapons");
    var wt = h("table");
    var wh = h("tr");
    ["Weapon", "Attack", "Damage", "Shock"].forEach(function (x, i) { wh.appendChild(h("th", i ? "n" : "", x)); });
    wt.appendChild(wh);
    if (rollsOn) wh.appendChild(h("th", "n", "Roll"));
    var acIn, autoIn;
    c.weapons.forEach(function (w) {
      var r = h("tr");
      r.appendChild(h("td", "", w.name + (w.range ? " (" + w.range + ")" : "") + (w.ammo ? " ammo " + w.ammo : "")));
      [signed(w.attack_bonus), w.damage, w.shock].forEach(function (x) { r.appendChild(h("td", "n", x)); });
      if (rollsOn) {
        var td = h("td", "n");
        td.appendChild(rollButton("Attack", function () { rollAttack(c, w, acIn, autoIn); }));
        r.appendChild(td);
      }
      wt.appendChild(r);
    });
    if (rollsOn && c.weapons.length) {
      var opts = h("div", "dice-opts");
      opts.appendChild(h("label", "", "Target AC "));
      acIn = h("input"); acIn.type = "number"; acIn.inputMode = "numeric"; acIn.setAttribute("aria-label", "Target AC");
      opts.lastChild.appendChild(acIn);
      opts.appendChild(h("label", "", " Auto-hit (no AC) "));
      autoIn = h("input"); autoIn.type = "checkbox"; autoIn.setAttribute("aria-label", "Auto-hit: target has no AC");
      opts.lastChild.appendChild(autoIn);
      opts.appendChild(h("span", "hint", "(tick when the GM says the target has no AC: no attack roll)"));
      s.appendChild(opts);
    }
    s.appendChild(wt);
    if (rollsOn) { section(s, "Roll any dice"); s.appendChild(DiceUI.freeRollBox(c.name)); }

    s.appendChild(h("div", "", "")).id = "live-gear";
    shown = c;
    paintLive();
    if (liveOn) banner();   // the banner time follows the character on screen

    if (c.important_people.length) {
      section(s, "Important people");
      s.appendChild(h("p", "", c.important_people.join("; ")));
    }
    if (c.notes_player) { section(s, "Notes"); s.appendChild(h("div", "notes", c.notes_player)); }
  }

  function render(d, ward) {
    var day = ward.day;
    document.getElementById("clock").textContent = "Day " + day + " - " + d.characters.length + " character" + (d.characters.length === 1 ? "" : "s");
    var roster = document.getElementById("roster");
    roster.textContent = "";
    if (!d.characters.length) { roster.appendChild(h("p", "hint", "No characters have been claimed yet.")); return; }
    // Claimed characters (status "pc") first, then the available ones; export order is kept within each group.
    d.characters = d.characters.map(function (c, i) { return [c, i]; }).sort(function (a, b) {
      return ((a[0].status === "pc" ? 0 : 1) - (b[0].status === "pc" ? 0 : 1)) || (a[1] - b[1]);
    }).map(function (p) { return p[0]; });
    var cards = [];
    d.characters.forEach(function (c) {
      var b = h("button", "card");
      b.type = "button";
      if (portraits[c.id]) b.appendChild(Portrait.element(portraits[c.id], "", "thumb", c.name));
      b.appendChild(h("span", "nm", c.name));
      b.appendChild(h("span", "sub", c.occupation_text));
      b.appendChild(h("span", "tag " + c.status, c.status === "pc" ? c.player : "available"));
      b.appendChild(bar(c.hp.current, c.hp.max));
      cardEls[c.id] = b;
      b.addEventListener("click", function () {
        cards.forEach(function (x) { x.classList.remove("selected"); });
        b.classList.add("selected");
        showSheet(c, ward, day);
      });
      cards.push(b);
      roster.appendChild(b);
    });
    // Open ?id=<character id> if given, else the first card, so a sheet is visible on load.
    var want = new URLSearchParams(location.search).get("id");
    var idx = want ? d.characters.map(function (c) { return c.id; }).indexOf(want) : 0;
    if (idx < 0) throw new Error("no character with id " + want + " in export");
    cards[idx].click();
    if (!new URLSearchParams(location.search).get("data")) startLive(d);   // ?data=<fixture> pages never use the live feed
  }

  function getJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching " + url);
      return r.json();
    });
  }

  if (rollsOn) DiceUI.mountTray();
  var name = new URLSearchParams(location.search).get("data") || "characters";
  if (!NAME_RE.test(name)) { fail("invalid ?data= name"); return; }
  Promise.all([getJSON("data/" + name + ".json"), getJSON("data/interiors/index.json"), Portrait.load("data/portraits.json")])
    .then(function (r) {
      portraits = r[2];
      validate(r[0]);
      var idx = r[1];
      need(idx.schema === "inside695.site.interiors/1" && isInt(idx.day) && Array.isArray(idx.places), "interiors/index.json: missing schema, day or places");
      return Promise.all(idx.places.map(function (p) { return getJSON("data/interiors/" + p.site_id + ".json"); })).then(function (files) {
        var ward = { day: idx.day, places: {} };
        files.forEach(function (f) {
          need(f.schema === "inside695.site.player/2" && Array.isArray(f.zones), "interiors/<site>.json: wrong schema or no zones");
          ward.places[f.site_id] = { title: f.title, zones: f.zones };
        });
        render(r[0], ward);
      });
    })
    .catch(function (e) { fail(e.message); });
})();
