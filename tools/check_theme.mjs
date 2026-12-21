// One-theme rule: every page uses theme.css, no inline style, no style
// blocks, exactly one navbar and one footer.
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const failures = [];
if (!html.includes('href="theme.css"')) failures.push("theme.css is not linked");
if (/<style[\s>]/i.test(html)) failures.push("style block found");
if (/\sstyle\s*=/i.test(html)) failures.push("inline style found");
if ((html.match(/class="navbar"/g) || []).length !== 1) failures.push("navbar count is not 1");
if ((html.match(/class="footer"/g) || []).length !== 1) failures.push("footer count is not 1");
if (!/name="viewport"/.test(html)) failures.push("viewport meta missing (phone layout)");

if (failures.length) {
  console.error("Theme check failed:", failures.join("; "));
  process.exit(1);
}
console.log("Theme check passed: one theme, one navbar, one footer, no inline style.");
