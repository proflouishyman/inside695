// Inside 695 Maps: Owlbear Rodeo extension popover. Lists the published battle maps and uploads one as a ready-to-play scene.
// Config comes from <script type="application/json" id="cfg"> in the page: {"lists":[{"label","url","gmOnly"}]}; each url is a map
// index (schema inside695.obr_maps/1, docs/tools/owlbear.md) and the PNG names in it are relative to the index's own folder.
// Loud failure: every failure shows a visible FAILED line naming what failed and is also logged to the console; nothing falls back.
import OBR, { buildImageUpload, buildSceneUpload } from "https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm";

const SCHEMA = "inside695.obr_maps/1";
const $ = (id) => document.getElementById(id);

function fail(what, err) {
  const msg = `FAILED: ${what}: ${err && err.message ? err.message : err}`;
  console.error(msg, err);
  const box = $("error");
  box.textContent = msg;
  box.hidden = false;
}

function clearError() { $("error").hidden = true; $("status").textContent = ""; }

// Contract check on read: reject anything that is not exactly the documented shape rather than guessing.
function validateIndex(idx, where) {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  if (!idx || idx.schema !== SCHEMA) bad(`schema is not ${SCHEMA}`);
  if (!Array.isArray(idx.sites)) bad("sites is not a list");
  for (const s of idx.sites) {
    if (!s.site_id || !s.name || !Array.isArray(s.sheets) || !s.sheets.length) bad(`site ${s.site_id}: needs name and sheets`);
    for (const m of s.sheets) {
      if (!Number.isInteger(m.sheet) || !m.title || !/^[\w.-]+\.png$/.test(m.file || "")) bad(`site ${s.site_id}: bad sheet entry`);
      if (!(m.px_per_square > 0) || !(m.ft_per_square > 0)) bad(`${m.file}: px_per_square and ft_per_square must be positive`);
    }
  }
  return idx;
}

async function loadList(list) {
  const url = new URL(list.url, document.baseURI);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return { ...list, base: new URL(".", url), idx: validateIndex(await res.json(), url.href) };
}

// Upload one sheet as a new scene: PNG -> File -> image upload (dpi = px per square) -> scene (square grid, scale = ft per square).
export async function uploadSheet(list, site, m) {
  const url = new URL(m.file, list.base);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  // Owlbear needs a File built in this page, not a handle from elsewhere (its documented browser-security workaround).
  const file = new File([await res.arrayBuffer()], m.file, { type: "image/png" });
  const label = `${site.name} – ${m.title}`;
  const image = buildImageUpload(file).name(label).dpi(m.px_per_square).build();
  const scene = buildSceneUpload().name(label).baseMap(image).gridType("SQUARE").gridScale(`${m.ft_per_square}ft`).build();
  await OBR.assets.uploadScenes([scene]);
  return label;
}

function render(list) {
  const sec = document.createElement("section");
  sec.innerHTML = `<h2></h2><div class="sites"></div>`;
  sec.querySelector("h2").textContent = `${list.label} (${list.idx.sites.length} site${list.idx.sites.length === 1 ? "" : "s"})`;
  sec.dataset.list = list.label;
  const box = sec.querySelector(".sites");
  for (const site of list.idx.sites) {
    const d = document.createElement("details");
    d.dataset.site = site.site_id;
    const sum = document.createElement("summary");
    sum.textContent = site.name;
    d.append(sum);
    for (const m of site.sheets) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sheet";
      b.dataset.file = m.file;
      b.textContent = `${m.title}  ·  ${Math.round(m.width_px / m.px_per_square)}×${Math.round(m.height_px / m.px_per_square)} sq`;
      b.addEventListener("click", async () => {
        clearError();
        b.disabled = true;
        $("status").textContent = `Uploading ${site.name} – ${m.title}…`;
        try {
          const label = await uploadSheet(list, site, m);
          $("status").textContent = `Sent "${label}" to Owlbear. Pick the folder in the dialog Owlbear opened.`;
        } catch (e) {
          fail(`could not load "${site.name} – ${m.title}" (${m.file})`, e);
        } finally {
          b.disabled = false;
        }
      });
      d.append(b);
    }
    box.append(d);
  }
  $("lists").append(sec);
}

function wireFilter() {
  $("filter").addEventListener("input", () => {
    const q = $("filter").value.trim().toLowerCase();
    for (const d of document.querySelectorAll("details[data-site]")) {
      const hit = !q || d.firstChild.textContent.toLowerCase().includes(q);
      d.hidden = !hit;
      d.open = !!q && hit;
    }
  });
}

async function main() {
  const cfg = JSON.parse($("cfg").textContent);
  if (!OBR.isAvailable) {
    // Opened as a plain web page: nothing can be uploaded, so show only the install steps.
    $("standalone").hidden = false;
    return;
  }
  await new Promise((resolve) => OBR.onReady(resolve));
  const role = await OBR.player.getRole();
  const lists = cfg.lists.filter((l) => !l.gmOnly || role === "GM");   // a player is never offered a GM-only list
  $("who").textContent = `Role: ${role}`;
  if (!lists.length) throw new Error(`no map list is available to role ${role}`);
  const loaded = await Promise.all(lists.map(async (l) => {
    try { return await loadList(l); } catch (e) { fail(`could not load the "${l.label}" map list`, e); return null; }
  }));
  loaded.filter(Boolean).forEach(render);
  wireFilter();
  document.body.dataset.ready = "1";
}

main().catch((e) => fail("Inside 695 Maps did not start", e));
