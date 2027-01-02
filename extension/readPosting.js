// Reads what a page says about the job on it: who is hiring, for what, and the page's words. Changes nothing.
// The tool runs this same file in its own window (src/jobs/postingPage.ts).
(() => {
  const meta = (n) => (document.querySelector('meta[property="' + n + '"], meta[name="' + n + '"]')?.getAttribute("content") || "").trim();
  return {
    url: location.href,
    ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent || "").filter((t) => t.includes("JobPosting")).slice(0, 5).map((t) => t.slice(0, 200000)),
    siteName: meta("og:site_name").slice(0, 120), ogTitle: meta("og:title").slice(0, 300), title: document.title.slice(0, 300),
    // Only headings on screen: pages keep a "Submitted" or an old-browser notice hidden in one. A site's logo is often one too.
    h1s: [...document.querySelectorAll("h1")].filter((h) => h.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !h.closest("header, nav, footer, [role=banner], [role=navigation]"))
      .map((h) => (h.textContent || "").replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean).slice(0, 8),
    text: (document.querySelector("main, article")?.innerText || document.body?.innerText ||
      // A robot check drawn in a frame leaves the page itself without a word.
      ([...document.querySelectorAll("iframe[src]")].some((f) => /captcha-delivery\.com|challenges\.cloudflare\.com|hcaptcha\.com|recaptcha/i.test(f.src)) ? "Verify you are human" : "")).slice(0, 40000),
  };
})();
