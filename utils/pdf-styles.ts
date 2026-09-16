import { readFileSync } from "node:fs";
import { join } from "node:path";

// 样式内容放在 pdf-styles.css 里，方便编辑器和格式化工具识别
export const PDF_STYLES = readFileSync(join(import.meta.dirname, "pdf-styles.css"), "utf-8");
