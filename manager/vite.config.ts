import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
const target = process.env.MANAGER_API || "http://127.0.0.1:8791";
const proxy = {
  "/v1": { target, changeOrigin: true, ws: true },
  "/ordernow.json": { target, changeOrigin: true },
};
export default defineConfig({
  base: "/manager/",
  plugins: [react(), tailwind()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    fs: {
      deny: [
        "**/.local/**",
        "**/.env",
        "**/.env.*",
        "**/*.pem",
        "**/*.crt",
        "**/.git/**",
      ],
    },
    proxy,
  },
  preview: { proxy },
});
