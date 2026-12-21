// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import react from "@vitejs/plugin-react";
import { cpSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/**
 * Blockly's pictures (the zoom buttons, the bin, the cursors) beside the built canvas, for `media` (BlocksView.tsx):
 * Blockly would fetch them from its own site, and the canvas has no network. Its sounds are not used, so not copied.
 */
const blocklyMedia = (): Plugin => ({
  name: "talaris-blockly-media",
  closeBundle() {
    const here = dirname(fileURLToPath(import.meta.url));
    const from = join(here, "node_modules/blockly/media");
    const to = join(here, "../../surfaces/ui/canvas/blockly-media");
    for (const f of readdirSync(from)) if (!f.endsWith(".mp3")) cpSync(join(from, f), join(to, f), { recursive: true });
  },
});

/**
 * Built to static files beside the drawer's own pages, and served by the same
 * scheme — there is no web server. `base: "./"` because the bundle is loaded
 * from `talaris-ui://ui/canvas/index.html` and an absolute `/assets/…` would
 * be asked of the wrong directory.
 */
export default defineConfig({
  base: "./",
  plugins: [react(), blocklyMedia()],
  resolve: {
    /*
     * The pieces of Hermes' app the canvas expects to be inside.
     *
     * Aliased rather than edited into the component: `CanvasView.tsx` is a
     * fork, and every line changed in it is a line to merge by hand the next
     * time Hermes' canvas learns something. The shims say what Talaria answers
     * instead — no router, no shared package, and a block card that is a card
     * rather than an editor.
     */
    alias: {
      "react-router-dom": "/src/shims/router.tsx",
      "@hermes/shared": "/src/shims/shared.ts",
    },
  },
  build: {
    outDir: "../../surfaces/ui/canvas",
    emptyOutDir: true,
    // One file each, named plainly. The shell serves these by path and a
    // content hash in the name buys nothing when there is no cache to bust.
    rollupOptions: {
      output: {
        entryFileNames: "canvas.js",
        chunkFileNames: "[name].js",
        // Blockly, loaded only when a script is shown as blocks (components/BlocksView.tsx): a file of its own, by name.
        manualChunks: (id) => (id.includes("node_modules/blockly") ? "blockly" : undefined),
        assetFileNames: "[name][extname]",
      },
    },
  },
});
