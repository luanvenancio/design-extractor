import { describe, expect, it } from "bun:test";
import { addressOf, fileRefusal, inBatches, type CaptureAnswer } from "../web/src/lib/links";

const links = (n: number) => Array.from({ length: n }, (_, i) => `https://s${i}.example`);
const accepted = (urls: string[]): CaptureAnswer => ({ ok: true, jobs: urls.map((url) => ({ jobId: url, url })), rejected: [], capped: [] });

describe("adding many links at once", () => {
  it("sends them in requests of at most 20 and joins the answers", async () => {
    const sizes: number[] = [];
    const added = await inBatches(links(45), async (urls) => (sizes.push(urls.length), accepted(urls)));
    expect(sizes).toEqual([20, 20, 5]);
    expect([added.jobs.length, added.error]).toEqual([45, undefined]);
  });

  it("goes on past a refused request and keeps what it listed", async () => {
    let calls = 0;
    const added = await inBatches(links(45), async (urls) =>
      ++calls === 2 ? { ok: false, jobs: [], rejected: [], capped: urls, error: "Too many versions" } : accepted(urls),
    );
    expect([added.jobs.length, added.capped.length, added.error]).toEqual([25, 20, "Too many versions"]);
  });

  it("keeps the links already queued when the server stops answering", async () => {
    let calls = 0;
    const added = await inBatches(links(45), async (urls) => {
      if (++calls === 2) throw new Error("Failed to fetch");
      return accepted(urls);
    });
    expect([calls, added.jobs.length, added.error]).toEqual([2, 20, "Only 20 of 45 links were added: Failed to fetch"]);
  });

  it("fails with the server's words when nothing was added", async () => {
    await expect(inBatches(links(1), async () => ({ ok: false, jobs: [], rejected: [], capped: [], error: "None of those is an http(s) link" }))).rejects.toThrow("None of those");
  });
});

describe("a file dropped or pasted on the canvas", () => {
  it("tells a bookmarks file apart from a picture", () => {
    expect(fileRefusal(["bookmarks_12_22.HTML"], "Drop")).toContain("bun run import");
    expect(fileRefusal(["shot.png"], "Paste")).toBe("Images and videos cannot be added yet. Paste a link instead.");
  });
});

describe("addressOf", () => {
  it("names the page, so two pages of one site read apart", () => {
    expect(addressOf("https://linear.app/pricing")).toBe("linear.app/pricing");
    expect(addressOf("https://www.linear.app/docs/start/?a=1#b")).toBe("linear.app/docs/start");
  });
  it("is the host alone for a front page", () => expect(addressOf("https://www.linear.app/")).toBe("linear.app"));
  it("reads an escaped path, and keeps one that cannot be read", () => {
    expect(addressOf("https://a.example/caf%C3%A9")).toBe("a.example/café");
    expect(addressOf("https://a.example/%E0%A4%A")).toBe("a.example/%E0%A4%A");
  });
  it("gives back what is not an address", () => expect(addressOf("not a link")).toBe("not a link"));
});
