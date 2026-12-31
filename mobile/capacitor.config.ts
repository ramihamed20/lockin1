import type { CapacitorConfig } from "@capacitor/cli";

const targetEnv = (process.env.LOCKIN_MOBILE_ENV || "production").trim().toLowerCase();
const isStaging = targetEnv === "staging";
const isClosedTesting = targetEnv === "closedtesting";
const usesStagingBackend = isStaging || isClosedTesting;
const isDebugBuild = !isClosedTesting && (isStaging || process.env.LOCKIN_ANDROID_DEBUG === "true");

const config: CapacitorConfig = {
  appId: isStaging ? "ly.lockin.app.staging" : "ly.lockin.app",
  appName: isStaging ? "Lock-in Staging" : "Lock-in",
  webDir: "../frontend/dist",
  backgroundColor: "#070B16",
  server: {
    androidScheme: "https",
    iosScheme: "https",
    hostname: usesStagingBackend ? "staging-app.lockin.ly" : "app.lockin.ly",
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
