import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.prayas.minor",
  appName: "Medora",
  webDir: "out",
  android: {
    allowMixedContent: true,
  },
};

export default config;
