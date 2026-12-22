# Android `build.gradle` Notes for Antigravity

Do **not** hardcode unverified dependency versions — let Gradle sync in Antigravity resolve the latest compatible releases.

## 1. Repositories (`settings.gradle` or root `build.gradle`)
Ensure Maven Central and JitPack (if required by your resolved `youtubedl-android` coordinate) are enabled:

```gradle
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        maven { url "https://jitpack.io" }
    }
}
```

## 2. `android/app/build.gradle` — `defaultConfig` & `packaging`

```gradle
android {
    defaultConfig {
        ndk {
            // Focus on arm64-v8a to keep APK lean and match modern Android devices
            abiFilters "arm64-v8a"
        }
    }

    packaging {
        jniLibs {
            // Required so yt-dlp, embedded Python, and FFmpeg native binaries execute cleanly
            useLegacyPackaging = true
        }
    }
}
```

> Also set `android:extractNativeLibs="true"` in `AndroidManifest.xml` `<application>` if your resolved `youtubedl-android` release requires extracted `.so` binaries.

## 3. Dependencies (`LATEST_COMPATIBLE` placeholders)

```gradle
dependencies {
    // Core AndroidX / Kotlin
    implementation "androidx.core:core-ktx:LATEST_COMPATIBLE"
    implementation "androidx.appcompat:appcompat:LATEST_COMPATIBLE"
    implementation "androidx.webkit:webkit:LATEST_COMPATIBLE"
    implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:LATEST_COMPATIBLE"

    // Local media extraction & muxing (yt-dlp + embedded Python + FFmpeg)
    implementation "io.github.junkfood02.youtubedl-android:library:LATEST_COMPATIBLE"
    implementation "io.github.junkfood02.youtubedl-android:ffmpeg:LATEST_COMPATIBLE"
}
```

> **Optional MADA ID3 `SYLT` tagger:** FFmpeg embeds `USLT` (MP3), `©lyr` (M4A/MP4), and `LYRICS` (OPUS/OGG) automatically via `LyricsProcessor.buildFfmpegLyricsMetadataArgs(...)`. If you also want binary synchronized `SYLT` frames inside MP3 files, add a lightweight JVM tagger (e.g., `jaudiotagger`) after Gradle sync.
