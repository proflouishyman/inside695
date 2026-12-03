// GM interior page for any site: interior.html?site=poi_NNN[#ZONE]. Loads the per-site export through interior_data.js and mounts
// the interior module (ward_module.js). Any failure (missing/unknown site, bad schema, no descriptions) is a visible FAILED banner.
(function () {
  "use strict";
  var main = document.getElementById("main");
  function fail(msg) {
    var e = document.getElementById("error");
    e.hidden = false;
    e.textContent = "FAILED: " + msg;
    document.getElementById("clock").textContent = "no data";
    main.textContent = "";
  }
  var q = new URLSearchParams(location.search), viewParam = q.get("view");
  window.InteriorData.load().then(function (r) {
    if (viewParam !== null && viewParam !== "plan" && viewParam !== "connections") throw new Error("invalid ?view= value " + JSON.stringify(viewParam) + " (plan or connections)");
    return window.WardModule.loadPlan(r.interior.site_id).then(function (plan) { r.plan = plan; return r; });
  }).then(function (r) {
    var d = r.interior;
    document.title = "GM - " + d.title;
    document.getElementById("title").firstChild.textContent = d.title + " ";
    var party = d.parties.filter(function (p) { return p.id === "main"; })[0];
    document.getElementById("clock").textContent = d.site_id + " · " + d.site.zones.length + " rooms" + (party && party.knowledge.party_location ? " · party in " + party.knowledge.party_location : "");
    document.getElementById("runsheet").href = "locations.html#" + d.site_id;
    document.getElementById("tablemap").href = "table.html?site=" + encodeURIComponent(d.site_id);
    document.getElementById("printcards").href = "rooms.html?site=" + encodeURIComponent(d.site_id);
    var inner = document.createElement("div"), host = document.createElement("section");
    host.className = "panel"; host.appendChild(inner); main.appendChild(host);
    window.WardModule.mount(inner, {
      interior: d, floorplan: r.plan, view: viewParam, printBase: "rooms.html?site=" + encodeURIComponent(d.site_id),
      hash: {
        read: function () { return location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null; },
        write: function (z) { history.replaceState(null, "", z ? "#" + encodeURIComponent(z) : location.pathname + location.search); },
        onChange: function (fn) { window.addEventListener("hashchange", function () { try { fn(); } catch (e) { fail(e.message); } }); }
      }
    });
  }).catch(function (e) { fail(e.message); });
})();
