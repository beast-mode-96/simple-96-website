// One-theme rule: every page uses theme.css, no inline style, no style
// blocks, exactly one navbar and one footer, dashboard linked.
import { readFileSync } from "node:fs";

const pages = ["index.html", "app.html", "dashboard.html", "how-it-works.html",
  "privacy.html", "terms.html", "support.html"];
const failures = [];
for (const page of pages) {
  const html = readFileSync(new URL("../" + page, import.meta.url), "utf8");
  if (!/href="theme\.css\?v=[^"]+"/.test(html)) failures.push(page + ": theme.css is not linked");
  if (/<style[\s>]/i.test(html)) failures.push(page + ": style block found");
  if (/\sstyle\s*=/i.test(html)) failures.push(page + ": inline style found");
  if ((html.match(/class="navbar"/g) || []).length !== 1) failures.push(page + ": navbar count is not 1");
  if ((html.match(/class="footer"/g) || []).length !== 1) failures.push(page + ": footer count is not 1");
  if (!/name="viewport"/.test(html)) failures.push(page + ": viewport meta missing (phone layout)");
  // Inside pages link each other; public pages never expose inside.
  if ((page === "app.html" || page === "dashboard.html") &&
      !html.includes('href="dashboard.html"')) failures.push(page + ": dashboard not linked");
  if (page !== "app.html" && page !== "dashboard.html" &&
      /href="(app|dashboard)\.html"/.test(html) && page !== "index.html") {
    failures.push(page + ": public page links inside");
  }
  if (!/rel="canonical" href="https:\/\/simple\.msr4096\.com\//.test(html)) {
    failures.push(page + ": canonical missing");
  }
}

if (failures.length) {
  console.error("Theme check failed:", failures.join("; "));
  process.exit(1);
}
console.log("Theme check passed: " + pages.length +
  " pages, one theme, one navbar, one footer, no inline style.");
