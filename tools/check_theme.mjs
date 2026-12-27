// One-theme rule: every page uses theme.css, no inline style, no style
// blocks, one navbar (app/dashboard: name + call sign only), no footer.
import { readFileSync } from "node:fs";

const pages = ["index.html", "app.html", "dashboard.html",
  "privacy.html", "terms.html", "support.html"];
const failures = [];
for (const page of pages) {
  const html = readFileSync(new URL("../" + page, import.meta.url), "utf8");
  if (!/href="theme\.css\?v=[^"]+"/.test(html)) failures.push(page + ": theme.css is not linked");
  if (/<style[\s>]/i.test(html)) failures.push(page + ": style block found");
  if (/\sstyle\s*=/i.test(html)) failures.push(page + ": inline style found");
  // Welcome home is a premium onboarding screen: logo in hero, no navbar.
  const navCount = (html.match(/class="navbar"/g) || []).length;
  if (navCount !== (page === "index.html" ? 0 : 1)) failures.push(page + ": navbar count is wrong");
  if (/<footer[\s>]/i.test(html)) failures.push(page + ": footer found (cleared 2026-12-26)");
  if (!/name="viewport"/.test(html)) failures.push(page + ": viewport meta missing (phone layout)");
  // Inside pages link each other; public pages never expose inside.
  if (page === "app.html" && html.includes('href="dashboard.html"'))
    failures.push(page + ": dashboard linked (backend, hidden 2026-12-26)");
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
  " pages, one theme, one navbar, no footer, no inline style.");
