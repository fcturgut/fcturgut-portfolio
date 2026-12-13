import { ReactNode, useEffect, useState } from "react";
import { motion } from "motion/react";
import { ArrowUpRight, Github, Linkedin, Mail, Twitter, BookOpen, Menu, X } from "lucide-react";

interface Article {
  title: string;
  pubDate: string;
  link: string;
  thumbnail: string;
  description: string;
}

export default function App() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [youtubeVideos, setYoutubeVideos] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  const [youtubeLoading, setYoutubeLoading] = useState(true);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    const mediumRssUrl = "https://medium.com/feed/@fcturgut";
    const youtubeChannelId = "UCuPKOa-1kcTEhjsi2urBJ0Q";
    const youtubeRssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${youtubeChannelId}`;
    let cancelled = false;

    const sanitizeHttpUrl = (rawUrl: string): string => {
      const trimmed = rawUrl.trim();
      if (!trimmed) return "";
      try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "https:" || parsed.protocol === "http:"
          ? parsed.toString()
          : "";
      } catch {
        return "";
      }
    };

    const fetchViaProxies = async (rssUrl: string): Promise<string> => {
      const proxies = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(rssUrl)}`,
        `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(rssUrl)}`,
      ];

      return Promise.any(
        proxies.map(async (proxyUrl) => {
          const res = await fetch(proxyUrl, {
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) {
            throw new Error(`Proxy returned ${res.status}`);
          }
          const text = await res.text();
          if (!text || (!text.includes("<rss") && !text.includes("<feed"))) {
            throw new Error("Invalid XML response");
          }
          return text;
        })
      );
    };

    const fetchMediumFallback = async (): Promise<Article[]> => {
      try {
        const rss2jsonRes = await fetch(
          `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(mediumRssUrl)}`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (rss2jsonRes.ok) {
          const data = await rss2jsonRes.json();
          if (data?.status === "ok" && Array.isArray(data.items) && data.items.length > 0) {
            return data.items.slice(0, 3).map((item: Record<string, string>) => ({
              title: item.title || "",
              link: sanitizeHttpUrl(item.link || ""),
              pubDate: item.pubDate || "",
              thumbnail: sanitizeHttpUrl(item.thumbnail || ""),
              description: item.description || item.content || "",
            }));
          }
        }
      } catch {
        // Continue to XML proxy fallback
      }

      const xmlContent = await fetchViaProxies(mediumRssUrl);
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlContent, "text/xml");
      const items = xmlDoc.querySelectorAll("item");

      return Array.from(items)
        .slice(0, 3)
        .map((item) => {
          const title = item.querySelector("title")?.textContent?.trim() || "";
          const link = sanitizeHttpUrl(item.querySelector("link")?.textContent || "");
          const pubDate = item.querySelector("pubDate")?.textContent?.trim() || "";
          const encodedContent =
            item.getElementsByTagName("content:encoded")[0] ||
            item.getElementsByTagName("encoded")[0];
          const content = encodedContent?.textContent || item.querySelector("description")?.textContent || "";

          const imgMatches = Array.from(content.matchAll(/<img[^>]+src=["']([^"']+)["']/gi));
          const validImg = imgMatches
            .map((m) => sanitizeHttpUrl(m[1]))
            .find((url) => url && !url.includes("stat?event=post.opened") && !url.includes("medium.com/_/stat"));

          return {
            title,
            link,
            pubDate,
            thumbnail: validImg || "",
            description: content,
          };
        })
        .filter((item) => Boolean(item.title && item.link));
    };

    const fetchYouTubeFallback = async (): Promise<Article[]> => {
      const xmlContent = await fetchViaProxies(youtubeRssUrl);
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlContent, "text/xml");
      const entries = xmlDoc.querySelectorAll("entry");

      return Array.from(entries)
        .slice(0, 3)
        .map((entry) => {
          const title = entry.querySelector("title")?.textContent?.trim() || "";
          const videoId = entry.getElementsByTagName("yt:videoId")[0]?.textContent?.trim() || "";
          const link = sanitizeHttpUrl(
            entry.querySelector("link[rel='alternate']")?.getAttribute("href") ||
              entry.querySelector("link")?.getAttribute("href") ||
              (videoId ? `https://www.youtube.com/watch?v=${videoId}` : "")
          );
          const pubDate = entry.querySelector("published")?.textContent?.trim() || "";
          const description = entry.getElementsByTagName("media:description")[0]?.textContent || "";
          const thumbnail = sanitizeHttpUrl(
            entry.getElementsByTagName("media:thumbnail")[0]?.getAttribute("url") ||
              (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "")
          );

          return {
            title,
            link,
            pubDate,
            thumbnail,
            description,
          };
        })
        .filter((item) => Boolean(item.title && item.link));
    };

    const loadFeeds = async () => {
      let mediumItems: Article[] = [];
      let youtubeItems: Article[] = [];

      try {
        const res = await fetch("/api/feeds", {
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.articles)) {
            mediumItems = data.articles;
          }
          if (Array.isArray(data?.videos)) {
            youtubeItems = data.videos;
          }
        }
      } catch (err) {
        console.warn("Primary /api/feeds endpoint unavailable, using fallback:", err);
      }

      if (!cancelled && mediumItems.length > 0) {
        setArticles(mediumItems);
        setLoading(false);
      }
      if (!cancelled && youtubeItems.length > 0) {
        setYoutubeVideos(youtubeItems);
        setYoutubeLoading(false);
      }

      const fallbackTasks: Promise<void>[] = [];

      if (mediumItems.length === 0) {
        fallbackTasks.push(
          fetchMediumFallback()
            .then((items) => {
              if (!cancelled && items.length > 0) {
                setArticles(items);
              }
            })
            .catch((err) => {
              console.error("Medium fallback error:", err);
            })
            .finally(() => {
              if (!cancelled) setLoading(false);
            })
        );
      }

      if (youtubeItems.length === 0) {
        fallbackTasks.push(
          fetchYouTubeFallback()
            .then((items) => {
              if (!cancelled && items.length > 0) {
                setYoutubeVideos(items);
              }
            })
            .catch((err) => {
              console.error("YouTube fallback error:", err);
            })
            .finally(() => {
              if (!cancelled) setYoutubeLoading(false);
            })
        );
      }

      await Promise.all(fallbackTasks);
    };

    loadFeeds();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen font-sans selection:bg-white selection:text-black bg-[#285066]">
      {/* Navigation */}
      <nav className="fixed top-0 w-full z-50 px-6 py-6 bg-[#1a3848]/90 backdrop-blur-md border-b border-white/10 flex justify-between items-center transition-all duration-300">
        <motion.div 
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          className="text-xs font-mono tracking-widest uppercase"
        >
          [2026]
        </motion.div>

        {/* Desktop Menu */}
        <motion.div 
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          className="hidden md:flex gap-8 text-xs font-mono tracking-widest uppercase items-center"
        >
          <a href="#about" className="hover:opacity-50 transition-opacity">About</a>
          <a href="#work" className="hover:opacity-50 transition-opacity">Experience</a>
          <a href="#articles" className="hover:opacity-50 transition-opacity">Articles</a>
          <a href="#youtube" className="hover:opacity-50 transition-opacity">Video</a>
          <a href="#contact" className="hover:opacity-50 transition-opacity">Contact</a>
          <a 
            href="/Fatih_Cihat_Turgut_CV.pdf" 
            download="Fatih_Cihat_Turgut_CV.pdf"
            className="px-4 py-2 border border-white/20 hover:bg-white hover:text-black transition-all duration-300 rounded-full"
          >
            Download CV
          </a>
        </motion.div>

        {/* Mobile Menu Toggle */}
        <div className="md:hidden z-50">
          <button onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} className="text-white p-2" aria-label="Toggle Menu">
            {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </nav>

      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <motion.div 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="fixed inset-0 z-40 bg-[#1a3848] pt-32 px-6 flex flex-col gap-8 text-sm font-mono tracking-widest uppercase items-center md:hidden"
        >
          <a href="#about" onClick={() => setIsMobileMenuOpen(false)} className="hover:opacity-50 transition-opacity">About</a>
          <a href="#work" onClick={() => setIsMobileMenuOpen(false)} className="hover:opacity-50 transition-opacity">Experience</a>
          <a href="#articles" onClick={() => setIsMobileMenuOpen(false)} className="hover:opacity-50 transition-opacity">Articles</a>
          <a href="#youtube" onClick={() => setIsMobileMenuOpen(false)} className="hover:opacity-50 transition-opacity">Video</a>
          <a href="#contact" onClick={() => setIsMobileMenuOpen(false)} className="hover:opacity-50 transition-opacity">Contact</a>
          <a 
            href="/Fatih_Cihat_Turgut_CV.pdf" 
            download="Fatih_Cihat_Turgut_CV.pdf"
            onClick={() => setIsMobileMenuOpen(false)}
            className="px-6 py-3 border border-white/20 hover:bg-white hover:text-black transition-all duration-300 rounded-full mt-4"
          >
            Download CV
          </a>
        </motion.div>
      )}

      <main>
        {/* Hero Section */}
        <section className="relative h-screen flex flex-col justify-center px-6 md:px-24">
        <div className="max-w-7xl mx-auto w-full">
          <motion.p 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="text-xs uppercase tracking-[0.3em] text-white/50 mb-6 font-mono"
          >
            Let's Connect
          </motion.p>
          
          <motion.h1 
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="text-[10vw] md:text-[7vw] leading-[0.9] font-serif italic mb-8"
          >
            Fatih C. Turgut <br />
            <span className="not-italic font-sans font-light text-white/80">Integration Architect</span>
          </motion.h1>

          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="flex flex-col md:flex-row gap-12 items-start md:items-end"
          >
            <p className="max-w-xl text-lg text-white/60 font-light leading-relaxed">
              Specializing in the design and implementation of robust, scalable architectures. 15+ years of driving digital transformation for global organizations.
            </p>
            <div className="flex gap-6">
              <SocialIcon icon={<Linkedin size={20} />} href="https://www.linkedin.com/in/fcturgut/" ariaLabel="LinkedIn Profile" />
              <SocialIcon icon={<Mail size={20} />} href="mailto:fcturgut@gmail.com" ariaLabel="Email Contact" />
            </div>
          </motion.div>
        </div>

        {/* Scroll Indicator */}
        <motion.div 
          animate={{ y: [0, 10, 0] }}
          transition={{ repeat: Infinity, duration: 2 }}
          className="absolute bottom-12 left-1/2 -translate-x-1/2 text-white/20"
        >
          <div className="w-[1px] h-12 bg-current mx-auto" />
        </motion.div>
      </section>

      {/* About Section */}
      <section id="about" className="py-32 px-6 md:px-24 border-t border-white/10">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-24">
          <div>
            <h2 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-12 font-mono">01 / The Expertise</h2>
            <p className="text-3xl md:text-4xl font-light leading-tight">
              I excel at creating <span className="italic font-serif">scalable</span> and <span className="italic font-serif">cost-effective</span> integration solutions that bridge the gap between business needs and technical reality.
            </p>
          </div>
          <div className="flex flex-col justify-end">
            <p className="text-white/60 leading-relaxed mb-8">
              As an expert in the MuleSoft Platform, I have successfully led technical teams and driven complex digital transformation and greenfield programs at global scale.
            </p>
            <div className="grid grid-cols-2 gap-8 py-8 border-t border-white/10">
              <SkillItem title="Core Focus" items={["Architecture", "Integration", "Solution Design"]} />
              <SkillItem title="Platforms" items={["MuleSoft", "API Management", "Cloud Architecture"]} />
            </div>
          </div>
        </div>

        {/* Badges */}
        <div className="max-w-7xl mx-auto mt-32 pt-16 border-t border-white/10">
          <h3 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-12 font-mono text-center">Certifications</h3>
          <div className="flex flex-wrap justify-center items-center gap-8 md:gap-16">
            <img src="/claude-certified-associate-foundations.png" alt="Claude Certified Associate - Foundations" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
            <img src="/mulesoft-platform-architect.png" alt="MuleSoft Platform Architect" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
            <img src="/mulesoft-integration-architect.png" alt="Mulesoft Integration Architect" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
            <img src="/ambassador.png" alt="Mulesoft Ambassador" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
            <img src="/mulesoft-meetup-leader.png" alt="MuleSoft Meetup Group Leader" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
            <img src="/agentblazer-level-1.png" alt="Agentblazer Champion" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
            <img src="/azure-fundamentals.png" alt="Azure Fundamentals Certification" className="w-32 h-32 object-contain hover:scale-110 transition-transform duration-300" />
          </div>
        </div>
      </section>

      {/* Work Section */}
      <section id="work" className="py-32 px-6 md:px-24 bg-[#e6f0f5] text-[#1a3848]">
        <div className="max-w-7xl mx-auto">
          <h2 className="text-xs uppercase tracking-[0.3em] text-[#1a3848]/50 mb-12 font-mono">02 / Professional Journey</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-16">
            <ProjectCard 
              title="Devoteam" 
              category="Integration Leadership" 
              description="Leading technical teams to deliver complex digital transformation programs using MuleSoft and modern API strategies."
              image="/devoteam.jpg"
            />
            <ProjectCard 
              title="Brenntag" 
              category="Global Integration Architecture" 
              description="Architected scalable integration solutions for the world's leading chemical distributor, focusing on cost-efficiency and reliability."
              image="/brenntag1.webp"
            />
            <ProjectCard 
              title="Coca-Cola Icecek" 
              category="Digital Transformation" 
              description="Led enterprise middleware architecture and integrations supporting SAP rollouts, mobile applications, and large-scale digital transformation."
              image="/cocacolaicecek.webp"
            />
            <ProjectCard 
              title="Turk Telekom" 
              category="Middleware Operations" 
              description="Operated complex integration landscapes for a major telecommunications provider, ensuring high availability and performance."
              image="/telekom.png"
            />
          </div>
        </div>
      </section>

      {/* Articles Section */}
      <section id="articles" className="py-32 px-6 md:px-24 bg-[#1f4255] border-t border-white/5">
        <div className="max-w-7xl mx-auto">
          <div className="flex justify-between items-end mb-16">
            <div>
              <h2 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-6 font-mono">03 / Insights</h2>
              <h3 className="text-4xl md:text-5xl font-serif italic">Latest from Medium</h3>
            </div>
            <a 
              href="https://medium.com/@fcturgut" 
              target="_blank" 
              rel="noopener noreferrer"
              className="text-xs uppercase tracking-widest font-mono text-white/40 hover:text-white transition-colors flex items-center gap-2"
            >
              View all posts <ArrowUpRight size={14} />
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
            {loading ? (
              // Loading Skeletons
              [1, 2, 3].map(i => (
                <div key={i} className="animate-pulse">
                  <div className="aspect-video bg-white/5 mb-6 rounded-sm" />
                  <div className="h-4 bg-white/10 w-3/4 mb-4" />
                  <div className="h-3 bg-white/5 w-full mb-2" />
                  <div className="h-3 bg-white/5 w-2/3" />
                </div>
              ))
            ) : articles.length > 0 ? (
              articles.map((article, index) => (
                <ArticleCard key={article.link || index} article={article} index={index} />
              ))
            ) : (
              // Fallback if no articles found
              <div className="col-span-full py-20 text-center border border-dashed border-white/10 rounded-lg">
                <BookOpen className="mx-auto mb-4 text-white/20" size={32} />
                <p className="text-white/60 font-light mb-4">Unable to load Medium articles right now.</p>
                <a
                  href="https://medium.com/@fcturgut"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-white/70 hover:text-white border-b border-white/20 pb-1 transition-colors"
                >
                  Read directly on Medium <ArrowUpRight size={14} />
                </a>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* YouTube Section */}
      <section id="youtube" className="py-32 px-6 md:px-24 bg-[#1f4255] border-t border-white/5">
        <div className="max-w-7xl mx-auto">
          <div className="flex justify-between items-end mb-16">
            <div>
              <h2 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-6 font-mono">04 / Video</h2>
              <h3 className="text-4xl md:text-5xl font-serif italic">Latest from YouTube</h3>
            </div>
            <a 
              href="https://youtube.com/@fatihcihatturgut?si=g78LBJbSvIp9iQds" 
              target="_blank" 
              rel="noopener noreferrer"
              className="text-xs uppercase tracking-widest font-mono text-white/40 hover:text-white transition-colors flex items-center gap-2"
            >
              View channel <ArrowUpRight size={14} />
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
            {youtubeLoading ? (
              // Loading Skeletons
              [1, 2, 3].map(i => (
                <div key={i} className="animate-pulse">
                  <div className="aspect-video bg-white/5 mb-6 rounded-sm" />
                  <div className="h-4 bg-white/10 w-3/4 mb-4" />
                  <div className="h-3 bg-white/5 w-full mb-2" />
                  <div className="h-3 bg-white/5 w-2/3" />
                </div>
              ))
            ) : youtubeVideos.length > 0 ? (
              youtubeVideos.map((video, index) => (
                <ArticleCard key={video.link || index} article={video} index={index} actionLabel="Watch Video" />
              ))
            ) : (
              // Fallback if no videos found
              <div className="col-span-full py-20 text-center border border-dashed border-white/10 rounded-lg">
                <BookOpen className="mx-auto mb-4 text-white/20" size={32} />
                <p className="text-white/60 font-light mb-4">Unable to load YouTube videos right now.</p>
                <a
                  href="https://youtube.com/@fatihcihatturgut?si=g78LBJbSvIp9iQds"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-white/70 hover:text-white border-b border-white/20 pb-1 transition-colors"
                >
                  Watch directly on YouTube <ArrowUpRight size={14} />
                </a>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Contact Section */}
      <section id="contact" className="py-32 px-6 md:px-24 bg-[#1a3848]">
        <div className="max-w-7xl mx-auto">
          <h2 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-12 font-mono">05 / Connection</h2>
          <h3 className="text-5xl md:text-8xl font-serif italic mb-12">Let's architect the future.</h3>
          <a 
            href="mailto:fcturgut@gmail.com" 
            className="inline-flex items-center gap-4 text-2xl border-b border-white/20 pb-2 hover:border-white transition-colors text-center"
          >
            fcturgut@gmail.com <ArrowUpRight />
          </a>
        </div>
      </section>
      </main>

      {/* Footer */}
      <footer className="py-12 px-6 md:px-24 border-t border-white/10 flex flex-col md:flex-row justify-between items-center gap-6">
        <p className="text-xs text-white/40 font-mono uppercase tracking-widest">© 2026 Fatih C. Turgut</p>
        <div className="flex gap-8 text-xs text-white/40 font-mono uppercase tracking-widest">
          <a href="https://www.linkedin.com/in/fcturgut/" className="hover:text-white transition-colors">LinkedIn</a>
          <a href="mailto:fcturgut@gmail.com" className="hover:text-white transition-colors">Email</a>
        </div>
      </footer>
    </div>
  );
}

function ArticleCard({ article, index, actionLabel = "Read Article" }: { article: Article; index: number; key?: any; actionLabel?: string }) {
  // Helper to extract first image from description if thumbnail is missing
  const getThumbnail = (article: Article) => {
    if (article.thumbnail && !article.thumbnail.includes('stat?event=post.opened')) {
      return article.thumbnail;
    }
    const imgMatches = Array.from(article.description.matchAll(/<img[^>]+src=["']([^"']+)["']/gi));
    const validImg = imgMatches
      .map((m) => m[1])
      .find((url) => url.startsWith("http") && !url.includes("stat?event=post.opened") && !url.includes("medium.com/_/stat"));
    if (validImg) {
      return validImg;
    }
    return `https://picsum.photos/seed/${encodeURIComponent(article.title)}/800/450`;
  };

  // Helper to strip HTML, decode entities safely, and get first few sentences
  const getSnippet = (html: string) => {
    const rawText = html
      .replace(/<figure[\s\S]*?<\/figure>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const doc = new DOMParser().parseFromString(rawText, "text/html");
    const decoded = (doc.body.textContent || rawText).replace(/\s+/g, " ").trim();
    if (!decoded) return "";
    if (decoded.length <= 140) return decoded;
    return decoded.slice(0, 140).trim() + "...";
  };

  const formattedDate = (() => {
    const parsed = new Date(article.pubDate);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  })();

  const articleImage = getThumbnail(article);

  return (
    <motion.a 
      href={article.link}
      target="_blank"
      rel="noopener noreferrer"
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      transition={{ delay: index * 0.1 }}
      className="group block"
    >
      <div className="aspect-video overflow-hidden bg-white/5 mb-6 rounded-sm">
        <img 
          src={articleImage} 
          alt={article.title} 
          className="w-full h-full object-cover grayscale group-hover:grayscale-0 transition-all duration-500 group-hover:scale-105"
          referrerPolicy="no-referrer"
        />
      </div>
      {formattedDate && (
        <p className="text-[10px] font-mono uppercase tracking-widest text-white/30 mb-3">
          {formattedDate}
        </p>
      )}
      <h4 className="text-xl font-light mb-4 group-hover:text-white transition-colors leading-snug">
        {article.title}
      </h4>
      <p className="text-sm text-white/50 font-light leading-relaxed">
        {getSnippet(article.description)}
      </p>
      <div className="mt-6 flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-white/20 group-hover:text-white transition-colors">
        {actionLabel} <ArrowUpRight size={12} />
      </div>
    </motion.a>
  );
}

function SocialIcon({ icon, href, ariaLabel }: { icon: ReactNode; href: string; ariaLabel: string }) {
  return (
    <a 
      href={href} 
      aria-label={ariaLabel}
      className="w-12 h-12 rounded-full border border-white/10 flex items-center justify-center hover:bg-white hover:text-black transition-all duration-300"
    >
      {icon}
    </a>
  );
}

function SkillItem({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h4 className="text-xs font-mono uppercase tracking-widest text-white/40 mb-4">{title}</h4>
      <ul className="space-y-2">
        {items.map(item => (
          <li key={item} className="text-sm font-light">{item}</li>
        ))}
      </ul>
    </div>
  );
}

function ProjectCard({ title, category, image, description }: { title: string; category: string; image: string; description: string }) {
  return (
    <motion.div 
      whileHover={{ y: -10 }}
      className="group cursor-pointer"
    >
      <div className="aspect-[16/9] overflow-hidden bg-gray-100 mb-8 rounded-sm">
        <img 
          src={image} 
          alt={title} 
          className="w-full h-full object-cover grayscale group-hover:grayscale-0 transition-all duration-700 scale-105 group-hover:scale-100"
          referrerPolicy="no-referrer"
        />
      </div>
      <div className="flex flex-col gap-4">
        <div className="flex justify-between items-end">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-black/40 mb-2">{category}</p>
            <h3 className="text-3xl font-light">{title}</h3>
          </div>
          <ArrowUpRight className="opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
        <p className="text-black/60 font-light leading-relaxed max-w-md">
          {description}
        </p>
      </div>
    </motion.div>
  );
}
