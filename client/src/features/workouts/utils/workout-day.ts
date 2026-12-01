import type { WorkoutDateIntent } from "@/client";
import { formatDate } from "@/lib/utils";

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
