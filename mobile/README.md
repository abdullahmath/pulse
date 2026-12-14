# Pulse phone app

Pulse for Android and iOS, built with Capacitor 9.2.

- **What ships:** the phone UI in `app/`, plus the website's own measuring engine (`../src`, `../vendor`, `../models`), copied in at build time. Everything is inside the app package.
- **Network:** the app never loads the live site and makes no network requests.

## Requirements

| For | You need |
|---|---|
| Everything | Node 24 or later |
| Android | JDK 21 (`JAVA_HOME` must point to it), Android SDK with platform 37 and build tools (Android Studio installs both) |
| iOS | A Mac with Xcode 26. The iOS project cannot be synced or built on Windows. |
| Browser tests | Playwright browsers: `npx playwright install chromium webkit` in the repository root |

Install dependencies once, in the repository root and here:

```
npm ci
cd mobile && npm ci
```

## Commands (run in `mobile/`)

| Command | What it does |
|---|---|
| `npm run build` | Builds `www/`: runs the website build, copies its engine, adds the phone UI. `www/` is generated; never edit it. |
| `npm test` | Unit tests (`node --test`) |
| `npm run e2e` | Browser tests: Chromium as a Pixel 7 with a fake camera, WebKit as an iPhone 14 |
| `npm run sync` | Build, then copy `www/` into both native projects |
| `npm run android:debug` | Debug APK: `android/app/build/outputs/apk/debug/app-debug.apk` |
| `npm run android:bundle` | Release App Bundle: `android/app/build/outputs/bundle/release/app-release.aab`. Signed only if `android/keystore.properties` exists. |

Run on an Android phone with USB debugging on:

```
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Debug builds can be inspected from desktop Chrome at `chrome://inspect`.

On a Mac, for iOS:

```
npm run build
npx cap sync ios
npx cap open ios
```

Then set your Team in Xcode (Signing & Capabilities) and run on an iPhone.

## Release signing (Android)

Create an upload key outside the repository, then `android/keystore.properties`:

```
storeFile=../../../pulse-upload.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

`storeFile` is relative to `android/`; an absolute path works too. Git ignores this file and every `*.jks`/`*.keystore`. Never commit them.

## How it fits together

| Path | Role |
|---|---|
| `index.html` | Entry page and its Content-Security-Policy |
| `outdated.html` | Shown when the phone's WebView is older than 105 |
| `app/main.mjs` | Startup, navigation, back button, pause/resume, links |
| `app/screens.mjs` | Every screen |
| `app/native.mjs` | The only file that calls native plugins; does nothing (or the web equivalent) in a browser |
| `app/store.mjs` | Storage: one private file on the phone, `localStorage` in a browser |
| `app/strings.mjs` | English and Arabic text |
| `build.mjs` | Builds `www/`. Renames `.mjs`/`.cjs` to `.js`, because Capacitor's local server types files by extension and does not serve those two correctly. |
| `tools/gradle.mjs` | Runs the Gradle wrapper from npm on any OS |
| `tools/ios-assets.mjs` | Regenerates the iOS icon and launch image |
| `android/`, `ios/` | Native projects. `android/.../WindowColorPlugin.java` paints the window behind the system bars. |

## Rules that keep the app and the website honest

- The engine is shared. A change in `../src` changes the website too: run both test suites, at the root and here.
- The app has no network access by design: Android's `INTERNET` permission is removed and the CSP has `connect-src 'self'`. Adding a server means changing both, and the privacy texts.
- Show only measured values. A low-quality heart rate is always marked `≈`. PRV is never called HRV; a test enforces it.
