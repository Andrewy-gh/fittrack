import type { WorkoutDateIntent } from "@/client";
import { formatDate } from "@/lib/utils";

import * as v from "valibot";

export const WorkoutDateIntentSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("instant") }),
  v.strictObject({
    kind: v.literal("calendar"),
    date: v.pipe(
      v.string(),
      v.regex(/^\d{4}-\d{2}-\d{2}$/),
      v.check((value) => {
        const parsed = new Date(`${value}T00:00:00Z`);
        return (
          !Number.isNaN(parsed.valueOf()) &&
          parsed.toISOString().slice(0, 10) === value
        );
      }),
    ),
  }),
]);

const calendarDayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
});

/** Render a calendar date without treating it as an instant in the viewer's zone. */
export function formatWorkoutDay(
  date: string,
  intent?: WorkoutDateIntent | null,
) {
  if (intent?.kind === "calendar" && intent.date) {
    return calendarDayFormat
      .format(new Date(`${intent.date}T00:00:00Z`))
      .replace(",", "");
  }

  return formatDate(date);
}
