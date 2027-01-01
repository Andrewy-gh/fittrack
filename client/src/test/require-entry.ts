export function requireEntry<T>(value: T | undefined): T {
  if (value === undefined)
    throw new Error("Expected a test entry at this index");
  return value;
}
