import { describe, expect, it } from "bun:test";
import { Effect } from "effect";
import type { Browser } from "playwright";
import { makeBrowserHolder } from "./browser-holder";

describe("browser holder", () => {
  it("launches a new browser after the old one disconnects", async () => {
    let launches = 0;
    let up = true;
    const holder = makeBrowserHolder(async () => {
      launches += 1;
      up = true;
      return { isConnected: () => up, close: async () => {} } as unknown as Browser;
    });
    await Effect.runPromise(holder.get);
    await Effect.runPromise(holder.get);
    expect(launches).toBe(1);
    up = false;
    await Effect.runPromise(holder.get);
    expect(launches).toBe(2);
  });

  it("launches once when several captures ask at the same time, and tries again after a failed launch", async () => {
    let launches = 0;
    const holder = makeBrowserHolder(async () => {
      launches += 1;
      await Bun.sleep(5);
      if (launches === 1) throw new Error("no chromium");
      return { isConnected: () => true, close: async () => {} } as unknown as Browser;
    });
    const first = await Effect.runPromise(Effect.flip(holder.get));
    expect([first._tag, first.detail]).toEqual(["BrowserInitFailed", "no chromium"]);
    await Promise.all([Effect.runPromise(holder.get), Effect.runPromise(holder.get)]);
    expect(launches).toBe(2);
  });
});
