// "Roll a house" button for the GM dashboard and Locations pages: a new random seed, then house.html?seed=N (the roll itself is
// deterministic; only this choice of seed uses Math.random). Inserted into the page header; a link, so it works without data.
(function () {
  "use strict";
  var head = document.querySelector("header");
  if (!head) return;
  var b = document.createElement("a");
  b.id = "roll-house";
  b.className = "btn";
  b.textContent = "Roll a house";
  b.href = "house.html?seed=" + Math.floor(Math.random() * 1000000);
  b.title = "Instant generic house: type, floor plan, contents, threats, a hook (no LLM)";
  b.style.cssText = "display:inline-block;background:#ffb000;color:#1a1200;font:700 .9rem 'SF Mono',Menlo,monospace;padding:8px 14px;text-decoration:none;margin:6px 0";
  b.addEventListener("click", function () { b.href = "house.html?seed=" + Math.floor(Math.random() * 1000000); });
  head.appendChild(b);
})();
