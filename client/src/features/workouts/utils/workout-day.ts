import { format } from "date-fns";

import type { WorkoutDateIntent } from "@/client";
import { formatDate, formatTime } from "@/lib/utils";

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

function calendarDate(date: string, intent?: WorkoutDateIntent | null) {
  if (intent?.kind === "calendar") return intent.date;
  // Older demo records store a day without a clock or time zone.
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/** The day a workout belongs to, matching the server's workout_day function. */
export function workoutDay(date: string, intent?: WorkoutDateIntent | null) {
  return calendarDate(date, intent) ?? format(new Date(date), "yyyy-MM-dd");
}

export function formatWorkoutTime(
  date: string,
  intent?: WorkoutDateIntent | null,
) {
  return calendarDate(date, intent) ? null : formatTime(date);
}

/** Render a calendar date without treating it as an instant in the viewer's zone. */
export function formatWorkoutDay(
  date: string,
  intent?: WorkoutDateIntent | null,
) {
  const day = calendarDate(date, intent);
  if (day) {
    return calendarDayFormat
      .format(new Date(`${day}T00:00:00Z`))
      .replace(",", "");
  }

  return formatDate(date);
}
