import { defineConfig } from "vite";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";

function asciiEscapeReplacementPlugin(): Plugin {
  return {
    name: "clever-inbox-site-ascii-escape-replacement",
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

export default defineConfig({
  root: resolve(__dirname, "site"),
  base: "./",
  publicDir: false,
  plugins: [react(), tailwindcss(), asciiEscapeReplacementPlugin()],
  server: {
    fs: {
      allow: [resolve(__dirname)],
    },
  },
  define: {
    __CI_RELEASE_META__: process.env.CI_RELEASE_META_JSON ? process.env.CI_RELEASE_META_JSON : "null",
  },
  build: {
    outDir: resolve(__dirname, "site-dist"),
    emptyOutDir: true,
    target: "es2022",
  },
});