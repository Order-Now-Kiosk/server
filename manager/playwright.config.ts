import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  use: { baseURL: "http://127.0.0.1:5175", channel: "chrome" },
  webServer: [
    {
      command: "node tools/dummy.mjs",
      env: { DUMMY_TEST: "1" },
      url: "http://127.0.0.1:8793/ordernow.json",
      reuseExistingServer: false,
    },
    {
      command:
        "node node_modules/vite/bin/vite.js preview --port 5175 --host 127.0.0.1 --strictPort",
      env: { MANAGER_API: "http://127.0.0.1:8793" },
      url: "http://127.0.0.1:5175/manager/",
      reuseExistingServer: false,
    },
  ],
});
