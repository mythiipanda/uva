import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

function compressedWorldPackPlugin(): Plugin {
  const root = import.meta.dirname;
  const publicPack = path.resolve(root, "public", "data", "world.bin");
  const distPack = path.resolve(root, "dist", "data", "world.bin");
  const distPackGzip = `${distPack}.gz`;
  return {
    name: "uva-compressed-world-pack",
    async closeBundle() {
      const pack = await readFile(publicPack);
      await mkdir(path.dirname(distPackGzip), { recursive: true });
      await writeFile(distPackGzip, gzipSync(pack, { level: 9 }));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          next();
          return;
        }
        const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
        if (pathname !== "/data/world.bin" || !req.headers["accept-encoding"]?.includes("gzip") || !existsSync(distPackGzip)) {
          next();
          return;
        }
        const size = statSync(distPackGzip).size;
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", String(size));
        res.setHeader("Vary", "Accept-Encoding");
        if (req.method === "HEAD") res.end();
        else createReadStream(distPackGzip).pipe(res);
      });
    },
  };
}

/**
 * The game engine loads through a dynamic import, so its chunks are absent
 * from the modulepreload graph the entry HTML carries. Injecting preload
 * links after the build lets the engine code download during HTML parse;
 * evaluation still happens only when the factory imports it.
 */
function engineChunkPreloadPlugin(): Plugin {
  const root = import.meta.dirname;
  const assetsDir = path.resolve(root, "dist", "assets");
  const htmlPath = path.resolve(root, "dist", "index.html");
  return {
    name: "uva-engine-chunk-preload",
    async writeBundle() {
      const files = await readdir(assetsDir);
      const engineChunks = files
        .filter((file) => /^(GameEngine|vendor-three)-[\w-]+\.js$/.test(file))
        .sort();
      if (engineChunks.length === 0) return;
      const html = await readFile(htmlPath, "utf8");
      const links = engineChunks
        .map((file) => `    <link rel="modulepreload" crossorigin href="/assets/${file}" />`)
        .join("\n");
      await writeFile(htmlPath, html.replace("</head>", `${links}\n  </head>`));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), compressedWorldPackPlugin(), engineChunkPreloadPlugin()],
  define: {
    "import.meta.env.VITE_UVA_REALTIME": JSON.stringify(process.env.VERCEL === "1" ? "1" : "0"),
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    rollupOptions: {
      output: {
        // Split vendor code into long-lived, independently cacheable chunks.
        // The engine graph (three, earcut) only loads with the deferred
        // engine chunk; react/ui vendors load with the entry module.
        manualChunks(id) {
          if (id.endsWith(".css") || !id.includes("node_modules")) return;
          if (id.includes("/three/") || id.includes("/earcut/")) return "vendor-three";
          if (id.includes("/react-dom/") || id.includes("/react/") || id.includes("/scheduler/")) {
            return "vendor-react";
          }
          if (
            id.includes("/motion") ||
            id.includes("/framer-motion/") ||
            id.includes("/@tanstack/") ||
            id.includes("/@floating-ui/")
          ) {
            return "vendor-ui";
          }
        },
      },
    },
  },
});
