#!/usr/bin/env node
/**
 * Idempotent post-sync patch script for راصد — RASID (Android).
 *
 * Run after every `npx cap sync android`:
 *   node scripts/apply-native-patches.mjs
 *
 * Safely copies Kotlin sources and resource additions from `native-android/`
 * into `android/app/src/main/`, and prints a concise audit report for any
 * AndroidManifest.xml or build.gradle entries that still need attention.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const nativeSrcDir = path.join(rootDir, 'native-android', 'app', 'src', 'main', 'java');
const nativeStylesFile = path.join(rootDir, 'native-android', 'res', 'values', 'styles.additions.xml');
const androidDir = path.join(rootDir, 'android');
const androidMainDir = path.join(androidDir, 'app', 'src', 'main');
const androidJavaDir = path.join(androidMainDir, 'java');
const androidValuesDir = path.join(androidMainDir, 'res', 'values');

function copyRecursive(src, dest) {
  let count = 0;
  if (!fs.existsSync(src)) return count;
  fs.mkdirSync(dest, { recursive: true });

  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += copyRecursive(srcPath, destPath);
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

if (!fs.existsSync(androidDir)) {
  console.log('[rasid-patch] android/ directory does not exist yet. Run `npx cap add android` first.');
  process.exit(0);
}

// 1. Copy Kotlin sources
const copiedCount = copyRecursive(nativeSrcDir, androidJavaDir);
console.log(`[rasid-patch] Synced ${copiedCount} Kotlin source file(s) into android/app/src/main/java.`);

// 2. Copy styles additions as a dedicated resource file (non-destructive)
if (fs.existsSync(nativeStylesFile)) {
  fs.mkdirSync(androidValuesDir, { recursive: true });
  const targetStyles = path.join(androidValuesDir, 'rasid_styles.xml');
  fs.copyFileSync(nativeStylesFile, targetStyles);
  console.log('[rasid-patch] Synced res/values/rasid_styles.xml.');
}

// 3. Audit AndroidManifest.xml
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const requiredManifestMarkers = [
  'ShareReceiverActivity',
  'CookiesLoginActivity',
  'RasidDownloadService',
  'FOREGROUND_SERVICE_DATA_SYNC',
  'MANAGE_EXTERNAL_STORAGE',
  'POST_NOTIFICATIONS',
  'VIBRATE',
  'WAKE_LOCK',
];

if (fs.existsSync(manifestPath)) {
  const manifestContent = fs.readFileSync(manifestPath, 'utf8');
  const missing = requiredManifestMarkers.filter((m) => !manifestContent.includes(m));
  if (missing.length > 0) {
    console.warn(
      `[rasid-patch] Audit: AndroidManifest.xml is missing entries from native-android/AndroidManifest.additions.xml:\n  - ${missing.join('\n  - ')}`
    );
  } else {
    console.log('[rasid-patch] Audit: AndroidManifest.xml contains all required RASID entries.');
  }
}

// 4. Audit android/app/build.gradle
const gradlePath = path.join(androidDir, 'app', 'build.gradle');
const gradleKtsPath = path.join(androidDir, 'app', 'build.gradle.kts');
const activeGradle = fs.existsSync(gradlePath)
  ? gradlePath
  : fs.existsSync(gradleKtsPath)
  ? gradleKtsPath
  : null;

if (activeGradle) {
  const content = fs.readFileSync(activeGradle, 'utf8');
  const checks = [
    { key: 'arm64-v8a', label: 'ndk abiFilters "arm64-v8a"' },
    { key: 'useLegacyPackaging', label: 'packaging jniLibs useLegacyPackaging = true' },
    { key: 'youtubedl-android', label: 'youtubedl-android dependency (library + ffmpeg)' },
  ];
  const missing = checks.filter((c) => !content.includes(c.key));
  if (missing.length > 0) {
    console.warn(
      `[rasid-patch] Audit: ${path.basename(activeGradle)} needs additions (see native-android/build.gradle.notes.md):\n  - ${missing.map((m) => m.label).join('\n  - ')}`
    );
  } else {
    console.log(`[rasid-patch] Audit: ${path.basename(activeGradle)} includes all required RASID configuration.`);
  }
}

console.log('[rasid-patch] Done.');
