import { describe, expect, it } from "bun:test";
import { Effect } from "effect";
import { query } from "./query";

describe("query", () => {
  it("fails with a DatabaseError naming the operation", async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        query("captures.list", () => {
          throw new Error("database is locked");
        }),
      ),
    );
    expect(error).toMatchObject({ _tag: "DatabaseError", operation: "captures.list" });
  });
});
