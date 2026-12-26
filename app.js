import { firebaseConfig } from "./firebase-config.js";
import { quotes, ideas } from "./ideas.js";

const REL = ["Family", "Friend", "Colleague", "Other"];
const MON = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const OFFSET_CHOICES = [0, 1, 3, 7, 14, 30];
const LS_KEY = "birthday-book-v1";
const LS_ONLY = "bb-local-only";
const LS_DEF = "bb-defaults";
const FIREBASE_VERSION = "10.12.2";
const configured = !!(firebaseConfig && firebaseConfig.apiKey && !/^PASTE/.test(firebaseConfig.apiKey));

let people = [];
let loading = true;
let mode = "local";            // "local" | "cloud"
let user = null;               // { uid, email, name } when signed in
let cloud = null;              // { authM, fsM, auth, db }
let store = null;
let unsub = null;
let editing = null, filter = "All", query = "", confirmDel = null, lastKey = "";
let formOffs = new Set();
let authMode = "in";
let importHidden = false;

const $ = (id) => document.getElementById(id);
function h(tag, attrs) {
  const e = document.createElement(tag);
  attrs = attrs || {};
  Object.keys(attrs).forEach((k) => {
    const v = attrs[k];
    if (v === null || v === undefined || v === false) return;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.indexOf("on") === 0) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  });
  (function add(list) {
    for (const c of list) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) add(c);
      else e.append(c.nodeType ? c : document.createTextNode(c));
    }
  })(Array.prototype.slice.call(arguments, 2));
  return e;
}

/* ---------- dates ---------- */
const today0 = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (m, y) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
function occurrence(year, m, d) { if (m === 2 && d === 29 && !isLeap(year)) d = 28; return new Date(year, m - 1, d); }
function nextOcc(p, t) {
  let o = occurrence(t.getFullYear(), p.m, p.d);
  if (o < t) o = occurrence(t.getFullYear() + 1, p.m, p.d);
  return o;
}
const daysBetween = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
const whenLabel = (n) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : "in " + n + " days");
const fmtDate = (o) => o.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const pad = (n) => (n < 10 ? "0" : "") + n;
const ymd = (o) => o.getFullYear() + pad(o.getMonth() + 1) + pad(o.getDate());
function fmtTime(hhmm) {
  const [hh, mm] = hhmm.split(":").map(Number);
  return new Date(2000, 0, 1, hh, mm).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
function offsetLabel(n) {
  if (n === 0) return "On the day";
  if (n === 1) return "1 day before";
  if (n % 7 === 0 && n <= 28) return n / 7 === 1 ? "1 week before" : n / 7 + " weeks before";
  if (n === 30) return "1 month before";
  return n + " days before";
}
function enrich(list, t) {
  return list.map((p) => {
    const o = nextOcc(p, t);
    return { p, o, days: daysBetween(t, o), turning: p.y ? o.getFullYear() - p.y : null };
  }).sort((a, b) => a.days - b.days || a.p.name.localeCompare(b.p.name));
}

/* ---------- people ---------- */
const disp = (p) => p.nick || p.name;
function normalize(p) {
  const offs = Array.isArray(p.offsets) ? p.offsets.map(Number).filter((n) => n >= 0 && n <= 365) : [0, 1];
  return {
    id: String(p.id),
    name: String(p.name || "").slice(0, 80),
    nick: String(p.nick || "").slice(0, 40),
    rel: REL.indexOf(p.rel) >= 0 ? p.rel : "Other",
    d: p.d | 0, m: p.m | 0, y: p.y ? p.y | 0 : null,
    note: String(p.note || "").slice(0, 300),
    time: /^\d\d:\d\d$/.test(p.time || "") ? p.time : "09:00",
    offsets: Array.from(new Set(offs)).sort((a, b) => a - b),
    plan: String(p.plan || "").slice(0, 400),
  };
}
const rec = (p) => { const r = Object.assign({}, p); delete r.id; return r; };
const newId = () => "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- IndexedDB mirror, so the service worker can read the list ---------- */
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("birthday-book", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const idbSet = (k, v) => idb().then((db) => new Promise((res, rej) => {
  const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(v, k);
  tx.oncomplete = res; tx.onerror = () => rej(tx.error);
}));
const idbGet = (k) => idb().then((db) => new Promise((res, rej) => {
  const q = db.transaction("kv", "readonly").objectStore("kv").get(k);
  q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
}));
const mirror = () => idbSet("people", people).catch(() => {});

/* ---------- local storage mode ---------- */
function loadLocal() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
    return Array.isArray(v) ? v.filter((p) => p && p.name).map((p) => normalize(Object.assign({ id: newId() }, p))) : [];
  } catch (e) { return []; }
}
function persistLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(people)); } catch (e) { toast("Could not save on this phone. Storage may be full."); }
  mirror();
}
function localStore() {
  return {
    save(p) {
      const i = people.findIndex((x) => x.id === p.id);
      if (i >= 0) people[i] = p; else people.push(p);
      persistLocal(); render(); return Promise.resolve();
    },
    remove(id) { people = people.filter((x) => x.id !== id); persistLocal(); render(); return Promise.resolve(); },
  };
}
function enterLocal() {
  mode = "local"; user = null; loading = false;
  if (unsub) { unsub(); unsub = null; }
  people = loadLocal(); store = localStore();
  show("main"); mirror(); render();
}

/* ---------- cloud mode (Firebase free plan) ---------- */
async function startCloud() {
  const base = "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/";
  const [appM, authM, fsM] = await Promise.all([
    import(base + "firebase-app.js"), import(base + "firebase-auth.js"), import(base + "firebase-firestore.js"),
  ]);
  const app = appM.initializeApp(firebaseConfig);
  const auth = authM.getAuth(app);
  let db;
  try {
    db = fsM.initializeFirestore(app, { localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() }) });
  } catch (e) { db = fsM.getFirestore(app); }
  cloud = { authM, fsM, auth, db };
  authM.onAuthStateChanged(auth, onUser);
}
function onUser(u) {
  if (unsub) { unsub(); unsub = null; }
  if (!u) {
    mode = "cloud"; user = null; people = []; store = null; loading = false;
    mirror(); show("auth"); setAuthMode("in"); return;
  }
  mode = "cloud"; user = { uid: u.uid, email: u.email || "", name: u.displayName || "" };
  people = []; loading = true; importHidden = false;
  show("main"); render();
  const { fsM, db } = cloud;
  const col = fsM.collection(db, "users", u.uid, "people");
  unsub = fsM.onSnapshot(col, (snap) => {
    people = snap.docs.map((d) => normalize(Object.assign({ id: d.id }, d.data())));
    loading = false; mirror(); render(); notifyDue();
  }, () => { loading = false; render(); toast("Could not load your birthdays. Check your internet and rules setup."); });
  store = {
    save(p) { return fsM.setDoc(fsM.doc(db, "users", u.uid, "people", p.id), rec(p)); },
    remove(id) { return fsM.deleteDoc(fsM.doc(db, "users", u.uid, "people", id)); },
  };
}
async function doSignOut() {
  try {
    if (unsub) { unsub(); unsub = null; }
    await cloud.authM.signOut(cloud.auth);
    await idbSet("people", []);
    await cloud.fsM.terminate(cloud.db);
    await cloud.fsM.clearIndexedDbPersistence(cloud.db);
  } catch (e) { /* reload below anyway */ }
  location.reload();
}
function goSignIn() { try { localStorage.removeItem(LS_ONLY); } catch (e) {} location.reload(); }

/* ---------- auth screen ---------- */
function show(view) { $("auth").hidden = view !== "auth"; $("main").hidden = view !== "main"; }
function setAuthMode(m) {
  authMode = m;
  $("tab-in").setAttribute("aria-pressed", String(m === "in"));
  $("tab-up").setAttribute("aria-pressed", String(m === "up"));
  $("auth-name-wrap").hidden = m !== "up";
  $("a-pass-hint").hidden = m !== "up";
  $("auth-forgot").hidden = m !== "in";
  $("auth-submit").textContent = m === "up" ? "Create account" : "Sign in";
  $("a-pass").setAttribute("autocomplete", m === "up" ? "new-password" : "current-password");
  $("auth-err").hidden = true;
}
function authErr(msg) { const e = $("auth-err"); e.textContent = msg; e.hidden = !msg; }
function friendly(e) {
  const c = (e && e.code) || "";
  if (/invalid-credential|wrong-password|user-not-found/.test(c)) return "The email or password is not correct.";
  if (/email-already-in-use/.test(c)) return "An account with this email already exists. Sign in instead.";
  if (/weak-password/.test(c)) return "Use a password with at least 6 characters.";
  if (/invalid-email/.test(c)) return "Enter a valid email address.";
  if (/network-request-failed/.test(c)) return "No internet connection. Try again when you are online.";
  if (/too-many-requests/.test(c)) return "Too many attempts. Wait a few minutes and try again.";
  if (/unauthorized-domain/.test(c)) return "This website address is not added in Firebase yet. See step 5 of the setup guide.";
  if (/operation-not-allowed/.test(c)) return "This sign-in method is not turned on in Firebase yet. See step 2 of the setup guide.";
  if (/popup-closed|cancelled-popup/.test(c)) return "";
  return "Something went wrong. Please try again.";
}
async function onAuthSubmit(ev) {
  ev.preventDefault();
  const email = $("a-email").value.trim(), pass = $("a-pass").value, name = $("a-name").value.trim();
  if (!email) return authErr("Enter your email.");
  if (pass.length < 6) return authErr("Use a password with at least 6 characters.");
  if (authMode === "up" && !name) return authErr("Enter your name.");
  authErr(""); $("auth-submit").disabled = true;
  try {
    const { authM, auth } = cloud;
    if (authMode === "up") {
      const cred = await authM.createUserWithEmailAndPassword(auth, email, pass);
      await authM.updateProfile(cred.user, { displayName: name });
      if (user) { user.name = name; renderAcct(); }
    } else {
      await authM.signInWithEmailAndPassword(auth, email, pass);
    }
  } catch (e) { authErr(friendly(e)); }
  finally { $("auth-submit").disabled = false; }
}
async function onGoogle() {
  authErr("");
  try { await cloud.authM.signInWithPopup(cloud.auth, new cloud.authM.GoogleAuthProvider()); }
  catch (e) { authErr(friendly(e)); }
}
async function onForgot() {
  const email = $("a-email").value.trim();
  if (!email) return authErr("Enter your email above, then tap Forgot password.");
  try { await cloud.authM.sendPasswordResetEmail(cloud.auth, email); authErr(""); toast("Password reset email sent. Check your inbox."); }
  catch (e) { authErr(friendly(e)); }
}

/* ---------- reminders ---------- */
function dueOffsets(p, t) {
  const ys = [t.getFullYear(), t.getFullYear() + 1];
  return p.offsets.filter((n) => ys.some((y) => daysBetween(t, occurrence(y, p.m, p.d)) === n));
}
function reminderText(p, n) {
  const who = disp(p);
  const plan = p.plan ? "Your plan: " + p.plan : "";
  if (n === 0) return { title: "Today is " + who + "'s birthday", body: plan || "Send your wishes." };
  return { title: who + "'s birthday is " + (n === 1 ? "tomorrow" : "in " + n + " days"), body: plan || "A good time to plan a surprise." };
}
const remindersOn = () => "Notification" in window && Notification.permission === "granted";
async function notifyDue() {
  if (!remindersOn() || !("serviceWorker" in navigator) || loading) return;
  try {
    const now = new Date(), t = today0(), key = t.toDateString();
    let sent = (await idbGet("sent")) || {};
    if (sent.day !== key) sent = { day: key, keys: {} };
    const reg = await navigator.serviceWorker.ready;
    let changed = false;
    for (const p of people) {
      for (const n of dueOffsets(p, t)) {
        const k = p.id + ":" + n;
        if (sent.keys[k]) continue;
        const [hh, mm] = p.time.split(":").map(Number);
        if (now.getHours() * 60 + now.getMinutes() < hh * 60 + mm) continue;
        const tx = reminderText(p, n);
        await reg.showNotification(tx.title, { body: tx.body, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: "bd-" + k });
        sent.keys[k] = true; changed = true;
      }
    }
    if (changed) await idbSet("sent", sent);
  } catch (e) { /* best effort */ }
}
function updateRemindUi() {
  const btn = $("remind-btn"), hint = $("remind-hint");
  if (!("Notification" in window)) {
    btn.hidden = true;
    hint.textContent = "This browser cannot show notifications. Use Add all to calendar for reminders that work even when the app is closed.";
    return;
  }
  const perm = Notification.permission;
  btn.textContent = perm === "granted" ? "Notifications are on" : perm === "denied" ? "Notifications are blocked" : "Turn on notifications";
  btn.disabled = perm !== "unknown" && perm !== "default";
  hint.textContent = perm === "denied"
    ? "Allow notifications for this app in your phone settings to turn them on."
    : "Notifications appear at the time you chose when the app is open, and about once a day in the background if Android allows it. For reminders that never miss, tap Add all to calendar. Your calendar app then alerts you even when this app is closed.";
}
async function enableReminders() {
  const perm = await Notification.requestPermission();
  updateRemindUi();
  if (perm !== "granted") { toast("Notifications are not allowed yet."); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg.periodicSync) await reg.periodicSync.register("birthday-check", { minInterval: 6 * 60 * 60 * 1000 });
  } catch (e) { /* not supported */ }
  toast("Notifications are on"); notifyDue();
}

/* ---------- calendar file (.ics): works with the app closed ---------- */
const icsEsc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = (line) => { const out = []; while (line.length > 73) { out.push(line.slice(0, 73)); line = " " + line.slice(73); } out.push(line); return out.join("\r\n"); };
function icsFor(list) {
  const n = new Date(), t = today0();
  const stamp = n.getUTCFullYear() + pad(n.getUTCMonth() + 1) + pad(n.getUTCDate()) + "T" + pad(n.getUTCHours()) + pad(n.getUTCMinutes()) + pad(n.getUTCSeconds()) + "Z";
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//My Birthday Book//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Birthdays"];
  list.forEach((p) => {
    const o = nextOcc(p, t), end = new Date(o.getFullYear(), o.getMonth(), o.getDate() + 1);
    const [hh, mm] = p.time.split(":").map(Number);
    const desc = [p.rel, p.plan ? "Plan: " + p.plan : "", p.note].filter(Boolean).join(". ");
    L.push("BEGIN:VEVENT", "UID:" + p.id + "@birthday-book", "DTSTAMP:" + stamp,
      "DTSTART;VALUE=DATE:" + ymd(o), "DTEND;VALUE=DATE:" + ymd(end),
      "RRULE:FREQ=YEARLY" + (p.m === 2 && p.d === 29 ? ";BYMONTH=2;BYMONTHDAY=-1" : ""),
      "SUMMARY:" + icsEsc(disp(p) + "'s birthday"), "DESCRIPTION:" + icsEsc(desc), "TRANSP:TRANSPARENT");
    p.offsets.forEach((k) => {
      const mins = k * 1440 - (hh * 60 + mm);
      L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsEsc(reminderText(p, k).title),
        "TRIGGER:" + (mins > 0 ? "-PT" + mins + "M" : "PT" + -mins + "M"), "END:VALARM");
    });
    L.push("END:VEVENT");
  });
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function exportCal(list, name) {
  if (!list.length) return toast("Add a birthday first.");
  download(name, icsFor(list), "text/calendar");
  toast("Open the downloaded file and choose Calendar to add the reminders.");
}

/* ---------- toast and sheet ---------- */
let toastTimer;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 4200);
}
let lastFocus = null;
function openSheet(title, nodes) {
  lastFocus = document.activeElement;
  $("sheet-title").textContent = title;
  $("sheet-body").replaceChildren(...[].concat(nodes));
  $("backdrop").hidden = false;
  $("sheet-title").focus();
}
function closeSheet() {
  $("backdrop").hidden = true;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied"); return; } catch (e) { /* fall back */ }
  const ta = h("textarea", { style: "position:fixed;opacity:0" }); ta.value = text; document.body.append(ta); ta.select();
  try { document.execCommand("copy"); toast("Copied"); } catch (e) { toast("Could not copy. Select the text and copy it."); }
  ta.remove();
}
async function shareText(text) {
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  copyText(text);
}

/* ---------- wishes and ideas ---------- */
function openWish(p) {
  const x = enrich([p], today0())[0];
  const list = quotes({ name: p.name, nick: p.nick, age: x.turning, rel: p.rel });
  let i = 0;
  const ta = h("textarea", { "aria-label": "Message" });
  ta.value = list[0];
  const wa = h("a", { class: "btn", target: "_blank", rel: "noopener", text: "WhatsApp" });
  const upd = () => { wa.href = "https://wa.me/?text=" + encodeURIComponent(ta.value); };
  ta.addEventListener("input", upd); upd();
  openSheet("Wish " + disp(p), [
    h("p", { class: "hint", text: x.turning ? "Written for " + disp(p) + ", turning " + x.turning + ". You can edit it before sending." : "Add the birth year to get wishes written for their age." }),
    ta,
    h("div", { class: "actions" },
      h("button", { class: "btn primary", type: "button", text: "Share", onclick: () => shareText(ta.value) }),
      wa,
      h("button", { class: "btn", type: "button", text: "Copy", onclick: () => copyText(ta.value) }),
      h("button", { class: "btn", type: "button", text: "Another message", onclick: () => { i = (i + 1) % list.length; ta.value = list[i]; upd(); } })),
  ]);
}
function openIdeas(c) {
  let list = ideas(c);
  const ul = h("ul", { class: "ideas" });
  const draw = () => {
    ul.textContent = "";
    list.forEach((t) => ul.append(h("li", null, h("span", { text: t }),
      h("button", { class: "link", type: "button", text: "Use this", onclick: () => { c.onPick(t); closeSheet(); } }))));
  };
  draw();
  openSheet("Surprise ideas for " + c.label, [ul,
    h("div", { class: "actions" }, h("button", { class: "btn", type: "button", text: "Show other ideas", onclick: () => { list = ideas(c); draw(); } }))]);
}
function ideasForPerson(p) {
  const x = enrich([p], today0())[0];
  openIdeas({
    name: p.name, nick: p.nick, rel: p.rel, age: x.turning, label: disp(p),
    onPick: (t) => {
      const np = normalize(Object.assign({}, p, { plan: p.plan ? p.plan + "\n" + t : t }));
      store.save(np).catch(() => toast("Could not save the plan."));
      toast("Added to your plan for " + disp(p));
    },
  });
}

/* ---------- add / edit form ---------- */
function getDefaults() {
  try { const d = JSON.parse(localStorage.getItem(LS_DEF) || "null"); if (d && /^\d\d:\d\d$/.test(d.time) && Array.isArray(d.offs)) return d; } catch (e) {}
  return { time: "09:00", offs: [0, 1] };
}
function renderOffs() {
  const box = $("f-offs");
  box.textContent = "";
  Array.from(new Set(OFFSET_CHOICES.concat(Array.from(formOffs)))).sort((a, b) => a - b).forEach((n) => {
    box.append(h("button", { class: "chip", type: "button", "aria-pressed": String(formOffs.has(n)), text: offsetLabel(n),
      onclick: () => { if (formOffs.has(n)) formOffs.delete(n); else formOffs.add(n); renderOffs(); } }));
  });
  updateSum();
}
function currentOffsets() {
  const s = new Set(formOffs);
  if ($("f-count").checked) {
    const k = Math.max(2, Math.min(60, parseInt($("f-from").value, 10) || 7));
    for (let i = 0; i <= k; i++) s.add(i);
  }
  return Array.from(s).sort((a, b) => a - b);
}
function updateSum() {
  const o = currentOffsets(), box = $("f-sum");
  box.textContent = "";
  if (!o.length) { box.textContent = "No reminders. The birthday still shows in your list."; return; }
  const labels = o.slice(0, 6).map(offsetLabel).join(", ") + (o.length > 6 ? " and " + (o.length - 6) + " more" : "");
  box.append(h("strong", { text: o.length + (o.length === 1 ? " reminder" : " reminders") }), " at " + fmtTime($("f-time").value || "09:00") + ": " + labels);
}
function openForm(p) {
  const def = getDefaults();
  editing = p ? p.id : null;
  $("form-title").textContent = p ? "Edit birthday" : "Add a birthday";
  $("f-name").value = p ? p.name : "";
  $("f-nick").value = p ? p.nick : "";
  $("f-rel").value = p ? p.rel : "Friend";
  $("f-day").value = p ? p.d : "";
  $("f-month").value = p ? p.m : "1";
  $("f-year").value = p && p.y ? p.y : "";
  $("f-time").value = p ? p.time : def.time;
  formOffs = new Set(p ? p.offsets : def.offs);
  $("f-count").checked = false; $("f-from").value = "7"; $("f-custom").value = "";
  $("f-plan").value = p ? p.plan : "";
  $("f-note").value = p ? p.note : "";
  $("form-err").hidden = true;
  renderOffs();
  $("form-panel").hidden = false; $("add-btn").hidden = true;
  $("f-name").focus();
  $("form-panel").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function closeForm() { editing = null; $("form-panel").hidden = true; $("add-btn").hidden = false; }
function showErr(msg) { const e = $("form-err"); e.textContent = msg; e.hidden = false; }
function onSave(ev) {
  ev.preventDefault();
  const name = $("f-name").value.trim();
  const d = parseInt($("f-day").value, 10), m = parseInt($("f-month").value, 10);
  const yRaw = $("f-year").value.trim(), y = yRaw ? parseInt(yRaw, 10) : null;
  const now = new Date();
  if (!name) return showErr("Enter a name.");
  if (!d || d < 1 || d > daysIn(m, 2000)) return showErr("Enter a valid day for " + MON[m - 1] + ".");
  if (yRaw) {
    if (!y || y < 1900 || y > now.getFullYear()) return showErr("Enter a birth year between 1900 and " + now.getFullYear() + ", or leave it empty.");
    if (d > daysIn(m, y)) return showErr(MON[m - 1] + " " + y + " has only " + daysIn(m, y) + " days.");
    if (new Date(y, m - 1, d) > now) return showErr("That birth date is in the future.");
  }
  if (!$("f-time").value) return showErr("Choose a time for the reminders.");
  const p = normalize({
    id: editing || newId(), name, nick: $("f-nick").value.trim(), rel: $("f-rel").value, d, m, y,
    note: $("f-note").value.trim(), time: $("f-time").value, offsets: currentOffsets(), plan: $("f-plan").value.trim(),
  });
  try { localStorage.setItem(LS_DEF, JSON.stringify({ time: p.time, offs: Array.from(formOffs) })); } catch (e) {}
  store.save(p).catch(() => toast("Could not save. Check your internet and try again."));
  toast(editing ? "Saved changes to " + name : "Added " + name);
  closeForm();
}

/* ---------- main screen ---------- */
function renderAcct() {
  const box = $("acct"); box.textContent = "";
  if (mode === "cloud" && user) {
    box.append(h("span", null, "Signed in as ", h("strong", { text: user.name || user.email })),
      h("button", { class: "link", type: "button", text: "Sign out", onclick: doSignOut }));
  } else if (configured) {
    box.append(h("span", { text: "This phone only" }), h("button", { class: "link", type: "button", text: "Sign in to sync", onclick: goSignIn }));
  } else {
    box.append(h("span", { text: "This phone only. Cloud sync is not set up yet." }));
  }
}
function itemEl(x, example) {
  const p = x.p, isToday = x.days === 0;
  const sub = (x.turning ? "Turns " + x.turning + " · " : "") + fmtDate(x.o);
  const remLine = p.offsets.length ? "Reminders at " + fmtTime(p.time) + ": " + p.offsets.slice(0, 4).map(offsetLabel).join(", ").toLowerCase() + (p.offsets.length > 4 ? " +" + (p.offsets.length - 4) + " more" : "") : "";
  let tools = null;
  if (!example) {
    tools = h("div", { class: "tools" },
      confirmDel === p.id
        ? [h("span", { class: "confirm", text: "Delete " + p.name + "?" }),
           h("button", { class: "link danger", type: "button", text: "Yes, delete", onclick: () => {
             confirmDel = null; store.remove(p.id).catch(() => toast("Could not delete. Try again.")); toast("Deleted " + p.name); } }),
           h("button", { class: "link", type: "button", text: "Keep", onclick: () => { confirmDel = null; render(); } })]
        : [h("button", { class: "link", type: "button", text: "Wish and share", onclick: () => openWish(p) }),
           h("button", { class: "link", type: "button", text: "Surprise ideas", onclick: () => ideasForPerson(p) }),
           h("button", { class: "link", type: "button", text: "Calendar", onclick: () => exportCal([p], disp(p).replace(/[^\w-]+/g, "_") + "-birthday.ics") }),
           h("button", { class: "link", type: "button", text: "Edit", onclick: () => openForm(p) }),
           h("button", { class: "link danger", type: "button", text: "Delete", onclick: () => { confirmDel = p.id; render(); } })]);
  }
  return h("li", { class: "item" + (isToday ? " today" : "") + (example ? " ex" : "") },
    h("div", { class: "leaf" + (isToday ? " now" : "") }, h("span", { class: "mo", text: MON[p.m - 1].slice(0, 3) }), h("span", { class: "dy", text: String(p.d) })),
    h("div", { class: "who" },
      h("div", null, h("span", { class: "name", text: p.name }), p.nick ? h("span", { class: "aka", text: " (" + p.nick + ")" }) : null, p.rel ? h("span", { class: "rel", text: p.rel }) : null),
      h("div", { class: "sub", text: sub }),
      remLine && !example ? h("div", { class: "sub", text: remLine }) : null,
      p.plan ? h("div", { class: "plan" }, h("b", { text: "Plan: " }), p.plan) : null,
      p.note ? h("div", { class: "note", text: p.note }) : null),
    h("span", { class: "when", text: whenLabel(x.days) }),
    tools);
}
function render() {
  const t = today0();
  lastKey = t.toDateString();
  $("today-line").textContent = t.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  renderAcct();
  const all = enrich(people, t);
  const sum = $("summary"); sum.textContent = "";
  if (loading) sum.textContent = "Loading your birthdays…";
  else if (!all.length) sum.textContent = "Nothing saved yet.";
  else { sum.append(people.length + (people.length === 1 ? " person" : " people") + " · Next: ", h("strong", { text: disp(all[0].p) }), " " + whenLabel(all[0].days).toLowerCase()); }
  $("search").hidden = !people.length; $("backup-btn").hidden = !people.length; $("cal-all-btn").hidden = !people.length;
  $("foot").textContent = mode === "cloud"
    ? "Saved privately in your account and kept on this phone for offline use. Only you can open it."
    : "Saved on this phone only. Use Back up now and then so you never lose your list.";

  // birthdays found on this phone while signed in
  const local = mode === "cloud" && user ? loadLocal() : [];
  let skip = false; try { skip = !!localStorage.getItem("bb-imported-" + (user && user.uid)); } catch (e) {}
  $("import-bar").hidden = !(local.length && !skip && !importHidden && !loading);
  $("import-text").textContent = local.length + " saved on this phone from before you signed in. Add them to your account so they sync to all your devices.";

  // today's reminders
  const tl = $("today-list"); tl.textContent = "";
  const due = [];
  people.forEach((p) => dueOffsets(p, t).forEach((n) => due.push({ p, n })));
  due.sort((a, b) => a.n - b.n);
  due.forEach(({ p, n }) => {
    const tx = reminderText(p, n);
    tl.append(h("li", null, h("strong", { text: tx.title }), n > 0 && p.plan ? " · " + p.plan : "", " ",
      n === 0 ? h("button", { class: "link", type: "button", text: "Send wishes", onclick: () => openWish(p) }) : null));
  });
  $("today-card").hidden = !due.length || loading;

  const chips = $("chips"); chips.hidden = !people.length; chips.textContent = "";
  ["All"].concat(REL).forEach((r) => chips.append(h("button", { class: "chip", type: "button", "aria-pressed": String(filter === r), text: r, onclick: () => { filter = r; render(); } })));

  const list = $("list"); list.textContent = "";
  if (loading) return;
  if (!people.length) {
    const ex = [["Priya", "Friend", 3, 1995], ["Karthik", "Colleague", 12, null], ["Grandpa", "Family", 41, 1948]].map((r) => {
      const o = new Date(t.getFullYear(), t.getMonth(), t.getDate() + r[2]);
      const p = normalize({ id: "x" + r[0], name: r[0], rel: r[1], d: o.getDate(), m: o.getMonth() + 1, y: r[3] });
      return { p, o, days: r[2], turning: r[3] ? o.getFullYear() - r[3] : null };
    });
    list.append(h("div", { class: "empty" }, h("h2", { text: "No birthdays yet" }),
      h("p", { text: "Add the people you want to remember. Each one is saved once and comes back every year on its date." }),
      h("p", { class: "tag", style: "margin-top:12px", text: "Examples, not saved" })),
      h("ul", { class: "list", style: "margin-top:10px" }, ex.map((x) => itemEl(x, true))));
    return;
  }
  const q = query.trim().toLowerCase();
  const shown = all.filter((x) => (filter === "All" || x.p.rel === filter) && (!q || (x.p.name + " " + x.p.nick).toLowerCase().indexOf(q) >= 0));
  if (!shown.length) { list.append(h("p", { class: "summary", text: "No one matches. Try another name or relation." })); return; }
  [["Today", 0, 0], ["This week", 1, 7], ["Next 30 days", 8, 30], ["Later", 31, 400]].forEach((g) => {
    const rows = shown.filter((x) => x.days >= g[1] && x.days <= g[2]);
    if (!rows.length) return;
    list.append(h("section", { class: "group" }, h("h2", null, h("span", { text: g[0] }), h("span", { text: String(rows.length) })),
      h("ul", { class: "list" }, rows.map((x) => itemEl(x, false)))));
  });
}

/* ---------- backup, restore, import ---------- */
function backup() {
  const d = today0();
  download("birthdays-" + ymd(d) + ".json", JSON.stringify({ app: "birthday-book", version: 2, people }, null, 2), "application/json");
  toast("Backup saved to your downloads");
}
function restore(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      const list = Array.isArray(data) ? data : data.people;
      if (!Array.isArray(list)) throw new Error("bad");
      let n = 0;
      list.forEach((p) => {
        if (!p || typeof p.name !== "string" || !(p.d >= 1 && p.d <= 31) || !(p.m >= 1 && p.m <= 12)) return;
        store.save(normalize(Object.assign({}, p, { id: typeof p.id === "string" && p.id ? p.id : newId() }))).catch(() => {}); n++;
      });
      toast("Restored " + n + " birthdays");
    } catch (e) { toast("That file is not a Birthday Book backup."); }
  };
  r.readAsText(file);
}
function importLocal() {
  const local = loadLocal();
  local.forEach((p) => store.save(p).catch(() => {}));
  try { localStorage.setItem("bb-imported-" + user.uid, "1"); } catch (e) {}
  toast("Added " + local.length + " birthdays to your account");
  render();
}

/* ---------- start ---------- */
function build() {
  REL.forEach((r) => $("f-rel").append(h("option", { value: r, text: r })));
  MON.forEach((m, i) => $("f-month").append(h("option", { value: String(i + 1), text: m })));
  $("f-rel").value = "Friend";
}
function wire() {
  $("add-btn").addEventListener("click", () => openForm(null));
  $("cancel-btn").addEventListener("click", closeForm);
  $("form").addEventListener("submit", onSave);
  $("search").addEventListener("input", (e) => { query = e.target.value; render(); });
  $("backup-btn").addEventListener("click", backup);
  $("restore-btn").addEventListener("click", () => $("restore-file").click());
  $("restore-file").addEventListener("change", (e) => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ""; });
  $("remind-btn").addEventListener("click", enableReminders);
  $("cal-all-btn").addEventListener("click", () => exportCal(people, "birthdays.ics"));
  $("f-time").addEventListener("input", updateSum);
  $("f-count").addEventListener("change", updateSum);
  $("f-from").addEventListener("input", updateSum);
  $("f-custom-add").addEventListener("click", () => {
    const n = parseInt($("f-custom").value, 10);
    if (!n || n < 1 || n > 365) return toast("Enter a number of days between 1 and 365.");
    formOffs.add(n); $("f-custom").value = ""; renderOffs();
  });
  $("f-ideas").addEventListener("click", () => {
    const y = parseInt($("f-year").value, 10), m = parseInt($("f-month").value, 10), d = parseInt($("f-day").value, 10);
    let age = null;
    if (y && m && d) { const o = nextOcc({ m, d }, today0()); age = o.getFullYear() - y; }
    openIdeas({ name: $("f-name").value.trim(), nick: $("f-nick").value.trim(), rel: $("f-rel").value, age,
      label: $("f-nick").value.trim() || $("f-name").value.trim() || "them",
      onPick: (t) => { const ta = $("f-plan"); ta.value = ta.value ? ta.value + "\n" + t : t; } });
  });
  $("import-yes").addEventListener("click", importLocal);
  $("import-no").addEventListener("click", () => { importHidden = true; render(); });
  $("sheet-close").addEventListener("click", closeSheet);
  $("backdrop").addEventListener("click", (e) => { if (e.target === $("backdrop")) closeSheet(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("backdrop").hidden) closeSheet(); else if (!$("form-panel").hidden) closeForm();
  });
  $("tab-in").addEventListener("click", () => setAuthMode("in"));
  $("tab-up").addEventListener("click", () => setAuthMode("up"));
  $("auth-form").addEventListener("submit", onAuthSubmit);
  $("auth-google").addEventListener("click", onGoogle);
  $("auth-forgot").addEventListener("click", onForgot);
  $("auth-local").addEventListener("click", () => { try { localStorage.setItem(LS_ONLY, "1"); } catch (e) {} enterLocal(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { if (today0().toDateString() !== lastKey) render(); notifyDue(); } });
  setInterval(() => { if (!$("main").hidden) { if (today0().toDateString() !== lastKey) render(); notifyDue(); } }, 60000);
}
async function init() {
  build(); wire();
  let localOnly = false;
  try { localOnly = !!localStorage.getItem(LS_ONLY); } catch (e) {}
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
  updateRemindUi();
  if (!configured || localOnly) { enterLocal(); notifyDue(); return; }
  show("main"); render();
  try { await startCloud(); }
  catch (e) { enterLocal(); toast("Could not reach the sign-in service. Showing this phone's list for now."); }
}
init();
