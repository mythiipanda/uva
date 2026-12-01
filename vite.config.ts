import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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

export default defineConfig({
  plugins: [react(), tailwindcss(), compressedWorldPackPlugin()],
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
  },
});
