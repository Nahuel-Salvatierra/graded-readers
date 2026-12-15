import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Server strips /cover-studio before Vite; browser still uses /cover-studio/* URLs.
  base: "/cover-studio/",
  plugins: [react()],
  server: {
    middlewareMode: true,
  },
});
