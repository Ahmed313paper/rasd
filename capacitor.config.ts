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
      // Disabled native hold so Android never shows a double splash screen
      // before our custom 1.5s React SplashScreen.tsx choreography.
      launchShowDuration: 0,
      launchAutoHide: true,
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
