/** Workout IDs in the HTTP API are positive signed 32-bit integers. */
export function parseWorkoutRouteId(value: string): number {
  const id = Number(value);
  if (!/^[0-9]+$/.test(value) || id < 1 || id > 2147483647) {
    throw new Error("Invalid workoutId");
  }
  return id;
}
