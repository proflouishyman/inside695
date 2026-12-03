// Places page: lists the places the party has been inside (data/interiors/index.json, schema inside695.site.interiors/1),
// the current place first. Reads ONLY that index; a schema mismatch shows a visible error rather than an empty list.
(function () {
  "use strict";
  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED to load places: " + msg;
    document.getElementById("clock").textContent = "no data";
  }
  function need(c, m) { if (!c) throw new Error("schema: " + m); }
  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  fetch("data/interiors/index.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/interiors/index.json"); return r.json(); })
    .then(function (d) {
      need(d && d.schema === "inside695.site.interiors/1" && typeof d.day === "number" && typeof d.time_of_day === "string" && Array.isArray(d.places), "interiors/index.json does not match inside695.site.interiors/1");
      document.getElementById("clock").textContent = "Day " + d.day + " · " + d.time_of_day;
      var ul = document.getElementById("places");
      if (!d.places.length) { ul.appendChild(h("li", "", "The party has not been inside anywhere yet.")); return; }
      d.places.forEach(function (p) {
        need(/^poi_\d{3}$/.test(p.site_id) && typeof p.title === "string" && typeof p.current === "boolean" && typeof p.visited === "number" && typeof p.seen === "number", "bad place row");
        var li = h("li"), a = h("a", "", p.title);
        a.href = "interior.html?site=" + encodeURIComponent(p.site_id);
        li.appendChild(a);
        var tm = h("a", "tag", "Open table map"); tm.href = "table.html?site=" + encodeURIComponent(p.site_id);
        tm.style.cssText = "background:var(--accent);color:#05140c;font-weight:700;padding:4px 12px;margin-left:12px;text-decoration:none";
        li.appendChild(tm);
        if (p.current) li.appendChild(h("span", "tag", "you are here"));
        li.appendChild(h("p", "sub", p.visited + " room" + (p.visited === 1 ? "" : "s") + " entered" + (p.seen ? ", " + p.seen + " glimpsed" : "")));
        ul.appendChild(li);
      });
    })
    .catch(function (e) { fail(e.message); });
})();
