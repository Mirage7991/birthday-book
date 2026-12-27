# My Birthday Book (version 3)

Everything here is free: Firebase's free Spark plan for sign-in and sync, GitHub for hosting and for building the Android APK.

What is new in this version: a dashboard (today, missed or recently passed, coming up, quick add), a month calendar, anniversaries and other yearly events, groups, photos, "wished" tracking, and an Android APK that schedules real reminders on the phone.

## A. Set up Firebase (once)
1. Go to https://console.firebase.google.com, create a project (Google Analytics off).
2. **Build > Authentication > Get started.** Turn on **Email/Password** (and **Google** if you also use the website version).
3. **Build > Firestore Database > Create database**, production mode, a location near you (for example `asia-south1`).
4. Open the **Rules** tab, replace everything with the contents of `firestore.rules`, and press **Publish**.
5. **Project settings > Your apps > web icon `</>`** and register an app. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `firebase-config.js`.

If you already did this for version 2, your Firebase project and rules stay as they are. Your data and account stay the same, and only the files change.

## B. Put the files on GitHub
1. Create a free account at https://github.com and a **public** repository named `birthday-book`. If you already have one, open it.
2. Upload every file and folder from this download, including the hidden `.github` folder. If you already have files there, upload again and choose to replace them.
3. If GitHub does not accept the `.github` folder: choose **Add file > Create new file**, type `.github/workflows/build-apk.yml` as the name (typing the slashes creates the folders), paste the contents of that file from this download, and commit.

## C. Get the Android APK
1. After the upload, open the **Actions** tab. A run called **Build Android APK** starts by itself. If it does not, open it in the left list and press **Run workflow**.
2. Wait about 6 to 10 minutes for the green tick.
3. Open the **Code** tab, then **Releases** on the right side, then **Birthday Book APK**.
4. On your phone, open that page in Chrome and tap **BirthdayBook.apk** under Assets.
5. Open the downloaded file. Android asks you to allow installs from this source, so allow it once, then tap **Install**. Play Protect may say the app is unverified. Choose **Install anyway**. This is normal for apps outside the Play Store.
6. Open **Birthday Book**, create an account (email and password), and allow notifications when asked.

Every time you change a file in the repository, the APK rebuilds. The new version installs over the old one and keeps your data, because every build uses the same signing key from `signing/debug.keystore`.

## D. Website version (optional)
Settings > Pages > deploy from the `main` branch. In Firebase, add `yourname.github.io` under Authentication > Settings > Authorized domains. The website version also supports Google sign-in. The APK uses email and password only, because Google blocks sign-in inside app web views.

## Reminders in the APK
- Reminders are scheduled as alarms on the phone, so they arrive at the time you chose even when the app is closed. The next two years are scheduled each time you open the app. Open the app at least once a year.
- On Android 12 and newer, open **Settings** in the app and tap **Allow exact timing** if it appears. Without it, reminders can arrive a few minutes late.
- Some phone brands stop background apps. If a reminder does not arrive, set Birthday Book to "Unrestricted" or "No battery restrictions" in the phone's app settings.

## Notes
- The signing key in `signing/debug.keystore` is a standard Android debug key and it is public. That is fine for a personal app. Do not use this key if you ever publish to the Play Store.
- Photos are shrunk to a small square and saved with each entry in your account. They count against the free Firebase storage, but a few hundred photos use very little.
- A home-screen widget is not included. It needs native Android code that cannot be built and checked here.

## E. Google sign-in in the Android app (v3.1)

The website button works already. The APK needs a one-time setup:

1. Firebase console → Project settings (gear) → **Your apps** → **Add app** → Android.
2. Package name: `com.dvs.birthdaybook`
3. Debug signing certificate SHA-1: `DF:09:1D:6A:DB:1C:07:C6:87:11:2A:45:25:08:D8:66:4E:DF:EB:58`
4. Register, then **download `google-services.json`**.
5. Upload `google-services.json` to the **root** of your GitHub repo (next to `package.json`).
6. Authentication → Sign-in method → make sure **Google** is enabled.
7. GitHub → Actions → Build APK → Run workflow. Install the new APK from Releases (it installs over the old one).
