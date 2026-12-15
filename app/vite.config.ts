import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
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
