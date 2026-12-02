// Dice logic for the player site. Mirrors tools/campaign.py (the canonical, logged roller) exactly:
// parse_dice / Roller.roll / cmd_check / cmd_save / cmd_attack. Parity is enforced by
// tools/dice_vectors.json (see tools/test_dice_parity.py and tools/test_dice_parity.mjs).
// Rules cited by book page (AWN Deluxe; book page = PDF page - 4).
// Every roll function takes an injected rng(lo, hi) -> integer in [lo, hi]; the browser default is
// cryptoRng (crypto.getRandomValues, never Math.random). Bad input throws Error (loud failure).
(function (root) {
  "use strict";

  var ATTRS = ["str", "dex", "con", "int", "wis", "cha"];
  var SAVES = ["physical", "evasion", "mental", "luck"];
  // The 19 AWN skills (bk 38-39), same list as campaign.py STANDARD_SKILLS.
  var STANDARD_SKILLS = ["Administer", "Connect", "Drive", "Exert", "Fix", "Heal", "Know", "Lead", "Notice",
    "Perform", "Program", "Punch", "Shoot", "Sneak", "Stab", "Survive", "Talk", "Trade", "Work"];
  var DIFFICULTIES = [6, 8, 10, 12, 14];

  function req(cond, msg) { if (!cond) throw new Error(msg); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }
  function signed(n) { return n >= 0 ? "+" + n : String(n); }

  // Uniform integer in [lo, hi] from crypto.getRandomValues, with rejection sampling to avoid modulo bias.
  function cryptoRng(lo, hi) {
    var c = (typeof crypto !== "undefined" && crypto.getRandomValues) ? crypto : null;
    req(c, "crypto.getRandomValues is not available in this browser; refusing to fall back to Math.random");
    var span = hi - lo + 1, limit = Math.floor(4294967296 / span) * span, buf = new Uint32Array(1);
    do { c.getRandomValues(buf); } while (buf[0] >= limit);
    return lo + (buf[0] % span);
  }

  // Parse `NdM[+/-NdM|+/-K...][xK]` (campaign.py parse_dice): d8 = 1d8; xK multiplies the whole total
  // (Trauma Rating, e.g. d8x2). Bounds: 1-100 dice, d2-d1000. Returns {terms, mult}.
  function parseDice(expr) {
    req(typeof expr === "string" && expr.trim() !== "", "dice expression must be a non-empty string");
    var s = expr.trim().toLowerCase().replace(/\s*([+-])\s*/g, "$1");
    var mult = 1, m = /x(\d+)$/.exec(s);
    if (m) { mult = parseInt(m[1], 10); s = s.slice(0, m.index); }
    req(s !== "", "bad dice expression '" + expr + "'");
    var terms = [], pos = 0, re = /([+-]?)(?:(\d*)d(\d+)|(\d+))/y;
    while (pos < s.length) {
      re.lastIndex = pos;
      var t = re.exec(s);
      req(t !== null && (t[1] || pos === 0), "bad dice expression '" + expr + "'");
      var sign = t[1] === "-" ? -1 : 1;
      if (t[3]) {
        var n = t[2] ? parseInt(t[2], 10) : 1, sides = parseInt(t[3], 10);
        req(n >= 1 && n <= 100 && sides >= 2 && sides <= 1000, "dice out of range in '" + expr + "' (1-100 dice, d2-d1000)");
        terms.push({ kind: "dice", sign: sign, n: n, sides: sides });
      } else {
        terms.push({ kind: "const", sign: sign, n: parseInt(t[4], 10) });
      }
      pos = re.lastIndex;
    }
    req(mult >= 1, "bad multiplier in '" + expr + "'");
    return { terms: terms, mult: mult };
  }

  // Roll an expression: {faces (every die, in order), total}. Subtracted dice reduce the total.
  function rollExpr(expr, rng) {
    var p = parseDice(expr), faces = [], total = 0;
    p.terms.forEach(function (t) {
      if (t.kind === "dice") {
        var sum = 0;
        for (var i = 0; i < t.n; i++) { var f = rng(1, t.sides); faces.push(f); sum += f; }
        total += t.sign * sum;
      } else { total += t.sign * t.n; }
    });
    return { faces: faces, total: total * p.mult };
  }

  // Sheet shock text -> {dmg, maxAC} or null for "-". Accepts "X/Y" and "X/AC Y" (campaign.py parse_shock).
  function parseShock(s) {
    if (s === "-") return null;
    var m = /^(\d+)\s*\/\s*(?:AC\s*)?(\d+)$/.exec(s);
    req(m !== null, "bad shock value '" + s + "' (expected '-' or 'X/Y')");
    return { dmg: parseInt(m[1], 10), maxAC: parseInt(m[2], 10) };
  }

  function stamp(res) { res.ts = new Date().toISOString(); return res; }

  // Free roll of any expression.
  function freeRoll(expr, rng) {
    var r = rollExpr(expr, rng);
    return stamp({
      kind: "roll", expr: expr.trim(), faces: r.faces, total: r.total, success: null,
      line: "ROLL " + expr.trim() + (r.faces.length ? " [" + r.faces.join(", ") + "]" : "") + " = " + r.total
    });
  }

  // Skill check (bk 39): 2d6 + skill level + attribute mod (+ misc) >= difficulty. Untrained = level -1.
  // No natural-20/1 rule applies to 2d6 checks (campaign.py cmd_check). opts: {skillLevel: int|null (null =
  // untrained), attrMod, attr, skill, difficulty, mod}.
  function skillCheck(o, rng) {
    req(ATTRS.indexOf(o.attr) >= 0, "unknown attribute '" + o.attr + "'");
    req(isInt(o.attrMod) && isInt(o.difficulty), "attrMod and difficulty must be integers");
    var mod = o.mod || 0, untrained = o.skillLevel === null || o.skillLevel === undefined;
    var lvl = untrained ? -1 : o.skillLevel;
    var expr = "2d6" + signed(lvl) + signed(o.attrMod) + (mod ? signed(mod) : "");
    var r = rollExpr(expr, rng), ok = r.total >= o.difficulty, A = o.attr.toUpperCase();
    return stamp({
      kind: "check", expr: expr, faces: r.faces, total: r.total, success: ok, difficulty: o.difficulty,
      line: "CHECK " + o.skill + "/" + A + ": 2d6 [" + r.faces.join(", ") + "] " + signed(lvl) + " skill" +
        (untrained ? " (untrained -1)" : "") + " " + signed(o.attrMod) + " " + A + (mod ? signed(mod) + " misc" : "") +
        " = " + r.total + " vs " + o.difficulty + " -> " + (ok ? "SUCCESS" : "FAILURE")
    });
  }

  // Saving throw (bk 38): d20 (+misc) >= sheet target; natural 1 always fails, natural 20 always succeeds.
  function save(o, rng) {
    req(SAVES.indexOf(o.kind) >= 0, "unknown save '" + o.kind + "'");
    req(isInt(o.target), "save target must be an integer");
    var mod = o.mod || 0, r = rollExpr("1d20" + (mod ? signed(mod) : ""), rng), nat = r.faces[0];
    var ok = nat === 20 ? true : nat === 1 ? false : r.total >= o.target;
    var note = nat === 20 ? " (natural 20)" : nat === 1 ? " (natural 1)" : "";
    return stamp({
      kind: "save", faces: r.faces, total: r.total, natural: nat, success: ok, target: o.target,
      line: "SAVE " + o.kind + ": d20 " + nat + (mod ? signed(mod) + " misc" : "") + " = " + r.total + " vs " +
        o.target + note + " -> " + (ok ? "SUCCESS" : "FAILURE")
    });
  }

  // Attack (bk 44-45; Traumatic Hits ON): d20 + attack bonus >= target AC; nat 1 misses, nat 20 hits.
  // Hit: damage dice, never below Shock X when target AC <= Y; Trauma Die >= target's Trauma Target
  // multiplies total damage by the Trauma Rating. Miss: Shock X applies if target AC <= Y. Damage >= 0.
  // Dice are consumed in the same order as campaign.py: d20, damage, trauma die (hit only).
  // o: {attackBonus, mod, targetAC, damage, shock, traumaDie, traumaMult, traumaTarget}. A missing
  // (null/undefined) damage, traumaDie or traumaMult is "not on sheet": that part is skipped, never defaulted.
  function attack(o, rng) {
    req(isInt(o.attackBonus) && isInt(o.targetAC), "attackBonus and targetAC must be integers");
    var mod = o.mod || 0, bonus = o.attackBonus + mod;
    var r = rollExpr("1d20" + signed(bonus), rng), nat = r.faces[0];
    var hit = nat === 20 ? true : nat === 1 ? false : r.total >= o.targetAC;
    var haveShock = o.shock !== null && o.shock !== undefined;
    var shock = haveShock ? parseShock(o.shock) : null;
    var shockDmg = shock && o.targetAC <= shock.maxAC ? shock.dmg : 0;
    var out = { kind: "attack", faces: r.faces, total: r.total, natural: nat, hit: hit, damage: 0, trauma: false,
      success: hit, notOnSheet: [], target: o.targetAC };
    var line = "ATTACK d20 " + nat + " " + signed(bonus) + " = " + r.total + " vs AC " + o.targetAC;
    if (!haveShock) out.notOnSheet.push("shock");
    if (!hit) {
      out.damage = shockDmg;
      out.line = line + " -> MISS" + (shockDmg ? "; Shock " + shockDmg + " damage" : "; no Shock") +
        (haveShock ? "" : " (shock: not on sheet)");
      return stamp(out);
    }
    var dmgTotal = 0, dmgFaces = [];
    if (o.damage === null || o.damage === undefined) { out.notOnSheet.push("damage"); }
    else { var d = rollExpr(o.damage, rng); dmgTotal = d.total; dmgFaces = d.faces; }
    var dmg = Math.max(dmgTotal, shockDmg, 0), tFaces = [], trauma = false;
    if (o.traumaDie === null || o.traumaDie === undefined || o.traumaMult === null || o.traumaMult === undefined) {
      out.notOnSheet.push("trauma die");
    } else {
      req(isInt(o.traumaTarget), "traumaTarget must be an integer");
      var t = rollExpr(o.traumaDie, rng); tFaces = t.faces;
      trauma = t.total >= o.traumaTarget;
      if (trauma) dmg *= o.traumaMult;
    }
    out.damage = dmg; out.trauma = trauma; out.damageFaces = dmgFaces; out.traumaFaces = tFaces;
    out.line = line + " -> HIT; damage " + (o.damage ? o.damage + " [" + dmgFaces.join(", ") + "] = " + dmgTotal : "not on sheet") +
      (shockDmg > dmgTotal ? " (raised to Shock " + shockDmg + ")" : "") + "; trauma die " +
      (out.notOnSheet.indexOf("trauma die") >= 0 ? "not on sheet" :
        o.traumaDie + " [" + tFaces.join(", ") + "] vs " + o.traumaTarget + ": " +
        (trauma ? "TRAUMATIC HIT x" + o.traumaMult : "no trauma")) + "; TOTAL DAMAGE " + dmg;
    return stamp(out);
  }

  var api = { ATTRS: ATTRS, SAVES: SAVES, STANDARD_SKILLS: STANDARD_SKILLS, DIFFICULTIES: DIFFICULTIES,
    cryptoRng: cryptoRng, parseDice: parseDice, rollExpr: rollExpr, parseShock: parseShock, freeRoll: freeRoll,
    skillCheck: skillCheck, save: save, attack: attack, signed: signed };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Dice = api;
})(typeof window !== "undefined" ? window : this);
