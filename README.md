# Rivalry Tracker

Rivalry Tracker is a static, offline-first web app with an Android wrapper built using Capacitor.

## Android APK

Every push to `main` builds a debug APK through GitHub Actions. To download it:

1. Open the repository's **Actions** tab.
2. Open the latest **Build Rivalry Tracker APK** run.
3. Download the `rivalry-tracker-debug-apk` artifact.
4. Extract it and install `app-debug.apk` on an Android device.

The APK is a debug build for testing, not a Play Store release build.

## Local Android build

Run `npm install`, `npm run build:web`, `npx cap add android`, and `npx cap sync android`, then build with Android Studio or Gradle.
