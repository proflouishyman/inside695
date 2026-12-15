/* Shared by the GM pages: turns a zombie profile id or name into a link to its stat block on zombies.html#<id>.
   BestiaryLink.link(key, label) returns an <a> at once; when data/bestiary.json has loaded it gets its href, or, if the key matches no
   profile (by id or by exact name), it becomes a visible red FAILED note instead of a dead link. Never a silent fallback. */
var BestiaryLink = (function () {
  "use strict";
  var loading = null;
  function load() {
    if (!loading) loading = fetch("data/bestiary.json").then(function (r) {
      if (!r.ok) throw new Error("data/bestiary.json: HTTP " + r.status);
      return r.json();
    }).then(function (d) {
      if (d.schema !== "inside695.gm.bestiary/2" || !Array.isArray(d.profiles)) throw new Error("data/bestiary.json: unexpected schema " + d.schema);
      var by = { id: {}, name: {} };
      d.profiles.forEach(function (p) { by.id[p.id] = p; by.name[String(p.name).toLowerCase()] = p; });
      return by;
    });
    return loading;
  }
  function resolve(by, key) { return by.id[key] || by.name[String(key).toLowerCase()] || null; }
  function broken(a, msg) {
    a.removeAttribute("href"); a.className = "beastlink beastmissing"; a.setAttribute("role", "alert");
    a.textContent = "FAILED: " + msg; console.error("BestiaryLink: " + msg);
  }
  function link(key, label) {
    var a = document.createElement("a");
    a.className = "beastlink"; a.textContent = label || key; a.setAttribute("data-profile-key", key);
    load().then(function (by) {
      var p = resolve(by, key);
      if (!p) broken(a, "profile " + JSON.stringify(key) + " is not in data/bestiary.json");
      else { a.href = "zombies.html#" + p.id; a.setAttribute("data-beast", p.id); a.title = "Stat block: " + p.name; }
    }).catch(function (e) { broken(a, e.message); });
    return a;
  }
  // "In light" line for a stat block: morale check per light strength, from the profile's light_morale field (rules_config.light_morale).
  // The listed Morale is not changed; the penalty is subtracted for the check. Missing data FAILS (never a blank).
  function lightLine(p) {
    var lm = p && p.light_morale;
    if (!lm || !Array.isArray(lm.tiers) || !lm.tiers.length) throw new Error("bestiary: no light_morale for " + (p && p.id));
    var pre = lm.runner_exempt ? "Runners ignore light: NO morale check, not shade-bound (Round 17). Only a woken dormant Sprinter, which stays dark-bound, checks. " : "";
    return pre + (lm.draft ? "DRAFT numbers. " : "") + "Light morale (2d6, fails above Morale minus penalty): " + lm.tiers.map(function (t) {
      if (typeof t.auto_fail !== "boolean" || typeof t.needs_face !== "boolean") throw new Error("bestiary: light_morale tier " + t.id + " lacks auto_fail/needs_face for " + p.id);
      if (t.auto_fail) return t.label.toLowerCase() + " (automatic fail, no roll)";
      return t.label.toLowerCase() + " -" + t.penalty + (t.needs_face ? ", only on the face" : "") + " (morale " + t.morale + ", " + (t.fail_on === null ? "never fails" : "fails on " + t.fail_on + "+, " + t.fail_pct + "%") + ")";
    }).join("; ") + ". A failed check: it backs off or turns away.";
  }
  return { link: link, load: load, lightLine: lightLine };
})();
