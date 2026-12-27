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
