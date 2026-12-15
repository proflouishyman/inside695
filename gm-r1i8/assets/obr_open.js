/* "Open in Owlbear" (GM site only). One click loads a floor of a place into the open Owlbear scene through the GM extension's background page.
   Owlbear refuses to be framed, so this page opens (or reuses) the room in a NAMED window and posts the request to every frame of it
   (a cross-origin window still allows frames/length/postMessage). The extension answers with {type:"inside695/loaded"|"inside695/error"}.
   Contract: docs/tools/owlbear.md ("One-click loader"). Loud failure: no ack within the timeout shows FAILED with what to check.
   Exposes window.Inside695Obr = { openSheet, attach, ROOM_KEY, DEFAULT_ROOM, ORIGIN }. */
(function () {
  'use strict';
  var ORIGIN = 'https://proflouishyman.github.io';       /* the page's own origin (targetOrigin of the post; ack origin check) */
  var WIN_NAME = 'inside695-owlbear';
  var ROOM_KEY = 'inside695.owlbear.room';
  var DEFAULT_ROOM = 'https://www.owlbear.rodeo/room/NWo7xHP2f3oj/The%20Soupy%20Demo';
  var POLL_MS = 1000, FRESH_WAIT_MS = 40000, REUSE_WAIT_MS = 20000;
  var indexPromise = null;

  function roomUrl() { try { return localStorage.getItem(ROOM_KEY) || DEFAULT_ROOM; } catch (e) { return DEFAULT_ROOM; } }
  function setRoomUrl(u) { try { localStorage.setItem(ROOM_KEY, u); } catch (e) { /* unsaved: the next page load uses the default */ } }

  /* The GM maps index: which places/floors can be loaded. Rejects (shown to the caller) when it cannot be read. */
  function mapsIndex() {
    if (!indexPromise) {
      indexPromise = fetch('assets/maps/index.json', { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('assets/maps/index.json answered ' + r.status);
        return r.json();
      });
      indexPromise.catch(function () { indexPromise = null; });
    }
    return indexPromise;
  }

  /* Open or reuse the named room window. Returns {win, fresh}. window.open("", name) returns the existing window without navigating it;
     only a brand-new (same-origin about:blank) window is pointed at the room, so an open room is never reloaded. */
  function roomWindow(url) {
    var w = window.open('', WIN_NAME);
    if (!w) throw new Error('the browser blocked the Owlbear window (allow pop-ups for this site)');
    var fresh = false;
    try { fresh = w.location.href === 'about:blank'; } catch (e) { fresh = false; }   /* cross-origin = already navigated = existing room */
    if (fresh) w.location.href = url;
    return { win: w, fresh: fresh };
  }

  function post(w, msg) {
    var n = 0;
    try { n = w.length; } catch (e) { return 0; }
    var sent = 0;
    for (var i = 0; i < n; i++) { try { w.frames[i].postMessage(msg, ORIGIN); sent++; } catch (e) { /* a frame that is mid-navigation */ } }
    return sent;
  }

  /* Load floor `sheet` of `siteId`. onStatus(text, state) with state 'busy'|'ok'|'fail'. Resolves with the ack, rejects with Error on any failure. */
  function openSheet(siteId, sheet, onStatus) {
    return new Promise(function (resolve, reject) {
      var rw, done = false, timer, t0 = Date.now(), msg = { type: 'inside695/load', v: 1, site_id: siteId, sheet: sheet };
      function finish(ok, text, val) {
        if (done) return; done = true; clearInterval(timer); window.removeEventListener('message', onAck);
        onStatus(text, ok ? 'ok' : 'fail'); ok ? resolve(val) : reject(new Error(text));
      }
      function onAck(ev) {
        var d = ev.data;
        if (ev.origin !== ORIGIN || !d || d.site_id !== siteId || d.sheet !== sheet) return;
        if (d.type === 'inside695/loaded') finish(true, 'Loaded: ' + d.label + ' (' + d.party + '; players: ' + (d.focus === 'sent' ? 'camera sent to the party' : (d.focus || 'no focus reported')) + ')', d);
        else if (d.type === 'inside695/error') finish(false, 'FAILED: ' + d.reason, d);
      }
      try { rw = roomWindow(roomUrl()); } catch (e) { onStatus('FAILED: ' + e.message, 'fail'); reject(e); return; }
      var limit = rw.fresh ? FRESH_WAIT_MS : REUSE_WAIT_MS;
      window.addEventListener('message', onAck);
      onStatus(rw.fresh ? 'Loading… (opening the room)' : 'Loading…', 'busy');
      function tick() {
        if (Date.now() - t0 > limit) {
          finish(false, 'FAILED: no answer from Owlbear after ' + Math.round(limit / 1000) + ' s. Check: the room tab was opened by this button (a room you opened yourself cannot be reached), the Inside 695 Maps (GM) extension is installed and switched on (v1.1.0 or newer), and a scene is open in the room.', null);
          return;
        }
        post(rw.win, msg);
      }
      timer = setInterval(tick, POLL_MS);
      tick();
    });
  }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }

  /* Build the control for one place: a room-link field and one button per floor (only floors the GM maps index has). `current` = sheet to
     highlight. Returns an element, or null when the index has no such place (no button then). */
  function attach(host, siteId, current) {
    return mapsIndex().then(function (idx) {
      var site = idx.sites.filter(function (s) { return s.site_id === siteId; })[0];
      if (!site) return null;
      var box = el('div', 'obropen'), status = el('span', 'obrstatus', '');
      status.setAttribute('role', 'status');
      box.appendChild(el('b', '', 'Open in Owlbear: '));
      site.sheets.forEach(function (m) {
        var b = el('button', 'btn' + (m.sheet === current ? ' primary' : ''), 'Floor ' + m.sheet); b.type = 'button'; b.title = m.title; b.dataset.sheet = String(m.sheet);
        b.addEventListener('click', function () {
          b.disabled = true; status.className = 'obrstatus busy';
          openSheet(siteId, m.sheet, function (t, state) { status.textContent = t; status.className = 'obrstatus ' + state; })
            .catch(function (e) { console.error('Open in Owlbear failed', e); })
            .then(function () { b.disabled = false; });
        });
        box.appendChild(b);
      });
      box.appendChild(status);
      var det = el('details', 'obrroom'), sum = el('summary', '', 'room link'), inp = el('input'); inp.type = 'text'; inp.value = roomUrl(); inp.setAttribute('aria-label', 'Owlbear room link');
      inp.style.width = '28em'; inp.addEventListener('change', function () { setRoomUrl(inp.value.trim() || DEFAULT_ROOM); });
      det.appendChild(sum); det.appendChild(inp); box.appendChild(det);
      host.appendChild(box);
      return box;
    }).catch(function (e) { console.error('Open in Owlbear: maps index unavailable', e); var s = el('span', 'obrstatus fail', 'FAILED: the Owlbear map index could not be read (' + e.message + ')'); host.appendChild(s); return null; });
  }

  window.Inside695Obr = { openSheet: openSheet, attach: attach, ROOM_KEY: ROOM_KEY, DEFAULT_ROOM: DEFAULT_ROOM, ORIGIN: ORIGIN, post: post };
})();
