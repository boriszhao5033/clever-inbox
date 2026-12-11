import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";
import { cleverInboxHarnessPlugin } from "./scripts/viteHarnessPlugin";

function asciiEscapeReplacementPlugin(): Plugin {
  return {
    name: "clever-inbox-ascii-escape-replacement",
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk") {
          if (file.code.includes("\uFFFD")) file.code = file.code.split("\uFFFD").join("\\uFFFD");
          continue;
        }
        if (typeof file.source === "string" && (file.fileName.endsWith(".js") || file.fileName.endsWith(".css"))) {
          file.source = file.source.split("\uFFFD").join("\\uFFFD");
        }
      }
    },
  };
}

function dashboardRootPlugin(): Plugin {
  return {
    name: "clever-inbox-dashboard-root",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const rawUrl = req.url ?? "/";
        const queryIndex = rawUrl.indexOf("?");
        const pathname = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
        if (pathname === "/" || pathname === "/index.html") {
          req.url = `/dashboard.html${queryIndex >= 0 ? rawUrl.slice(queryIndex) : ""}`;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), dashboardRootPlugin(), cleverInboxHarnessPlugin(), asciiEscapeReplacementPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        background: resolve(__dirname, "src/background/index.ts"),
        dashboard: resolve(__dirname, "dashboard.html"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
