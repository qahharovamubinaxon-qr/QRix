/* No import of @netlify/edge-functions: the package is not a dependency, and
 * adding one for two type aliases would make `next build` fail on a module it
 * cannot resolve. Netlify supplies these at runtime; the shapes below are the
 * only parts this file touches. */
type Context = { next: () => Promise<Response> };
type Config = { path: string; excludedPath?: string[] };

/**
 * Turn away the crawlers that cost us the site.
 *
 * Netlify's free tier is not unlimited — 125k function invocations and 100 GB
 * a month — and on a Next.js site every page view that is not served from the
 * CDN is one of those invocations. The site has 855 URLs. A crawler that walks
 * the whole sitemap a few times a day spends the month's budget in a week,
 * which is what happened: qrixtools.com has been answering 503
 * `usage_exceeded` since 21 Nov 2026.
 *
 * A crawler was already found doing roughly half of all requests back in
 * September and was blocked in Vercel's firewall. That rule was a dashboard
 * setting, not code, so it did not survive the move to Netlify on 2 Nov — and
 * nothing replaced it. This is the replacement, in the repository this time,
 * where a migration cannot quietly drop it.
 *
 * An edge function is the cheapest place to say no: the request never reaches
 * the Next.js handler, so it never costs a server invocation and never renders
 * a page nobody will read.
 *
 * What is NOT blocked, deliberately:
 *   · Google, Bing and Yandex — they are the traffic.
 *   · GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot — answer engines are a
 *     growing share of how people find tools, and the site is built to be
 *     cited by them.
 *   · Anything with no User-Agent at all. Real browsers always send one, but
 *     so do health checks and previews, and a blanket rule there would be a
 *     good way to break something invisible.
 */

const BLOCKED = [
  // SEO/backlink crawlers: they index the web for their own paid products and
  // send no visitors back.
  "ahrefsbot", "semrushbot", "mj12bot", "dotbot", "dataforseobot",
  "blexbot", "barkrowler", "serpstatbot", "zoominfobot", "seekportbot",
  "megaindex", "linkdexbot", "sitebulb", "screaming frog",
  // Dataset scrapers with no search product behind them.
  "bytespider", "petalbot", "imagesiftbot", "timpibot", "omgili",
  "webzio", "diffbot",
];

/* Generic HTTP-library user-agents were on this list for one deploy and had
 * to come off.
 *
 * "a real integration names itself" was wrong twice over. This site publishes
 * an API — /api/v1, with keys in the api_keys table — and the clients people
 * write against it are exactly curl, python-requests, okhttp, go-http-client
 * and java. Blocking those user-agents did not stop a scraper, who edits one
 * header; it only turned away the integrations the product is meant to have.
 * Verified on the 5 Dec 2026 deploy: python-requests and okhttp both got 403
 * from /api/health.
 *
 * /api/* is excluded from this function below for the same reason, so a
 * future addition to the list cannot reach an API client either. */

/** Everything here outranks the list above when both match. */
const ALLOWED = [
  "googlebot", "google-inspectiontool", "bingbot", "yandexbot", "yandex.com/bots",
  "duckduckbot", "applebot", "baiduspider", "slurp",
  "gptbot", "oai-searchbot", "chatgpt-user", "claudebot", "claude-web",
  "perplexitybot", "perplexity-user", "ccbot", "google-extended",
  "twitterbot", "facebookexternalhit", "telegrambot", "whatsapp", "vkshare",
  "netlify", "uptimerobot",
];

export default async (req: Request, context: Context) => {
  const ua = (req.headers.get("user-agent") ?? "").toLowerCase();
  if (!ua) return context.next();

  if (ALLOWED.some((a) => ua.includes(a))) return context.next();

  if (BLOCKED.some((b) => ua.includes(b))) {
    // 403 and a sentence, not a silent drop: an operator reading their own
    // logs should be able to tell this was a decision.
    return new Response(
      "Blocked: this crawler is not permitted on qrixtools.com.\n" +
        "Search engines and answer engines are welcome; see /robots.txt.\n",
      {
        status: 403,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          // Tell well-behaved repeat visitors not to come back soon, and keep
          // the refusal itself out of any shared cache.
          "cache-control": "private, no-store",
          "x-robots-tag": "noindex",
        },
      },
    );
  }

  return context.next();
};

export const config: Config = {
  path: "/*",
  // The refusal is pointless if it costs more than it saves, so the edge
  // function never runs for files the CDN serves without touching a server.
  excludedPath: [
    // The public API is never user-agent filtered: its clients are HTTP
    // libraries by definition.
    "/api/*",
    "/_next/static/*",
    "/fonts/*",
    "/scenes/*",
    "/favicon.ico",
    "/robots.txt",
    "/sitemap.xml",
  ],
};
