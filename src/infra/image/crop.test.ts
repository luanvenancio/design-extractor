import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import sharp from "sharp";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { cropBox } from "./crop";

let dir: string;
let file: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "crop-"));
  file = path.join(dir, "page.png");
  // a 1280 px page at scale 2: white, with one black square at (100, 100), 100 px a side
  const square = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#000" } }).png().toBuffer();
  await sharp({ create: { width: 2560, height: 1000, channels: 3, background: "#fff" } })
    .composite([{ input: square, left: 200, top: 200 }])
    .png()
    .toFile(file);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("cropBox", () => {
  test("cuts the box of the page, scaled to the screenshot, with a margin", async () => {
    const picture = await cropBox(file, { top: 100, left: 100, width: 100, height: 100 }, 10);
    const { width, height } = await sharp(picture!).metadata();
    expect([width, height]).toEqual([240, 240]);
  });

  test("nothing for a box below what the screenshot kept", async () => {
    expect(await cropBox(file, { top: 900, left: 0, width: 100, height: 50 }, 0)).toBeNull();
  });

  test("nothing for a piece that is one flat colour: it was not drawn", async () => {
    expect(await cropBox(file, { top: 300, left: 300, width: 100, height: 50 }, 0)).toBeNull();
  });
});
