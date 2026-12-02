// Recaps page: renders data/recaps.json (approved session recaps only; built by tools/session_close.py / publish.py).
// Schema-checked on read; any mismatch or fetch failure shows a visible error. Text via textContent only.
(function () {
  "use strict";
  var feed = document.getElementById("feed");
  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED to load recaps: " + msg;
    document.getElementById("clock").textContent = "no data";
    feed.textContent = "";
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  fetch("data/recaps.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/recaps.json"); return r.json(); })
    .then(function (d) {
      need(d && d.schema === "inside695.recaps/1" && Array.isArray(d.sessions), "expected schema inside695.recaps/1 with sessions");
      d.sessions.forEach(function (s) {
        need(Number.isInteger(s.session) && typeof s.title === "string" && Number.isInteger(s.day_start) && Number.isInteger(s.day_end) && Array.isArray(s.sections), "bad session " + s.session);
        s.sections.forEach(function (x) { need(typeof x.heading === "string" && Array.isArray(x.lines), "bad section in session " + s.session); });
      });
      document.getElementById("clock").textContent = d.sessions.length + " session" + (d.sessions.length === 1 ? "" : "s");
      feed.textContent = "";
      if (!d.sessions.length) { feed.appendChild(h("p", "hint", "No session recaps yet.")); return; }
      d.sessions.forEach(function (s) {
        feed.appendChild(h("h2", "", s.title + " (Day " + s.day_start + (s.day_end !== s.day_start ? " to " + s.day_end : "") + ")"));
        s.sections.forEach(function (x) {
          feed.appendChild(h("h3", "", x.heading));
          var ul = h("ul");
          x.lines.forEach(function (l) { ul.appendChild(h("li", "", l)); });
          feed.appendChild(ul);
        });
      });
    })
    .catch(function (e) { fail(e.message); });
})();
