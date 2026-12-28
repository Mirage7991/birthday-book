"""Checks the Google sign-in setup and writes the result to the GitHub run summary."""
import json, os, re, subprocess, sys

apk = sys.argv[1]
out = []
def say(ok, msg): out.append(("PASS  " if ok else "FAIL  ") + msg)

# SHA-1 of the key the APK was signed with
cert = subprocess.run(["keytool", "-printcert", "-jarfile", apk], capture_output=True, text=True).stdout
m = re.search(r"SHA1:\s*([0-9A-F:]+)", cert)
apk_sha1 = m.group(1).replace(":", "").lower() if m else ""
out.append("APK was signed with SHA-1: " + (m.group(1) if m else "unknown"))

if not os.path.exists("google-services.json"):
    say(False, "google-services.json is NOT in the repo main folder. Upload it there (exact name).")
else:
    try:
        j = json.load(open("google-services.json"))
        clients = j.get("client", [])
        pkgs = [c.get("client_info", {}).get("android_client_info", {}).get("package_name") for c in clients]
        say("com.dvs.birthdaybook" in pkgs, "Firebase Android app package: " + ", ".join(str(p) for p in pkgs) + " (must be com.dvs.birthdaybook)")
        mine = [c for c in clients if c.get("client_info", {}).get("android_client_info", {}).get("package_name") == "com.dvs.birthdaybook"]
        oc = mine[0].get("oauth_client", []) if mine else []
        t1 = [o for o in oc if o.get("client_type") == 1]
        t3 = [o for o in oc if o.get("client_type") == 3]
        say(len(oc) > 0, "OAuth clients in file: %d (if 0: enable Google in Authentication, add the SHA-1, then download the file again)" % len(oc))
        say(len(t3) > 0, "Web client (type 3) present: needed for the sign-in token")
        hashes = [o.get("android_info", {}).get("certificate_hash", "").lower() for o in t1]
        say(apk_sha1 in hashes, "This APK's SHA-1 is registered in the file" + ("" if apk_sha1 in hashes else " -> NOT found. Add fingerprint " + (m.group(1) if m else "?") + " in Firebase, then download google-services.json again and upload it."))
    except Exception as e:
        say(False, "google-services.json could not be read: %s" % e)

text = "\n".join(out)
print(text)
s = os.environ.get("GITHUB_STEP_SUMMARY")
if s:
    open(s, "a").write("## Google sign-in check\n```\n" + text + "\n```\n")
