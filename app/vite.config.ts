import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // "prompt": a new version waits until the user accepts it (see UpdatePrompt).
      registerType: "prompt",
      manifest: {
        name: "ShelvX",
        short_name: "ShelvX",
        description: "Home storage, items and warranties",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#0b1220",
        theme_color: "#0b1220",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      // Precache the app shell; navigations fall back to index.html so routes open offline.
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,webmanifest}"],
        navigateFallback: "/index.html",
        // Shows warranty alerts (push); see public/push-sw.js.
        importScripts: ["/push-sw.js"],
        // Firebase Auth helper pages (/__/auth/handler, /__/auth/action) must reach the network.
        navigateFallbackDenylist: [/^\/__\//],
      },
    }),
  ],
  server: { port: 5173, strictPort: true },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    exclude: ["node_modules", "dist"],
  },
});
