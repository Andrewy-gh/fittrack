import { describe, expect, it } from "vitest";

import { getHistoricalRangeBucket } from "@/components/charts/historical-range-timeline";
import { buildSessionMetricChartData } from "./session-metric-buckets";

const today = new Date(2026, 2, 24);
const points = [
  { date: "2026-03-02", workout_id: 1, value: 10 },
  { date: "2026-03-03", workout_id: 2, value: 20 },
];

describe("session metric buckets", () => {
  it("uses monthly and weekly buckets for the long ranges", () => {
    expect(getHistoricalRangeBucket("Y")).toBe("month");
    expect(getHistoricalRangeBucket("6M")).toBe("week");
  });

  it("combines sessions into weekly bars for six months", () => {
    const data = buildSessionMetricChartData(
      points,
      "6M",
      (point) => point.value,
      "average",
      today,
    );

    expect(data).toHaveLength(26);
    expect(data.find((point) => point.date === "2026-03-02")?.value).toBe(15);
  });

  it.each(["6M", "Y"] as const)(
    "excludes future sessions from the current %s bucket",
    (range) => {
      const data = buildSessionMetricChartData(
        [
          { date: "2026-03-24", value: 30 },
          { date: "2026-03-25", value: 999 },
        ],
        range,
        (point) => point.value,
        "sum",
        today,
      );

      expect(data.at(-1)?.value).toBe(30);
    },
  );

  it.each(["W", "M"] as const)(
    "includes zero-value daily buckets for %s",
    (range) => {
      const sessionDate = range === "W" ? "2026-03-23" : "2026-03-02";
      const data = buildSessionMetricChartData(
        [{ date: sessionDate, workout_id: 1, value: 10 }],
        range,
        (point) => point.value,
        "maximum",
        today,
      );

      expect(data).toHaveLength(range === "W" ? 7 : 30);
      expect(data.find((point) => point.date === sessionDate)?.value).toBe(10);
      expect(data.find((point) => point.date === "2026-03-24")?.value).toBe(0);
    },
  );
});
