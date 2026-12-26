# My Birthday Book: setup guide

This app is free to run. It uses Firebase's free Spark plan (no card needed) for sign-in and cloud sync, and GitHub Pages for hosting.

Until you finish steps 1 to 4, the app still works on one phone without an account.

## 1. Create a Firebase project
1. Go to https://console.firebase.google.com and sign in with your Google account.
2. Choose **Add project**, give it a name (for example `birthday-book`), turn Google Analytics off, and create it.

## 2. Turn on sign-in
1. Open **Build > Authentication** and choose **Get started**.
2. Under **Sign-in method**, enable **Email/Password** and **Google**. For Google, pick your email as the support email and save.

## 3. Create the database and lock it to each user
1. Open **Build > Firestore Database** and choose **Create database**.
2. Pick a location close to you (for example `asia-south1`, Mumbai) and start in **production mode**.
3. Open the **Rules** tab, delete everything, paste the contents of `firestore.rules` from this folder, and press **Publish**.

These rules let a signed-in person read and write only the documents under their own user id. Nobody else can open them, and the app owner cannot read them through the app either.

## 4. Connect the app
1. Open **Project settings** (gear icon) and scroll to **Your apps**.
2. Choose the web icon (`</>`), give the app a name, and register it. Do not set up Firebase Hosting.
3. Copy the four values `apiKey`, `authDomain`, `projectId` and `appId` into `firebase-config.js`, replacing the `PASTE_...` text. These values are not secrets. The rules in step 3 are what protect the data.

## 5. Host it and allow the address
1. Create a free account at https://github.com, make a new **public** repository, and upload every file in this folder (keep the `icons` folder).
2. Open **Settings > Pages**, choose the `main` branch and the root folder, and save. After a minute you get an address like `https://yourname.github.io/birthday-book/`.
3. Back in Firebase, open **Authentication > Settings > Authorized domains**, choose **Add domain**, and enter `yourname.github.io` (without `https://` or the folder name).

## 6. Install on Android
Open your address in Chrome, tap the three-dot menu, then **Install app**. Sign in with the same account on any other phone and your birthdays appear there too.

## Test that your data is private
1. Create two accounts and add a birthday to the first one.
2. Sign in as the second account. The list must be empty.
3. In Firebase, open **Firestore > Rules > Rules playground**, simulate a `get` on `/users/SOME_OTHER_ID/people/x` as an authenticated user, and confirm it is denied.

## Reminders, and what is free
- **Calendar reminders** (button **Add all to calendar** or **Calendar** on a person): this downloads a calendar file with a yearly event and an alert for every reminder you chose. Open it and choose Google Calendar. These alerts fire even when this app is closed, and they cost nothing.
- **App notifications**: shown at your chosen time while the app is open, and about once a day in the background when Android allows it. Android decides when background checks run, so treat these as a bonus.
- Notifications that arrive on time while the app is fully closed need a server that sends push messages, which needs Firebase's paid plan. That is why the calendar file is the free way to get reliable alerts.

## Updating the app
Upload the changed files to the same repository. Open the app twice to load the new version.
