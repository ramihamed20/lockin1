import type { CapacitorConfig } from "@capacitor/cli";

const isDebugBuild = process.env.LOCKIN_ANDROID_DEBUG === "true";

const config: CapacitorConfig = {
  appId: "ly.lockin.app",
  appName: "Lock-in",
  webDir: "../frontend/dist",
  backgroundColor: "#070B16",
  server: {
    androidScheme: "https",
    iosScheme: "https",
    hostname: "app.lockin.ly",
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: isDebugBuild,
    backgroundColor: "#070B16",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: false,
      backgroundColor: "#070B16",
      androidScaleType: "CENTER_INSIDE",
      showSpinner: false,
    },
    Keyboard: {
      resize: "native",
      resizeOnFullScreen: true,
    },
    StatusBar: {
      overlaysWebView: true,
      style: "DARK",
      backgroundColor: "#070B16",
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;
