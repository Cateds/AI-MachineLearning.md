import puppeteer from "puppeteer";
import http from "node:http";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import serveHandler from "serve-handler";
import { buildHtml, type ArticleData } from "./build-html";
import { rewriteInternalLinks } from "./rewrite-links";
import {
  AUTHOR_NAME,
  AUTHOR_URL,
  DIST_DIR,
  GITHUB_URL,
  LICENSE_URL,
  PDF_PARTS,
  SITE_SUBTITLE,
  SITE_TITLE,
  SITE_URL,
  SKIP_PAGES,
  comparePages,
  partIndexOf,
  partLabelOf,
} from "./site-config";

const CONCURRENCY = 4;

const PUBLIC_DIR = resolve(process.cwd(), DIST_DIR);
const SITEMAP_PATH = join(PUBLIC_DIR, "sitemap.xml");
const OUTPUT_DIR = resolve(process.cwd(), "pdf-output");
const OUTPUT_FILE = join(OUTPUT_DIR, "AI-MachineLearning.pdf");

// 页边距与打印区尺寸（CSS px，1in = 96px；A4 = 21cm x 29.7cm）
const PAGE_MARGIN = "2cm";
const PRINTABLE_WIDTH = Math.round(((21 - 2 - 2) / 2.54) * 96);
const PRINTABLE_HEIGHT = Math.round(((29.7 - 2 - 2) / 2.54) * 96);

const SKIP_BUILD = process.argv.includes("--skip-build");
const CI = process.env.CI === "true";
const TAG = process.env.RELEASE_TAG?.trim() || readLatestGitTag() || "";

const pathPrefix = new URL(SITE_URL).pathname; // /AI-MachineLearning.md/

function readLatestGitTag(): string | undefined {
  try {
    return execSync("git tag --sort=-version:refname", {
      cwd: process.cwd(),
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)
      .map((tag) => tag.trim())
      .find(Boolean);
  } catch {
    return undefined;
  }
}

/** 站内 URL → 统一的路由路径，例如 /Part.1/lecture2.html → /Part.1/lecture2 */
function toPagePath(pathname: string): string {
  let rel = pathname.startsWith(pathPrefix) ? pathname.slice(pathPrefix.length) : pathname;
  rel = rel.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.html?$/i, "");
  return rel ? `/${rel}` : "/index";
}

/** 站内 URL → 本地 dist 里的请求路径，找不到对应文件时返回 null */
function toRequestPath(pathname: string): string | null {
  let rel = pathname.startsWith(pathPrefix) ? pathname.slice(pathPrefix.length) : pathname;
  rel = rel.replace(/^\/+/, "");

  const candidates = [
    rel, // Part.1/lecture2.html
    `${rel}.html`, // Part.1/lecture2（cleanUrls）
    join(rel, "index.html"), // Part.1
  ];

  for (const candidate of candidates) {
    if (candidate && existsSync(join(PUBLIC_DIR, candidate))) {
      return `/${candidate}`;
    }
  }

  return rel ? null : "/";
}

async function main() {
  if (!SKIP_BUILD) {
    console.log("[1/5] Building site...");
    execSync("pnpm run build", { stdio: "inherit", cwd: process.cwd() });
  } else {
    console.log("[1/5] Build skipped (dist dir already exists)");
  }
  console.log(`   Release tag: ${TAG || "(none)"}`);

  if (!existsSync(SITEMAP_PATH) || !readFileSync(SITEMAP_PATH, "utf-8").trim()) {
    console.error("❌ 找不到 sitemap.xml。请确认 config.mts 里配置了 sitemap.hostname，并先执行构建。");
    process.exit(1);
  }

  console.log("[2/5] Parsing sitemap...");
  const sitemap = readFileSync(SITEMAP_PATH, "utf-8");
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

  interface Task {
    requestPath: string;
    pagePath: string;
  }
  const tasks: Task[] = [];
  const seenPages = new Set<string>();

  for (const url of urls) {
    const pathname = new URL(url).pathname;
    const requestPath = toRequestPath(pathname);
    if (!requestPath) {
      console.log(`   ⚠ 跳过（dist 中找不到对应文件）: ${pathname}`);
      continue;
    }
    const pagePath = toPagePath(pathname);
    if (seenPages.has(pagePath)) continue;
    seenPages.add(pagePath);
    tasks.push({ requestPath, pagePath });
  }

  if (tasks.length === 0) {
    console.error("❌ sitemap 里没有可导出的页面。");
    process.exit(1);
  }
  console.log(`   Found ${tasks.length} content pages, path prefix: "${pathPrefix}"`);

  const server = http.createServer((req, res) => {
    serveHandler(req, res, {
      public: PUBLIC_DIR,
      cleanUrls: true,
    });
  });

  const port = await new Promise<number>((resolvePort, reject) => {
    server.listen(0, () => {
      const addr = server.address();
      if (addr && typeof addr === "object") resolvePort(addr.port);
      else reject(new Error("Failed to get server port"));
    });
    server.on("error", reject);
  });
  console.log(`[3/5] Local server started on port ${port}`);

  console.log(`[4/5] Extracting page content (${CONCURRENCY} workers)...`);
  const browser = await puppeteer.launch({
    headless: true,
    args: CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
  });

  interface ScrapedArticle {
    path: string;
    title: string;
    content: string;
  }
  const scraped: ScrapedArticle[] = [];

  try {
    const queue = tasks.slice();
    const total = queue.length;
    let done = 0;

    async function scrapeWorker(workerId: number) {
      let task: Task | undefined;
      while ((task = queue.shift())) {
        done++;
        const tag = `[${String(done).padStart(2)}/${total}] W${workerId}`;

        const page = await browser.newPage();
        try {
          await page.goto(`http://localhost:${port}${task.requestPath}`, {
            waitUntil: "networkidle0",
            timeout: 30000,
          });

          await new Promise((r) => setTimeout(r, 600));

          const data = await page.evaluate((prefix: string) => {
            const vpDoc = document.querySelector<HTMLElement>(".vp-doc");
            if (!vpDoc) return null;

            // VitePress 的正文包在 .vp-doc 里的一个 div 中
            const contentEl =
              (vpDoc.querySelector(":scope > div") as HTMLElement | null) ?? vpDoc;
            const clone = contentEl.cloneNode(true) as HTMLElement;

            // 图片地址去掉 base 前缀，这样 PDF 页面（服务在 dist 根目录）也能加载
            clone.querySelectorAll("img[src]").forEach((img) => {
              const src = img.getAttribute("src");
              if (src && !src.startsWith("http") && !src.startsWith("data:")) {
                try {
                  const cleanSrc = src.startsWith(prefix) ? src.slice(prefix.length) : src;
                  img.setAttribute("src", cleanSrc);
                } catch {}
              }
              img.removeAttribute("loading");
              img.removeAttribute("decoding");
              img.removeAttribute("width");
              img.removeAttribute("height");
              img.removeAttribute("style");
            });

            // 去掉脚本与页面交互元素
            clone
              .querySelectorAll("script, button, a.header-anchor, .vp-code-group .tabs")
              .forEach((el) => el.remove());

            // 折叠块展开，便于导出完整内容
            clone.querySelectorAll("details").forEach((d) => d.setAttribute("open", ""));

            // 去掉正文顶部的 H1（文章标题会单独渲染）
            const heading = (clone.querySelector(":scope > h1") as HTMLElement | null) ??
              clone.querySelector("h1");
            heading?.remove();

            const title =
              vpDoc
                .querySelector("h1")
                ?.textContent?.replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
                .trim() ||
              document.title ||
              "";

            return { title, content: clone.innerHTML };
          }, pathPrefix);

          if (data && data.content) {
            scraped.push({ path: task.pagePath, title: data.title, content: data.content });
            console.log(`${tag} ${task.pagePath} ✓`);
          } else {
            console.log(`${tag} ${task.pagePath} (empty)`);
          }
        } catch (err) {
          console.log(`${tag} ${task.pagePath} ✗ ${(err as Error).message}`);
        } finally {
          await page.close();
        }
      }
    }

    const workers = Array.from({ length: CONCURRENCY }, (_, i) => scrapeWorker(i + 1));
    await Promise.all(workers);
    console.log(`\n   Extracted ${scraped.length}/${total} articles.`);

    // 排序：先按分部，再按侧边栏顺序，最后按名称自然排序（见 site-config.ts）
    const included = scraped.filter((article) => !SKIP_PAGES.has(article.path));
    const unmatched = included.filter((article) => partIndexOf(article.path) === -1);
    if (unmatched.length > 0) {
      console.log(`   ⚠ 未匹配到分部，归入「其他」: ${unmatched.map((a) => a.path).join(", ")}`);
    }

    included.sort((a, b) => comparePages(a.path, b.path));

    const articles: ArticleData[] = included.map((article) => ({
      ...article,
      part: partLabelOf(article.path),
    }));

    rewriteInternalLinks(articles, pathPrefix);

    console.log("[5/5] Generating PDF...");
    const html = buildHtml(articles, {
      siteTitle: SITE_TITLE,
      siteSubtitle: SITE_SUBTITLE,
      tag: TAG,
      siteUrl: SITE_URL,
      githubUrl: GITHUB_URL,
      authorUrl: AUTHOR_URL,
      authorName: AUTHOR_NAME,
      licenseUrl: LICENSE_URL,
      parts: PDF_PARTS,
    });
    mkdirSync(OUTPUT_DIR, { recursive: true });

    const tempHtmlPath = join(PUBLIC_DIR, "__pdf_render.html");
    writeFileSync(tempHtmlPath, html);

    const pdfPage = await browser.newPage();
    // 按打印区宽度（A4 减去左右各 2cm 页边距）设置视口，便于检查内容是否超宽
    await pdfPage.setViewport({
      width: PRINTABLE_WIDTH,
      height: PRINTABLE_HEIGHT,
    });
    await pdfPage.goto(`http://localhost:${port}/__pdf_render.html`, {
      waitUntil: "networkidle0",
      timeout: 120000,
    });

    await new Promise((r) => setTimeout(r, 2000));

    // 等待图片加载完成
    await pdfPage.evaluate(async () => {
      const images = Array.from(document.querySelectorAll("img"));
      await Promise.all(
        images.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise<void>((resolveImg) => {
            img.onload = () => resolveImg();
            img.onerror = () => resolveImg();
            setTimeout(() => resolveImg(), 5000);
          });
        }),
      );
    });

    // 打印区宽度检查：如果有元素超出打印区，Chrome 会把整份 PDF 缩小，需要尽早发现
    const overflow = await pdfPage.evaluate((printableWidth: number) => {
      const offenders: string[] = [];
      const seen = new Set<string>();

      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>(".a-content *, .cover, .toc"),
      )) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.right <= printableWidth + 1) continue;

        const className =
          typeof el.className === "string"
            ? (el.className.split(/\s+/).filter(Boolean)[0] ?? "")
            : "";
        const label = `<${el.tagName.toLowerCase()}${className ? `.${className}` : ""}>`;
        if (seen.has(label)) continue;
        seen.add(label);
        offenders.push(`${label} 宽 ${Math.round(rect.width)}px`);
        if (offenders.length >= 8) break;
      }

      return { scrollWidth: document.documentElement.scrollWidth, offenders };
    }, PRINTABLE_WIDTH);

    if (overflow.scrollWidth > PRINTABLE_WIDTH) {
      console.log(
        `   ⚠ 内容宽度 ${overflow.scrollWidth}px 超出打印区 ${PRINTABLE_WIDTH}px，PDF 可能被整体缩小`,
      );
      for (const item of overflow.offenders) {
        console.log(`      - ${item}`);
      }
    }

    await pdfPage.pdf({
      path: OUTPUT_FILE,
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<div></div>",
      footerTemplate: `<div style="font-size:11px;text-align:center;width:100%;color:#929295;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        - <span class="pageNumber"></span> -
      </div>`,
      margin: {
        top: PAGE_MARGIN,
        bottom: PAGE_MARGIN,
        left: PAGE_MARGIN,
        right: PAGE_MARGIN,
      },
    });

    await pdfPage.close();
    try {
      unlinkSync(tempHtmlPath);
    } catch {}

    const size = (readFileSync(OUTPUT_FILE).byteLength / 1024 / 1024).toFixed(1);
    console.log(`\n✅ PDF saved: ${OUTPUT_FILE} (${size} MB)`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error("\n❌ Fatal:", err);
  process.exit(1);
});
