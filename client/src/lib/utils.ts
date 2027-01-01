import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(dateString: string) {
  const date = new Date(dateString);
  const weekday = SHORT_WEEKDAYS[date.getDay()];
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const year = String(date.getFullYear()).padStart(4, "0");
  return `${weekday} ${month}/${day}/${year}`;
}

export const formatTime = (dateString: string) => {
  return new Date(dateString).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};

export function formatWeight(weight: number | null | undefined): string {
  if (weight == null) return "0";
  // Return whole numbers without decimal point, decimals with one decimal place
  const text = weight % 1 === 0 ? weight.toString() : weight.toFixed(1);
  const [whole = "", fraction] = text.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function sortByExerciseAndSetOrder<
  T extends {
    exercise_order?: number;
    set_order?: number;
    exercise_id?: number;
    set_id: number;
  },
>(data: T[]): T[] {
  return data.toSorted((a, b) => {
    const exerciseOrderA = a.exercise_order ?? a.exercise_id ?? 0;
    const exerciseOrderB = b.exercise_order ?? b.exercise_id ?? 0;
    if (exerciseOrderA !== exerciseOrderB) {
      return exerciseOrderA - exerciseOrderB;
    }
    const setOrderA = a.set_order ?? a.set_id ?? 0;
    const setOrderB = b.set_order ?? b.set_id ?? 0;
    return setOrderA - setOrderB;
  });
}
