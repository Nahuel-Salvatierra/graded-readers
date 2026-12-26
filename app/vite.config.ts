import { rm } from "node:fs/promises";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

function excludeRemoteCovers(): Plugin {
  let coversDir = "";
  let usesRemoteContent = false;

  return {
    name: "exclude-remote-covers",
    apply: "build",
    configResolved({ root, mode, envDir, build }) {
      const env = loadEnv(mode, envDir || root, "VITE_");
      usesRemoteContent = Boolean(env.VITE_CONTENT_BASE_URL?.trim());
      coversDir = path.resolve(root, build.outDir, "covers");
    },
    async closeBundle() {
      if (usesRemoteContent) {
        await rm(coversDir, { recursive: true, force: true });
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), excludeRemoteCovers()],
  server: {
    // Listen on IPv4 + IPv6 so http://127.0.0.1:5173 works on Windows
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      // Local Cover Studio (npm run covers:studio on :5177)
      "/cover-studio": {
        target: "http://127.0.0.1:5177",
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
