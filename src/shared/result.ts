export type Result<T, E> =
  | { readonly _tag: "Ok"; readonly value: T }
  | { readonly _tag: "Err"; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ _tag: "Ok", value });
export const err = <E>(error: E): Result<never, E> => ({ _tag: "Err", error });

export const isOk = <T, E>(r: Result<T, E>): r is { _tag: "Ok"; value: T } =>
  r._tag === "Ok";
export const isErr = <T, E>(r: Result<T, E>): r is { _tag: "Err"; error: E } =>
  r._tag === "Err";

export const map = <T, U, E>(r: Result<T, E>, fn: (v: T) => U): Result<U, E> =>
  r._tag === "Ok" ? ok(fn(r.value)) : (r as unknown as Result<U, E>);

export const flatMap = <T, U, E, F>(
  r: Result<T, E>,
  fn: (v: T) => Result<U, F>,
): Result<U, E | F> =>
  r._tag === "Ok" ? fn(r.value) : (r as unknown as Result<U, E | F>);

export const asyncFlatMap = async <T, U, E, F>(
  r: Result<T, E>,
  fn: (v: T) => Promise<Result<U, F>>,
): Promise<Result<U, E | F>> =>
  r._tag === "Ok" ? fn(r.value) : (r as unknown as Result<U, E | F>);

export const match = <T, E, U>(
  r: Result<T, E>,
  cases: { ok: (v: T) => U; err: (e: E) => U },
): U => (r._tag === "Ok" ? cases.ok(r.value) : cases.err(r.error));

export const unwrapOrCrash = <T, E>(r: Result<T, E>, context: string): T => {
  if (r._tag === "Err") {
    console.error(`[FATAL] ${context}:`, r.error);
    process.exit(1);
  }
  return r.value;
};

export const unwrapOr = <T, E>(r: Result<T, E>, fallback: T): T =>
  isOk(r) ? r.value : fallback;

export const all = <T, E>(
  results: ReadonlyArray<Result<T, E>>,
): Result<T[], E> => {
  const values: T[] = [];
  for (const r of results) {
    if (r._tag === "Err") return r as unknown as Result<T[], E>;
    values.push(r.value);
  }
  return ok(values);
};
