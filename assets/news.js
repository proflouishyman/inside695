// News page: renders data/news.json (approved items only; the export is built by tools/publish.py).
// Schema-checked on read; any mismatch or fetch failure shows a visible error and renders nothing. Text via textContent only.
(function () {
  "use strict";
  var feed = document.getElementById("feed");
  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED to load news: " + msg;
    document.getElementById("clock").textContent = "no data";
    feed.textContent = "";
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  fetch("data/news.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/news.json"); return r.json(); })
    .then(function (d) {
      need(d && d.schema === "inside695.news/1" && Array.isArray(d.items), "expected schema inside695.news/1 with items");
      d.items.forEach(function (i) {
        need(typeof i.id === "string" && Number.isInteger(i.day) && typeof i.timestamp === "string" && typeof i.player_text === "string", "bad item " + i.id);
      });
      document.getElementById("clock").textContent = d.items.length + " item" + (d.items.length === 1 ? "" : "s");
      feed.textContent = "";
      if (!d.items.length) { feed.appendChild(h("p", "hint", "Nothing has reached the ward yet.")); return; }
      var days = [];
      d.items.forEach(function (i) { if (days.indexOf(i.day) < 0) days.push(i.day); });
      days.sort(function (a, b) { return b - a; });
      days.forEach(function (day) {
        feed.appendChild(h("h2", "", "Day " + day));
        d.items.filter(function (i) { return i.day === day; }).forEach(function (i) {
          var box = h("article", "item");
          box.appendChild(h("span", "stamp", i.timestamp));
          box.appendChild(h("p", "", i.player_text));
          feed.appendChild(box);
        });
      });
    })
    .catch(function (e) { fail(e.message); });
})();
