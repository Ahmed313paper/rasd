#!/usr/bin/env node
/**
 * Idempotent post-sync patch script for راصد — RASID (Android).
 *
 * Run after every `npx cap sync android`:
 *   node scripts/apply-native-patches.mjs
 *
 * Permanently applies all source-of-truth native patches:
 * 1. Copies Kotlin sources from `native-android/` and removes conflicting `.java` stubs (e.g. MainActivity.java).
 * 2. Replaces Capacitor default launcher icons & blue-X splash with RASID `#E5BC8A` adaptive icon & OLED `#000000` splash.
 * 3. Merges `AndroidManifest.additions.xml` (permissions, `<queries>`, `ShareReceiverActivity`, `CookiesLoginActivity`, `RasidDownloadService`, `FileProvider`, `hardwareAccelerated`, `extractNativeLibs`).
 * 4. Patches `android/app/build.gradle` with locked `applicationId`, deterministic `versionCode`/`versionName`, persistent env-driven `signingConfigs.rasid` on BOTH `debug` and `release`, `arm64-v8a` ABI filter, `useLegacyPackaging`, and `youtubedl-android` (`0.18.1`).
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const nativeSrcDir = path.join(rootDir, 'native-android', 'app', 'src', 'main', 'java');
const nativeResDir = path.join(rootDir, 'native-android', 'res');
const androidDir = path.join(rootDir, 'android');
const androidMainDir = path.join(androidDir, 'app', 'src', 'main');
const androidJavaDir = path.join(androidMainDir, 'java');
const androidResDir = path.join(androidMainDir, 'res');

function parseVersion(raw) {
  const m = String(raw || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return { major: 1, minor: 0, patch: 0 };
  return {
    major: Number.parseInt(m[1], 10),
    minor: Number.parseInt(m[2], 10),
    patch: m[3] !== undefined ? Number.parseInt(m[3], 10) : 0,
  };
}

function resolveAppVersion() {
  let pkgVersion = '1.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      pkgVersion = pkg.version.trim();
    }
  } catch {
    // ignore
  }
  const envName = (process.env.APP_VERSION_NAME || '').trim();
  const parsed = parseVersion(envName || pkgVersion);
  const versionName = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const envCode = Number.parseInt(process.env.APP_VERSION_CODE || '', 10);
  const versionCode =
    Number.isFinite(envCode) && envCode > 0
      ? envCode
      : parsed.major * 10000 + parsed.minor * 100 + parsed.patch;
  return { versionName, versionCode };
}

function copyKotlinRecursive(src, dest) {
  let count = 0;
  if (!fs.existsSync(src)) return count;
  fs.mkdirSync(dest, { recursive: true });

  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += copyKotlinRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
      if (entry.name.endsWith('.kt')) {
        const conflictingJava = path.join(dest, `${entry.name.slice(0, -3)}.java`);
        if (fs.existsSync(conflictingJava)) {
          fs.unlinkSync(conflictingJava);
          console.log(`[rasid-patch] Removed conflicting ${path.relative(rootDir, conflictingJava)}.`);
        }
      }
      count += 1;
    }
  }
  return count;
}

function copyResourceFile(relSrc, relDest) {
  const src = path.join(nativeResDir, relSrc);
  const dest = path.join(androidResDir, relDest);
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

function cleanCapacitorDefaultSplashesAndIcons() {
  if (!fs.existsSync(androidResDir)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(androidResDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('drawable')) {
      for (const fname of [
        'splash.png',
        'ic_launcher_foreground.xml',
        'ic_launcher_background.xml',
        'ic_launcher_foreground.png',
        'ic_launcher_background.png',
      ]) {
        const target = path.join(androidResDir, entry.name, fname);
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
          removed += 1;
        }
      }
    }
    if (entry.name.startsWith('mipmap-') && entry.name !== 'mipmap-anydpi-v26') {
      for (const fname of [
        'ic_launcher_foreground.png',
        'ic_launcher_background.png',
        'ic_launcher.png',
        'ic_launcher_round.png',
        'ic_launcher.webp',
        'ic_launcher_round.webp',
      ]) {
        const target = path.join(androidResDir, entry.name, fname);
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
          removed += 1;
        }
      }
    }
  }
  return removed;
}

/**
 * Generates a crisp PNG (zero external dependencies) of the RASID sand-gold
 * (#E5BC8A) emblem with white radar ring & downward arrow for legacy mipmap-*
 * buckets so Android never falls back to the default Android robot icon.
 */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderRasidIconPng(size, roundMask) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size / 2;

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5 - cx) / maxR;
      const dy = (y + 0.5 - cy) / maxR;
      const r = Math.hypot(dx, dy);

      let R = 0xe5;
      let G = 0xbc;
      let B = 0x8a;
      let A = 0xff;

      if (roundMask && r > 0.98) {
        A = 0x00;
      } else {
        // Outer radar arc ring
        const inOuterRing = r >= 0.56 && r <= 0.68;
        // Inner radar arc
        const inInnerRing = r >= 0.34 && r <= 0.43 && (dx < 0.25 || dy < 0.15);
        // Downward arrow shaft + head
        const inShaft = Math.abs(dx) <= 0.11 && dy >= -0.08 && dy <= 0.34;
        const inHead = dy >= 0.16 && dy <= 0.56 && Math.abs(dx) <= (0.56 - dy) * 0.72;

        if (inOuterRing || inInnerRing || inShaft || inHead) {
          R = 0xff;
          G = 0xff;
          B = 0xff;
        }
      }

      const idx = rowStart + 1 + x * 4;
      raw[idx] = R;
      raw[idx + 1] = G;
      raw[idx + 2] = B;
      raw[idx + 3] = A;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writeLegacyMipmapPngs() {
  const buckets = [
    { dir: 'mipmap-mdpi', size: 48 },
    { dir: 'mipmap-hdpi', size: 72 },
    { dir: 'mipmap-xhdpi', size: 96 },
    { dir: 'mipmap-xxhdpi', size: 144 },
    { dir: 'mipmap-xxxhdpi', size: 192 },
  ];
  for (const { dir, size } of buckets) {
    const outDir = path.join(androidResDir, dir);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'ic_launcher.png'), renderRasidIconPng(size, false));
    fs.writeFileSync(path.join(outDir, 'ic_launcher_round.png'), renderRasidIconPng(size, true));
  }
}

function patchStylesXml() {
  const stylesPath = path.join(androidResDir, 'values', 'styles.xml');
  if (!fs.existsSync(stylesPath)) return;
  let xml = fs.readFileSync(stylesPath, 'utf8');
  const darkLaunchStyle = `    <style name="AppTheme.NoActionBarLaunch" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="android:background">#000000</item>
        <item name="android:windowBackground">#000000</item>
        <item name="android:statusBarColor">#000000</item>
        <item name="android:navigationBarColor">#000000</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>`;

  if (/<style\s+name="AppTheme\.NoActionBarLaunch"[\s\S]*?<\/style>/.test(xml)) {
    xml = xml.replace(/<style\s+name="AppTheme\.NoActionBarLaunch"[\s\S]*?<\/style>/, darkLaunchStyle);
  } else if (xml.includes('</resources>')) {
    xml = xml.replace('</resources>', `${darkLaunchStyle}\n</resources>`);
  }
  fs.writeFileSync(stylesPath, xml, 'utf8');
}

function patchAndroidManifest() {
  const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) return;

  let xml = fs.readFileSync(manifestPath, 'utf8');

  // 1. Permissions
  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.WAKE_LOCK',
    'android.permission.VIBRATE',
    'android.permission.MANAGE_EXTERNAL_STORAGE',
    'android.permission.READ_MEDIA_VIDEO',
    'android.permission.READ_MEDIA_AUDIO',
    'android.permission.READ_MEDIA_IMAGES',
  ];
  const missingPerms = requiredPermissions.filter((p) => !xml.includes(`android:name="${p}"`));
  if (missingPerms.length > 0 && xml.includes('<application')) {
    const permBlock = missingPerms
      .map((p) => `    <uses-permission android:name="${p}" />`)
      .join('\n');
    xml = xml.replace('<application', `${permBlock}\n\n    <application`);
  }

  // 2. <queries> for MADA (com.mirva.mada) and video/audio/image players (Android 11+)
  if (!xml.includes('<queries>') && xml.includes('<application')) {
    const queriesBlock = `    <queries>
        <package android:name="com.mirva.mada" />
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="video/*" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="audio/*" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="image/*" />
        </intent>
    </queries>`;
    xml = xml.replace('<application', `${queriesBlock}\n\n    <application`);
  } else if (xml.includes('app.mirva.mada') && !xml.includes('com.mirva.mada')) {
    xml = xml.replace(/app\.mirva\.mada/g, 'com.mirva.mada');
  }

  // 3. <application> attributes: hardwareAccelerated & extractNativeLibs
  xml = xml.replace(/<application\b([^>]*)>/, (full, attrs) => {
    let nextAttrs = attrs;
    if (!nextAttrs.includes('android:hardwareAccelerated=')) {
      nextAttrs += '\n        android:hardwareAccelerated="true"';
    }
    if (!nextAttrs.includes('android:extractNativeLibs=')) {
      nextAttrs += '\n        android:extractNativeLibs="true"';
    }
    return `<application${nextAttrs}>`;
  });

  // 4. Activities & Services inside <application>
  const appAdditions = [];
  if (!xml.includes('ShareReceiverActivity')) {
    appAdditions.push(`        <activity
            android:name=".ShareReceiverActivity"
            android:exported="true"
            android:launchMode="singleTask"
            android:excludeFromRecents="true"
            android:noHistory="true"
            android:taskAffinity=""
            android:theme="@style/Theme.Rasid.ShareTranslucent"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode">
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>`);
  }

  if (!xml.includes('CookiesLoginActivity')) {
    appAdditions.push(`        <activity
            android:name=".CookiesLoginActivity"
            android:exported="false"
            android:theme="@style/Theme.Rasid.LaunchDark"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize" />`);
  }

  if (!xml.includes('RasidDownloadService')) {
    appAdditions.push(`        <service
            android:name=".RasidDownloadService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="dataSync" />`);
  }

  if (!xml.includes('androidx.core.content.FileProvider')) {
    appAdditions.push(`        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/rasid_file_paths" />
        </provider>`);
  } else if (xml.includes('@xml/file_paths')) {
    xml = xml.replace(/@xml\/file_paths/g, '@xml/rasid_file_paths');
  }

  if (appAdditions.length > 0 && xml.includes('</application>')) {
    xml = xml.replace('</application>', `${appAdditions.join('\n\n')}\n    </application>`);
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('[rasid-patch] Merged AndroidManifest.xml (permissions, queries, ShareReceiverActivity, FileProvider, service).');
}

function resolveBuildSha() {
  const envSha = (process.env.APP_BUILD_SHA || '').trim();
  if (envSha) return envSha.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 12);
  try {
    return execSync('git rev-parse --short HEAD', { cwd: rootDir, encoding: 'utf8' }).trim().slice(0, 12);
  } catch {
    return 'local';
  }
}

function patchRootBuildGradle() {
  const rootGradlePath = path.join(androidDir, 'build.gradle');
  if (!fs.existsSync(rootGradlePath)) return;
  let content = fs.readFileSync(rootGradlePath, 'utf8');
  if (!content.includes('jitpack.io')) {
    content = content.replace(
      /(allprojects\s*\{[\s\S]*?repositories\s*\{)/,
      `$1\n        maven { url "https://jitpack.io" }`
    );
    fs.writeFileSync(rootGradlePath, content, 'utf8');
    console.log('[rasid-patch] Added JitPack repository to android/build.gradle.');
  }
}

function patchAppBuildGradle() {
  const gradlePath = path.join(androidDir, 'app', 'build.gradle');
  if (!fs.existsSync(gradlePath)) return;

  const { versionName, versionCode } = resolveAppVersion();
  const buildSha = resolveBuildSha();
  let content = fs.readFileSync(gradlePath, 'utf8');

  // Lock applicationId
  content = content.replace(/applicationId\s+["'][^"']+["']/, 'applicationId "app.mirva.rasid"');

  // Inject deterministic monotonic versionCode & versionName
  content = content.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  content = content.replace(/versionName\s+["'][^"']+["']/, `versionName "${versionName}"`);

  // Inject BuildConfig.RASID_BUILD_SHA for on-device build verification
  if (content.includes('RASID_BUILD_SHA')) {
    content = content.replace(
      /buildConfigField\s+"String",\s*"RASID_BUILD_SHA",\s*".*?"/,
      `buildConfigField "String", "RASID_BUILD_SHA", "\\"${buildSha}\\""`
    );
  } else {
    content = content.replace(
      /(defaultConfig\s*\{)/,
      `$1\n        buildConfigField "String", "RASID_BUILD_SHA", "\\"${buildSha}\\""`
    );
  }
  if (!content.includes('buildFeatures')) {
    content = content.replace(
      /(android\s*\{)/,
      `$1\n    buildFeatures {\n        buildConfig = true\n    }`
    );
  }
  if (!content.includes('coreLibraryDesugaringEnabled')) {
    content = content.replace(
      /(android\s*\{)/,
      `$1\n    compileOptions {\n        coreLibraryDesugaringEnabled true\n    }`
    );
  }

  // Add arm64-v8a ABI filter inside defaultConfig
  if (!content.includes('arm64-v8a')) {
    content = content.replace(
      /(defaultConfig\s*\{)/,
      `$1\n        ndk {\n            abiFilters "arm64-v8a"\n        }`
    );
  }

  // Add packaging jniLibs.useLegacyPackaging = true + persistent signingConfigs (debug & release)
  if (!content.includes('RASID_PATCH_SIGNING_START')) {
    const signingAndPackagingBlock = `
    // RASID_PATCH_SIGNING_START
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }

    signingConfigs {
        rasidPersistent {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath != null && !ksPath.isEmpty()) {
                def ksFile = file(ksPath)
                if (!ksFile.exists()) {
                    throw new GradleException("ANDROID_KEYSTORE_PATH is set but keystore file does not exist: " + ksPath)
                }
                storeFile ksFile
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    // RASID_PATCH_SIGNING_END`;

    content = content.replace(/(buildTypes\s*\{)/, `${signingAndPackagingBlock}\n\n    $1`);
  }

  // Wire signingConfigs.rasidPersistent to BOTH debug and release buildTypes when keystore env is set
  // Also keep minifyEnabled false so R8 does not strip Capacitor @PluginMethod or youtubedl-android JNI classes
  content = content.replace(/minifyEnabled\s+true/, 'minifyEnabled false');
  if (!content.includes('RASID_BUILDTYPES_SIGNING')) {
    content = content.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      `$1\n            // RASID_BUILDTYPES_SIGNING\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.rasidPersistent\n            }`
    );
    if (/buildTypes\s*\{[\s\S]*?debug\s*\{/.test(content)) {
      content = content.replace(
        /(buildTypes\s*\{[\s\S]*?debug\s*\{)/,
        `$1\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.rasidPersistent\n            }`
      );
    } else {
      content = content.replace(
        /(buildTypes\s*\{)/,
        `$1\n        debug {\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.rasidPersistent\n            }\n        }`
      );
    }
  }

  // Wire OkHttp, NewPipeExtractor (v0.27.1 — pure Java, avoids v0.27.2 Kotlin 2.5.0 metadata clash with AGP 9.4.1 / Kotlin 2.2.0), coreLibraryDesugaring, youtubedl-android (0.17.4) & Kotlin coroutines
  if (!content.includes('desugar_jdk_libs_nio')) {
    content = content.replace(
      /(dependencies\s*\{)/,
      `$1\n    coreLibraryDesugaring "com.android.tools:desugar_jdk_libs_nio:2.1.4"`
    );
  }
  if (!content.includes('com.squareup.okhttp3:okhttp')) {
    content = content.replace(
      /(dependencies\s*\{)/,
      `$1\n    implementation "com.squareup.okhttp3:okhttp:4.12.0"`
    );
  }
  if (!content.includes('TeamNewPipe:NewPipeExtractor')) {
    content = content.replace(
      /(dependencies\s*\{)/,
      `$1\n    implementation "com.github.TeamNewPipe:NewPipeExtractor:v0.27.1"`
    );
  } else {
    content = content.replace(/com\.github\.TeamNewPipe:NewPipeExtractor:v0\.27\.2/g, 'com.github.TeamNewPipe:NewPipeExtractor:v0.27.1');
  }
  if (!content.includes('io.github.junkfood02.youtubedl-android')) {
    content = content.replace(
      /(dependencies\s*\{)/,
      `$1\n    implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0"\n    implementation "io.github.junkfood02.youtubedl-android:library:0.17.4"\n    implementation "io.github.junkfood02.youtubedl-android:ffmpeg:0.17.4"`
    );
  } else {
    content = content.replace(/io\.github\.junkfood02\.youtubedl-android:(library|ffmpeg):0\.18\.1/g, 'io.github.junkfood02.youtubedl-android:$1:0.17.4');
  }

  fs.writeFileSync(gradlePath, content, 'utf8');
  console.log(`[rasid-patch] Patched app/build.gradle (v${versionName}, versionCode=${versionCode}, NewPipeExtractor:v0.27.1, OkHttp:4.12.0, youtubedl-android:0.17.4).`);
}

if (!fs.existsSync(androidDir)) {
  console.log('[rasid-patch] android/ directory does not exist yet. Run `npx cap add android` first.');
  process.exit(0);
}

// 1. Copy Kotlin sources & remove conflicting Java stubs
const copiedCount = copyKotlinRecursive(nativeSrcDir, androidJavaDir);
console.log(`[rasid-patch] Synced ${copiedCount} Kotlin source file(s) into android/app/src/main/java.`);

// 2. Sync RASID adaptive icons, legacy mipmap PNGs, dark splash, styles, and FileProvider paths
const removedDefaults = cleanCapacitorDefaultSplashesAndIcons();
writeLegacyMipmapPngs();
copyResourceFile('values/styles.additions.xml', 'values/rasid_styles.xml');
copyResourceFile('values-v31/styles.xml', 'values-v31/styles.xml');
copyResourceFile('drawable/ic_launcher_background.xml', 'drawable/ic_launcher_background.xml');
copyResourceFile('drawable/ic_launcher_foreground.xml', 'drawable/ic_launcher_foreground.xml');
copyResourceFile('drawable/splash.xml', 'drawable/splash.xml');
copyResourceFile('mipmap-anydpi-v26/ic_launcher.xml', 'mipmap-anydpi-v26/ic_launcher.xml');
copyResourceFile('mipmap-anydpi-v26/ic_launcher_round.xml', 'mipmap-anydpi-v26/ic_launcher_round.xml');
copyResourceFile('xml/file_paths.xml', 'xml/file_paths.xml');
copyResourceFile('xml/rasid_file_paths.xml', 'xml/rasid_file_paths.xml');
patchStylesXml();
console.log(`[rasid-patch] Synced RASID adaptive icons, legacy mipmap PNGs, dark splash, and file_paths.xml (removed ${removedDefaults} default Capacitor asset(s)).`);

// 3. Merge AndroidManifest.xml
patchAndroidManifest();

// 4. Patch android/build.gradle (JitPack) & android/app/build.gradle
patchRootBuildGradle();
patchAppBuildGradle();

// 5. Final Verification Checklist
const manifestFinal = fs.existsSync(path.join(androidMainDir, 'AndroidManifest.xml'))
  ? fs.readFileSync(path.join(androidMainDir, 'AndroidManifest.xml'), 'utf8')
  : '';
const gradleFinal = fs.existsSync(path.join(androidDir, 'app', 'build.gradle'))
  ? fs.readFileSync(path.join(androidDir, 'app', 'build.gradle'), 'utf8')
  : '';
const hasDuplicateJava = fs.existsSync(
  path.join(androidJavaDir, 'app', 'mirva', 'rasid', 'MainActivity.java')
);

console.log('[rasid-patch] Checklist:');
console.log(`  - Signing config in build.gradle: ${gradleFinal.includes('signingConfigs') && gradleFinal.includes('ANDROID_KEYSTORE_PATH') ? 'OK' : 'MISSING'}`);
console.log(`  - ACTION_SEND + ShareReceiverActivity (translucent, excludeFromRecents, noHistory): ${manifestFinal.includes('android.intent.action.SEND') && manifestFinal.includes('ShareReceiverActivity') && manifestFinal.includes('Theme.Rasid.ShareTranslucent') && manifestFinal.includes('android:noHistory="true"') ? 'OK' : 'MISSING'}`);
console.log(`  - FileProvider + <queries>: ${manifestFinal.includes('FileProvider') && manifestFinal.includes('<queries>') ? 'OK' : 'MISSING'}`);
console.log(`  - Adaptive icon XML synced & no MainActivity.java: ${fs.existsSync(path.join(androidResDir, 'mipmap-anydpi-v26', 'ic_launcher.xml')) && !hasDuplicateJava ? 'OK' : 'MISSING'}`);
console.log(`  - youtubedl-android + arm64-v8a: ${gradleFinal.includes('youtubedl-android') && gradleFinal.includes('arm64-v8a') ? 'OK' : 'MISSING'}`);
console.log('[rasid-patch] Done.');
