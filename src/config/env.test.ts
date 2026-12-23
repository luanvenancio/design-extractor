import { expect, test } from "bun:test";
import { loadEnv } from "./env";

test("the server listens on this machine only, unless told otherwise", () => {
  expect(loadEnv({}).HOST).toBe("127.0.0.1");
  expect(loadEnv({ HOST: "0.0.0.0" }).HOST).toBe("0.0.0.0");
});
