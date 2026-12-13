import type { IncomingMessage, ServerResponse } from "node:http";
import { getFeeds } from "../lib/feeds.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  try {
    const payload = await getFeeds();
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    const complete = payload.articles.length > 0 && payload.videos.length > 0;
    res.setHeader(
      "Cache-Control",
      complete ? "public, s-maxage=1800, stale-while-revalidate=3600" : "no-store"
    );
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    res.end(JSON.stringify(payload));
  } catch {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Unable to load feeds right now" }));
  }
}
