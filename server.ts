import "dotenv/config";
import express from "express";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import { getFeeds } from "./lib/feeds.js";

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.get("/api/feeds", async (_req, res) => {
    try {
      const payload = await getFeeds();
      const complete = payload.articles.length > 0 && payload.videos.length > 0;
      res.setHeader(
        "Cache-Control",
        complete ? "public, s-maxage=1800, stale-while-revalidate=3600" : "no-store"
      );
      res.json(payload);
    } catch {
      res.status(502).json({ error: "Unable to load feeds right now" });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
