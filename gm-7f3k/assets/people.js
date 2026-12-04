/* GM people repertoire page: reads data/people.json (inside695.gm.people/1). Every contract violation shows a visible error. */
(function () {
  "use strict";
  var SCHEMA = "inside695.gm.people/1";
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function need(c, m) { if (!c) throw new Error(m); }
  function signed(n) { return (n >= 0 ? "+" : "") + n; }
  function panel(title, main) { var p = h("section", "panel"); p.appendChild(h("h2", "", title)); main.appendChild(p); return p; }

  fetch("data/people.json", { cache: "no-store" }).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/people.json");
    return r.json();
  }).then(function (d) {
    need(d && d.schema === SCHEMA, "people.json: expected schema " + SCHEMA);
    need(Array.isArray(d.people_types) && d.people_types.length, "people.json: people_types missing");
    need(Array.isArray(d.item_categories) && Array.isArray(d.prop_types) && Array.isArray(d.surnames), "people.json: item_categories/prop_types/surnames missing");
    var main = document.getElementById("main");
    var p = panel("People (purple markers)", main);
    var grid = h("div", "bestiary");
    d.people_types.forEach(function (t) {
      need(typeof t.id === "string" && Array.isArray(t.names) && typeof t.hd === "number", "people.json: bad type " + t.id);
      var card = h("article", "beast");
      card.appendChild(h("h3", "", t.name + " [" + t.short + "] (" + t.stance + ")"));
      card.appendChild(h("p", "lead", ["HD " + t.hd, "HP " + t.hp, "AC " + t.ac, "atk " + signed(t.atk) + " " + t.dmg, "trauma " + t.trauma,
        t.shock ? "shock " + t.shock : null, "move " + t.move_m + " m", "morale " + t.morale, "skill " + signed(t.skill), "save " + t.save + "+"].filter(Boolean).join(" · ")));
      card.appendChild(h("p", "", t.look));
      card.appendChild(h("p", "", "Gear: " + t.gear));
      card.appendChild(h("p", "", "Wants: " + t.want));
      card.appendChild(h("p", "hint", "Behaviour: " + t.behaviour));
      card.appendChild(h("p", "hint", "Names: " + t.names.join(", ") + " (+ a surname). Numbers from: " + t.base_line + ". id: " + t.id));
      grid.appendChild(card);
    });
    p.appendChild(grid);
    p.appendChild(h("p", "hint", "Surnames to roll: " + d.surnames.join(", ") + ". Rule: save = 15 minus half the HD; hit points average 4.5 per HD."));
    var c = panel("Item categories (yellow markers)", main);
    d.item_categories.forEach(function (k) { c.appendChild(h("p", "", k.name + " (" + k.id + "): " + k.examples)); });
    var pr = panel("Props", main);
    var t = h("table", "");
    var head = h("tr", ""); ["Prop", "Size", "Cover", "Holds items", "Blocks move", "Blocks sight", "Search (min)", "Note"].forEach(function (x) { head.appendChild(h("th", "", x)); });
    t.appendChild(head);
    d.prop_types.forEach(function (x) {
      var r = h("tr", ""); [x.name + " (" + x.id + ")", x.w + "x" + x.h, x.cover, x.container ? "yes" : "no", x.blocks_move ? "yes" : "no", x.blocks_sight ? "yes" : "no",
        x.search_minutes === null ? "-" : String(x.search_minutes), x.note].forEach(function (v) { r.appendChild(h("td", "", v)); });
      t.appendChild(r);
    });
    pr.appendChild(t);
    pr.appendChild(h("p", "hint", "Sizes are in 5 ft squares. Cover: half = hides the lower body, full = hides a person; the GM sets the attack penalty. Search minutes are our own table value, not a book rule."));
  }).catch(function (e) {
    var el = document.getElementById("error"); el.hidden = false; el.textContent = "FAILED: " + e.message;
  });
})();
