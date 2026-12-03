// Landing page: shows Day N and time of day from the player interiors index (data/interiors/index.json).
// A missing or malformed export shows a visible error rather than a blank or guessed clock.
(function () {
  "use strict";
  var el = document.getElementById("clock");
  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED to load campaign clock: " + msg;
    el.textContent = "no data";
  }
  fetch("data/interiors/index.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/interiors/index.json"); return r.json(); })
    .then(function (d) {
      if (typeof d.day !== "number" || typeof d.time_of_day !== "string") throw new Error("interiors/index.json: missing day or time_of_day");
      el.textContent = "Day " + d.day + " · " + d.time_of_day;
      var cur = (d.places || []).filter(function (p) { return p.current; })[0];
      if (cur) {
        var box = document.getElementById("here"), a = document.createElement("a");
        box.hidden = false;
        box.innerHTML = "";
        var p = document.createElement("p"); p.textContent = "You are at " + cur.title + ". "; box.appendChild(p);
        a.href = "table.html?site=" + encodeURIComponent(cur.site_id); a.textContent = "Open table map";
        a.style.cssText = "display:inline-block;background:var(--accent);color:#05140c;font:700 1rem 'SF Mono',Menlo,monospace;padding:10px 18px;text-decoration:none";
        box.appendChild(a);
      }
    })
    .catch(function (e) { fail(e.message); });
  // Weather line (data/weather.json): in-world sky only, no forecast. Null line = weather not loaded; a bad file is an error.
  fetch("data/weather.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/weather.json"); return r.json(); })
    .then(function (d) {
      if (d.schema !== "inside695.weather/1" || !("line" in d)) throw new Error("weather.json: wrong schema");
      if (d.line === null) return;
      var p = document.getElementById("weather");
      p.hidden = false;
      p.textContent = d.line;
    })
    .catch(function (e) { fail(e.message); });
})();
