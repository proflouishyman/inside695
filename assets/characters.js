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
  // Trauma Target defaults to the field's visible 6 (bk 45). Weapons that are non-lethal by default (unarmed, clubs,
  // bk 79) roll no Trauma Die unless "lethal" is ticked. Sheet fields that are absent are reported as "not on sheet"
  // by dice.js, never defaulted here. Light (house rule darkness_and_light): Bright/Dim/Dark; Dark -4 and no headshot unless "target lit"; Dim -2 for ranged beyond 30 ft. Headshot (house rule headshots_kill_zombies): -4 to hit, needs the target type.
  function rollAttack(c, w, acIn, ttIn, autoIn, lethalIn, hsIn, kindIn, visorIn, lightIn, litIn, farIn) {
    DiceUI.run(c.name, "Attack: " + w.name, function () {
      var auto = autoIn.checked;
      if (!auto && acIn.value === "") throw new Error("enter the target's AC first (or tick auto-hit for a target with no AC)");
      var tt = ttIn.value === "" ? null : parseInt(ttIn.value, 10);
      return Dice.attack({ attackBonus: w.attack_bonus, targetAC: auto ? null : parseInt(acIn.value, 10), autoHit: auto,
        weaponName: w.name, lethal: lethalIn.checked, damage: w.damage,
        headshot: hsIn.checked, targetKind: hsIn.checked ? kindIn.value || null : null, visor: hsIn.checked && visorIn.checked,
        light: lightIn.value, targetLit: lightIn.value === "dark" && litIn.checked, far: lightIn.value === "dim" && farIn.checked,
        shock: w.shock, traumaDie: w.trauma_die, traumaMult: w.trauma_mult, traumaTarget: tt }, Dice.cryptoRng);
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

    section(s, "Condition");
    var v = h("div", "grid vitals");
    v.appendChild(vital("Hit points", c.hp.current, c.hp.max));
    var perm = c.system_strain.permanent ? " (+" + c.system_strain.permanent + " permanent)" : "";
    v.appendChild(vital("System strain", c.system_strain.current + c.system_strain.permanent, c.system_strain.max, perm));
    v.appendChild(vital("Stress", c.stress.current, c.stress.max));
    s.appendChild(v);
    if (c.conditions.length) s.appendChild(h("p", "over", "Conditions: " + c.conditions.join(", ")));
    if (c.major_injuries.length) s.appendChild(h("p", "over", "Major injuries: " + c.major_injuries.join(", ")));

    section(s, "Defence and saves");
    var d = h("div", "grid attrs");
    [["AC", c.ac], ["Base attack", signed(c.base_attack)], ["Trauma target", c.trauma_target]].concat(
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
    ["Weapon", "Attack", "Damage", "Shock", "Trauma"].forEach(function (x, i) { wh.appendChild(h("th", i ? "n" : "", x)); });
    wt.appendChild(wh);
    if (rollsOn) wh.appendChild(h("th", "n", "Roll"));
    var acIn, ttIn, autoIn, lethalIn, hsIn, kindIn, visorIn, lightIn, litIn, farIn;
    c.weapons.forEach(function (w) {
      var r = h("tr");
      r.appendChild(h("td", "", w.name + (w.range ? " (" + w.range + ")" : "") + (w.ammo ? " ammo " + w.ammo : "")));
      [signed(w.attack_bonus), w.damage, w.shock, w.trauma_die + " x" + w.trauma_mult].forEach(function (x) { r.appendChild(h("td", "n", x)); });
      if (rollsOn) {
        var td = h("td", "n");
        td.appendChild(rollButton("Attack", function () { rollAttack(c, w, acIn, ttIn, autoIn, lethalIn, hsIn, kindIn, visorIn, lightIn, litIn, farIn); }));
        r.appendChild(td);
      }
      wt.appendChild(r);
    });
    if (rollsOn && c.weapons.length) {
      var opts = h("div", "dice-opts");
      opts.appendChild(h("label", "", "Target AC "));
      acIn = h("input"); acIn.type = "number"; acIn.inputMode = "numeric"; acIn.setAttribute("aria-label", "Target AC");
      opts.lastChild.appendChild(acIn);
      opts.appendChild(h("label", "", "Target's Trauma Target "));
      ttIn = h("input"); ttIn.type = "number"; ttIn.inputMode = "numeric"; ttIn.value = "6"; ttIn.setAttribute("aria-label", "Target Trauma Target");
      opts.lastChild.appendChild(ttIn);
      opts.appendChild(h("span", "hint", "(6 for an ordinary creature, bk 45)"));
      opts.appendChild(h("label", "", " Auto-hit (no AC) "));
      autoIn = h("input"); autoIn.type = "checkbox"; autoIn.setAttribute("aria-label", "Auto-hit: target has no AC");
      opts.lastChild.appendChild(autoIn);
      opts.appendChild(h("span", "hint", "(tick when the GM says the target has no AC: no attack roll)"));
      opts.appendChild(h("label", "", " Lethal "));
      lethalIn = h("input"); lethalIn.type = "checkbox"; lethalIn.setAttribute("aria-label", "Lethal attack: roll the Trauma Die");
      opts.lastChild.appendChild(lethalIn);
      opts.appendChild(h("span", "hint", "(unarmed and clubs are non-lethal and roll no Trauma Die unless ticked, bk 45, 79)"));
      opts.appendChild(h("label", "", " Light "));
      lightIn = h("select"); lightIn.id = "light-select"; lightIn.setAttribute("aria-label", "Light level at the target");
      [["bright", "Bright"], ["dim", "Dim"], ["dark", "Dark"]].forEach(function (o) { var op = h("option", "", o[1]); op.value = o[0]; lightIn.appendChild(op); });
      opts.lastChild.appendChild(lightIn);
      opts.appendChild(h("label", "", " Target lit "));
      litIn = h("input"); litIn.type = "checkbox"; litIn.id = "target-lit"; litIn.disabled = true; litIn.setAttribute("aria-label", "Target is lit (needed for a headshot in the Dark)");
      opts.lastChild.appendChild(litIn);
      opts.appendChild(h("label", "", " Ranged beyond 30 ft "));
      farIn = h("input"); farIn.type = "checkbox"; farIn.id = "ranged-far"; farIn.disabled = true; farIn.setAttribute("aria-label", "Ranged attack beyond 30 feet (Dim light, minus 2)");
      opts.lastChild.appendChild(farIn);
      lightIn.addEventListener("change", function () {
        litIn.disabled = lightIn.value !== "dark"; if (litIn.disabled) litIn.checked = false;
        farIn.disabled = lightIn.value !== "dim"; if (farIn.disabled) farIn.checked = false;
      });
      opts.appendChild(h("span", "hint", "(Dark: -4 to hit, no headshot unless the target is lit. Dim: -2 for ranged beyond 30 ft. Light is judged at the target.)"));
      opts.appendChild(h("label", "hs", " Headshot (\u22124) "));
      hsIn = h("input"); hsIn.type = "checkbox"; hsIn.id = "headshot-toggle"; hsIn.setAttribute("aria-label", "Headshot: called shot to the head, minus 4 to hit");
      opts.lastChild.appendChild(hsIn);
      opts.appendChild(h("label", "", " Target is "));
      kindIn = select([["zombie", "Zombie"], ["armored", "Armored zombie (helmet)"]], "pick target type...", "Headshot target type");
      opts.lastChild.appendChild(kindIn);
      opts.appendChild(h("label", "", " Through the visor "));
      visorIn = h("input"); visorIn.type = "checkbox"; visorIn.setAttribute("aria-label", "Shot goes through the visor");
      opts.lastChild.appendChild(visorIn);
      opts.appendChild(h("span", "hint", "(house rule: a hit kills a zombie; a helmet needs a natural 20 or a visor shot. Declare before rolling.)"));
      s.appendChild(opts);
    }
    s.appendChild(wt);
    if (rollsOn) { section(s, "Roll any dice"); s.appendChild(DiceUI.freeRollBox(c.name)); }

    var str = c.attributes.str.score, rmax = Math.floor(str / 2);
    var ru = used(c.readied), su = used(c.stowed);
    section(s, "Readied - " + ru + " / " + rmax + " enc (STR ÷ 2)");
    s.appendChild(itemTable(c.readied));
    section(s, "Stowed - " + su + " / " + str + " enc (STR)");
    s.appendChild(itemTable(c.stowed));
    if (ru > rmax || su > str) s.appendChild(h("p", "over", "Over the encumbrance limit."));
    s.appendChild(h("p", "lead", "Money: " + c.money));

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
    var cards = [];
    d.characters.forEach(function (c) {
      var b = h("button", "card");
      b.type = "button";
      if (portraits[c.id]) b.appendChild(Portrait.element(portraits[c.id], "", "thumb", c.name));
      b.appendChild(h("span", "nm", c.name));
      b.appendChild(h("span", "sub", c.occupation_text));
      b.appendChild(h("span", "tag " + c.status, c.status === "pc" ? c.player : "available"));
      b.appendChild(bar(c.hp.current, c.hp.max));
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
