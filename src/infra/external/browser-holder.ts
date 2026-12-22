import { Effect } from "effect";
import type { Browser } from "playwright";
import { BrowserInitFailed, detailOf } from "@core/errors/harvest";

/** Keeps one browser warm between captures, and starts a new one when the old one is gone. */
export const makeBrowserHolder = (launch: () => Promise<Browser>) => {
  let browser: Browser | null = null;
  let launching: Promise<Browser> | null = null;

  const acquire = (): Promise<Browser> => {
    if (browser?.isConnected()) return Promise.resolve(browser);
    launching ??= launch()
      .then((started) => (browser = started))
      .finally(() => (launching = null));
    return launching;
  };

  return {
    get: Effect.tryPromise({
      try: acquire,
      catch: (cause) => new BrowserInitFailed({ url: "", detail: detailOf(cause) }),
    }),
    close: Effect.promise(async () => {
      const open = browser ?? (await launching?.catch(() => null));
      browser = null;
      await open?.close();
    }),
  };
};

export type BrowserHolder = ReturnType<typeof makeBrowserHolder>;
