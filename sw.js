/* Service worker: offline support, plus a best-effort background check for due reminders. */
var CACHE = "birthday-book-v4";
var SHELL = ["./", "index.html", "style.css", "app.js", "ideas.js", "firebase-config.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Only app files, fonts and the Firebase code are cached. Sign-in and database calls always go to the network. */
function cacheable(url) {
  return url.origin === self.location.origin ||
    url.hostname === "www.gstatic.com" || url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com";
}
self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (!cacheable(url)) return;
  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && (res.ok || res.type === "opaque")) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return hit || (req.mode === "navigate" ? caches.match("index.html") : Response.error());
      });
      return hit || net;
    })
  );
});

/* ---- background reminders ---- */
function idb() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open("birthday-book", 1);
    r.onupgradeneeded = function () { r.result.createObjectStore("kv"); };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
}
function idbGet(k) {
  return idb().then(function (db) {
    return new Promise(function (res, rej) {
      var q = db.transaction("kv", "readonly").objectStore("kv").get(k);
      q.onsuccess = function () { res(q.result); };
      q.onerror = function () { rej(q.error); };
    });
  });
}
function idbSet(k, v) {
  return idb().then(function (db) {
    return new Promise(function (res, rej) {
      var tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(v, k);
      tx.oncomplete = res;
      tx.onerror = function () { rej(tx.error); };
    });
  });
}
function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
function occ(y, m, d) { if (m === 2 && d === 29 && !isLeap(y)) d = 28; return new Date(y, m - 1, d); }
function between(a, b) {
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
}
function dueOffsets(p, t) {
  var ys = [t.getFullYear(), t.getFullYear() + 1];
  return (p.offsets || [0, 1]).filter(function (n) {
    return ys.some(function (y) { return between(t, occ(y, p.m, p.d)) === n; });
  });
}
function evName(p) {
  var w = p.nick || p.name;
  return p.kind === "anniversary" ? w + "'s anniversary" : p.kind === "other" ? w + "'s " + (p.label || "event") : w + "'s birthday";
}
function text(p, n) {
  var plan = p.plan ? "Your plan: " + p.plan : "";
  if (n === 0) return { title: "Today is " + evName(p), body: plan || "Send your wishes." };
  return { title: evName(p) + " is " + (n === 1 ? "tomorrow" : "in " + n + " days"), body: plan || "A good time to plan a surprise." };
}
function checkBirthdays() {
  var now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate()), key = t.toDateString();
  return Promise.all([idbGet("people"), idbGet("sent")]).then(function (r) {
    var people = r[0] || [], sent = r[1] || {};
    if (sent.day !== key) sent = { day: key, keys: {} };
    var jobs = [];
    people.forEach(function (p) {
      dueOffsets(p, t).forEach(function (n) {
        var k = p.id + ":" + n;
        if (sent.keys[k]) return;
        var hm = String(p.time || "09:00").split(":");
        if (now.getHours() * 60 + now.getMinutes() < (+hm[0]) * 60 + (+hm[1])) return;
        var tx = text(p, n);
        sent.keys[k] = true;
        jobs.push(self.registration.showNotification(tx.title, { body: tx.body, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: "bd-" + k }));
      });
    });
    return Promise.all(jobs).then(function () { return jobs.length ? idbSet("sent", sent) : null; });
  });
}
self.addEventListener("periodicsync", function (e) {
  if (e.tag === "birthday-check") e.waitUntil(checkBirthdays());
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) { if ("focus" in list[i]) return list[i].focus(); }
      return self.clients.openWindow("./");
    })
  );
});
