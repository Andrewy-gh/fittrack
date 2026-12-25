import * as v from "valibot";

type StorageParser<T> = (input: unknown) => T | null;

export function parseWithSchema<
  TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>,
>(schema: TSchema, input: unknown): v.InferOutput<TSchema> | null {
  const result = v.safeParse(schema, input);
  return result.success ? result.output : null;
}

export function getFromStorage<T>(
  key: string,
  defaultValue: T,
  parseStoredValue: StorageParser<T>,
): T {
  if (typeof window === "undefined") return defaultValue;

  const stored = localStorage.getItem(key);
  if (!stored) return defaultValue;

  try {
    const parsed: unknown = JSON.parse(stored);
    return parseStoredValue(parsed) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}

export function setInStorage<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(key, JSON.stringify(value));
}
