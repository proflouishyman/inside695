// Portrait helpers shared by the player and GM character pages. Reads data/portraits.json (schema inside695.portraits/1,
// written by tools/publish.py from the DB `art` table). Images are AI-generated illustrations and are always captioned.
// Exposes window.Portrait = { load(url), element(entry, base, cls), lightbox(entry, base, name) }.
(function () {
  "use strict";
  var SCHEMA = "inside695.portraits/1";

  // Fetches and validates the portrait map; a failure throws (the page shows its FAILED banner).
  function load(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching " + url);
      return r.json();
    }).then(function (d) {
      if (!d || d.schema !== SCHEMA || typeof d.portraits !== "object" || d.portraits === null) throw new Error("schema: " + url + ": expected " + SCHEMA);
      Object.keys(d.portraits).forEach(function (id) {
        var e = d.portraits[id];
        if (!e || typeof e.path !== "string" || typeof e.caption !== "string") throw new Error("schema: portrait " + id + " needs path and caption");
      });
      return d.portraits;
    });
  }

  // <img> for a portrait entry; `base` is the path prefix from the page to the site root ("" or "../").
  function element(entry, base, cls, name) {
    var img = document.createElement("img");
    img.className = cls;
    img.src = base + entry.path;
    img.alt = "AI-generated illustration of " + name;
    img.loading = "lazy";
    return img;
  }

  // Click-to-enlarge overlay with the caption; Escape or a click closes it.
  function lightbox(entry, base, name) {
    var ov = document.createElement("div");
    ov.className = "lightbox";
    ov.setAttribute("role", "dialog");
    var img = element(entry, base, "", name);
    var cap = document.createElement("p");
    cap.textContent = name + " - " + entry.caption;
    ov.appendChild(img);
    ov.appendChild(cap);
    function close() { document.removeEventListener("keydown", onKey); ov.remove(); }
    function onKey(ev) { if (ev.key === "Escape") close(); }
    ov.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(ov);
  }

  window.Portrait = { load: load, element: element, lightbox: lightbox };
})();
