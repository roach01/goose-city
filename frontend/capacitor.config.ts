import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.lxwkm.datacenter",
  appName: "鹅城",
  webDir: "dist",
  server: {
    url: "https://datacenter.lxwkm.com",
    cleartext: false,
    allowNavigation: ["datacenter.lxwkm.com"],
  },
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
    backgroundColor: "#f7f8f6",
  },
};
export default config;
