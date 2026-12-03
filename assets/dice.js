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
  // bk 79 (weapon table "^"): damage always non-lethal unless the attacker wants otherwise; non-lethal hits roll no
  // Trauma Die (bk 45). Same name list as campaign.py NONLETHAL_WEAPONS.
  var NONLETHAL_WEAPONS = ["unarmed attack", "club", "big club", "tl4 club", "tl 4 club", "grenade, gas"];
  var HEADSHOT_PENALTY = 4; // house rule headshots_kill_zombies: called head shot, -4 to hit
  var VERY_DIM_PENALTY = 4, DARK_PENALTY = 8, DIM_FAR_PENALTY = 2; // house rule darkness_and_light: very dim -4, complete darkness -8 on attacks; Dim -2 on ranged attacks beyond 30 ft

  // Mirrors campaign.py light_modifier: {pen, text} for light "bright"|"dim"|"very_dim"|"dark" (dark = complete darkness). targetLit is only valid in complete darkness and
  // far (ranged beyond 30 ft) only in Dim; anything else throws, never ignored.
  function lightModifier(light, targetLit, far) {
    req(light === "bright" || light === "dim" || light === "very_dim" || light === "dark", "light must be bright, dim, very_dim or dark");
    req(!targetLit || light === "dark", "target lit only applies in complete darkness");
    req(!far || light === "dim", "ranged beyond 30 ft only applies in Dim light");
    if (light === "dark") return { pen: DARK_PENALTY, text: " DARK (-" + DARK_PENALTY + (targetLit ? ", target lit" : "") + ")" };
    if (light === "very_dim") return { pen: VERY_DIM_PENALTY, text: " VERY DIM (-" + VERY_DIM_PENALTY + ")" };
    if (light === "dim") return far ? { pen: DIM_FAR_PENALTY, text: " DIM (-" + DIM_FAR_PENALTY + ", ranged beyond 30 ft)" } : { pen: 0, text: " DIM (no attack penalty)" };
    return { pen: 0, text: "" };
  }
  var SKILL_MOD_CAP = 2; // bk 39: no combination of modifiers adds more than +2 or -2 to a skill check

  function req(cond, msg) { if (!cond) throw new Error(msg); }
  function isInt(v) { return typeof v === "number" && Math.floor(v) === v; }
  function isNonLethalWeapon(name) { return NONLETHAL_WEAPONS.indexOf(String(name).trim().toLowerCase()) >= 0; }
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
  // untrained), attrMod, attr, skill, difficulty, mod, overrideMod}. |mod| above SKILL_MOD_CAP (bk 39) throws
  // unless overrideMod is a non-empty reason string (campaign.py cmd_check --override-mod).
  function skillCheck(o, rng) {
    req(ATTRS.indexOf(o.attr) >= 0, "unknown attribute '" + o.attr + "'");
    req(isInt(o.attrMod) && isInt(o.difficulty), "attrMod and difficulty must be integers");
    var mod = o.mod || 0;
    req(isInt(mod), "mod must be an integer");
    req(o.overrideMod === undefined || o.overrideMod === null || (typeof o.overrideMod === "string" && o.overrideMod.trim() !== ""),
      "overrideMod needs a non-empty reason");
    req(Math.abs(mod) <= SKILL_MOD_CAP || (o.overrideMod !== undefined && o.overrideMod !== null),
      "mod " + signed(mod) + " exceeds the +/-" + SKILL_MOD_CAP + " cap on skill-check modifiers (bk 39); give an overrideMod reason");
    var untrained = o.skillLevel === null || o.skillLevel === undefined;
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
  // No-AC targets (targetAC null/undefined or autoHit true; GM-declared no-AC targets, bk 222): no d20, automatic hit, Shock
  // irrelevant, straight to damage. Weapons non-lethal by default (bk 79 "^", isNonLethalWeapon(weaponName))
  // roll no Trauma Die (bk 45) unless lethal is true.
  // Dice are consumed in the same order as campaign.py: d20 (unless auto-hit), damage, trauma die (hit, lethal only).
  // o: {attackBonus, mod, targetAC, autoHit, weaponName, lethal, damage, shock, traumaDie, traumaMult, traumaTarget}.
  // A missing (null/undefined) damage, traumaDie or traumaMult is "not on sheet": that part is skipped, never defaulted.
  // House rule "headshots kill zombies" (gm/rules_config.json; mirrors campaign.py cmd_attack): o.headshot = called head shot,
  // -4 to hit, needs o.targetKind "zombie" or "armored" (helmeted). A hit on a zombie kills it (result kill:true, no damage or
  // Trauma Die rolled); an armored zombie's helmet stops it unless the d20 is a natural 20 or o.visor (shot through the visor).
  // A no-AC zombie is auto-hit, so the -4 changes nothing and the hit kills.
  // House rule "darkness_and_light": o.light "bright" (default) | "dim" | "very_dim" | "dark"; very dim -4, complete darkness (dark) -8 to hit; Dim -2 only with o.far; a headshot in
  // complete darkness throws unless o.targetLit (the -8 still applies).
  function attack(o, rng) {
    var lm = lightModifier(o.light === undefined || o.light === null ? "bright" : o.light, !!o.targetLit, !!o.far);
    req(!(o.headshot && o.light === "dark" && !o.targetLit), "no headshot in complete darkness unless the target is lit");
    req(o.targetKind === undefined || o.targetKind === null || o.targetKind === "zombie" || o.targetKind === "armored",
      "targetKind must be zombie or armored");
    req(!o.headshot || o.targetKind, "a headshot needs a zombie target (pick Zombie or Armored zombie)");
    req(!o.visor || (o.headshot && o.targetKind === "armored"), "visor only applies to a headshot at an armored zombie");
    var hs = o.headshot ? " HEADSHOT (-" + HEADSHOT_PENALTY + (o.visor ? ", through the visor" : "") + ")" : "";
    hs += lm.text;
    var noAC = o.autoHit === true || o.targetAC === null || o.targetAC === undefined;
    req(isInt(o.attackBonus) && (noAC || isInt(o.targetAC)), "attackBonus and targetAC must be integers (or no AC for an auto-hit)");
    var mod = (o.mod || 0) - lm.pen - (o.headshot ? HEADSHOT_PENALTY : 0), bonus = o.attackBonus + mod;
    var nonlethal = isNonLethalWeapon(o.weaponName || "") && o.lethal !== true;
    var haveShock = o.shock !== null && o.shock !== undefined;
    var shock = haveShock ? parseShock(o.shock) : null;
    var nat = null, total = null, hit = true, shockDmg = 0, line;
    if (noAC) {
      line = "ATTACK" + hs + " auto-hit (target AC " + (o.targetAC === null || o.targetAC === undefined ? "none" : o.targetAC) +
        "; no attack roll" + (o.headshot ? "; the -4 has no effect" : "") + ")";
    } else {
      var r = rollExpr("1d20" + signed(bonus), rng);
      nat = r.faces[0]; total = r.total;
      hit = nat === 20 ? true : nat === 1 ? false : total >= o.targetAC;
      shockDmg = shock && o.targetAC <= shock.maxAC ? shock.dmg : 0;
      line = "ATTACK" + hs + " d20 " + nat + " " + signed(bonus) + " = " + total + " vs AC " + o.targetAC;
    }
    var out = { kind: "attack", faces: noAC ? [] : [nat], total: total, natural: nat, hit: hit, damage: 0, trauma: false,
      success: hit, notOnSheet: [], target: noAC ? null : o.targetAC, nonlethal: nonlethal, kill: false, headshot: !!o.headshot };
    if (!haveShock && !noAC) out.notOnSheet.push("shock");
    if (!hit) {
      out.damage = shockDmg;
      out.line = line + " -> MISS" + (shockDmg ? "; Shock " + shockDmg + " damage" : "; no Shock") +
        (haveShock ? "" : " (shock: not on sheet)");
      return stamp(out);
    }
    if (o.headshot && (o.targetKind === "zombie" || nat === 20 || o.visor)) {
      out.kill = true;
      out.line = line + " -> HIT; HEADSHOT \u2014 kill" + (o.targetKind === "zombie" ? "" : nat === 20 ? " (natural 20 beats the helmet)" : " (through the visor)");
      return stamp(out);
    }
    var helmet = o.headshot ? "; helmet: no kill (needs a natural 20 or a shot through the visor), ordinary damage" : "";
    var dmgTotal = 0, dmgFaces = [];
    if (o.damage === null || o.damage === undefined) { out.notOnSheet.push("damage"); }
    else { var d = rollExpr(o.damage, rng); dmgTotal = d.total; dmgFaces = d.faces; }
    var dmg = Math.max(dmgTotal, shockDmg, 0), tFaces = [], trauma = false, tText;
    if (nonlethal) {
      tText = "trauma die not rolled (non-lethal attack, bk 45)";
    } else if (o.traumaDie === null || o.traumaDie === undefined || o.traumaMult === null || o.traumaMult === undefined) {
      out.notOnSheet.push("trauma die");
      tText = "trauma die not on sheet";
    } else {
      req(isInt(o.traumaTarget), "traumaTarget must be an integer");
      var t = rollExpr(o.traumaDie, rng); tFaces = t.faces;
      trauma = t.total >= o.traumaTarget;
      if (trauma) dmg *= o.traumaMult;
      tText = "trauma die " + o.traumaDie + " [" + tFaces.join(", ") + "] vs " + o.traumaTarget + ": " +
        (trauma ? "TRAUMATIC HIT x" + o.traumaMult : "no trauma");
    }
    out.damage = dmg; out.trauma = trauma; out.damageFaces = dmgFaces; out.traumaFaces = tFaces;
    out.line = line + " -> HIT" + helmet + "; damage " + (o.damage ? o.damage + " [" + dmgFaces.join(", ") + "] = " + dmgTotal : "not on sheet") +
      (shockDmg > dmgTotal ? " (raised to Shock " + shockDmg + ")" : "") + "; " + tText + "; TOTAL DAMAGE " + dmg;
    return stamp(out);
  }

  var api = { ATTRS: ATTRS, SAVES: SAVES, STANDARD_SKILLS: STANDARD_SKILLS, DIFFICULTIES: DIFFICULTIES,
    cryptoRng: cryptoRng, parseDice: parseDice, rollExpr: rollExpr, parseShock: parseShock, isNonLethalWeapon: isNonLethalWeapon, SKILL_MOD_CAP: SKILL_MOD_CAP, freeRoll: freeRoll,
    skillCheck: skillCheck, save: save, attack: attack, signed: signed };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Dice = api;
})(typeof window !== "undefined" ? window : this);
