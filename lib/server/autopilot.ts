/**
 * QRix Autopilot — the site's autonomous growth engine. SERVER ONLY.
 *
 * Two safe, fully-automatable pillars run on cron:
 *   1. Auto-blog     — writes a fresh SEO article each day with the free AI
 *                      backend and publishes it to the blog (Supabase-backed,
 *                      surfaced via ISR). Never publishes junk: if the AI is
 *                      unavailable or returns invalid content, it skips.
 *   2. Health watchdog (see app/api/cron/watchdog) — checks every subsystem
 *                      and pings the owner on Telegram when something degrades.
 *
 * Everything here is ENV-GATED: with no Supabase configured, getAutopilotPosts()
 * returns [] and the blog is byte-for-byte unchanged. Nothing auto-touches code
 * or deploys — that stays human-in-the-loop by design (see AUTOPILOT.md).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BlogPost } from "@/lib/blog";
import { POSTS } from "@/lib/blog";
import { runAiTask } from "./ai/manager";
import { notifyOwner } from "./telegram/notify";

const TABLE = "autopilot_posts";

/** Guarded Supabase client — null when env is absent (keeps the blog static). */
function sb(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try { return createClient(url, key); } catch { return null; }
}

export function autopilotConfigured(): boolean {
  return !!sb();
}

// ── Topic queue ──────────────────────────────────────────────────────────
// High-intent SEO topics QRix should own, each tied to a real tool. Ordered by
// priority; the autopilot publishes the first one not already live. Extend this
// list any time — new topics are picked up automatically.
type Topic = {
  slug: string;
  title: string;
  description: string;
  keywords: string[];
  category: BlogPost["category"];
  toolHref: string;
  toolLabel: string;
  angle: string; // guidance for the writer
  related: string[];
};

export const AUTOPILOT_TOPICS: Topic[] = [
  /* The queue ran dry once before and the blog went silent for 25 days. It
     nearly happened again: on 5 Dec 2026 only one of the 24 topics was still
     unpublished. The batch below is sized so the daily article has somewhere
     to go for three more weeks even if nobody adds to it.

     These are not invented subjects. They come from the queries the site
     already wins on — Yandex reports ~40% CTR on "размер фото 413 на 531" and
     ~23% on "ok ru downloader" — and from tools that have a page but no
     article pointing at it. Writing for a query nobody types is how a blog
     fills up without ever being read. */
  {
    slug: "foto-na-dokumenty-413-531",
    title: "Фото на документы 413×531: как сделать самому за минуту",
    description: "Размер 413×531 пикселей — это 35×45 мм при 300 DPI, стандарт паспорта РФ. Как обрезать фото точно под него бесплатно и не загружая снимок на сервер.",
    keywords: ["размер фото 413 на 531", "фото 413х531", "фото на паспорт 35х45", "фото на документы онлайн", "413x531 пикселей"],
    category: "Image", toolHref: "/ru/passport-photo/russia", toolLabel: "Сделать фото 413×531",
    angle: "Write in Russian. Start from the number itself: where 413×531 comes from (35×45 mm at 300 DPI, МВД Приказ № 773), because that is what people are searching. Then the head-size rule (не более 80% высоты кадра, ~5 мм над макушкой), what gets a photo rejected, and the fact that cropping happens in the browser so a passport photo never leaves the device. Practical, no padding.",
    related: ["passport-photo-online-free"],
  },
  {
    slug: "skachat-video-s-ok-ru",
    title: "Как скачать видео с OK.ru: три способа без программ",
    description: "Скачать ролик с Одноклассников в MP4 или вытащить из него звук — без установки программ и регистрации. Что работает в 2026 году, а что уже нет.",
    keywords: ["ok ru downloader", "скачать видео с одноклассников", "скачать с ok.ru", "одноклассники видео mp4"],
    category: "Video", toolHref: "/downloader", toolLabel: "Скачать видео с OK.ru",
    angle: "Write in Russian. Be honest about what breaks: private videos and age-gated ones cannot be fetched, and most 'downloader' sites wrap the file in ads or a watermark. Cover video, audio-only, and quality choice. Mention that YouTube is deliberately unsupported here, and why.",
    related: ["tiktok-video-download-without-watermark", "instagram-reels-download-mp3"],
  },
  {
    slug: "qr-code-for-restaurant-menu",
    title: "QR Code Menus That Still Work Next Year",
    description: "Most restaurant QR menus break when the menu file moves. Here is how to print one code that survives every menu change — and see how often it is scanned.",
    keywords: ["qr code menu", "restaurant qr code", "qr menu generator", "digital menu qr"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Make a menu QR code",
    angle: "The failure everyone hits: a static code points at a PDF URL, the PDF is replaced, every printed code is dead. Dynamic codes separate the printed code from the destination. Cover table-tent printing sizes, contrast and quiet zone, and reading the scan stats to see which tables actually use it.",
    related: ["qr-code-that-never-expires", "qr-code-analytics-tracking"],
  },
  {
    slug: "heic-to-jpg-converter",
    title: "HEIC to JPG: Why iPhone Photos Will Not Open, and the One-Click Fix",
    description: "Windows and most websites still refuse HEIC. Convert iPhone photos to JPG in the browser — the file never uploads, and the quality is untouched.",
    keywords: ["heic to jpg", "convert heic", "iphone photo won't open", "heic converter free"],
    category: "Image", toolHref: "/image-tools/convert", toolLabel: "Convert HEIC to JPG",
    angle: "Explain what HEIC is and why Apple uses it (half the size at the same quality), then why it fails elsewhere. Cover batch conversion, keeping EXIF, and the quality setting. The in-browser angle matters here: these are personal photos.",
    related: ["compress-image-without-losing-quality"],
  },
  {
    slug: "wifi-qr-code-generator",
    title: "A WiFi QR Code Guests Can Scan Instead of Typing Your Password",
    description: "Print one code and nobody asks for the WiFi password again. How the format works, which phones support it, and the characters that silently break it.",
    keywords: ["wifi qr code", "qr code for wifi password", "wifi qr generator", "share wifi qr"],
    category: "QR Codes", toolHref: "/qr-tools/wifi", toolLabel: "Make a WiFi QR code",
    angle: "Cover the WIFI:T:WPA;S:<ssid>;P:<password>;; payload, and the trap that matters: semicolons, colons and backslashes in a password must be escaped or the code silently connects to nothing. Android and iOS both handle it natively now. Suggest printing it for a café or a guest room, and say plainly that anyone who can see the code has the password.",
    related: ["vcard-qr-code-business-card"],
  },
  {
    slug: "compress-image-without-losing-quality",
    title: "How to Compress an Image Without Anyone Noticing",
    description: "Where the weight in a photo actually sits, which format to pick, and how far you can push compression before an eye can tell — with a before/after slider.",
    keywords: ["compress image", "reduce image size", "compress jpg", "image optimizer free"],
    category: "Image", toolHref: "/image-tools/compress", toolLabel: "Compress an image",
    angle: "Teach the decision, not the button: JPEG for photographs, PNG only for flat colour and transparency, WebP and AVIF for the web and what still refuses them. Explain quality 80 as the usual sweet spot and why going below 60 shows on skin and sky first.",
    related: ["heic-to-jpg-converter", "upscale-image-quality-ai-free"],
  },
  {
    slug: "pdf-to-excel-tables",
    title: "Getting a Table Out of a PDF Without Retyping It",
    description: "Converting a PDF table to Excel usually produces one column of mush. What decides whether a table survives, and how to tell before you start.",
    keywords: ["pdf to excel", "extract table from pdf", "pdf table to spreadsheet", "convert pdf table"],
    category: "PDF", toolHref: "/pdf-tools", toolLabel: "Open the PDF tools",
    angle: "The thing nobody says: a PDF has no idea it contains a table. Text PDFs keep positions that can be reconstructed; scanned PDFs need OCR and will guess. Explain how to tell which one you have (can you select the text?), and set expectations honestly for merged cells and multi-page tables.",
    related: ["convert-pdf-to-word-keep-formatting", "extract-text-from-image-ocr"],
  },
  {
    slug: "qr-code-size-for-print",
    title: "How Big Does a QR Code Need to Be? The Distance Rule",
    description: "A QR code that scans on screen can be unreadable on a poster. The ratio that decides it, the quiet zone everyone forgets, and what to print at.",
    keywords: ["qr code size", "qr code print size", "minimum qr code size", "qr code resolution for print"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Make a print-ready QR code",
    angle: "Lead with the 10:1 rule — scanning distance divided by ten is the minimum width. Then the quiet zone (four modules, and why a designer cropping it kills the code), contrast and why inverted codes often fail, SVG over PNG for print, and error correction level as insurance against a scuffed sticker.",
    related: ["svg-qr-code-for-print", "bulk-qr-code-generator-csv"],
  },
  {
    slug: "split-pdf-pages",
    title: "Splitting a PDF: Pull Out the Pages You Actually Need",
    description: "Extract a page range, separate every page, or cut a scanned document in two — in the browser, with the file staying on your machine.",
    keywords: ["split pdf", "extract pages from pdf", "separate pdf pages", "pdf splitter free"],
    category: "PDF", toolHref: "/pdf-tools/split", toolLabel: "Split a PDF",
    angle: "Cover the three real cases: one range out of a long report, every page as its own file, and splitting a double-sided scan. Mention that splitting does not re-encode, so quality is untouched and signatures on untouched pages survive. The privacy angle is the point for contracts and medical records.",
    related: ["merge-pdf-files-free", "compress-pdf-without-losing-quality"],
  },
  {
    slug: "remove-background-product-photo",
    title: "Background Removal for Product Photos That Marketplaces Accept",
    description: "Ozon, Wildberries and Amazon all want a clean white background. How to get one that passes, including the hair and glass edges that usually fail.",
    keywords: ["remove background product photo", "white background product", "wildberries фото требования", "marketplace photo background"],
    category: "Image", toolHref: "/image-tools/remove-bg", toolLabel: "Remove a background",
    angle: "Write for marketplace sellers. Cover the actual requirements (pure white vs transparent, minimum resolution), the two cases automatic removal still struggles with — fine hair and transparent glass — and how to fix an edge by hand afterwards. Say that the cutout runs in the browser, which matters when the catalogue is not public yet.",
    related: ["remove-background-from-image-free"],
  },
  {
    slug: "qr-code-on-business-card",
    title: "The QR Code on a Business Card: What to Put Behind It",
    description: "A card with a QR code that opens a homepage wastes the scan. What to link instead, which format saves the contact properly, and where to place it.",
    keywords: ["qr code business card", "vcard qr", "business card qr code size", "contact qr code"],
    category: "QR Codes", toolHref: "/qr-tools/vcard", toolLabel: "Make a vCard QR code",
    angle: "Argue the choice: a vCard saves straight to contacts, a link to a landing page can be measured and changed. Cover minimum size on a card (around 2 cm), placement away from the trim edge, and the vCard fields that phones actually read. Mention the escaping trap in names with commas.",
    related: ["vcard-qr-code-business-card", "linkedin-qr-code-networking"],
  },
  {
    slug: "convert-webp-to-jpg",
    title: "WebP Will Not Open: Converting to JPG and When Not To",
    description: "Saved an image from the web and nothing will open it? That is WebP. How to convert it, and why you may want to keep the WebP after all.",
    keywords: ["webp to jpg", "convert webp", "webp won't open", "webp converter"],
    category: "Image", toolHref: "/image-tools/convert", toolLabel: "Convert WebP",
    angle: "Short and useful. What WebP is, why browsers save it, which programs still refuse it. Then the counter-argument: for anything going back on the web, WebP is a third smaller at the same quality, so converting to JPG to 'fix' it makes the page slower. Cover transparency surviving to PNG but not JPG.",
    related: ["heic-to-jpg-converter", "compress-image-without-losing-quality"],
  },
  {
    slug: "qr-code-tracking-campaign",
    title: "Measuring a QR Campaign: What the Scan Data Can and Cannot Tell You",
    description: "Scans, cities, devices and times are measurable. Who scanned and whether they bought are not. How to design a campaign around the difference.",
    keywords: ["qr code tracking", "qr code analytics", "track qr scans", "qr campaign measurement"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Make a trackable QR code",
    angle: "Be precise about the limits — this is where most articles oversell. A dynamic code records a redirect: time, rough location, device, referrer. It cannot identify a person. Show how to use separate codes per placement to compare a poster against a flyer, and warn that a code photographed from a screenshot inflates counts.",
    related: ["qr-code-analytics-tracking", "qr-code-for-restaurant-menu"],
  },
  {
    slug: "scan-document-with-phone-to-pdf",
    title: "Scanning a Document With a Phone So It Looks Scanned, Not Photographed",
    description: "The difference is perspective, contrast and size. How to turn phone photos into a clean multi-page PDF that an office will accept.",
    keywords: ["scan document with phone", "photo to pdf", "jpg to pdf", "document scanner free"],
    category: "PDF", toolHref: "/pdf-tools", toolLabel: "Turn photos into a PDF",
    angle: "Cover the practical craft: flat surface, even light, shoot straight down, then crop to the page edge. Then the digital side — grayscale over colour for text, enough compression to email, and combining pages in the right order. The privacy line matters: passports and contracts should not be uploaded to a random site.",
    related: ["split-pdf-pages", "extract-text-from-image-ocr"],
  },
  {
    slug: "qr-code-for-telegram-channel",
    title: "A QR Code for a Telegram Channel That You Can Repoint Later",
    description: "Print a code for a channel, then change the channel. With a dynamic code the printed sticker keeps working — and you can see how many people scanned it.",
    keywords: ["telegram qr code", "qr code for telegram channel", "telegram link qr", "qr код телеграм"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Make a Telegram QR code",
    angle: "Relevant for the CIS audience, where Telegram is the main channel. Cover t.me link formats (channel, group, bot, direct message), why a static code is a trap if the channel is ever renamed, and adding the channel avatar to the centre of the code without breaking it.",
    related: ["qr-code-for-instagram", "qr-code-that-never-expires"],
  },
  {
    slug: "reduce-pdf-size-for-email",
    title: "Your PDF Is Too Big to Email. Here Is Where the Weight Is.",
    description: "Most oversized PDFs are oversized for one reason, and it is almost always the images. How to find it and fix it without the text going soft.",
    keywords: ["reduce pdf size", "pdf too large to email", "compress pdf for email", "pdf size limit"],
    category: "PDF", toolHref: "/pdf-tools/compress", toolLabel: "Compress a PDF",
    angle: "Diagnose before compressing: scanned pages are images, so they dominate; embedded fonts and vector drawings rarely do. Give the common limits (Gmail 25 MB, most corporate mail 10 MB), explain downsampling to 150 DPI as the usual safe step, and warn that compressing an already-compressed scan twice is what makes text mushy.",
    related: ["compress-pdf-without-losing-quality", "split-pdf-pages"],
  },
  {
    slug: "image-to-text-russian-ocr",
    title: "Распознать текст с фото: когда OCR работает, а когда врёт",
    description: "Вытащить текст из скриншота или скана — дело одной минуты. Но на рукописном тексте и плохом свете OCR ошибается молча. Как это заметить.",
    keywords: ["распознать текст с фото", "текст с картинки онлайн", "ocr онлайн бесплатно", "фото в текст"],
    category: "Image", toolHref: "/image-tools/image-to-text", toolLabel: "Распознать текст",
    angle: "Write in Russian. Cover Cyrillic specifically — the letters OCR confuses (и/н, ш/щ, З/Э) and why a 90% accurate result still needs reading. Practical cases: screenshot, book page, document scan, receipt. Say plainly that handwriting is still unreliable.",
    related: ["extract-text-from-image-ocr", "scan-document-with-phone-to-pdf"],
  },
  {
    slug: "qr-code-generator-with-logo",
    title: "Putting a Logo in a QR Code Without Breaking It",
    description: "A QR code carries its own spare capacity. How much of the middle you can cover before scanners start failing, and how to test it properly.",
    keywords: ["qr code with logo", "custom qr code", "branded qr code", "logo in qr code"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Make a QR code with a logo",
    angle: "Explain error correction honestly: level H recovers about 30%, which is the budget the logo spends — not a licence to cover a third of the code, because the finder patterns in the corners must stay clean. Cover contrast, keeping the logo square and centred, and testing on an old cheap phone rather than the newest one.",
    related: ["ai-qr-code-art-generator", "qr-code-size-for-print"],
  },
  {
    slug: "are-qr-codes-safe-quishing",
    title: "Are QR Codes Safe? How to Spot a Quishing Scam Before You Scan",
    description: "QR phishing (“quishing”) is rising fast. Learn how to check where a QR code really goes and spot scams before you scan — with a free safety checker.",
    keywords: ["are qr codes safe", "qr code scam", "quishing", "is this qr code safe", "qr phishing"],
    category: "QR Codes", toolHref: "/qr-tools/decode", toolLabel: "Check a QR code safely",
    angle: "Explain quishing, real-world examples (fake parking meters, fake payment stickers), the warning signs (shorteners, look-alike domains, http, IP hosts), and how QRix's decoder shows the real destination and a risk verdict BEFORE opening. Reassuring, practical, no fear-mongering.",
    related: ["what-is-a-dynamic-qr-code", "how-to-create-a-qr-code"],
  },
  {
    slug: "qr-code-that-never-expires",
    title: "Do QR Codes Expire? How to Make One That Lasts Forever (Free)",
    description: "Many “free” QR tools quietly deactivate your code after a trial. Here's how QR code expiry actually works and how to create one that never expires.",
    keywords: ["do qr codes expire", "qr code expiration", "qr code that never expires", "permanent qr code", "free qr code no expiration"],
    category: "QR Codes", toolHref: "/free-forever", toolLabel: "Make a permanent QR code",
    angle: "Clarify static vs dynamic and WHY some tools expire codes (they gate the redirect behind a subscription). Show how to avoid the bait-and-switch and make a static code that literally never expires. Honest about the trade-offs of dynamic codes.",
    related: ["what-is-a-dynamic-qr-code", "how-to-create-a-qr-code"],
  },
  {
    slug: "ai-qr-code-art-generator",
    title: "AI QR Code Art: Turn a Boring Code Into a Scannable Poster",
    description: "Create beautiful, on-brand AI QR code art that still scans — for free. A step-by-step guide to artistic QR codes that get more scans.",
    keywords: ["ai qr code art", "qr code art generator", "artistic qr code", "custom qr code design", "beautiful qr code"],
    category: "AI", toolHref: "/qr-art", toolLabel: "Create AI QR art",
    angle: "Explain why plain codes underperform, how AI art backgrounds lift scan rates, and the golden rule: keep high error-correction and contrast so it still scans. Walk through QRix's free AI QR Art tool.",
    related: ["how-to-create-a-qr-code"],
  },
  {
    slug: "upi-qr-code-for-payments",
    title: "How to Create a UPI QR Code for Payments (Free, No App)",
    description: "Accept UPI payments with a free QR code — for your shop, stall or invoice. Step-by-step, works with any UPI app, no signup.",
    keywords: ["upi qr code", "upi qr code generator", "create upi qr", "qr code for payment india", "upi payment qr"],
    category: "QR Codes", toolHref: "/qr-tools/upi", toolLabel: "Create a UPI QR code",
    angle: "Explain the upi:// payment format (payee VPA, name, amount, note), where to print it, and safety tips. Practical for Indian merchants and freelancers.",
    related: ["how-to-create-a-qr-code"],
  },
  {
    slug: "gs1-digital-link-qr-code",
    title: "GS1 Digital Link QR Codes: The 2027 Retail Standard, Explained",
    description: "GS1 Digital Link turns one QR code into a product's barcode, webpage and traceability record. Here's what it is and how to create one free.",
    keywords: ["gs1 digital link", "gs1 qr code", "digital link qr", "product qr code", "gs1 sunrise 2027"],
    category: "QR Codes", toolHref: "/qr-tools/gs1-digital-link", toolLabel: "Create a GS1 Digital Link",
    angle: "Explain GS1 Digital Link, the 2027 'Sunrise' migration from EAN barcodes, GTIN + batch/serial/expiry, and how brands can start now for free with QRix.",
    related: ["how-to-create-a-qr-code"],
  },
  /* ── low-competition niches Search Console already shows working
        (AI / 3D / downloader long-tails get impressions faster than
        head QR terms) — prioritized right after the launch batch ── */
  {
    slug: "free-ai-avatar-generator-no-signup",
    title: "Free AI Avatar Generator: Turn a Selfie into a Profile Picture (No Signup)",
    description: "Make an AI avatar from any photo — cartoon, anime, cyberpunk and more styles. Free, no signup, no watermark, works in the browser.",
    keywords: ["ai avatar generator", "free ai avatar", "ai profile picture maker", "photo to avatar", "ai avatar from photo no signup"],
    category: "AI", toolHref: "/ai-tools/avatar-generator", toolLabel: "Create your AI avatar",
    angle: "Search Console shows this exact query rising. Cover: what makes a good source selfie, style choices (cartoon/anime/realistic), where avatars work best (Telegram, Instagram, LinkedIn), privacy (photo processed then discarded). Position QRix vs signup-walled competitors.",
    related: ["ai-image-tools-free"],
  },
  {
    slug: "image-to-3d-model-online-free",
    title: "Image to 3D Model Online: Turn Any Photo into a 3D Object (Free)",
    description: "Convert a single photo into a textured 3D model you can rotate and export as GLB, OBJ or STL — free and in your browser, no software needed.",
    keywords: ["image to 3d", "image to 3d model", "photo to 3d model free", "2d to 3d converter online", "picture to 3d model"],
    category: "AI", toolHref: "/3d-tools/image-to-3d", toolLabel: "Convert your image to 3D",
    angle: "This query already earned our first click. Explain how single-image 3D works (AI depth + mesh), what photos convert best, export formats (GLB for web/AR, STL for 3D printing, USDZ for iPhone AR), and a mini-tutorial with the QRix 3D studio.",
    related: ["free-ai-avatar-generator-no-signup"],
  },
  {
    slug: "ai-image-denoiser-online",
    title: "AI Image Denoiser: Clean Grainy, Noisy Photos Online Free",
    description: "Remove grain and noise from low-light photos with AI — free online denoiser, no signup, full resolution kept.",
    keywords: ["ai image denoiser", "remove noise from photo", "denoise image online", "fix grainy photos", "photo noise reduction free"],
    category: "AI", toolHref: "/ai-tools/image-denoiser", toolLabel: "Denoise a photo",
    angle: "Search Console shows impressions for this. Cover why night photos get noisy (ISO), AI vs classic blur denoising, before/after expectations, and when to also use the upscaler. Practical, phone-photographer-friendly.",
    related: ["free-ai-avatar-generator-no-signup", "image-to-3d-model-online-free"],
  },
  {
    slug: "tiktok-video-download-without-watermark",
    title: "How to Download TikTok Videos Without the Watermark (Free, 2026)",
    description: "Save any public TikTok in HD with no watermark, or keep just the sound as MP3 — free, no app, works on iPhone, Android and PC.",
    keywords: ["download tiktok without watermark", "tiktok video download no watermark", "save tiktok no logo", "tiktok downloader hd free", "tiktok sound to mp3"],
    category: "Guides", toolHref: "/downloader/tiktok", toolLabel: "Download a TikTok (no watermark)",
    angle: "Step-by-step with the share-link flow, why the watermark disappears (separate CDN rendition), saving sounds as MP3, and the legal/etiquette note (personal use, credit creators). Mention it also works with vt.tiktok.com short links.",
    related: ["instagram-reels-download-mp3"],
  },
  {
    slug: "instagram-reels-download-mp3",
    title: "Download Instagram Reels as Video or MP3: The Complete Guide",
    description: "Save public Reels in HD or extract just the audio as MP3 — free online, no login, on any device.",
    keywords: ["download instagram reels", "instagram reels to mp3", "save reels audio", "instagram video downloader free", "reels download hd"],
    category: "Guides", toolHref: "/downloader/instagram", toolLabel: "Download a Reel",
    angle: "Cover both video and the MP3 audio-extraction use case (saving trending sounds), photo posts and carousels, why login is never needed for public posts, and troubleshooting (private accounts, region locks).",
    related: ["tiktok-video-download-without-watermark"],
  },
  /* ── PDF + image how-tos: the tools now localized for RU/UZ (Yandex is
        already sending traffic to these queries — sustain it with content) ── */
  {
    slug: "convert-pdf-to-word-keep-formatting",
    title: "How to Convert PDF to Word Without Losing Formatting (Free)",
    description: "PDF to Word conversions usually scramble tables and fonts. Here's how to convert a PDF to an editable Word file that keeps the layout 1:1 — free, no signup.",
    keywords: ["convert pdf to word", "pdf to word keep formatting", "pdf to word free no signup", "edit a pdf in word", "pdf to docx online"],
    category: "PDF", toolHref: "/pdf-tools/pdf-to-word", toolLabel: "Convert PDF to Word free",
    angle: "Explain WHY most converters break tables/columns (they rebuild layout from scratch), how a proper cloud engine preserves it, when OCR is needed (scans), and a step-by-step with QRix. Mention the RU/UZ audience gets localized pages. Practical, office-worker-friendly.",
    related: ["merge-pdf-files-free", "compress-pdf-without-losing-quality"],
  },
  {
    slug: "compress-pdf-without-losing-quality",
    title: "How to Compress a PDF Without Losing Quality (Free Online)",
    description: "Email bouncing your PDF for being too big? Here's how to shrink a PDF's size while keeping it readable — free, in the browser, nothing uploaded.",
    keywords: ["compress pdf", "reduce pdf size", "shrink pdf", "compress pdf without losing quality", "make pdf smaller free"],
    category: "PDF", toolHref: "/pdf-tools/compress", toolLabel: "Compress a PDF free",
    angle: "What actually makes a PDF big (images, embedded fonts), how compression balances size vs quality, typical size targets for email (25MB) and web uploads, and privacy (on-device). Step-by-step with QRix.",
    related: ["convert-pdf-to-word-keep-formatting", "merge-pdf-files-free"],
  },
  {
    slug: "merge-pdf-files-free",
    title: "How to Merge PDF Files Into One (Free, No Signup)",
    description: "Combine multiple PDFs into a single document in the right order — free, in your browser, with no watermark and nothing uploaded to a server.",
    keywords: ["merge pdf", "combine pdf files", "join pdf online", "merge pdf free", "put pdfs together"],
    category: "PDF", toolHref: "/pdf-tools/merge", toolLabel: "Merge PDFs free",
    angle: "When you need to merge (contracts, scans, reports), how to reorder pages, why on-device matters for sensitive docs, and a quick walkthrough. Note there is no file-count limit.",
    related: ["compress-pdf-without-losing-quality", "convert-pdf-to-word-keep-formatting"],
  },
  {
    slug: "remove-background-from-image-free",
    title: "How to Remove the Background From an Image Free (AI, 1 Click)",
    description: "Get a clean transparent PNG from any photo with AI — no manual selecting, no watermark, full resolution, free. Perfect for product shots and profile pictures.",
    keywords: ["remove background from image", "remove background free", "transparent background png", "erase background from photo", "background remover no watermark"],
    category: "AI", toolHref: "/ai-tools/background-remover", toolLabel: "Remove a background free",
    angle: "How AI cutout works vs the old magic-wand method, best source photos (clear subject/edges), use cases (e-commerce, avatars, stickers), and privacy. Step-by-step. Note RU/UZ localized pages exist.",
    related: ["upscale-image-quality-ai-free", "extract-text-from-image-ocr"],
  },
  {
    slug: "upscale-image-quality-ai-free",
    title: "How to Improve Photo Quality With AI (Free Upscaler)",
    description: "Turn a small or blurry photo into a sharper, higher-resolution image with AI — free, online, no signup. Great for old photos and low-res downloads.",
    keywords: ["improve photo quality", "ai image upscaler free", "increase image resolution", "enhance blurry photo", "upscale image online"],
    category: "AI", toolHref: "/ai-tools/image-upscaler", toolLabel: "Upscale a photo free",
    angle: "How AI upscaling reconstructs detail (vs simple resizing), realistic expectations (2–4×), best inputs, and when to also denoise. Walkthrough with QRix.",
    related: ["remove-background-from-image-free", "extract-text-from-image-ocr"],
  },
  {
    slug: "extract-text-from-image-ocr",
    title: "How to Extract Text From an Image or Photo (Free OCR)",
    description: "Pull editable text out of a screenshot, scan or photo with free OCR — English, Russian and Uzbek, no signup, in your browser.",
    keywords: ["extract text from image", "image to text", "ocr online free", "text from photo", "copy text from picture"],
    category: "AI", toolHref: "/ai-tools/ocr", toolLabel: "Extract text from an image",
    angle: "What OCR is, best-quality inputs (clear printed text), multi-language support (RU/UZ/EN), use cases (receipts, documents, screenshots), and limits (handwriting). Step-by-step.",
    related: ["remove-background-from-image-free", "upscale-image-quality-ai-free"],
  },
  {
    slug: "bulk-qr-code-generator-csv",
    title: "How to Generate Hundreds of QR Codes at Once from a CSV",
    description: "Create QR codes in bulk from a spreadsheet — for tickets, assets, tables or products. Free, no signup, download them all at once.",
    keywords: ["bulk qr code generator", "qr codes from csv", "batch qr code", "mass qr code generator", "generate multiple qr codes"],
    category: "QR Codes", toolHref: "/bulk-qr", toolLabel: "Generate QR codes in bulk",
    angle: "Show the CSV workflow (one row per code), naming/organising the output, print tips, and use cases: event tickets, table numbers, asset tags, product labels.",
    related: ["how-to-create-a-qr-code"],
  },
  {
    slug: "qr-code-analytics-tracking",
    title: "How to Track QR Code Scans (Analytics That Actually Work)",
    description: "Measure who scans your QR code, where and when — and attribute conversions. A practical guide to dynamic QR analytics, free.",
    keywords: ["qr code analytics", "track qr code scans", "qr code tracking", "qr code scan statistics", "dynamic qr code tracking"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Create a trackable QR code",
    angle: "Explain dynamic codes, what you can measure (scans, location, device, time), UTM pass-through into Google Analytics for conversion attribution, and how to read the data to improve campaigns.",
    related: ["what-is-a-dynamic-qr-code", "how-to-create-a-qr-code"],
  },
  {
    slug: "vcard-qr-code-business-card",
    title: "vCard QR Codes: The Digital Business Card That Saves to Contacts",
    description: "Put a QR code on your card, badge or email signature so anyone can save your details in one tap. Create a free vCard QR code.",
    keywords: ["vcard qr code", "qr code business card", "digital business card qr", "contact qr code", "qr code for contact details"],
    category: "QR Codes", toolHref: "/qr-tools/vcard", toolLabel: "Create a vCard QR code",
    angle: "Explain vCard QR codes, what fields to include, where to place them (badges, signatures, cards), and why they beat paper cards. Practical and concise.",
    related: ["how-to-create-a-qr-code"],
  },
  {
    slug: "svg-qr-code-for-print",
    title: "Why You Should Use an SVG QR Code for Print (and How)",
    description: "Blurry QR codes fail to scan. Use a crisp, infinitely scalable SVG for posters, packaging and signage — free, with logo and colours.",
    keywords: ["svg qr code", "qr code for print", "high resolution qr code", "vector qr code", "printable qr code"],
    category: "QR Codes", toolHref: "/qr-art", toolLabel: "Design a print-ready QR code",
    angle: "Explain raster vs vector, why SVG/PDF stays sharp at any size, minimum print sizes, quiet zones, contrast, and QRix's free SVG/PDF export with eye shapes and gradients.",
    related: ["how-to-create-a-qr-code"],
  },
  {
    slug: "qr-code-for-instagram",
    title: "How to Make a QR Code for Your Instagram (Grow Followers Offline)",
    description: "Turn posters, packaging and cards into Instagram followers with a free QR code that opens your profile instantly. Step-by-step.",
    keywords: ["qr code for instagram", "instagram qr code", "qr code to instagram profile", "social media qr code", "grow instagram followers"],
    category: "QR Codes", toolHref: "/qr-tools/url", toolLabel: "Create an Instagram QR code",
    angle: "Show how to link a QR to an IG profile, creative placements (packaging, receipts, events), and tracking scans to see what drives follows. Upbeat and practical.",
    related: ["how-to-create-a-qr-code"],
  },
  /* ── Batch added 2026-08-30: the queue above (21 topics) was fully
        exhausted by 2026-08-05 and the daily cron had been silently
        publishing nothing for 25 days. Picked from `npm run kpi -- --days 28
        --json`, filtered for demand NOT already covered by a topic above
        (background-remover and bulk-qr variants dominate the raw list and
        are already owned) and cross-checked against BOTH topic sources —
        this array AND the static lib/blog.ts POSTS, which autopilot also
        treats as "existing" (see runAutopilot's `existing` set). That second
        check dropped three of the original six candidates: wifi (dup of the
        static wifi-qr-code-guide), tiktok-profile-qr (dup of the static
        tiktok-qr-code) and "scan without an app" (dup of the static
        scan-qr-code-from-image) — all real GSC demand, already served.
        Ordered by the LANDING PAGE'S real 28-day impressions, each verified
        200 live before being added: passport-photo 204 imp, face-enhancer
        128, linkedin 50. ── */
  {
    slug: "passport-photo-online-free",
    title: "How to Take a Passport Photo Online for Free (Any Country's Spec)",
    description: "Turn a phone photo into a compliant passport, visa or ID photo — correct size, background and DPI for your country, free and in the browser.",
    keywords: ["passport photo online", "free passport photo maker", "passport photo size", "create passport size photo online free", "visa photo online"],
    category: "Image", toolHref: "/image-tools/passport-photo", toolLabel: "Make a passport photo free",
    angle: "This page already earns 204 impressions/28d with zero blog support. Explain why passport photos get rejected (wrong size, background, head position), how QRix auto-crops to a country's exact spec (US 2x2in, Schengen 35x45mm, etc.) with a plain white background, and a step-by-step. Mention the RU/UZ localized versions and per-country pages exist for readers who want an exact size.",
    related: ["remove-background-from-image-free", "upscale-image-quality-ai-free"],
  },
  {
    slug: "ai-face-enhancer-free",
    title: "AI Face Enhancer: Fix Blurry, Low-Light or Old Photos Free",
    description: "Sharpen faces, fix low-light grain and restore old photos with AI — free, online, no signup, and the rest of the photo stays untouched.",
    keywords: ["ai face enhancer", "ai face enhancer free", "face enhancer", "face enhancer ai", "face photo enhancer", "enhance face online free"],
    category: "AI", toolHref: "/ai-tools/face-enhancer", toolLabel: "Enhance a face photo free",
    angle: "128 impressions/28d on the tool page, zero blog support. Explain how AI face restoration differs from a generic upscaler (it recognises facial structure, so eyes/skin/hair repair cleanly instead of just sharpening pixels), realistic before/after expectations, best use cases (old family photos, low-light selfies, profile pictures), and a walkthrough. Cross-link the general upscaler and denoiser for non-face photos.",
    related: ["upscale-image-quality-ai-free", "ai-image-denoiser-online"],
  },
  {
    slug: "linkedin-qr-code-networking",
    title: "How to Create a LinkedIn QR Code for Networking Events",
    description: "Skip typing your name into a search bar — a LinkedIn QR code lets someone connect with you in one scan, right from a conference badge or business card.",
    keywords: ["linkedin qr code", "create linkedin qr code", "generate linkedin qr code", "qr code for linkedin profile", "linkedin qr code networking"],
    category: "QR Codes", toolHref: "/qr-tools/linkedin", toolLabel: "Create a LinkedIn QR code",
    angle: "50 impressions/28d on the page. Cover where LinkedIn's own in-app QR code falls short (only scannable inside the LinkedIn app, not from a camera), how a URL-based code fixes that, and placements: conference badges, resume footer, email signature, business card back. Pair with the vCard article for the 'which one do I actually need' question.",
    related: ["vcard-qr-code-business-card", "qr-code-for-instagram"],
  },
];

// ── Reading (blog integration) ─────────────────────────────────────────────
/* A transient Supabase error must NOT read as "no posts" / "no such post".
   Every caller is ISR-cached for an hour (sitemap, blog index, articles, rss),
   so swallowing an error into [] or undefined froze the failure in place: on
   2026-11-17 one verify run saw the sitemap lose 23 URLs and the next saw ten
   autopilot articles answering with the homepage canonical, a minute apart.
   Now: retry once, then THROW. A thrown ISR revalidation keeps serving the
   last good render; only "Supabase not configured" and "no row" mean absent. */
async function withRetry<T>(run: () => PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T | null> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await run();
      if (!error) return data;
      last = new Error(error.message);
    } catch (e) {
      last = e;
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
  }
  throw last instanceof Error ? last : new Error("autopilot: Supabase read failed");
}

/** All published autopilot posts, newest first. [] when Supabase is off; throws on a read error. */
export async function getAutopilotPosts(): Promise<BlogPost[]> {
  const client = sb();
  if (!client) return [];
  const data = await withRetry(() =>
    client.from(TABLE).select("data").order("created_at", { ascending: false }).limit(500),
  );
  return (data || []).map((r) => (r as { data: BlogPost }).data).filter((p) => p && p.slug);
}

/** A single autopilot post by slug; undefined when absent or Supabase is off; throws on a read error. */
export async function getAutopilotPost(slug: string): Promise<BlogPost | undefined> {
  const client = sb();
  if (!client) return undefined;
  const data = await withRetry(() => client.from(TABLE).select("data").eq("slug", slug).maybeSingle());
  return data ? (data as { data: BlogPost }).data : undefined;
}

// ── Writing (cron) ──────────────────────────────────────────────────────────
const readMins = (post: Pick<BlogPost, "intro" | "sections">) => {
  const words = (post.intro + " " + post.sections.map((s) => s.p.join(" ")).join(" ")).split(/\s+/).length;
  return Math.max(3, Math.round(words / 200));
};

/** Extract the first balanced JSON object from a model reply. */
function extractJson(text: string): unknown | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

/** Ask the AI to write the article body. Returns null if unusable (never junk). */
async function writeArticle(topic: Topic): Promise<BlogPost | null> {
  const prompt = `You are a senior SEO content writer for QRix, a free on-device QR/PDF/image/AI tools site.
Write a genuinely helpful, accurate, original article. Do NOT invent statistics, prices or fake quotes.
Topic: "${topic.title}"
Primary keywords: ${topic.keywords.join(", ")}
Angle: ${topic.angle}
The article must naturally recommend this free QRix tool: ${topic.toolLabel} (${topic.toolHref}).

Return ONLY valid JSON (no prose, no code fences) with this exact shape:
{
  "description": "meta description, 140-160 chars, includes the primary keyword",
  "intro": "2-3 sentence opening paragraph that hooks the reader",
  "sections": [ { "h": "H2 heading", "p": ["paragraph", "paragraph"] } ],
  "faqs": [ { "q": "question", "a": "concise answer" } ]
}
Rules: 4 to 5 sections, each with 1-3 short paragraphs; 4 FAQs; clear, warm, plain English; no markdown inside strings.`;

  let text = "";
  try {
    const res = await runAiTask("text", { prompt }, { cacheTtl: 0 });
    text = (res?.text || "").trim();
  } catch {
    return null;
  }
  const parsed = extractJson(text) as {
    description?: string; intro?: string;
    sections?: { h?: string; p?: string[] }[]; faqs?: { q?: string; a?: string }[];
  } | null;
  if (!parsed) return null;

  const sections = (parsed.sections || [])
    .map((s) => ({ h: String(s.h || "").trim(), p: (s.p || []).map((x) => String(x).trim()).filter(Boolean) }))
    .filter((s) => s.h && s.p.length);
  const faqs = (parsed.faqs || [])
    .map((f) => ({ q: String(f.q || "").trim(), a: String(f.a || "").trim() }))
    .filter((f) => f.q && f.a);
  const intro = String(parsed.intro || "").trim();
  // Quality gate — refuse to publish thin content.
  if (sections.length < 3 || faqs.length < 2 || intro.length < 60) return null;

  const post: BlogPost = {
    slug: topic.slug,
    title: topic.title,
    description: (parsed.description || topic.description).trim().slice(0, 200),
    keywords: topic.keywords,
    category: topic.category,
    date: new Date().toISOString(),
    readMins: 5,
    toolHref: topic.toolHref,
    toolLabel: topic.toolLabel,
    intro,
    sections,
    faqs,
    related: topic.related,
  };
  post.readMins = readMins(post);
  return post;
}

export type AutopilotResult = {
  published: boolean;
  slug?: string;
  title?: string;
  reason?: string;
};

/** Pick the next unpublished topic, write it, and publish it. */
export async function runAutopilot(): Promise<AutopilotResult> {
  const client = sb();
  if (!client) return { published: false, reason: "supabase_not_configured" };

  const existing = new Set(POSTS.map((p) => p.slug));
  for (const p of await getAutopilotPosts()) existing.add(p.slug);
  const topic = AUTOPILOT_TOPICS.find((t) => !existing.has(t.slug));
  if (!topic) {
    // Silent for 25 days (2026-08-05 → 2026-08-30, see BACKLOG.md) before
    // anyone noticed the queue had run dry — the AI-skip path below alerts,
    // this path did not. An empty queue is a standing problem, not a one-off,
    // so it re-alerts once a day rather than once ever.
    notifyOwner("autopilot:empty", `🤖 <b>Autopilot queue is empty</b> — all ${AUTOPILOT_TOPICS.length} topics in AUTOPILOT_TOPICS are published. Add more in lib/server/autopilot.ts or the daily article stops.`, 20 * 3_600_000);
    return { published: false, reason: "no_pending_topics" };
  }

  const post = await writeArticle(topic);
  if (!post) {
    notifyOwner("autopilot:ai", `🤖 <b>Autopilot</b> skipped “${topic.slug}” — AI unavailable or output rejected by the quality gate.`, 3_600_000);
    return { published: false, reason: "ai_unavailable_or_low_quality" };
  }

  try {
    const { error } = await client.from(TABLE).insert({ slug: post.slug, data: post });
    if (error) return { published: false, reason: `db_error:${error.message}` };
  } catch (e) {
    return { published: false, reason: `db_exception:${(e as Error).message}` };
  }

  // Push the new post live immediately (blog + sitemap) instead of waiting for ISR.
  try {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/blog");
    revalidatePath(`/blog/${post.slug}`);
    revalidatePath("/sitemap.xml");
  } catch { /* outside a request scope — hourly ISR still refreshes both */ }

  // Ping Bing + Yandex the moment the article is live (IndexNow). The full
  // sitemap goes with it so the whole site's coverage is refreshed daily and
  // key-verification retries itself until the engines accept it.
  try {
    const { submitSitemapIndexNow } = await import("./indexnow");
    void submitSitemapIndexNow();
  } catch { /* non-fatal */ }

  notifyOwner(
    "autopilot:pub",
    `✍️ <b>Autopilot published a new article</b>\n<b>${post.title}</b>\n/blog/${post.slug} · ${post.readMins} min · ${post.sections.length} sections`,
    0,
  );
  return { published: true, slug: post.slug, title: post.title };
}
