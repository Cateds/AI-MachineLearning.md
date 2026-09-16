// 站点信息与页面结构：供 PDF 导出和 llms.txt 生成共用

export const SITE_TITLE = "AI & ML Lecture Notes";
export const SITE_SUBTITLE = "人工智能与机器学习 · 课程笔记";
export const SITE_DESCRIPTION =
  "Lecture notes for Artificial Intelligence & Machine Learning (AI & ML) course @ 2025-2026 Fall, Glasgow College, UESTC.";
export const SITE_URL = "https://cateds.github.io/AI-MachineLearning.md/";
export const GITHUB_URL = "https://github.com/Cateds/AI-MachineLearning.md";
export const GITHUB_RAW_URL = "https://raw.githubusercontent.com/Cateds/AI-MachineLearning.md/main/";
export const AUTHOR_URL = "https://cateds.github.io/";
export const AUTHOR_NAME = "Cateds, Yujia Lin";
export const LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

/** VitePress 的内容目录（config.mts 里的 srcDir） */
export const SRC_DIR = "lectures";
/** VitePress 的构建输出目录 */
export const DIST_DIR = "config/.vitepress/dist";

export interface PDFPart {
  label: string;
  match: (pagePath: string) => boolean;
}

/** 分部（对应 config.mts 侧边栏的分组顺序） */
export const PDF_PARTS: PDFPart[] = [
  { label: "介绍", match: (pagePath) => pagePath === "/index" },
  { label: "AI 介绍", match: (pagePath) => pagePath.startsWith("/Part.0/") },
  { label: "进化计算", match: (pagePath) => pagePath.startsWith("/Part.1/") },
  { label: "机器学习", match: (pagePath) => pagePath.startsWith("/Part.2/") },
  { label: "Extra: 题目与知识点", match: (pagePath) => pagePath.startsWith("/Addon/") },
];

/** 页面顺序（与 config.mts 侧边栏一致），未列出的页面排在所属分部末尾 */
export const PAGE_ORDER = [
  "/index",
  "/Part.0/lecture1",
  "/Part.1/lecture2",
  "/Part.1/lecture3",
  "/Part.1/lecture4",
  "/Part.1/lecture5",
  "/Part.2/lecture7",
  "/Part.2/lecture8",
  "/Part.2/lecture9",
  "/Part.2/lecture10",
  "/Part.2/lecture11",
  "/Addon/Introduction/introduction",
  "/Addon/Evolutionary_Computation/lecture2",
];

/** 不纳入导出（PDF / llms.txt）的页面 */
export const SKIP_PAGES = new Set(["/Addon/readme"]);

/** 页面所属分部的序号，未匹配到分部时返回 -1 */
export function partIndexOf(pagePath: string): number {
  return PDF_PARTS.findIndex((part) => part.match(pagePath));
}

/** 页面所属分部的名称，未匹配到分部时归入「其他」 */
export function partLabelOf(pagePath: string): string {
  const index = partIndexOf(pagePath);
  return index === -1 ? "其他" : PDF_PARTS[index].label;
}

/** 页面排序：先按分部，再按侧边栏顺序，最后按名称自然排序 */
export function comparePages(a: string, b: string): number {
  const partA = partIndexOf(a);
  const partB = partIndexOf(b);
  const normalizedA = partA === -1 ? PDF_PARTS.length : partA;
  const normalizedB = partB === -1 ? PDF_PARTS.length : partB;
  if (normalizedA !== normalizedB) return normalizedA - normalizedB;

  const orderA = PAGE_ORDER.indexOf(a);
  const orderB = PAGE_ORDER.indexOf(b);
  const normalizedOrderA = orderA === -1 ? Number.MAX_SAFE_INTEGER : orderA;
  const normalizedOrderB = orderB === -1 ? Number.MAX_SAFE_INTEGER : orderB;
  if (normalizedOrderA !== normalizedOrderB) return normalizedOrderA - normalizedOrderB;

  return a.localeCompare(b, undefined, { numeric: true });
}

/** 页面路径 → 站点 URL，例如 /Part.1/lecture2 → https://.../Part.1/lecture2.html */
export function pageUrlFor(pagePath: string): string {
  if (pagePath === "/index") return SITE_URL;
  return new URL(`${pagePath.replace(/^\/+/, "")}.html`, SITE_URL).toString();
}
