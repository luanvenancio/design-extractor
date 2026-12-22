import { describe, expect, it } from "bun:test";
import { pageCandidates } from "./site-pages";

const PAGE = "https://acme.dev";
const link = (href: string, text = "") => ({ href, text });
const urls = (hrefs: string[], taken: string[] = [], page = PAGE) =>
  pageCandidates(page, hrefs.map((h) => link(h)), new Set(taken)).map((c) => c.url);

describe("pageCandidates", () => {
  it("keeps only pages of the same site, subdomains included", () => {
    expect(urls(["https://app.acme.dev/a", "https://other.dev/a", "https://acme.dev.evil.com/a"])).toEqual(["https://app.acme.dev/a"]);
  });

  it("drops the page itself and its anchors, taken addresses and duplicates after normalising", () => {
    expect(
      urls(
        ["https://www.acme.dev/", "https://acme.dev/#top", "https://acme.dev/taken/", "https://acme.dev/a", "https://www.acme.dev/a/?utm_source=x#b"],
        ["https://acme.dev/taken"],
      ),
    ).toEqual(["https://acme.dev/a"]);
  });

  it("drops what is not a web page and files", () => {
    const files = ["pdf", "zip", "dmg", "exe", "png", "jpg", "jpeg", "svg", "webp", "gif", "mp4", "PDF"].map((ext) => `https://acme.dev/file.${ext}`);
    expect(urls(["mailto:hi@acme.dev", "tel:+15551234", "javascript:void(0)", "not a link", ...files])).toEqual([]);
  });

  it("drops text and data files a menu links to, like llms.txt and feeds", () => {
    const files = ["llms.txt", "sitemap.xml", "feed.rss", "feed.atom", "openapi.json", "README.md", "data.csv", "deck.pptx", "report.docx"].map((f) => `https://acme.dev/${f}`);
    expect(urls([...files, "https://acme.dev/docs/v1.2", "https://acme.dev/blog/node.js"])).toEqual(["https://acme.dev/docs/v1.2", "https://acme.dev/blog/node.js"]);
  });

  it.each(["login", "log-in", "signin", "sign-in", "signup", "sign up", "register", "privacy", "terms", "cookie", "legal"])(
    "drops %s links by path or text",
    (word) => {
      const links = [link(`https://acme.dev/${encodeURI(word)}`), link("https://acme.dev/a", word.toUpperCase())];
      const byPath = word.includes(" ") ? links.slice(1) : links;
      expect(pageCandidates(PAGE, byPath, new Set())).toEqual([]);
    },
  );

  it.each(["Log in", "log_in", "sign-up", "sign_up", "Sign in", "cookies", "legal-notice", "terms_of_use"])("drops %s as whole words", (word) => {
    expect(pageCandidates(PAGE, [link(`${PAGE}/a`, word)], new Set())).toEqual([]);
    expect(urls([`${PAGE}/${word.replace(" ", "-")}`])).toEqual([]);
  });

  it("keeps pages that only contain those letters inside other words", () => {
    const paths = ["/designing", "/blog-index", "/catalog-inventory", "/legalzoom", "/terminals", "/registered-agents"];
    expect(urls(paths.map((p) => PAGE + p)).sort()).toEqual(paths.map((p) => PAGE + p).sort());
    expect(pageCandidates(PAGE, [link(`${PAGE}/a`, "Design updates")], new Set())).toHaveLength(1);
  });

  it("takes http and https as the same page", () => {
    expect(urls(["http://acme.dev/", "http://acme.dev/taken", "https://acme.dev/other"], ["https://acme.dev/taken", "http://acme.dev/other"])).toEqual([]);
  });

  it("puts the kinds of page worth having first, by path, subdomain or text", () => {
    const hrefs = ["/about", "/x", "/blog", "/pricing"].map((p) => PAGE + p);
    expect(urls([...hrefs, "https://docs.acme.dev"])).toEqual([
      "https://acme.dev/pricing",
      "https://docs.acme.dev",
      "https://acme.dev/blog",
      "https://acme.dev/about",
      "https://acme.dev/x",
    ]);
    const byText = [link(`${PAGE}/1`), link(`${PAGE}/2`, "Features"), link(`${PAGE}/3`, "Customers"), link(`${PAGE}/4`, "Changelog")];
    expect(pageCandidates(PAGE, byText, new Set()).map((c) => c.label)).toEqual(["Changelog", "Customers", "Features", "/1"]);
  });

  it("labels a page with the link's text, else its path", () => {
    expect(pageCandidates(PAGE, [link(`${PAGE}/a`, "  Our\n work "), link(`${PAGE}/b/c`, " "), link("https://app.acme.dev")], new Set()).map((c) => c.label)).toEqual([
      "Our work",
      "/b/c",
      "/",
    ]);
  });

  it("offers at most 12", () => {
    expect(urls(Array.from({ length: 300 }, (_, i) => `${PAGE}/p${i}`))).toHaveLength(12);
  });
});
