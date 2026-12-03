// GM-only attack roller with the situational modifiers (house rules headshots_kill_zombies and darkness_and_light).
// Louis 2026-12-02: players roll with their own sheet bonus only; the GM applies modifiers. This file lives under gm-7f3k/ so the
// player site never carries these controls. Needs dice.js + dice_ui.js (../assets/); rolls go to the GM page's roll tray.
// Parity: every rule is enforced by Dice.attack (mirrors tools/campaign.py cmd_attack); this file only collects the inputs.
(function () {
  "use strict";
  var h = DiceUI.h;

  function check(label, id, aria) {
    var l = h("label", "", label), i = h("input");
    i.type = "checkbox"; if (id) i.id = id; i.setAttribute("aria-label", aria);
    l.appendChild(i);
    return { label: l, input: i };
  }
  function num(label, aria, value) {
    var l = h("label", "", label), i = h("input");
    i.type = "number"; i.inputMode = "numeric"; i.setAttribute("aria-label", aria); if (value !== undefined) i.value = value;
    l.appendChild(i);
    return { label: l, input: i };
  }
  function sel(label, id, aria, opts, placeholder) {
    var l = h("label", "", label), s = h("select");
    if (id) s.id = id;
    s.setAttribute("aria-label", aria);
    if (placeholder) { var p = h("option", "", placeholder); p.value = ""; s.appendChild(p); }
    opts.forEach(function (o) { var op = h("option", "", o[1]); op.value = o[0]; s.appendChild(op); });
    l.appendChild(s);
    return { label: l, input: s };
  }

  // Append a "Roll attacks (GM modifiers)" section for character c (needs c.weapons) to parent.
  function mount(parent, c) {
    var box = h("div", "gm-attack");
    var opts = h("div", "dice-opts");
    var ac = num("Target AC ", "Target AC"), tt = num("Target's Trauma Target ", "Target Trauma Target", "6");
    var auto = check(" Auto-hit (no AC) ", "", "Auto-hit: target has no AC"), lethal = check(" Lethal ", "", "Lethal attack: roll the Trauma Die");
    var light = sel(" Light ", "light-select", "Light level at the target", [["bright", "Bright"], ["dim", "Dim"], ["very_dim", "Very dim (-4)"], ["dark", "Complete darkness (-8)"]]);
    var lit = check(" Target lit ", "target-lit", "Target is lit (needed for a headshot in complete darkness)");
    var far = check(" Ranged beyond 30 ft ", "ranged-far", "Ranged attack beyond 30 feet (Dim light, minus 2)");
    var hs = check(" Headshot (−4) ", "headshot-toggle", "Headshot: called shot to the head, minus 4 to hit");
    var kind = sel(" Target is ", "", "Headshot target type", [["zombie", "Zombie"], ["armored", "Armored zombie (helmet)"]], "pick target type...");
    var visor = check(" Through the visor ", "", "Shot goes through the visor");
    lit.input.disabled = true; far.input.disabled = true;
    light.input.addEventListener("change", function () {
      lit.input.disabled = light.input.value !== "dark"; if (lit.input.disabled) lit.input.checked = false;
      far.input.disabled = light.input.value !== "dim"; if (far.input.disabled) far.input.checked = false;
    });
    [ac.label, tt.label, auto.label, lethal.label, light.label, lit.label, far.label, hs.label, kind.label, visor.label].forEach(function (n) { opts.appendChild(n); });
    opts.appendChild(h("span", "hint", "(Complete darkness: -8 to hit, no headshot unless the target is lit. Very dim: -4. Dim: -2 for ranged beyond 30 ft. Headshot: -4; a hit kills a zombie, a helmet needs a natural 20 or a visor shot.)"));
    box.appendChild(opts);

    var wt = h("table");
    var head = h("tr");
    ["Weapon", "Attack", "Roll"].forEach(function (x, i) { head.appendChild(h("th", i ? "n" : "", x)); });
    wt.appendChild(head);
    c.weapons.forEach(function (w) {
      var r = h("tr");
      r.appendChild(h("td", "", w.name));
      r.appendChild(h("td", "n", w.attack_bonus >= 0 ? "+" + w.attack_bonus : String(w.attack_bonus)));
      var td = h("td", "n"), b = h("button", "roll-btn", "Attack");
      b.type = "button";
      b.addEventListener("click", function () {
        DiceUI.run(c.name, "Attack: " + w.name, function () {
          if (!auto.input.checked && ac.input.value === "") throw new Error("enter the target's AC first (or tick auto-hit for a target with no AC)");
          return Dice.attack({ attackBonus: w.attack_bonus, targetAC: auto.input.checked ? null : parseInt(ac.input.value, 10), autoHit: auto.input.checked,
            weaponName: w.name, lethal: lethal.input.checked, damage: w.damage,
            headshot: hs.input.checked, targetKind: hs.input.checked ? kind.input.value || null : null, visor: hs.input.checked && visor.input.checked,
            light: light.input.value, targetLit: light.input.value === "dark" && lit.input.checked, far: light.input.value === "dim" && far.input.checked,
            shock: w.shock, traumaDie: w.trauma_die, traumaMult: w.trauma_mult, traumaTarget: tt.input.value === "" ? null : parseInt(tt.input.value, 10) }, Dice.cryptoRng);
        });
      });
      td.appendChild(b); r.appendChild(td); wt.appendChild(r);
    });
    if (!c.weapons.length) box.appendChild(h("p", "hint", "No weapons on the sheet."));
    else box.appendChild(wt);
    parent.appendChild(h("h3", "", "Roll attacks (GM modifiers)"));
    parent.appendChild(box);
  }

  window.GMAttack = { mount: mount };
})();
