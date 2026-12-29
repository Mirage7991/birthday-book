"""Run after `npx cap add android`. Adds the exact-alarm permission, the app icons and the splash screen."""
import os, re, sys
from PIL import Image, ImageDraw

ROOT = sys.argv[1] if len(sys.argv) > 1 else "android"
RES = os.path.join(ROOT, "app", "src", "main", "res")
GREEN = (15, 107, 92, 255)
WHITE = (255, 255, 255, 255)
MARK = (244, 180, 0, 255)
INK = (25, 32, 51, 255)


def art(size, k):
    """Calendar with a cake, on a transparent square. k is how much of the square the calendar fills."""
    s = size * 4
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx = s / 2
    w = s * k * 0.78
    top = s / 2 - s * k * 0.40
    bot = s / 2 + s * k * 0.42
    left, right = cx - w / 2, cx + w / 2
    d.rounded_rectangle([left, top, right, bot], radius=int(s * 0.05), fill=WHITE)
    band = (bot - top) * 0.24
    d.rounded_rectangle([left, top, right, top + band + s * 0.05], radius=int(s * 0.05), fill=MARK)
    d.rectangle([left, top + band, right, top + band + s * 0.05], fill=WHITE)
    for rx in (left + w * 0.28, right - w * 0.28):
        d.rounded_rectangle([rx - s * 0.018, top - s * 0.035, rx + s * 0.018, top + band * 0.55], radius=int(s * 0.018), fill=INK)
    body_top = top + band + (bot - top) * 0.30
    body_bot = bot - (bot - top) * 0.10
    bw = w * 0.62
    d.rounded_rectangle([cx - bw / 2, body_top + (body_bot - body_top) * 0.38, cx + bw / 2, body_bot], radius=int(s * 0.02), fill=GREEN)
    tw = bw * 0.72
    d.rounded_rectangle([cx - tw / 2, body_top, cx + tw / 2, body_top + (body_bot - body_top) * 0.42], radius=int(s * 0.02), fill=INK)
    iy = body_top + (body_bot - body_top) * 0.38
    d.rectangle([cx - bw / 2, iy, cx + bw / 2, iy + s * 0.012], fill=MARK)
    cw = s * 0.018
    d.rectangle([cx - cw, body_top - s * 0.07, cx + cw, body_top], fill=MARK)
    d.ellipse([cx - s * 0.022, body_top - s * 0.125, cx + s * 0.022, body_top - s * 0.075], fill=MARK)
    return img.resize((size, size), Image.LANCZOS)


def legacy(size, round_):
    s = size * 4
    bg = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(bg)
    if round_:
        d.ellipse([0, 0, s - 1, s - 1], fill=GREEN)
    else:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=GREEN)
    bg = bg.resize((size, size), Image.LANCZOS)
    bg.alpha_composite(art(size, 0.72 if round_ else 0.8))
    return bg


def foreground(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    img.alpha_composite(art(size, 0.62))
    return img


DENS = {"mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216), "xxhdpi": (144, 324), "xxxhdpi": (192, 432)}
for name, (icon, fg) in DENS.items():
    folder = os.path.join(RES, "mipmap-" + name)
    if not os.path.isdir(folder):
        continue
    legacy(icon, False).save(os.path.join(folder, "ic_launcher.png"))
    legacy(icon, True).save(os.path.join(folder, "ic_launcher_round.png"))
    foreground(fg).save(os.path.join(folder, "ic_launcher_foreground.png"))

bg_xml = os.path.join(RES, "values", "ic_launcher_background.xml")
open(bg_xml, "w").write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0F6B5C</color>\n</resources>\n')

# splash screens: green background with the icon in the middle
n = 0
for dirpath, _, files in os.walk(RES):
    if os.path.basename(dirpath).startswith("drawable") and "splash.png" in files:
        path = os.path.join(dirpath, "splash.png")
        w, h = Image.open(path).size
        img = Image.new("RGBA", (w, h), GREEN)
        side = int(min(w, h) * 0.34)
        icon = legacy(side, False)
        img.alpha_composite(icon, ((w - side) // 2, (h - side) // 2))
        img.convert("RGB").save(path)
        n += 1
print("splash images:", n)

# manifest: allow exact alarms so reminders arrive on time
mf = os.path.join(ROOT, "app", "src", "main", "AndroidManifest.xml")
s = open(mf).read()
perm = '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />'
if perm not in s:
    s = s.replace("</manifest>", "    " + perm + "\n</manifest>")
open(mf, "w").write(s)
print("patched", mf)

# Google sign-in: include the Google provider in the auth plugin
vg = os.path.join(ROOT, "variables.gradle")
v = open(vg).read()
if "rgcfaIncludeGoogle" not in v:
    v = v.rstrip()
    if v.endswith("}"):
        v = v[:-1].rstrip() + "\n    rgcfaIncludeGoogle = true\n}\n"
    else:
        v += "\nrgcfaIncludeGoogle = true\n"
    open(vg, "w").write(v)
print("variables.gradle patched")

# google-services.json (uploaded by the user to the repo root)
import shutil
gs = os.path.join(os.getcwd(), "google-services.json")
if os.path.exists(gs):
    shutil.copy(gs, os.path.join(ROOT, "app", "google-services.json"))
    print("google-services.json copied")
else:
    print("NOTE: no google-services.json in repo root; Google sign-in will not work")

# notification tones (short synthesized sounds) in res/raw, and the small status-bar icon
import wave, struct, math
raw = os.path.join(RES, "raw"); os.makedirs(raw, exist_ok=True)
SR = 22050
def tone(notes, name, partials=((1, 1.0), (2, 0.35), (3, 0.15)), decay=3.2, dur=0.9):
    total = max(t for t, _ in notes) + dur
    buf = [0.0] * int(SR * total)
    for start, f in notes:
        o = int(SR * start)
        for i in range(int(SR * dur)):
            if o + i >= len(buf): break
            t = i / SR
            env = math.exp(-decay * t) * min(1, t / 0.005)
            buf[o + i] += env * sum(a * math.sin(2 * math.pi * f * k * t) for k, a in partials)
    peak = max(abs(x) for x in buf) or 1
    with wave.open(os.path.join(raw, name), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", int(x / peak * 0.8 * 32767)) for x in buf))
tone([(0, 784), (0.28, 1175)], "bb_chime.wav")
tone([(0, 660), (0.9, 660)], "bb_bell.wav", partials=((1, 1), (2.76, 0.5), (5.4, 0.25)), decay=2.2, dur=1.4)
tone([(0, 523), (0.18, 659), (0.36, 784)], "bb_marimba.wav", partials=((1, 1), (4, 0.3)), decay=7, dur=0.5)
tone([(0, 523), (0.12, 659), (0.24, 784), (0.36, 1047), (0.6, 784), (0.72, 1047)], "bb_party.wav", partials=((1, 1), (2, 0.4)), decay=5, dur=0.45)
print("tones written")

dr = os.path.join(RES, "drawable"); os.makedirs(dr, exist_ok=True)
S = 96
ic = Image.new("RGBA", (S, S), (0, 0, 0, 0))
from PIL import ImageDraw
d = ImageDraw.Draw(ic)
d.rounded_rectangle((14, 48, 82, 84), 8, fill="white")           # cake body
d.rectangle((14, 62, 82, 68), fill=(0, 0, 0, 0))                 # icing gap
d.rectangle((44, 30, 52, 48), fill="white")                      # candle
d.ellipse((42, 10, 54, 28), fill="white")                        # flame
ic.save(os.path.join(dr, "ic_stat_cake.png"))
print("status icon written")

# release signing (only when the keystore secrets are provided by the build) and version numbers
gp = os.path.join(ROOT, "app", "build.gradle")
g = open(gp).read()
if "signingConfigs" not in g:
    g = g.replace("    defaultConfig {", """    signingConfigs {
        debug {
            def dks = System.getenv("BB_DEBUG_KS")
            if (dks) {
                storeFile file(dks)
                storePassword "android"
                keyAlias "androiddebugkey"
                keyPassword "android"
            }
        }
        release {
            def ks = System.getenv("BB_KEYSTORE")
            if (ks) {
                storeFile file(ks)
                storePassword System.getenv("BB_STORE_PASS")
                keyAlias System.getenv("BB_KEY_ALIAS")
                keyPassword System.getenv("BB_KEY_PASS")
            }
        }
    }
    defaultConfig {""", 1)
    g = g.replace("    buildTypes {\n", "    buildTypes {\n        debug {\n            if (System.getenv(\"BB_DEBUG_KS\")) { signingConfig signingConfigs.debug }\n        }\n", 1)
    g = g.replace("        release {\n            minifyEnabled false", "        release {\n            if (System.getenv(\"BB_KEYSTORE\")) { signingConfig signingConfigs.release }\n            minifyEnabled false", 1)
    g = g.replace("versionCode 1", "versionCode (System.getenv(\"BB_VERSION_CODE\") ? System.getenv(\"BB_VERSION_CODE\").toInteger() : 1)", 1)
    g = g.replace('versionName "1.0"', 'versionName (System.getenv("BB_VERSION_NAME") ?: "1.0")', 1)
    open(gp, "w").write(g)
print("gradle signing patched")
