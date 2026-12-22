/**
 * Capacitor configuration for راصد — RASID (Android APK via GitHub Actions).
 *
 * NOTE: Typed inline so `npm run lint` (`tsc --noEmit`) succeeds cleanly inside
 * AI Studio before `@capacitor/cli` is installed locally. After running
 * `npm install @capacitor/core @capacitor/cli @capacitor/android`, you may
 * optionally annotate this object with `CapacitorConfig` from `@capacitor/cli`.
 */
const config = {
  appId: 'app.mirva.rasid',
  appName: 'راصد',
  webDir: 'dist',
  backgroundColor: '#000000',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    backgroundColor: '#000000',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      // Hold pure black native splash until React paints 2 rAF ticks, then hide smoothly
      launchShowDuration: 0,
      launchAutoHide: false,
      backgroundColor: '#000000',
      showSpinner: false,
    },
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: '#000000',
      style: 'DARK',
    },
  },
};

export default config;
