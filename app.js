import { firebaseConfig } from "./firebase-config.js";
import { quotes, ideas } from "./ideas.js";

const REL = ["Family", "Friend", "Colleague", "Other"];
const MON = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const KINDS = ["birthday", "anniversary", "other"];
const OFFSET_CHOICES = [0, 1, 3, 7, 14, 30];
const LS_KEY = "birthday-book-v1";
const LS_ONLY = "bb-local-only";
const LS_DEF = "bb-defaults";
const FIREBASE_VERSION = "10.12.2";
const configured = !!(firebaseConfig && firebaseConfig.apiKey && !/^PASTE/.test(firebaseConfig.apiKey));

/* Android app (Capacitor) support. In a normal browser these are all null and the web paths are used. */
const cap = window.Capacitor;
const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
const plug = (n) => (cap && cap.Plugins && cap.Plugins[n]) || null;

let people = [];
let loading = true;
let mode = "local";            // "local" | "cloud"
let user = null;               // { uid, email, name } when signed in
let cloud = null;              // { authM, fsM, auth, db }
let store = null;
let unsub = null;
let tab = "home";
let editing = null, formPhoto = "", formOffs = new Set();
let filter = "All", groupFilter = "", kindFilter = "all", query = "", confirmDel = null, lastKey = "";
let authMode = "in";
let importHidden = false;
const t0 = new Date();
let calY = t0.getFullYear(), calM = t0.getMonth(), calSel = null;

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
function lastPassed(p, t) {
  let o = occurrence(t.getFullYear(), p.m, p.d);
  if (!(o < t)) o = occurrence(t.getFullYear() - 1, p.m, p.d);
  return { o, days: daysBetween(o, t) };
}
const daysBetween = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
const whenLabel = (n) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : "in " + n + " days");
const relBadge = (n) => (n >= 0 ? whenLabel(n) : n === -1 ? "Yesterday" : -n + " days ago");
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

/* ---------- entries (birthdays, anniversaries, other yearly events) ---------- */
const disp = (p) => p.nick || p.name;
const evName = (p) => {
  const w = disp(p);
  return p.kind === "anniversary" ? w + "'s anniversary" : p.kind === "other" ? w + "'s " + (p.label || "event") : w + "'s birthday";
};
const kindTag = (p) => (p.kind === "anniversary" ? "Anniversary" : p.kind === "other" ? p.label || "Event" : "");
function countText(p, n, past) {
  if (n === null || n <= 0) return "";
  if (p.kind === "birthday") return (past ? "Turned " : "Turns ") + n;
  return n + (n === 1 ? " year" : " years");
}
function subText(p, o, past) {
  return [kindTag(p), countText(p, p.y ? o.getFullYear() - p.y : null, past), fmtDate(o)].filter(Boolean).join(" · ");
}
function normalize(p) {
  const offs = Array.isArray(p.offsets) ? p.offsets.map(Number).filter((n) => n >= 0 && n <= 365) : [0, 1];
  return {
    id: String(p.id),
    kind: KINDS.indexOf(p.kind) >= 0 ? p.kind : "birthday",
    label: String(p.label || "").slice(0, 40),
    name: String(p.name || "").slice(0, 80),
    nick: String(p.nick || "").slice(0, 40),
    rel: REL.indexOf(p.rel) >= 0 ? p.rel : "Other",
    group: String(p.group || "").slice(0, 40),
    d: p.d | 0, m: p.m | 0, y: p.y ? p.y | 0 : null,
    note: String(p.note || "").slice(0, 300),
    time: /^\d\d:\d\d$/.test(p.time || "") ? p.time : "09:00",
    offsets: Array.from(new Set(offs)).sort((a, b) => a - b),
    plan: String(p.plan || "").slice(0, 400),
    photo: typeof p.photo === "string" && p.photo.indexOf("data:image/") === 0 && p.photo.length < 60000 ? p.photo : "",
    wy: p.wy ? p.wy | 0 : null,
  };
}
const rec = (p) => { const r = Object.assign({}, p); delete r.id; return r; };
const newId = () => "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join("").toUpperCase() || "?";
}
function avatar(p, size) {
  const cls = "av" + (size ? " " + size : "");
  return p.photo ? h("img", { class: cls, src: p.photo, alt: "" }) : h("span", { class: cls, "aria-hidden": "true", text: initials(p.name) });
}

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
function mirror() {
  idbSet("people", people.map((p) => Object.assign({}, p, { photo: "" }))).catch(() => {});
  scheduleSoon();
}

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
  let appM, authM, fsM;
  if (isNative) {
    // The Android app carries its own copy of the Firebase code, so it also starts offline.
    const b = await import("./firebase-bundle.js");
    appM = b.appM; authM = b.authM; fsM = b.fsM;
  } else {
    const base = "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/";
    [appM, authM, fsM] = await Promise.all([
      import(base + "firebase-app.js"), import(base + "firebase-auth.js"), import(base + "firebase-firestore.js"),
    ]);
  }
  const app = appM.initializeApp(firebaseConfig);
  const auth = authM.getAuth(app);
  let db;
  try {
    const tabs = isNative ? fsM.persistentSingleTabManager() : fsM.persistentMultipleTabManager();
    db = fsM.initializeFirestore(app, { localCache: fsM.persistentLocalCache({ tabManager: tabs }) });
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
    await cancelNative();
    await cloud.authM.signOut(cloud.auth);
    await idbSet("people", []);
    await cloud.fsM.terminate(cloud.db);
    await cloud.fsM.clearIndexedDbPersistence(cloud.db);
  } catch (e) { /* reload below anyway */ }
  location.reload();
}
function confirmDelete() {
  const btn = h("button", { class: "btn primary block", type: "button", text: "Delete everything" });
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      if (unsub) { unsub(); unsub = null; }
      const fsM = cloud.fsM, col = fsM.collection(cloud.db, "users", user.uid, "people");
      const snap = await fsM.getDocs(col);
      await Promise.all(snap.docs.map((d) => fsM.deleteDoc(d.ref)));
      await cloud.authM.deleteUser(cloud.auth.currentUser);
      await cancelNative();
      await idbSet("people", []);
      try { await cloud.fsM.terminate(cloud.db); await cloud.fsM.clearIndexedDbPersistence(cloud.db); } catch (e) {}
      location.reload();
    } catch (e) {
      btn.disabled = false;
      const m = String((e && e.code) || e);
      toast(/requires-recent-login/.test(m) ? "For safety, sign out, sign in again, then retry." : "Could not delete. Check your connection and try again.");
      if (!unsub && user) startSnapshotSafe();
    }
  });
  openSheet("Delete my account", h("div", { class: "info" },
    h("p", { text: "This permanently deletes your account and every birthday, photo and note saved in it. It cannot be undone." }),
    h("p", { class: "hint", text: "Tip: use Back up my list first if you want a copy." }), btn,
    h("button", { class: "btn block", type: "button", text: "Cancel", onclick: closeSheet })));
}
function startSnapshotSafe() { /* the live listener restarts on the next app open */ }
function goSignIn() { try { localStorage.removeItem(LS_ONLY); } catch (e) {} location.reload(); }

/* ---------- auth screen ---------- */
function show(view) {
  $("auth").hidden = view !== "auth"; $("main").hidden = view !== "main";
  if (view === "main") setTab(tab);
}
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
  if (/unauthorized-domain/.test(c)) return "This website address is not added in Firebase yet. See step 7 of the setup guide.";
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
      if (user) { user.name = name; render(); }
    } else {
      await authM.signInWithEmailAndPassword(auth, email, pass);
    }
  } catch (e) { authErr(friendly(e)); }
  finally { $("auth-submit").disabled = false; }
}
async function onGoogle() {
  authErr("");
  try {
    if (isNative) {
      const FA = plug("FirebaseAuthentication");
      if (!FA) throw new Error("Google sign-in is not available in this build.");
      const r = await FA.signInWithGoogle({ skipNativeAuth: true });
      const tok = r && r.credential && r.credential.idToken;
      if (!tok) throw new Error("Google did not return a sign-in token.");
      await cloud.authM.signInWithCredential(cloud.auth, cloud.authM.GoogleAuthProvider.credential(tok));
    } else {
      await cloud.authM.signInWithPopup(cloud.auth, new cloud.authM.GoogleAuthProvider());
    }
  } catch (e) {
    const m = String((e && (e.message || e.code)) || e);
    if (/cancel|12501|popup-closed/i.test(m)) return;
    if (isNative) authErr("Google sign-in failed. Check that google-services.json and the SHA-1 are set up in Firebase (see README, part E). " + m);
    else authErr(friendly(e));
  }
}
async function onForgot() {
  const email = $("a-email").value.trim();
  if (!email) return authErr("Enter your email above, then tap Forgot password.");
  try { await cloud.authM.sendPasswordResetEmail(cloud.auth, email); authErr(""); toast("Password reset email sent. Check your inbox."); }
  catch (e) { authErr(friendly(e)); }
}

/* ---------- preferences: theme and notification sound ---------- */
const TONES = [["default", "Phone default"], ["chime", "Chime"], ["bell", "Bell"], ["marimba", "Marimba"], ["party", "Party"], ["silent", "Silent"]];
let prefs = { theme: "auto", tone: "chime" };
try { Object.assign(prefs, JSON.parse(localStorage.getItem("bb-prefs")) || {}); } catch (e) {}
const savePrefs = () => { try { localStorage.setItem("bb-prefs", JSON.stringify(prefs)); } catch (e) {} };
function applyTheme() {
  const de = document.documentElement;
  if (prefs.theme === "light" || prefs.theme === "dark") de.dataset.theme = prefs.theme; else delete de.dataset.theme;
  const dark = prefs.theme === "dark" || (prefs.theme !== "light" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? "#09110f" : "#0f6b5c";
  document.querySelectorAll("[data-theme-btn]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeBtn === prefs.theme)));
}
applyTheme();

/* ---------- about, help, privacy, feedback ---------- */
const APP_VERSION = "3.5";
const FEEDBACK_EMAIL = "";   // optional: your email, so Send feedback can also open an email
const tick = (t, b) => h("li", null, h("i", { "aria-hidden": "true", text: "✓" }), h("span", null, h("strong", { text: t }), b ? " " + b : ""));
function showSafe(first) {
  openSheet(first ? "Welcome to Birthday Book" : "How your data is kept safe", h("div", { class: "info" },
    h("p", { text: first ? "Your friends' and family's birthdays are personal. Here is how they are protected." : "Short and honest answers:" }),
    h("ul", null,
      tick("Only you can open your list.", "Each account has its own private space. Other users of the app cannot see it, and the database rules block it."),
      tick("No ads. Ever.", "There are no advertisements and no ad trackers in this app."),
      tick("No selling or sharing.", "Your list is never sold or given to anyone. The app has no analytics of its own."),
      tick("Free.", "No payments, no premium plan."),
      tick("Encrypted.", "Your list travels to your account over a secure connection and is stored by Google Firebase, which encrypts it."),
      tick("You are in control.", "Use it on this phone only with no account, back up your list any time, or delete entries whenever you like.")),
    h("p", { class: "hint", text: "One honest note: the person who runs this app's Firebase project can technically see stored data in the console, as with any app that has a cloud account. Use This phone only mode if you want nothing to leave your phone." }),
    h("button", { class: "btn primary block", type: "button", text: first ? "Got it" : "Close", onclick: closeSheet })));
}
function showHelp() {
  const q = (a, b) => h("details", null, h("summary", { text: a }), h("p", { text: b }));
  openSheet("Help", h("div", { class: "info" },
    q("How do I add a birthday?", "Tap the yellow + button, or Add birthday on Home. Enter the name and date. Year is optional. Choose what time to remind you and how many days before."),
    q("How do reminders work?", "In the Android app, reminders are set as alarms on your phone and arrive even when the app is closed. Go to Settings → Reminders, turn on notifications, then tap Check my reminders to make sure everything is OK."),
    q("I did not get a notification", "Tap Check my reminders in Settings. Allow notifications and exact timing, and set the app's battery option to Unrestricted. Some phones (Xiaomi, Oppo, Vivo, Realme, Samsung) stop background apps otherwise."),
    q("Can I change the notification sound?", "Yes. Settings → Reminders → pick a sound, then tap Send test."),
    q("How do I use dark mode?", "Settings → Appearance. Choose Auto, Light or Dark."),
    q("How do I use it on a new phone?", "Install the app, sign in with the same email or Google account. Your list appears automatically."),
    q("What does Missed mean?", "A birthday that passed in the last 30 days and you did not mark as wished. Tap Send belated wishes or Mark as wished."),
    q("How do I keep a backup?", "Settings → Back up my list saves a file with everything, including photos. Restore from a backup brings it back."),
    q("Anniversaries and other dates?", "Tap Add anniversary or event. They repeat every year like birthdays."),
    h("button", { class: "btn block", type: "button", text: "Send feedback", onclick: showFeedback })));
}
function showAbout() {
  openSheet("About", h("div", { class: "info" },
    h("p", null, h("strong", { text: "Birthday Book" }), " " + "· Version " + APP_VERSION),
    h("p", { text: "A private birthday reminder for friends and family. Free, with no ads and no tracking." }),
    h("p", { class: "credit", text: "Created by DVS" }),
    h("div", { class: "trust" }, h("span", { text: "No ads" }), h("span", { text: "Private" }), h("span", { text: "Free" })),
    h("button", { class: "btn block", type: "button", text: "How your data is kept safe", onclick: () => showSafe(false) }),
    h("button", { class: "btn block", type: "button", text: "Send feedback or a suggestion", onclick: showFeedback })));
}
function showFeedback() {
  const type = h("select", { "aria-label": "Type" }, ["Suggestion", "Problem", "Compliment"].map((x) => h("option", { value: x, text: x })));
  const msg = h("textarea", { placeholder: "Write your idea or what went wrong…", "aria-label": "Message" });
  const note = h("p", { class: "hint", text: "Your message is sent with the app version only. No list data is included." });
  const send = h("button", { class: "btn primary block", type: "button", text: "Send" });
  send.addEventListener("click", async () => {
    const text = msg.value.trim();
    if (text.length < 3) return toast("Please write a message first.");
    const body = type.value + " (v" + APP_VERSION + (isNative ? ", Android" : ", web") + "):\n" + text;
    send.disabled = true;
    try {
      if (cloud && cloud.fsM && user) {
        await cloud.fsM.addDoc(cloud.fsM.collection(cloud.db, "feedback"), { type: type.value, text: text.slice(0, 2000), v: APP_VERSION, uid: user.uid, at: Date.now() });
        closeSheet(); return toast("Thank you! Your feedback was sent.");
      }
    } catch (e) { /* fall through to email or share */ }
    send.disabled = false;
    if (FEEDBACK_EMAIL) { location.href = "mailto:" + FEEDBACK_EMAIL + "?subject=" + encodeURIComponent("Birthday Book feedback") + "&body=" + encodeURIComponent(body); closeSheet(); return; }
    const SH = plug("Share");
    if (SH) { try { await SH.share({ text: body }); closeSheet(); return; } catch (e) {} }
    copyText(body); closeSheet();
  });
  openSheet("Feedback", h("div", { class: "info" }, h("p", { text: "Tell me what to improve. Every message is read." }), type, msg, note, send));
}
function firstRun() {
  let seen = false; try { seen = !!localStorage.getItem("bb-welcomed"); } catch (e) {}
  if (seen) return;
  try { localStorage.setItem("bb-welcomed", "1"); } catch (e) {}
  setTimeout(() => showSafe(true), 500);
}

/* ---------- reminders ---------- */
function dueOffsets(p, t) {
  const ys = [t.getFullYear(), t.getFullYear() + 1];
  return p.offsets.filter((n) => ys.some((y) => daysBetween(t, occurrence(y, p.m, p.d)) === n));
}
function reminderText(p, n) {
  const plan = p.plan ? "Your plan: " + p.plan : "";
  if (n === 0) return { title: "Today is " + evName(p), body: plan || "Send your wishes." };
  return { title: evName(p) + " is " + (n === 1 ? "tomorrow" : "in " + n + " days"), body: plan || "A good time to plan a surprise." };
}
const remindersOn = () => "Notification" in window && Notification.permission === "granted";
async function notifyDue() {
  if (isNative || !remindersOn() || !("serviceWorker" in navigator) || loading) return;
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

/* Android app: schedule real alarms on the phone, so reminders arrive with the app closed. */
let schedTimer = null;
function scheduleSoon() { if (!isNative) return; clearTimeout(schedTimer); schedTimer = setTimeout(scheduleNative, 1500); }
function fireTime(p, n, now, skip) {
  const [hh, mm] = p.time.split(":").map(Number), found = [];
  for (let y = now.getFullYear(); y <= now.getFullYear() + 3 && found.length <= skip; y++) {
    const o = occurrence(y, p.m, p.d);
    const f = new Date(o.getFullYear(), o.getMonth(), o.getDate() - n, hh, mm, 0);
    if (f > now) found.push(f);
  }
  return found[skip] || null;
}
async function ensureChannel() {
  const LN = plug("LocalNotifications"), tone = prefs.tone || "chime", id = "bd-" + tone;
  const o = { id, name: "Birthday reminders (" + (TONES.find((t) => t[0] === tone) || ["", tone])[1] + ")", importance: tone === "silent" ? 2 : 5, visibility: 1, vibration: tone !== "silent", lights: true, lightColor: "#0B7A68" };
  if (tone !== "default" && tone !== "silent") o.sound = "bb_" + tone + ".wav";
  try { await LN.createChannel(o); } catch (e) {}
  return id;
}
function richNotif(p, n, at) {
  const tx = reminderText(p, n), yr = at ? at.getFullYear() : today0().getFullYear();
  const o = occurrence(n > 0 ? occurrenceYearFor(at, n) : yr, p.m, p.d);
  const age = p.y ? o.getFullYear() - p.y : 0;
  const lines = [tx.body];
  if (age > 0) lines.push((p.kind === "birthday" ? "Turning " + age : "Year " + age) + " on " + o.toLocaleDateString("en-GB", { day: "numeric", month: "long" }));
  if (p.group) lines.push("Group: " + p.group);
  return { title: tx.title, body: tx.body, largeBody: lines.join("\n"), summaryText: "Birthday Book",
    smallIcon: "ic_stat_cake", iconColor: "#0B7A68", actionTypeId: "BD", extra: { pid: p.id, n } };
}
function occurrenceYearFor(at, n) { const d = new Date(at.getFullYear(), at.getMonth(), at.getDate() + n); return d.getFullYear(); }
async function scheduleNative() {
  const LN = plug("LocalNotifications");
  if (!isNative || !LN || loading) return;
  try {
    const perm = await LN.checkPermissions();
    if (perm.display !== "granted") return;
    const channelId = await ensureChannel();
    try {
      await LN.registerActionTypes({ types: [{ id: "BD", actions: [
        { id: "wish", title: "Send wishes", foreground: true },
        { id: "done", title: "Mark wished", foreground: true }] }] });
    } catch (e) {}
    const pend = await LN.getPending();
    if (pend.notifications.length) await LN.cancel({ notifications: pend.notifications.map((n) => ({ id: n.id })) });
    const total = people.reduce((s, p) => s + p.offsets.length, 0);
    const years = total <= 120 ? 2 : 1;
    const now = new Date(), items = [];
    let id = 1;
    people.forEach((p) => p.offsets.forEach((n) => {
      for (let k = 0; k < years; k++) {
        const at = fireTime(p, n, now, k);
        if (!at) continue;
        items.push(Object.assign({ id: id++, channelId, schedule: { at, allowWhileIdle: true } }, richNotif(p, n, at)));
      }
    }));
    if (items.length) await LN.schedule({ notifications: items });
  } catch (e) { /* best effort */ }
}
async function cancelNative() {
  const LN = plug("LocalNotifications");
  if (!isNative || !LN) return;
  try {
    const pend = await LN.getPending();
    if (pend.notifications.length) await LN.cancel({ notifications: pend.notifications.map((n) => ({ id: n.id })) });
  } catch (e) {}
}
async function updateRemindUi() {
  const btn = $("remind-btn"), hint = $("remind-hint"), ex = $("exact-btn");
  if (isNative) {
    const LN = plug("LocalNotifications");
    let perm = "prompt";
    try { perm = (await LN.checkPermissions()).display; } catch (e) {}
    btn.textContent = perm === "granted" ? "Notifications are on" : perm === "denied" ? "Notifications are blocked" : "Turn on notifications";
    btn.disabled = perm === "granted" || perm === "denied";
    hint.textContent = perm === "denied"
      ? "Allow notifications for Birthday Book in your phone's app settings."
      : "Reminders are scheduled on your phone, so they arrive at your chosen time even when the app is closed. Open the app at least once a year so the next reminders get scheduled.";
    ex.hidden = true;
    if (perm === "granted") {
      try {
        const s = await LN.checkExactNotificationSetting();
        ex.hidden = s.exact_alarm === "granted";
        if (!ex.hidden) hint.textContent += " Tap Allow exact timing so they arrive right on time.";
      } catch (e) {}
    }
    return;
  }
  if (!("Notification" in window)) {
    btn.hidden = true;
    hint.textContent = "This browser cannot show notifications. Use Add all to calendar for reminders that work even when the app is closed.";
    return;
  }
  const perm = Notification.permission;
  btn.textContent = perm === "granted" ? "Notifications are on" : perm === "denied" ? "Notifications are blocked" : "Turn on notifications";
  btn.disabled = perm === "granted" || perm === "denied";
  hint.textContent = perm === "denied"
    ? "Allow notifications for this app in your phone settings to turn them on."
    : "Notifications appear at the time you chose when the app is open. For reminders that never miss, use Add all to calendar. Your calendar app then alerts you even when this app is closed.";
}
async function testNotification() {
  if (isNative) {
    const LN = plug("LocalNotifications");
    try {
      let perm = (await LN.checkPermissions()).display;
      if (perm !== "granted") perm = (await LN.requestPermissions()).display;
      if (perm !== "granted") return toast("Notifications are blocked for this app.");
      const channelId = await ensureChannel();
      await LN.schedule({ notifications: [{ id: 999999, channelId, title: "Test: Happy Birthday!", body: "This is how your reminders will sound.",
        largeBody: "This is how your reminders will sound.\nTurning 30 on 1 January", summaryText: "Birthday Book", smallIcon: "ic_stat_cake", iconColor: "#0B7A68",
        schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true } }] });
      toast("Test notification in 3 seconds. Lock the screen to see it arrive.");
    } catch (e) { toast("Could not send the test."); }
    return;
  }
  if (!("Notification" in window)) return toast("This browser cannot show notifications.");
  if (Notification.permission !== "granted") await Notification.requestPermission();
  if (Notification.permission !== "granted") return toast("Notifications are blocked.");
  setTimeout(() => new Notification("Test: Happy Birthday!", { body: "Notifications work on this device.", icon: "icons/icon-192.png" }), 2000);
  toast("Test notification in 2 seconds");
}
async function checkReminders() {
  const out = $("check-out"); out.hidden = false; out.textContent = "Checking…";
  const ok = (b) => (b ? "OK" : "Problem");
  const lines = [];
  if (isNative) {
    const LN = plug("LocalNotifications");
    try {
      const perm = (await LN.checkPermissions()).display;
      lines.push(ok(perm === "granted") + ": notification permission (" + perm + ")");
      let exact = "granted"; try { exact = (await LN.checkExactNotificationSetting()).exact_alarm; } catch (e) {}
      lines.push(ok(exact === "granted") + ": exact timing (" + exact + ")");
      if (perm === "granted") {
        await scheduleNative();
        const pend = (await LN.getPending()).notifications.filter((n) => n.id !== 999999);
        const ats = pend.map((n) => n.schedule && n.schedule.at && new Date(n.schedule.at)).filter((d) => d && d > new Date()).sort((a, b) => a - b);
        lines.push(ok(pend.length > 0 || !people.length) + ": " + pend.length + " reminders scheduled");
        if (ats.length) lines.push("Next reminder: " + ats[0].toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
      }
      lines.push("Tip: if your phone is made by Xiaomi, Oppo, Vivo, Realme or Samsung, set Birthday Book to Battery: Unrestricted, otherwise the phone may delay alerts.");
    } catch (e) { lines.push("Could not read the reminder status."); }
  } else {
    lines.push("Browser notifications only appear while the app is open. Use the Android app or Add all to calendar for reminders that never miss.");
  }
  out.textContent = lines.join("\n");
}
async function enableReminders() {
  if (isNative) {
    const LN = plug("LocalNotifications");
    try { await LN.requestPermissions(); } catch (e) {}
    await scheduleNative(); await updateRemindUi();
    toast("Notifications are on"); return;
  }
  const perm = await Notification.requestPermission();
  updateRemindUi();
  if (perm !== "granted") { toast("Notifications are not allowed yet."); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg.periodicSync) await reg.periodicSync.register("birthday-check", { minInterval: 6 * 60 * 60 * 1000 });
  } catch (e) { /* not supported */ }
  toast("Notifications are on"); notifyDue();
}

/* ---------- files: calendar (.ics) and backup ---------- */
const icsEsc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = (line) => { const out = []; while (line.length > 73) { out.push(line.slice(0, 73)); line = " " + line.slice(73); } out.push(line); return out.join("\r\n"); };
function icsFor(list) {
  const n = new Date(), t = today0();
  const stamp = n.getUTCFullYear() + pad(n.getUTCMonth() + 1) + pad(n.getUTCDate()) + "T" + pad(n.getUTCHours()) + pad(n.getUTCMinutes()) + pad(n.getUTCSeconds()) + "Z";
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//My Birthday Book//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Birthdays"];
  list.forEach((p) => {
    const o = nextOcc(p, t), end = new Date(o.getFullYear(), o.getMonth(), o.getDate() + 1);
    const [hh, mm] = p.time.split(":").map(Number);
    const desc = [p.rel, p.group, p.plan ? "Plan: " + p.plan : "", p.note].filter(Boolean).join(". ");
    L.push("BEGIN:VEVENT", "UID:" + p.id + "@birthday-book", "DTSTAMP:" + stamp,
      "DTSTART;VALUE=DATE:" + ymd(o), "DTEND;VALUE=DATE:" + ymd(end),
      "RRULE:FREQ=YEARLY" + (p.m === 2 && p.d === 29 ? ";BYMONTH=2;BYMONTHDAY=-1" : ""),
      "SUMMARY:" + icsEsc(evName(p)), "DESCRIPTION:" + icsEsc(desc), "TRANSP:TRANSPARENT");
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
async function exportFile(name, text, type) {
  const FS = plug("Filesystem"), SH = plug("Share");
  if (isNative && FS && SH) {
    try {
      await FS.writeFile({ path: name, data: text, directory: "CACHE", encoding: "utf8" });
      const u = await FS.getUri({ path: name, directory: "CACHE" });
      await SH.share({ title: name, url: u.uri, dialogTitle: "Save or send " + name });
    } catch (e) { if (!/cancel/i.test(String(e && (e.message || e)))) toast("Could not export the file."); }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function exportCal(list, name) {
  if (!list.length) return toast("Add a birthday first.");
  exportFile(name, icsFor(list), "text/calendar");
  if (!isNative) toast("Open the downloaded file and choose Calendar to add the reminders.");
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
  $("sheet-body").replaceChildren(...[].concat(nodes).filter(Boolean));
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
  const SH = plug("Share");
  if (isNative && SH) { try { await SH.share({ text }); return; } catch (e) { if (/cancel/i.test(String(e && (e.message || e)))) return; } }
  else if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  copyText(text);
}

/* ---------- wishes, ideas, wished tracking ---------- */
function markWished(p, year) {
  store.save(normalize(Object.assign({}, p, { wy: year }))).catch(() => toast("Could not save. Try again."));
  toast("Marked as wished");
}
function openWish(p, o) {
  const t = today0();
  o = o || nextOcc(p, t);
  const days = daysBetween(t, o), age = p.y ? o.getFullYear() - p.y : null;
  const list = quotes({ name: p.name, nick: p.nick, age, rel: p.rel, kind: p.kind, label: p.label });
  let i = 0;
  const ta = h("textarea", { "aria-label": "Message" });
  ta.value = list[0];
  const wa = h("a", { class: "btn", target: "_blank", rel: "noopener", text: "WhatsApp" });
  const upd = () => { wa.href = "https://wa.me/?text=" + encodeURIComponent(ta.value); };
  ta.addEventListener("input", upd); upd();
  const canMark = days <= 0 && days >= -30 && p.wy !== o.getFullYear();
  openSheet("Wish " + disp(p), [
    h("p", { class: "hint", text: age ? "Written for " + disp(p) + " at " + age + ". You can edit it before sending." : "Add the year to get wishes written for the age or number of years." }),
    ta,
    h("div", { class: "actions" },
      h("button", { class: "btn primary", type: "button", text: "Share", onclick: () => shareText(ta.value) }),
      wa,
      h("button", { class: "btn", type: "button", text: "Copy", onclick: () => copyText(ta.value) }),
      h("button", { class: "btn", type: "button", text: "Another message", onclick: () => { i = (i + 1) % list.length; ta.value = list[i]; upd(); } })),
    canMark ? h("button", { class: "link", type: "button", text: "Mark as wished", onclick: () => { markWished(p, o.getFullYear()); closeSheet(); } }) : null,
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
  const o = nextOcc(p, today0());
  openIdeas({
    rel: p.rel, kind: p.kind, age: p.y ? o.getFullYear() - p.y : null, label: disp(p),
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
  if (!o.length) { box.textContent = "No reminders. It still shows in your list and calendar."; return; }
  const labels = o.slice(0, 6).map(offsetLabel).join(", ") + (o.length > 6 ? " and " + (o.length - 6) + " more" : "");
  box.append(h("strong", { text: o.length + (o.length === 1 ? " reminder" : " reminders") }), " at " + fmtTime($("f-time").value || "09:00") + ": " + labels);
}
function applyKind() {
  const k = $("f-kind").value;
  $("f-label-wrap").hidden = k !== "other";
  $("f-name-lbl").textContent = k === "anniversary" ? "Names (for example Ravi and Priya)" : k === "other" ? "Who is it for?" : "Name";
  $("f-year-lbl").textContent = k === "birthday" ? "Birth year" : "Year it began";
  $("form-title").textContent = (editing ? "Edit " : "Add ") + (k === "birthday" ? "a birthday" : k === "anniversary" ? "an anniversary" : "a yearly event");
  if (editing) $("form-title").textContent = "Edit " + (k === "birthday" ? "birthday" : k === "anniversary" ? "anniversary" : "event");
}
function paintFormAv() {
  const box = $("f-av");
  box.textContent = "";
  if (formPhoto) box.append(h("img", { src: formPhoto, alt: "", style: "width:100%;height:100%;object-fit:cover" }));
  else box.textContent = initials($("f-name").value);
  $("f-photo-del").hidden = !formPhoto;
}
function fillGroups() {
  const dl = $("group-list"); dl.textContent = "";
  groupsList().forEach((g) => dl.append(h("option", { value: g })));
}
const groupsList = () => Array.from(new Set(people.map((p) => p.group).filter(Boolean))).sort((a, b) => a.localeCompare(b));
function openForm(p, preset) {
  const def = getDefaults();
  preset = preset || {};
  editing = p ? p.id : null;
  $("f-kind").value = p ? p.kind : preset.kind || "birthday";
  $("f-label").value = p ? p.label : "";
  $("f-name").value = p ? p.name : "";
  $("f-nick").value = p ? p.nick : "";
  $("f-rel").value = p ? p.rel : "Friend";
  $("f-group").value = p ? p.group : "";
  $("f-day").value = p ? p.d : preset.d || "";
  $("f-month").value = p ? p.m : preset.m || "1";
  $("f-year").value = p && p.y ? p.y : "";
  $("f-time").value = p ? p.time : def.time;
  formOffs = new Set(p ? p.offsets : def.offs);
  formPhoto = p ? p.photo : "";
  $("f-count").checked = false; $("f-from").value = "7"; $("f-custom").value = "";
  $("f-plan").value = p ? p.plan : "";
  $("f-note").value = p ? p.note : "";
  $("form-err").hidden = true;
  fillGroups(); applyKind(); renderOffs(); paintFormAv();
  $("form-panel").hidden = false;
  $("form-panel").scrollTop = 0;
  $("f-name").focus();
}
function closeForm() { editing = null; $("form-panel").hidden = true; }
function showErr(msg) { const e = $("form-err"); e.textContent = msg; e.hidden = false; }
function pickPhoto(file) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = 160, c = document.createElement("canvas"); c.width = c.height = s;
      const m = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, 0, 0, s, s);
      URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("bad image")); };
    img.src = url;
  });
}
function onSave(ev) {
  ev.preventDefault();
  const kind = $("f-kind").value, label = $("f-label").value.trim();
  const name = $("f-name").value.trim();
  const d = parseInt($("f-day").value, 10), m = parseInt($("f-month").value, 10);
  const yRaw = $("f-year").value.trim(), y = yRaw ? parseInt(yRaw, 10) : null;
  const now = new Date();
  if (kind === "other" && !label) return showErr("Enter the event name, for example Wedding day.");
  if (!name) return showErr("Enter a name.");
  if (!d || d < 1 || d > daysIn(m, 2000)) return showErr("Enter a valid day for " + MON[m - 1] + ".");
  if (yRaw) {
    if (!y || y < 1900 || y > now.getFullYear()) return showErr("Enter a year between 1900 and " + now.getFullYear() + ", or leave it empty.");
    if (d > daysIn(m, y)) return showErr(MON[m - 1] + " " + y + " has only " + daysIn(m, y) + " days.");
    if (new Date(y, m - 1, d) > now) return showErr("That date is in the future.");
  }
  if (!$("f-time").value) return showErr("Choose a time for the reminders.");
  const old = editing ? people.find((x) => x.id === editing) : null;
  const p = normalize({
    id: editing || newId(), kind, label, name, nick: $("f-nick").value.trim(), rel: $("f-rel").value, group: $("f-group").value.trim(),
    d, m, y, note: $("f-note").value.trim(), time: $("f-time").value, offsets: currentOffsets(), plan: $("f-plan").value.trim(),
    photo: formPhoto, wy: old ? old.wy : null,
  });
  try { localStorage.setItem(LS_DEF, JSON.stringify({ time: p.time, offs: Array.from(formOffs) })); } catch (e) {}
  store.save(p).catch(() => toast("Could not save. Check your internet and try again."));
  toast(editing ? "Saved changes to " + name : "Added " + name);
  closeForm();
}

/* ---------- navigation ---------- */
function setTab(t) {
  tab = t;
  ["home", "cal", "people", "more"].forEach((k) => {
    $("v-" + k).hidden = k !== t;
    $("nav-" + k).setAttribute("aria-current", k === t ? "page" : "false");
  });
  $("fab").hidden = t === "more";
  render();
  window.scrollTo(0, 0);
}

/* ---------- rendering ---------- */
function rowEl(p, o, right, acts, past) {
  return h("li", { class: "row" },
    avatar(p),
    h("div", { class: "t" }, h("b", { text: p.name + (p.nick ? " (" + p.nick + ")" : "") }), h("div", { class: "s", text: subText(p, o, past) })),
    right,
    acts && acts.length ? h("div", { class: "acts" }, acts) : null);
}
const link = (text, fn, cls) => h("button", { class: "link" + (cls ? " " + cls : ""), type: "button", text, onclick: fn });

function bunting() {
  const NS = "http://www.w3.org/2000/svg", W = 400, n = 10, step = W / n;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 " + W + " 34"); svg.setAttribute("preserveAspectRatio", "none");
  const rope = document.createElementNS(NS, "path");
  rope.setAttribute("d", "M0 3 Q" + W / 2 + " 12 " + W + " 3"); rope.setAttribute("fill", "none");
  rope.setAttribute("stroke", "rgba(255,255,255,.55)"); rope.setAttribute("stroke-width", "1.5");
  svg.append(rope);
  const cols = ["#f2a900", "#ffffff", "#8fe0cc"];
  for (let i = 0; i < n; i++) {
    const x = i * step + step / 2, t = x / W, y = 3 + 4 * 2 * t * (1 - t) * 2.25;
    const f = document.createElementNS(NS, "path");
    f.setAttribute("d", "M" + (x - 11) + " " + y + " L" + (x + 11) + " " + y + " L" + x + " " + (y + 20) + " Z");
    f.setAttribute("fill", cols[i % 3]); f.setAttribute("opacity", "0.92");
    svg.append(f);
  }
  return svg;
}
function renderHero(all, t) {
  const el = $("hero"); el.textContent = "";
  el.classList.toggle("empty-hero", loading || !all.length);
  el.append(bunting());
  if (loading) { el.append(h("div", { class: "hero-body" }, h("div", null, h("p", { class: "eyebrow", text: "One moment" }), h("h2", { text: "Loading your birthdays…" })))); return; }
  if (!all.length) {
    el.append(h("div", { class: "hero-body" }, h("div", null, h("p", { class: "eyebrow", text: "Welcome" }), h("h2", { text: "Your book is empty" }),
      h("p", { class: "hero-sub", text: "Add a birthday and the app will remind you every year." }))),
      h("div", { class: "hero-actions" }, h("button", { class: "hero-btn solid", type: "button", text: "Add birthday", onclick: () => openForm(null) })));
    return;
  }
  const x = all[0], p = x.p, now = x.days === 0;
  const more = all.filter((y) => y.days === 0).length - 1;
  const kind = p.kind === "birthday" ? "Birthday" : p.kind === "anniversary" ? "Anniversary" : (p.label || "Event");
  const sub = [kind, x.turning && x.turning > 0 ? (p.kind === "birthday" ? "Turns " : "Year ") + x.turning : null,
    x.o.toLocaleDateString("en-GB", { day: "numeric", month: "short" })].filter(Boolean).join(" · ");
  el.append(h("div", { class: "hero-body" },
    h("div", { class: "hero-main" }, avatar(p),
      h("div", { style: "min-width:0" }, h("p", { class: "eyebrow", text: now ? "Today" : "Next up" }),
        h("h2", null, p.name, p.nick ? h("span", { class: "aka", text: " (" + p.nick + ")" }) : null),
        h("p", { class: "hero-sub", text: sub }))),
    now ? h("div", { class: "count now" }, h("b", { text: "Today" }))
      : h("div", { class: "count" }, h("b", { text: String(x.days) }), h("span", { text: x.days === 1 ? "day to go" : "days to go" }))),
    h("div", { class: "hero-actions" },
      h("button", { class: "hero-btn solid", type: "button", text: now ? "Send wishes" : "Wish", onclick: () => openWish(p, x.o) }),
      h("button", { class: "hero-btn", type: "button", text: "Ideas", onclick: () => ideasForPerson(p) }),
      more > 0 ? h("span", { class: "hero-note", text: "+" + more + " more today" }) : null));
}

function renderHome() {
  const t = today0();
  $("today-line").textContent = t.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const first = user && user.name ? user.name.split(" ")[0] : "";
  $("hello").textContent = first ? "Hello, " + first : "My Birthday Book";
  const all = enrich(people, t);
  const sum = $("summary"); sum.textContent = loading ? "" : all.length ? all.length + " saved" : "Nothing saved yet";
  renderHero(all, t);

  const passed = people.map((p) => { const lp = lastPassed(p, t); return { p, o: lp.o, days: lp.days, wished: p.wy === lp.o.getFullYear() }; })
    .filter((x) => x.days >= 1 && x.days <= 30)
    .sort((a, b) => (a.wished === b.wished ? a.days - b.days : a.wished ? 1 : -1));
  const missed = passed.filter((x) => !x.wished).length;
  const thisMonth = people.filter((p) => p.m === t.getMonth() + 1).length;
  const stats = $("stats"); stats.textContent = "";
  [[people.length, "Saved"], [thisMonth, "This month"], [missed, "Missed"]].forEach((s, i) => {
    stats.append(h("div", { class: "stat" + (i === 2 && s[0] ? " warn" : "") }, h("b", { text: String(s[0]) }), h("span", { text: s[1] })));
  });

  const local = mode === "cloud" && user ? loadLocal() : [];
  let skip = false; try { skip = !!localStorage.getItem("bb-imported-" + (user && user.uid)); } catch (e) {}
  $("import-bar").hidden = !(local.length && !skip && !importHidden && !loading);
  $("import-text").textContent = local.length + " saved on this phone from before you signed in. Add them to your account so they sync to all your devices.";

  const tl = $("today-list"); tl.textContent = "";
  const due = [];
  people.forEach((p) => dueOffsets(p, t).forEach((n) => due.push({ p, n })));
  due.sort((a, b) => a.n - b.n);
  due.forEach(({ p, n }) => {
    const tx = reminderText(p, n);
    tl.append(h("li", null, h("strong", { text: tx.title }), n > 0 && p.plan ? " · " + p.plan : "", " ",
      n === 0 ? link("Send wishes", () => openWish(p)) : null,
      n === 0 && p.wy !== t.getFullYear() ? link("Mark wished", () => markWished(p, t.getFullYear())) : null));
  });
  $("today-card").hidden = !due.length || loading;

  const ms = $("missed"); ms.textContent = "";
  if (loading) { /* wait */ }
  else if (!passed.length) ms.append(h("p", { class: "empty-note", text: "Nothing passed in the last 30 days." }));
  else ms.append(h("ul", { class: "rows" }, passed.map((x) => rowEl(x.p, x.o,
    h("span", { class: "badge " + (x.wished ? "ok" : "miss"), text: x.wished ? "Wished" : "Missed" }),
    x.wished ? [link("Wish again", () => openWish(x.p, x.o))]
      : [link("Send belated wishes", () => openWish(x.p, x.o)), link("Mark as wished", () => markWished(x.p, x.o.getFullYear()))], true))));

  const up = $("upcoming"); up.textContent = "";
  const soon = all.filter((x) => x.days <= 30);
  if (loading) { /* wait */ }
  else if (!soon.length) up.append(h("p", { class: "empty-note", text: "Nothing in the next 30 days." }));
  else {
    up.append(h("ul", { class: "rows" }, soon.slice(0, 8).map((x) => rowEl(x.p, x.o,
      h("span", { class: "badge" + (x.days === 0 ? " now" : ""), text: whenLabel(x.days) }),
      [link("Wish", () => openWish(x.p, x.o)), link("Ideas", () => ideasForPerson(x.p))]))));
    if (soon.length > 8) up.append(link("See all " + soon.length + " in People", () => setTab("people"), "more-link"));
  }
}

function renderCal() {
  const t = today0(), y = calY, m = calM;
  $("cal-title").textContent = new Date(y, m, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const dow = $("cal-dow");
  if (!dow.childNodes.length) DOW.forEach((d) => dow.append(h("span", { text: d })));
  const first = new Date(y, m, 1).getDay(), dim = new Date(y, m + 1, 0).getDate();
  const byDay = {};
  people.forEach((p) => {
    if (p.m !== m + 1) return;
    const d = p.m === 2 && p.d === 29 && !isLeap(y) ? 28 : p.d;
    (byDay[d] = byDay[d] || []).push(p);
  });
  if (!calSel || calSel > dim) calSel = (t.getFullYear() === y && t.getMonth() === m) ? t.getDate() : 1;
  const grid = $("cal-grid"); grid.textContent = "";
  for (let i = 0; i < first; i++) grid.append(h("span", { class: "cal-cell blank" }));
  let count = 0;
  for (let d = 1; d <= dim; d++) {
    const ev = byDay[d] || []; count += ev.length;
    const kinds = Array.from(new Set(ev.map((p) => p.kind)));
    const isToday = t.getFullYear() === y && t.getMonth() === m && t.getDate() === d;
    grid.append(h("button", { type: "button", class: "cal-cell" + (isToday ? " today" : ""), "aria-pressed": String(calSel === d),
      "aria-label": d + " " + MON[m] + (ev.length ? ", " + ev.length + (ev.length === 1 ? " event" : " events") : ""),
      onclick: () => { calSel = d; renderCal(); } },
      h("span", { text: String(d) }),
      h("span", { class: "dots" }, kinds.map((k) => h("i", { class: "dot k-" + k })))));
  }
  $("cal-sum").textContent = loading ? "" : count ? count + (count === 1 ? " event this month" : " events this month") : "Nothing this month";
  const sel = new Date(y, m, calSel);
  $("day-h").textContent = sel.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const dl = $("day-list"); dl.textContent = "";
  const evs = byDay[calSel] || [];
  const dd = daysBetween(t, sel);
  if (!evs.length) dl.append(h("p", { class: "empty-note", text: "Nothing on this day." }));
  else dl.append(h("ul", { class: "rows" }, evs.map((p) => rowEl(p, sel,
    h("span", { class: "badge" + (dd === 0 ? " now" : ""), text: relBadge(dd) }),
    [link("Wish", () => openWish(p, sel)), link("Edit", () => openForm(p))], dd < 0))));
}

function itemEl(x) {
  const p = x.p, isToday = x.days === 0;
  const remLine = p.offsets.length ? "Reminders at " + fmtTime(p.time) + ": " + p.offsets.slice(0, 4).map(offsetLabel).join(", ").toLowerCase() + (p.offsets.length > 4 ? " +" + (p.offsets.length - 4) + " more" : "") : "";
  const tools = h("div", { class: "tools" },
    confirmDel === p.id
      ? [h("span", { class: "confirm", text: "Delete " + p.name + "?" }),
         link("Yes, delete", () => { confirmDel = null; store.remove(p.id).catch(() => toast("Could not delete. Try again.")); toast("Deleted " + p.name); }, "danger"),
         link("Keep", () => { confirmDel = null; render(); })]
      : [link("Wish and share", () => openWish(p, x.o)),
         link("Surprise ideas", () => ideasForPerson(p)),
         link("Calendar", () => exportCal([p], disp(p).replace(/[^\w-]+/g, "_") + ".ics")),
         link("Edit", () => openForm(p)),
         link("Delete", () => { confirmDel = p.id; render(); }, "danger")]);
  return h("li", { class: "item" + (isToday ? " today" : "") },
    h("div", { class: "leaf" + (isToday ? " now" : "") }, h("span", { class: "mo", text: MON[p.m - 1].slice(0, 3) }), h("span", { class: "dy", text: String(p.d) })),
    h("div", { class: "who" },
      h("div", { class: "namebar" }, avatar(p, "sm"), h("div", null, h("span", { class: "name", text: p.name }), p.nick ? h("span", { class: "aka", text: " (" + p.nick + ")" }) : null, p.rel ? h("span", { class: "rel", text: p.rel }) : null)),
      h("div", { class: "sub", text: subText(p, x.o, false) }),
      p.group ? h("div", { class: "sub", text: "Group: " + p.group }) : null,
      remLine ? h("div", { class: "sub", text: remLine }) : null,
      p.plan ? h("div", { class: "plan" }, h("b", { text: "Plan: " }), p.plan) : null,
      p.note ? h("div", { class: "note", text: p.note }) : null),
    h("span", { class: "when", text: whenLabel(x.days) }),
    tools);
}

function renderPeople() {
  const t = today0();
  const all = enrich(people, t);
  $("people-sum").textContent = loading ? "Loading…" : people.length ? people.length + (people.length === 1 ? " saved" : " saved") : "Nothing saved yet.";
  const chips = $("chips"); chips.textContent = "";
  ["All"].concat(REL).forEach((r) => chips.append(h("button", { class: "chip", type: "button", "aria-pressed": String(filter === r), text: r, onclick: () => { filter = r; render(); } })));
  const gs = groupsList(), gc = $("gchips");
  gc.hidden = !gs.length; gc.textContent = "";
  if (groupFilter && gs.indexOf(groupFilter) < 0) groupFilter = "";
  [""].concat(gs).forEach((g) => gc.append(h("button", { class: "chip", type: "button", "aria-pressed": String(groupFilter === g), text: g || "All groups", onclick: () => { groupFilter = g; render(); } })));

  const list = $("list"); list.textContent = "";
  if (loading) return;
  if (!people.length) {
    list.append(h("div", { class: "empty" }, h("h2", { text: "No birthdays yet" }),
      h("p", { text: "Add the people and dates you want to remember. Each one is saved once and comes back every year." }),
      h("div", { class: "actions", style: "margin-top:10px" }, h("button", { class: "btn primary", type: "button", text: "Add the first one", onclick: () => openForm(null) }))));
    return;
  }
  const q = query.trim().toLowerCase();
  const shown = all.filter((x) => (filter === "All" || x.p.rel === filter) && (!groupFilter || x.p.group === groupFilter) &&
    (kindFilter === "all" || x.p.kind === kindFilter) && (!q || (x.p.name + " " + x.p.nick).toLowerCase().indexOf(q) >= 0));
  if (!shown.length) { list.append(h("p", { class: "empty-note", text: "No one matches. Try another name, group or type." })); return; }
  [["Today", 0, 0], ["This week", 1, 7], ["Next 30 days", 8, 30], ["Later", 31, 400]].forEach((g) => {
    const rows = shown.filter((x) => x.days >= g[1] && x.days <= g[2]);
    if (!rows.length) return;
    list.append(h("section", { class: "group" }, h("h2", null, h("span", { text: g[0] }), h("span", { text: String(rows.length) })),
      h("ul", { class: "list" }, rows.map((x) => itemEl(x)))));
  });
}

function renderMore() {
  const box = $("acct"); box.textContent = "";
  if (mode === "cloud" && user) {
    box.append(h("span", null, "Signed in as ", h("strong", { text: user.name ? user.name + " (" + user.email + ")" : user.email })), link("Sign out", doSignOut), link("Delete my account", confirmDelete));
  } else if (configured) {
    box.append(h("span", { text: "This phone only" }), link("Sign in to sync", goSignIn));
  } else {
    box.append(h("span", { text: "This phone only. Cloud sync is not set up yet." }));
  }
  $("foot").textContent = mode === "cloud"
    ? "Saved privately in your account and kept on this phone for offline use. Only you can open it."
    : "Saved on this phone only. Use Back up now and then so you never lose your list.";
  $("backup-btn").hidden = !people.length; $("cal-all-btn").hidden = !people.length;
  updateRemindUi();
}

function render() {
  lastKey = today0().toDateString();
  if ($("main").hidden) return;
  if (tab === "home") renderHome();
  else if (tab === "cal") renderCal();
  else if (tab === "people") renderPeople();
  else renderMore();
}

/* ---------- backup, restore, import ---------- */
function backup() {
  exportFile("birthdays-" + ymd(today0()) + ".json", JSON.stringify({ app: "birthday-book", version: 3, people }, null, 2), "application/json");
  if (!isNative) toast("Backup saved to your downloads");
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
      toast("Restored " + n + " entries");
    } catch (e) { toast("That file is not a Birthday Book backup."); }
  };
  r.readAsText(file);
}
function importLocal() {
  const local = loadLocal();
  local.forEach((p) => store.save(p).catch(() => {}));
  try { localStorage.setItem("bb-imported-" + user.uid, "1"); } catch (e) {}
  toast("Added " + local.length + " entries to your account");
  render();
}

/* ---------- start ---------- */
function build() {
  REL.forEach((r) => $("f-rel").append(h("option", { value: r, text: r })));
  MON.forEach((m, i) => $("f-month").append(h("option", { value: String(i + 1), text: m })));
  $("f-rel").value = "Friend";
  $("auth-bunting").append(bunting());
}
function wire() {
  [["home", "nav-home"], ["cal", "nav-cal"], ["people", "nav-people"], ["more", "nav-more"]].forEach((x) => $(x[1]).addEventListener("click", () => setTab(x[0])));
  $("fab").addEventListener("click", () => openForm(null));
  $("q-birthday").addEventListener("click", () => openForm(null, { kind: "birthday" }));
  $("q-event").addEventListener("click", () => openForm(null, { kind: "anniversary" }));
  $("cal-prev").addEventListener("click", () => { calM--; if (calM < 0) { calM = 11; calY--; } calSel = null; renderCal(); });
  $("cal-next").addEventListener("click", () => { calM++; if (calM > 11) { calM = 0; calY++; } calSel = null; renderCal(); });
  $("cal-today").addEventListener("click", () => { const n = new Date(); calY = n.getFullYear(); calM = n.getMonth(); calSel = n.getDate(); renderCal(); });
  $("cal-add").addEventListener("click", () => openForm(null, { d: calSel, m: String(calM + 1) }));
  $("cancel-btn").addEventListener("click", closeForm);
  $("form").addEventListener("submit", onSave);
  $("f-kind").addEventListener("change", applyKind);
  $("f-name").addEventListener("input", () => { if (!formPhoto) paintFormAv(); });
  $("f-photo-btn").addEventListener("click", () => $("f-photo").click());
  $("f-photo").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    try { formPhoto = await pickPhoto(f); paintFormAv(); } catch (err) { showErr("That file could not be read as a photo."); }
  });
  $("f-photo-del").addEventListener("click", () => { formPhoto = ""; paintFormAv(); });
  $("search").addEventListener("input", (e) => { query = e.target.value; renderPeople(); });
  $("kind-filter").addEventListener("change", (e) => { kindFilter = e.target.value; renderPeople(); });
  $("backup-btn").addEventListener("click", backup);
  $("restore-btn").addEventListener("click", () => $("restore-file").click());
  $("restore-file").addEventListener("change", (e) => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ""; });
  $("remind-btn").addEventListener("click", enableReminders);
  document.querySelectorAll("[data-theme-btn]").forEach((b) => b.addEventListener("click", () => { prefs.theme = b.dataset.themeBtn; savePrefs(); applyTheme(); }));
  const sel = $("tone-sel");
  TONES.forEach((t) => sel.append(h("option", { value: t[0], text: t[1] })));
  sel.value = prefs.tone;
  sel.addEventListener("change", () => { prefs.tone = sel.value; savePrefs(); scheduleNative(); });
  $("test-btn").addEventListener("click", testNotification);
  $("help-btn").addEventListener("click", showHelp);
  $("safe-btn").addEventListener("click", () => showSafe(false));
  $("fb-btn").addEventListener("click", showFeedback);
  $("about-btn").addEventListener("click", showAbout);
  $("auth-safe").addEventListener("click", () => showSafe(false));
  $("check-btn").addEventListener("click", checkReminders);
  $("tone-box").hidden = !isNative;
  applyTheme();
  $("exact-btn").addEventListener("click", async () => { try { await plug("LocalNotifications").changeExactNotificationSetting(); } catch (e) {} updateRemindUi(); });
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
    if (y && m && d) age = nextOcc({ m, d }, today0()).getFullYear() - y;
    openIdeas({ rel: $("f-rel").value, kind: $("f-kind").value, age, label: $("f-nick").value.trim() || $("f-name").value.trim() || "them",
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
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { if (today0().toDateString() !== lastKey) render(); notifyDue(); scheduleSoon(); } });
  setInterval(() => { if (!$("main").hidden) { if (today0().toDateString() !== lastKey) render(); notifyDue(); } }, 60000);

  if (isNative) {
    const App = plug("App"), LN = plug("LocalNotifications");
    if (App) App.addListener("backButton", () => {
      if (!$("backdrop").hidden) closeSheet();
      else if (!$("form-panel").hidden) closeForm();
      else if (!$("main").hidden && tab !== "home") setTab("home");
      else App.exitApp();
    });
    if (LN) LN.addListener("localNotificationActionPerformed", async (ev) => {
      for (let i = 0; i < 40 && (loading || $("main").hidden); i++) await new Promise((r) => setTimeout(r, 250));
      if (!$("main").hidden) setTab("home");
      const x = ev && ev.notification && ev.notification.extra, p = x && people.find((q) => q.id === x.pid);
      if (!p) return;
      if (ev.actionId === "wish") openWish(p);
      else if (ev.actionId === "done") markWished(p, today0().getFullYear());
    });
  }
}
async function loadApps() {
  try {
    const mod = await import("./apps.js");
    const list = (mod.MY_APPS || []).filter((a) => a && a.name && a.url);
    const grid = $("apps-grid"); grid.textContent = "";
    list.forEach((a) => {
      const ico = h("div", { class: "ico" });
      if (a.logo) {
        const img = h("img", { src: a.logo, alt: "", loading: "lazy" });
        img.addEventListener("error", () => { ico.textContent = a.name.charAt(0).toUpperCase(); });
        ico.append(img);
      } else ico.textContent = a.name.charAt(0).toUpperCase();
      grid.append(h("a", { href: a.url, target: "_blank", rel: "noopener" }, ico, h("span", { text: a.name })));
    });
    $("apps-panel").hidden = !list.length;
  } catch (e) { /* no apps.js: section stays hidden */ }
}
async function init() {
  build(); wire(); firstRun(); loadApps();
  setTimeout(() => { const b = $("boot"); if (b) b.className = "gone"; }, 1400);
  let localOnly = false;
  try { localOnly = !!localStorage.getItem(LS_ONLY); } catch (e) {}
  if (!isNative && "serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
  if (!configured || localOnly) { enterLocal(); notifyDue(); return; }
  show("main");
  try { await startCloud(); }
  catch (e) { enterLocal(); toast("Could not reach the sign-in service. Showing this phone's list for now."); }
}
init();
