# Capacitor + Android Setup Guide — راصد (RASID)

**Distribution:** Direct Android APK via **GitHub Actions & GitHub Releases** only (no Vercel deployment).

---

## 1. Install Capacitor & Required Plugins

Run these commands locally after cloning from GitHub (do **not** install Android/Gradle tools inside browser preview):

```bash
npm install @capacitor/core @capacitor/android
npm install -D @capacitor/cli
npm install @capacitor/app @capacitor/haptics @capacitor/preferences @capacitor/filesystem @capacitor/share @capacitor/clipboard @capacitor/status-bar @capacitor/splash-screen
```

Configure your repository slug before building a release (used by the Settings update checker and APK button):

```bash
# In .env (local) or GitHub Repository Variables (CI):
VITE_GITHUB_REPO="your-github-username/rasid"
```

Build the web bundle and generate the native Android project:

```bash
npm run build
npx cap add android
npx cap sync android
node scripts/apply-native-patches.mjs
```

> **Idempotent Patch Workflow:** Re-run `node scripts/apply-native-patches.mjs` after every `npx cap sync android` so Capacitor never overwrites your Kotlin activities, plugin, service, or manifest/style additions.

---

## 2. Antigravity Gradle & Manifest Wiring Checklist

Open the project in **Antigravity** (Android Studio / Gradle environment) and complete these steps:

1. **Resolve latest compatible dependencies in `android/app/build.gradle`** (see `native-android/build.gradle.notes.md` — do not hardcode guessed version numbers):
   - `youtubedl-android` (`library` + `ffmpeg` artifacts) from Maven Central / JitPack (let Gradle sync pick the latest compatible stable release).
   - `androidx.core:core-ktx`, `androidx.appcompat:appcompat`, `androidx.webkit:webkit`, `org.jetbrains.kotlinx:kotlinx-coroutines-android`.
   - Set `ndk { abiFilters "arm64-v8a" }` and `packaging { jniLibs { useLegacyPackaging = true } }` so `yt-dlp`, embedded Python, and `FFmpeg` native binaries load reliably on Android.
2. **Merge `native-android/AndroidManifest.additions.xml`** into `android/app/src/main/AndroidManifest.xml`:
   - Permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `VIBRATE`, `MANAGE_EXTERNAL_STORAGE`, `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO`, `READ_MEDIA_IMAGES`.
   - Register `ShareReceiverActivity` (`ACTION_SEND`, `text/plain`, `Theme.Rasid.ShareTranslucent`, `launchMode="singleTask"`).
   - Register `CookiesLoginActivity` (`Theme.AppCompat.NoActionBar` or dark surface theme).
   - Register `RasidDownloadService` with `android:foregroundServiceType="dataSync"`.
   - Ensure `<application android:extractNativeLibs="true" ...>` if required by your resolved `youtubedl-android` version.
3. **Merge `native-android/res/values/styles.additions.xml`** into `android/app/src/main/res/values/styles.xml`.
4. **Update Launcher Icons & Adaptive Icon** using the attached RASID radar-arrow sand/gold icon (`#E5BC8A` background, white foreground).
5. **Confirm `MainActivity.kt` registers `RasidNativePlugin::class.java`** before `super.onCreate(...)` (already done in `native-android/app/src/main/java/app/mirva/rasid/MainActivity.kt`).
6. **Check `window.Capacitor.Plugins.RasidNative` bridge wiring** inside `src/native/rasidBridge.ts` when switching from web mock fallback to native Android execution (or wire `@capacitor/core`'s `registerPlugin<RasidNativePlugin>('RasidNative')` once `@capacitor/core` is installed).

---

## 3. Physical `arm64-v8a` Device Verification Checklist

- [ ] **Cold start:** OLED `#000000` background with zero white flash and **no double splash** before the 1.5s React `SplashScreen.tsx`.
- [ ] **Hardware Back (`useBackGuard.ts`):** Closes Dialog/ShareSheet → exits Multi-Select → pops Settings Sub-Page → returns to Home tab → double-back exit hint (`2000ms`, `finishAffinity()`).
- [ ] **Direct Share Intent (`ShareReceiverActivity`):** Share a YouTube/Instagram link from the native app → translucent Share Bottom Sheet opens directly at `?mode=share` skipping the 1.5s splash → dismiss returns smoothly to the originating app with no black screen left behind.
- [ ] **Tracker Sanitizer:** Shared links with `?si=`, `?igsh=`, `?igshid=`, `?fbclid=`, `?utm_*=` show `منقّى ✓`.
- [ ] **Pause / Resume / Cancel / Muxing Guard:** Foreground notification displays live progress with `Pause`/`Resume`/`Cancel`; Pause is disabled while FFmpeg muxes; `.part` files resume cleanly with `--continue`.
- [ ] **Instagram Carousel:** Mixed photo + video slides download sequentially (`01.jpg`, `02.mp4`, ...) inside a post subfolder; private posts read local Netscape cookies from `CookiesLoginActivity`.
- [ ] **MADA Dual-Write Lyrics:** Audio downloads with captions produce both sidecar synced `.lrc` (matching audio filename) AND embedded metadata (`USLT` for MP3, `©lyr` for M4A/OPUS), and `openInMada` launches MADA or falls back cleanly to system chooser.
- [ ] **Storage & Indexing:** Files written to chosen directory (e.g., `/storage/emulated/0/Download/RASID`) appear immediately in Gallery/MADA via `MediaScannerConnection.scanFile`.
- [ ] **Native JSON Backup:** Export/import settings via Android Share/SAF (no `<a download>`).
- [ ] **Multi-Select Long-Press:** Single `18ms` haptic pulse (`VibrationEffect.createOneShot`), main Top/Bottom bars hide smoothly, `حذف` / `إيقاف` / `استئناف` gating matches item states.

---

## 4. GitHub Actions APK Builds & Releases

Push to `main` to build a debug `arm64-v8a` APK artifact, or push a version tag (`v1.0.0`) to automatically attach the APK to a **GitHub Release**:

```bash
git tag v1.0.0
git push origin v1.0.0
```

Optional release signing secrets (configured in GitHub → Settings → Secrets and variables → Actions):
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
