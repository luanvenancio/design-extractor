import { Effect } from "effect";
import { DatabaseError } from "@core/errors/domain";

/**
 * Synchronous database work as an Effect. Everything inside `run` happens without a pause,
 * so a transaction or several statements that belong together stay together.
 */
export const query = <A>(operation: string, run: () => A): Effect.Effect<A, DatabaseError> =>
  Effect.try({ try: run, catch: (cause) => new DatabaseError({ operation, cause }) });
