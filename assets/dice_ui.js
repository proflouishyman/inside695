// Roll tray and free-roll box shared by characters.html and dice.html. Depends on dice.js (window.Dice).
// Rolls are client-side only: shown here and kept in this browser's localStorage (last 50). They are NOT
// sent anywhere and are not the GM's record; tools/campaign.py is the canonical logged roller.
(function () {
  "use strict";
  var KEY = "inside695.rolls/1", MAX = 50;
  var entries = [], storageOk = true, trayEl, listEl, noticeEl, countEl;

  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function hhmmss(iso) { return new Date(iso).toTimeString().slice(0, 8); }

  // Load saved history; a missing, blocked or malformed store just means an empty history (the page must
  // work without localStorage), but the tray says so instead of hiding it.
  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && d.schema === KEY && Array.isArray(d.entries)) entries = d.entries.slice(0, MAX);
      else storageOk = false;
    } catch (e) { storageOk = false; }
  }
  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify({ schema: KEY, entries: entries })); }
    catch (e) { storageOk = false; }
  }

  function outcome(e) { return e.success === true ? "SUCCESS" : e.success === false ? "FAILURE" : ""; }
  function copyText(e) {
    return e.who + ": " + e.label + " - " + e.line + " (" + hhmmss(e.ts) + ")";
  }

  function copy(text) {
    function fallback() {
      var ta = h("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      notice(ok ? "Copied." : "Copy failed: select the text and copy it by hand.", !ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { notice("Copied."); }, fallback);
    } else { fallback(); }
  }

  function notice(msg, bad) {
    noticeEl.textContent = msg;
    noticeEl.className = "tray-note" + (bad ? " bad" : "");
    noticeEl.hidden = !msg;
    if (!bad && msg) setTimeout(function () { if (noticeEl.textContent === msg) noticeEl.hidden = true; }, 1500);
  }

  function renderList() {
    listEl.textContent = "";
    countEl.textContent = entries.length ? "(" + entries.length + ")" : "";
    if (!entries.length) listEl.appendChild(h("li", "hint", "No rolls yet."));
    entries.forEach(function (e) {
      var li = h("li", "roll " + (e.success === true ? "ok" : e.success === false ? "bad" : ""));
      var top = h("div", "rt");
      top.appendChild(h("span", "who", e.who + " - " + e.label));
      top.appendChild(h("span", "when", hhmmss(e.ts)));
      li.appendChild(top);
      li.appendChild(h("div", "rline", e.line));
      var bot = h("div", "rb");
      // Auto-hit attacks (target has no AC) have no attack total; show the damage dealt instead of "null".
      var shown = e.kill ? "HEADSHOT \u2014 kill" : e.total !== null && e.total !== undefined ? String(e.total)
        : (e.damage !== null && e.damage !== undefined ? e.damage + " dmg" : "-");
      bot.appendChild(h("b", "total", shown));
      if (outcome(e)) bot.appendChild(h("span", "badge", outcome(e)));
      var cb = h("button", "mini", "Copy");
      cb.type = "button";
      cb.addEventListener("click", function () { copy(copyText(e)); });
      bot.appendChild(cb);
      li.appendChild(bot);
      listEl.appendChild(li);
    });
    if (!storageOk) {
      var w = h("li", "hint", "Roll history cannot be saved in this browser; rolls still work but will be lost on reload.");
      listEl.appendChild(w);
    }
  }

  // Add a Dice result to the tray: who = character name or "Free roll"; label = short roll description.
  function push(res, who, label) {
    entries.unshift({ ts: res.ts, who: who, label: label, line: res.line, total: res.total, damage: res.damage, kill: res.kill === true, success: res.success });
    entries = entries.slice(0, MAX);
    save();
    renderList();
    trayEl.classList.remove("collapsed");
    listEl.scrollTop = 0;
  }

  // Run fn (which rolls and returns a Dice result); any thrown error is shown in the tray, never swallowed.
  function run(who, label, fn) {
    try {
      var res = fn();
      notice("");
      push(res, who, label);
    } catch (e) { notice("Cannot roll: " + e.message, true); }
  }

  function mountTray() {
    load();
    trayEl = h("section", "tray collapsed");
    trayEl.setAttribute("aria-label", "Roll tray");
    var head = h("div", "tray-head");
    var tg = h("button", "mini", "Rolls");
    tg.type = "button";
    tg.setAttribute("aria-label", "Show or hide roll history");
    tg.addEventListener("click", function () { trayEl.classList.toggle("collapsed"); });
    countEl = h("span", "hint");
    var cl = h("button", "mini", "Clear");
    cl.type = "button";
    cl.addEventListener("click", function () { entries = []; save(); renderList(); });
    head.appendChild(tg); head.appendChild(countEl); head.appendChild(cl);
    noticeEl = h("div", "tray-note"); noticeEl.hidden = true; noticeEl.setAttribute("role", "alert");
    listEl = h("ul", "plain rolls");
    trayEl.appendChild(head); trayEl.appendChild(noticeEl); trayEl.appendChild(listEl);
    document.body.appendChild(trayEl);
    document.body.classList.add("has-tray");
    renderList();
  }

  // "Roll any dice" box: text input plus Roll button, results go to the tray.
  function freeRollBox(who) {
    var box = h("form", "freeroll");
    var inp = h("input"); inp.type = "text"; inp.placeholder = "e.g. 2d6+3, d8x2"; inp.setAttribute("aria-label", "Dice expression");
    inp.autocomplete = "off"; inp.autocapitalize = "off";
    var b = h("button", "roll-btn", "Roll"); b.type = "submit";
    box.appendChild(inp); box.appendChild(b);
    box.addEventListener("submit", function (ev) {
      ev.preventDefault();
      run(who, "Any dice", function () { return Dice.freeRoll(inp.value, Dice.cryptoRng); });
    });
    return box;
  }

  window.DiceUI = { mountTray: mountTray, run: run, freeRollBox: freeRollBox, h: h };
})();
