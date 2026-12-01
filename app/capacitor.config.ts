import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.punky.gradedreaders",
  appName: "Graded Readers",
  webDir: "dist",
  android: {
    backgroundColor: "#f6f8fb",
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
