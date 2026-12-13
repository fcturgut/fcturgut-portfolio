export interface FeedItem {
  title: string;
  pubDate: string;
  link: string;
  thumbnail: string;
  description: string;
}

export interface FeedsPayload {
  articles: FeedItem[];
  videos: FeedItem[];
  fetchedAt: string;
}

const MEDIUM_FEED_URL = "https://medium.com/feed/@fcturgut";
const YOUTUBE_FEED_URL =
  "https://www.youtube.com/feeds/videos.xml?channel_id=UCuPKOa-1kcTEhjsi2urBJ0Q";

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FETCH_TIMEOUT_MS = 8000;

let cachedFeeds: { data: FeedsPayload; expiresAt: number } | null = null;
let cachedArticles: FeedItem[] = [];
let cachedVideos: FeedItem[] = [];

function unwrapCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1").trim();
}

export function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ndash: "–",
    mdash: "—",
    rsquo: "’",
    lsquo: "‘",
    rdquo: "”",
    ldquo: "“",
    hellip: "…",
  };

  return input
    .replace(/&([a-zA-Z]+);/g, (match, name) => named[name.toLowerCase()] ?? match)
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

function sanitizeHttpUrl(rawUrl: string): string {
  const trimmed = decodeHtmlEntities(rawUrl.trim());
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function extractTagValue(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
  const match = block.match(regex);
  if (!match) return "";
  return unwrapCdata(match[1]);
}

function extractTagAttr(block: string, tagName: string, attrName: string, requiredAttrFilter?: RegExp): string {
  const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tagRegex = new RegExp(`<${escapedTag}\\b([^>]*)>`, "gi");
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRegex.exec(block)) !== null) {
    const attrs = tagMatch[1];
    if (requiredAttrFilter && !requiredAttrFilter.test(attrs)) {
      continue;
    }
    const escapedAttr = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const attrMatch = attrs.match(new RegExp(`\\b${escapedAttr}\\s*=\\s*["']([^"']+)["']`, "i"));
    if (attrMatch?.[1]) {
      return attrMatch[1];
    }
  }
  return "";
}

function createSnippet(rawHtmlOrText: string): string {
  const withoutBlocks = rawHtmlOrText
    .replace(/<figure[\s\S]*?<\/figure>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ");
  const withoutTags = withoutBlocks.replace(/<[^>]*>/g, " ");
  const decoded = decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
  if (!decoded) return "";
  if (decoded.length <= 140) return decoded;
  const sliced = decoded.slice(0, 140);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 90 ? sliced.slice(0, lastSpace) : sliced).trim() + "...";
}

function extractFirstValidImage(html: string): string {
  const imgRegex = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(html)) !== null) {
    const candidate = sanitizeHttpUrl(match[1]);
    if (
      candidate &&
      !candidate.includes("stat?event=post.opened") &&
      !candidate.includes("medium.com/_/stat")
    ) {
      return candidate;
    }
  }
  return "";
}

export function parseMediumRss(xml: string): FeedItem[] {
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  return itemMatches
    .slice(0, 3)
    .map((item) => {
      const title = decodeHtmlEntities(extractTagValue(item, "title"));
      const link = sanitizeHttpUrl(extractTagValue(item, "link"));
      const pubDate = extractTagValue(item, "pubDate").trim();
      const content =
        extractTagValue(item, "content:encoded") ||
        extractTagValue(item, "encoded") ||
        extractTagValue(item, "description");

      const thumbnail = extractFirstValidImage(content);
      const description = createSnippet(content);

      return {
        title,
        link,
        pubDate,
        thumbnail,
        description,
      };
    })
    .filter((item) => Boolean(item.title && item.link));
}

export function parseYouTubeAtom(xml: string): FeedItem[] {
  const entryMatches = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  return entryMatches
    .slice(0, 3)
    .map((entry) => {
      const title = decodeHtmlEntities(extractTagValue(entry, "title"));
      const videoId = extractTagValue(entry, "yt:videoId").trim();
      const altLink = extractTagAttr(entry, "link", "href", /\brel\s*=\s*["']alternate["']/i);
      const fallbackLink = extractTagAttr(entry, "link", "href");
      const link = sanitizeHttpUrl(
        altLink || fallbackLink || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : "")
      );
      const pubDate = extractTagValue(entry, "published").trim() || extractTagValue(entry, "updated").trim();

      const rawThumb = extractTagAttr(entry, "media:thumbnail", "url");
      const thumbnail = sanitizeHttpUrl(
        rawThumb || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "")
      );

      const rawDescription = extractTagValue(entry, "media:description");
      const description = createSnippet(rawDescription);

      return {
        title,
        link,
        pubDate,
        thumbnail,
        description,
      };
    })
    .filter((item) => Boolean(item.title && item.link));
}

async function fetchXml(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent":
        "Mozilla/5.0 (compatible; PortfolioFeedReader/1.0; +https://fcturgut.com)",
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
  });

  if (!response.ok) {
    throw new Error(`Upstream feed returned ${response.status}`);
  }

  const text = await response.text();
  if (!text || (!text.includes("<rss") && !text.includes("<feed"))) {
    throw new Error("Upstream response was not valid RSS/Atom XML");
  }
  return text;
}

export async function getFeeds(forceRefresh = false): Promise<FeedsPayload> {
  const now = Date.now();
  if (!forceRefresh && cachedFeeds && now < cachedFeeds.expiresAt) {
    return cachedFeeds.data;
  }

  const [mediumResult, youtubeResult] = await Promise.allSettled([
    fetchXml(MEDIUM_FEED_URL).then(parseMediumRss),
    fetchXml(YOUTUBE_FEED_URL).then(parseYouTubeAtom),
  ]);

  if (mediumResult.status === "fulfilled" && mediumResult.value.length > 0) {
    cachedArticles = mediumResult.value;
  }
  if (youtubeResult.status === "fulfilled" && youtubeResult.value.length > 0) {
    cachedVideos = youtubeResult.value;
  }

  const payload: FeedsPayload = {
    articles:
      mediumResult.status === "fulfilled" && mediumResult.value.length > 0
        ? mediumResult.value
        : cachedArticles,
    videos:
      youtubeResult.status === "fulfilled" && youtubeResult.value.length > 0
        ? youtubeResult.value
        : cachedVideos,
    fetchedAt: new Date().toISOString(),
  };

  if (payload.articles.length > 0 && payload.videos.length > 0) {
    cachedFeeds = {
      data: payload,
      expiresAt: now + CACHE_TTL_MS,
    };
  } else if (payload.articles.length > 0 || payload.videos.length > 0) {
    // Shorter cache if one upstream temporarily failed
    cachedFeeds = {
      data: payload,
      expiresAt: now + 2 * 60 * 1000,
    };
  }

  return payload;
}
