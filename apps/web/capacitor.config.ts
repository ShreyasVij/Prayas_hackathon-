import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.prayas.minor",
  appName: "ESP32 Minor",
  webDir: "capacitor-www",
  server: {
    // 10.0.2.2 points to localhost on Android Emulator.
    // For a physical Android phone on the same Wi-Fi, replace with your laptop's LAN IP:
    // e.g. "http://192.168.1.100:3000/minor" (or your deployed HTTPS URL + "/minor")
    url: process.env.CAP_SERVER_URL || "http://10.0.2.2:3000/minor",
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
