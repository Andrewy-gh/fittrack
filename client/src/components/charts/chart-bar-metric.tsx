import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { addDays, format, isSameMonth, parseISO } from "date-fns";

import {
  getResponsiveValue,
  getVisibleBarCount,
  responsiveConfig,
  useBreakpoint,
  type RangeType,
} from "./chart-bar-vol.utils";
import { ScrollableChart } from "./chart-bar-vol.components";

export type MetricPoint = {
  x: string;
  date: string; // ISO date (bucket/workout day)
  workout_id?: number;
  focusType?: string;
  value: number;
};

type Unit = "lb" | "%" | "vol";
type MetricsChartBucket = "workout" | "day" | "week" | "month";
const MAX_TOOLTIP_FOCUS_LENGTH = 48;

function formatValue(unit: Unit, value: number) {
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "vol") {
    return `${Math.round(value).toLocaleString()} lb × reps`;
  }
  return `${Math.round(value).toLocaleString()} lb`;
}

function formatAxisValue(unit: Unit, value: number) {
  if (unit === "%") return `${Number(value.toFixed(1))}%`;
  return Math.round(value).toLocaleString();
}

/** Formats the date heading shown for a chart bucket tooltip. */
export function formatTooltipDateLabel(
  date: Date,
  bucket: MetricsChartBucket,
): string {
  if (bucket === "month") return format(date, "MMM yyyy");
  if (bucket !== "week") return format(date, "PPP");

  const weekEnd = addDays(date, 6);
  return isSameMonth(date, weekEnd)
    ? `${format(date, "MMM d")} - ${format(weekEnd, "d yyyy")}`
    : `${format(date, "MMM d")} - ${format(weekEnd, "MMM d yyyy")}`;
}

export function formatTooltipFocusType(focusType?: string) {
  if (!focusType) return undefined;
  if (focusType.length <= MAX_TOOLTIP_FOCUS_LENGTH) return focusType;
  return `${focusType.slice(0, MAX_TOOLTIP_FOCUS_LENGTH - 1)}…`;
}

export function ChartBarMetric({
  title,
  description,
  range,
  bucket,
  data,
  unit,
  barColorVar = "var(--color-brand-accent)",
  onWorkoutClick,
}: {
  title: string;
  description?: string;
  range: RangeType;
  bucket?: MetricsChartBucket;
  data: MetricPoint[];
  unit: Unit;
  barColorVar?: string;
  onWorkoutClick?: (workoutId: number) => void;
}) {
  const breakpoint = useBreakpoint();
  const isWorkoutNavigationEnabled = breakpoint !== "mobile";
  const resolvedBucket =
    bucket ?? (range === "Y" ? "month" : range === "6M" ? "week" : "workout");

  const barWidth = getResponsiveValue(
    range === "Y" ? responsiveConfig.yearBarWidth : responsiveConfig.barWidth,
    breakpoint,
  );
  const yAxisWidth = getResponsiveValue(
    responsiveConfig.yAxisWidth,
    breakpoint,
  );
  const chartMargins = getResponsiveValue(
    responsiveConfig.chartMargins,
    breakpoint,
  );
  const axisMargins = { ...chartMargins, left: 0, right: 0 };
  const plotMargins = { ...chartMargins, left: 0 };
  const chartHeight = 280;

  const dateByX = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of data) m.set(p.x, p.date);
    return m;
  }, [data]);

  const tooltipLabelFormatter: TooltipProps<
    number,
    string
  >["labelFormatter"] = (x) => {
    const date = dateByX.get(String(x));
    if (!date) return "";
    return formatTooltipDateLabel(parseISO(date), resolvedBucket);
  };

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>

      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: `${yAxisWidth}px 1fr` }}
      >
        <div
          aria-hidden="true"
          className="min-w-0"
          style={{ width: yAxisWidth, height: chartHeight }}
        >
          <ResponsiveContainer
            width="100%"
            height="100%"
          >
            {/* Decorative pinned Y-axis copy only; the interactive plot BarChart below keeps Recharts' accessibilityLayer enabled. */}
            <BarChart
              accessibilityLayer={false}
              data={data}
              margin={axisMargins}
            >
              <XAxis
                dataKey="x"
                tick={false}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                dataKey="value"
                width={yAxisWidth}
                stroke="var(--color-muted-foreground)"
                fontSize={getResponsiveValue(
                  responsiveConfig.fontSize,
                  breakpoint,
                )}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => formatAxisValue(unit, value)}
                tick={{ fill: "var(--color-foreground)" }}
                domain={[0, "dataMax"]}
                tickCount={5}
              />
              <Bar
                dataKey="value"
                fill="transparent"
                stroke="transparent"
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="min-w-0 [&_.recharts-wrapper]:focus-visible:outline-none [&_.recharts-wrapper]:focus-visible:ring-2 [&_.recharts-wrapper]:focus-visible:ring-ring [&_.recharts-wrapper]:focus-visible:rounded-sm">
          <ScrollableChart
            dataLength={data.length}
            barWidth={barWidth}
            height={chartHeight}
            resetKey={range}
            visibleBarCount={getVisibleBarCount(range)}
          >
            <ResponsiveContainer
              width="100%"
              height="100%"
            >
              <BarChart
                data={data}
                margin={plotMargins}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--color-muted)"
                />

                <XAxis
                  dataKey="x"
                  stroke="var(--color-muted-foreground)"
                  fontSize={getResponsiveValue(
                    responsiveConfig.fontSize,
                    breakpoint,
                  )}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(x) => {
                    const date = dateByX.get(String(x));
                    if (!date) return "";
                    return format(
                      parseISO(date),
                      getAxisDateFormat(resolvedBucket),
                    );
                  }}
                  tick={{ fill: "var(--color-foreground)" }}
                />

                <YAxis
                  dataKey="value"
                  hide
                  width={0}
                  domain={[0, "dataMax"]}
                  tickCount={5}
                />

                <Tooltip
                  cursor={false}
                  position={{ y: 0 }}
                  separator=""
                  contentStyle={{
                    backgroundColor: "var(--color-background)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "var(--radius-md)",
                    boxShadow: "var(--shadow)",
                  }}
                  itemStyle={{
                    color: "var(--color-foreground)",
                    fontSize: "0.875rem",
                    textTransform: "capitalize",
                  }}
                  labelStyle={{
                    color: "var(--color-foreground)",
                    fontSize: "0.875rem",
                    marginBottom: "0.25rem",
                  }}
                  labelFormatter={tooltipLabelFormatter}
                  formatter={(v, _name, item) => {
                    // SAFETY: This BarChart receives only the MetricPoint[] supplied to ChartBarMetric,
                    // so Recharts' opaque tooltip payload is one of those locally constructed points.
                    const focusType = formatTooltipFocusType(
                      (item.payload as MetricPoint | undefined)?.focusType,
                    );
                    const value = formatValue(unit, Number(v));
                    return [
                      <span>
                        <span className="font-semibold">{value}</span>
                        {focusType ? ` - ${focusType}` : ""}
                      </span>,
                      "",
                    ];
                  }}
                />

                <Bar
                  dataKey="value"
                  fill={barColorVar}
                  radius={4}
                  isAnimationActive={false}
                  onClick={
                    isWorkoutNavigationEnabled
                      ? (p) => {
                          // SAFETY: This Bar uses the MetricPoint[] supplied to its BarChart, so Recharts'
                          // opaque click payload preserves the optional workout_id from those points.
                          const workoutId = (
                            p?.payload as MetricPoint | undefined
                          )?.workout_id;
                          if (workoutId && onWorkoutClick)
                            onWorkoutClick(workoutId);
                        }
                      : undefined
                  }
                />
              </BarChart>
            </ResponsiveContainer>
          </ScrollableChart>
        </div>
      </div>
    </section>
  );
}

export function getAxisDateFormat(bucket: MetricsChartBucket): string {
  return bucket === "month" ? "MMMMM" : "MMM d";
}
