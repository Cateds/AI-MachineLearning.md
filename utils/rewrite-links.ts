import { type ArticleData } from "./build-html";

export function rewriteInternalLinks(articles: ArticleData[], pathPrefix: string): ArticleData[] {
  const basePrefix = pathPrefix.replace(/\/+$/, ""); // 例如 /AI-MachineLearning.md

  // 去掉 base 前缀、结尾斜杠与 .html/.md 后缀，统一成站内路由路径
  function toCanonical(raw: string): string {
    let out = raw.split("#")[0].split("?")[0];
    if (basePrefix && out.startsWith(basePrefix)) {
      out = out.slice(basePrefix.length);
    }
    out = out.replace(/\/+$/, "").replace(/\.(html|md)$/i, "");
    if (!out || out === "/") return "/index";
    return out.startsWith("/") ? out : `/${out}`;
  }

  function safeDecode(text: string): string {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  }

  const pathToIndex = new Map<string, number>();
  for (let i = 0; i < articles.length; i++) {
    const canonical = toCanonical(articles[i].path);
    pathToIndex.set(canonical, i);
    pathToIndex.set(`${canonical}/`, i);
  }

  function joinPath(baseDir: string, rel: string): string {
    const parts = baseDir.split("/").filter(Boolean);
    for (const segment of rel.split("/")) {
      if (!segment || segment === ".") continue;
      if (segment === "..") parts.pop();
      else parts.push(segment);
    }
    return "/" + parts.join("/");
  }

  function resolveHref(rawHref: string, baseDir: string, currentIndex: number): string {
    if (/^(https?:|mailto:|data:|tel:)/i.test(rawHref)) return rawHref;

    if (rawHref.startsWith("#")) {
      const fragment = rawHref === "#" ? "" : safeDecode(rawHref.slice(1));
      return fragment ? `#page-${currentIndex}--${fragment}` : `#page-${currentIndex}`;
    }

    if (/\.(css|js|mjs|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|pdf|zip|mp4|webm|txt|xml|json)$/i.test(rawHref)) {
      return rawHref;
    }

    const hashIndex = rawHref.indexOf("#");
    const rawPath = hashIndex >= 0 ? rawHref.slice(0, hashIndex) : rawHref;
    const rawFragment = hashIndex >= 0 ? rawHref.slice(hashIndex + 1) : "";
    const fragment = rawFragment ? safeDecode(rawFragment) : "";

    const resolved = rawPath.startsWith("/") ? rawPath : joinPath(baseDir, rawPath);
    const pageIndex = pathToIndex.get(toCanonical(resolved));

    if (pageIndex === undefined) return rawHref;
    return fragment ? `#page-${pageIndex}--${fragment}` : `#page-${pageIndex}`;
  }

  for (let i = 0; i < articles.length; i++) {
    let content = articles[i].content;
    const canonical = toCanonical(articles[i].path);
    const baseDir = canonical.slice(0, canonical.lastIndexOf("/") + 1);

    // 标题 id 加页码前缀，避免多篇文章的锚点互相冲突
    content = content.replace(
      /<(h[1-6])\b([^>]*?)\sid="([^"]*)"/gi,
      (_m: string, tag: string, before: string, id: string) =>
        `<${tag}${before} id="page-${i}--${id}"`,
    );

    content = content.replace(
      /\shref="([^"]*)"/gi,
      (_m: string, rawHref: string) => ` href="${resolveHref(rawHref, baseDir, i)}"`,
    );

    articles[i].content = content;
  }

  return articles;
}
