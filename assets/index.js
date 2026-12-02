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
    })
    .catch(function (e) { fail(e.message); });
})();
