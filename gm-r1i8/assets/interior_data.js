// Shared loader of the GM interior pages (interior.html, rooms.html): reads ?site=poi_NNN, checks it against
// data/interiors/index.json (inside695.gm.interiors/1) and returns the site's data/interiors/<site>.json
// (inside695.gm.interior/1). A missing or unknown ?site= REJECTS with a message naming it (never defaults to any site).
(function (root) {
  "use strict";
  var SCHEMA_INDEX = "inside695.gm.interiors/1", SCHEMA_SITE = "inside695.gm.interior/1";
  function getJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching " + url);
      return r.json();
    });
  }
  function load() {
    var site = new URLSearchParams(location.search).get("site");
    if (!site) return Promise.reject(new Error("no ?site= given: open an interior from a location's run sheet (locations.html#poi_NNN)"));
    return getJSON("data/interiors/index.json").then(function (idx) {
      if (!idx || idx.schema !== SCHEMA_INDEX || !Array.isArray(idx.sites)) throw new Error("schema: interiors/index.json is not " + SCHEMA_INDEX);
      var row = idx.sites.filter(function (s) { return s.site_id === site; })[0];
      if (!row) throw new Error("unknown site " + JSON.stringify(site) + ": sites with an interior are " + (idx.sites.map(function (s) { return s.site_id; }).join(", ") || "(none)"));
      return getJSON("data/interiors/" + encodeURIComponent(site) + ".json").then(function (d) {
        if (!d || d.schema !== SCHEMA_SITE || d.site_id !== site) throw new Error("schema: interiors/" + site + ".json is not a " + SCHEMA_SITE + " export for " + site);
        return { index: idx, row: row, interior: d };
      });
    });
  }
  root.InteriorData = { load: load };
})(window);
