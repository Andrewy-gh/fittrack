import { useId, useState } from "react";
import type { WorkoutDateIntent } from "@/client";
import { useFieldContext } from "@/hooks/form";
import { format } from "date-fns";
import { TZDate } from "react-day-picker";
import { Calendar } from "@/components/ui/calendar";
import { Calendar as CalendarIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

function parseSelectedDate(value: string): Date | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// Use a UTC grid so a skipped browser-local day still exists as a selectable
// calendar value. The compatibility timestamp of a newly picked day stays local.
function calendarDay(day: string): TZDate {
  return new TZDate(`${day}T00:00:00Z`, "UTC");
}

// DayPicker's TZDate-based local setters can still cross a day skipped by
// the host zone. A day on this UTC grid is always exactly 24 hours.
const utcDayMath = {
  addDays(date: Date, count: number) {
    return new TZDate(date.getTime() + count * 86_400_000, "UTC");
  },
  addWeeks(date: Date, count: number) {
    return new TZDate(date.getTime() + count * 604_800_000, "UTC");
  },
  isSameDay(left: Date, right: Date) {
    return (
      Math.floor(left.getTime() / 86_400_000) ===
      Math.floor(right.getTime() / 86_400_000)
    );
  },
};

export default function DatePicker({
  originalDate,
  originalDateIntent,
}: {
  originalDate?: string;
  originalDateIntent?: WorkoutDateIntent | null;
}) {
  const field = useFieldContext<string>();
  const [open, setOpen] = useState(false);
  // SAFETY: DatePicker is registered only on workout forms, whose values include optional dateIntent.
  const currentIntent = (
    field.form.state.values as { dateIntent?: WorkoutDateIntent | null }
  ).dateIntent;
  const selectedInstant = parseSelectedDate(field.state.value);
  const selectedDay =
    currentIntent?.kind === "calendar"
      ? currentIntent.date
      : selectedInstant && format(selectedInstant, "yyyy-MM-dd");
  const selectedDate = selectedDay ? calendarDay(selectedDay) : undefined;

  const handleSelect = (date: Date | undefined) => {
    if (date) {
      const selectedDay = format(date, "yyyy-MM-dd");
      const originalInstant = originalDate
        ? parseSelectedDate(originalDate)
        : undefined;
      const originalDay =
        originalDateIntent?.kind === "calendar"
          ? originalDateIntent.date
          : originalInstant
            ? format(originalInstant, "yyyy-MM-dd")
            : undefined;
      if (originalDate !== undefined && selectedDay === originalDay) {
        field.form.setFieldValue("dateIntent", originalDateIntent);
        field.handleChange(originalDate);
      } else {
        field.form.setFieldValue("dateIntent", {
          kind: "calendar",
          date: selectedDay,
        });
        field.handleChange(new Date(`${selectedDay}T00:00:00`).toISOString());
      }
      setOpen(false);
    }
  };

  const hasErrors = field.state.meta.errors.length > 0;

  const valueId = useId();

  return (
    <div className="space-y-2 h-full">
      <Popover
        open={open}
        onOpenChange={setOpen}
      >
        <PopoverTrigger asChild>
          <Card
            asChild
            className="p-4 h-full flex flex-col justify-between min-h-32"
          >
            <button
              type="button"
              aria-label="Date"
              aria-describedby={valueId}
              className="w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <div className="flex items-center gap-2 mb-2">
                <CalendarIcon
                  className="w-5 h-5 text-primary"
                  aria-hidden="true"
                />
                <span className="font-semibold text-sm tracking-tight">
                  Date
                </span>
              </div>
              <div
                id={valueId}
                className="text-card-foreground font-semibold"
              >
                {selectedDate ? format(selectedDate, "PPP") : "Pick a date"}
              </div>
            </button>
          </Card>
        </PopoverTrigger>
        <PopoverContent
          aria-label="Choose workout date"
          align="start"
          collisionPadding={16}
          className="w-auto p-0"
        >
          <Calendar
            mode="single"
            required
            timeZone="UTC"
            dateLib={utcDayMath}
            today={calendarDay(format(new Date(), "yyyy-MM-dd"))}
            defaultMonth={selectedDate}
            selected={selectedDate}
            onSelect={handleSelect}
          />
        </PopoverContent>
      </Popover>
      {hasErrors && (
        <p className="text-sm text-destructive">
          {field.state.meta.errors.join(", ")}
        </p>
      )}
    </div>
  );
}
