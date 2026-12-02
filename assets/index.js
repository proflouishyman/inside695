// Landing page: shows Day N and time of day from the player ward export (data/ward_a.json).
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
  fetch("data/ward_a.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status + " fetching data/ward_a.json"); return r.json(); })
    .then(function (d) {
      if (typeof d.day !== "number" || typeof d.time_of_day !== "string") throw new Error("ward_a.json: missing day or time_of_day");
      el.textContent = "Day " + d.day + " · " + d.time_of_day;
    })
    .catch(function (e) { fail(e.message); });
})();
