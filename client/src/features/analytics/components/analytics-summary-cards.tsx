import { Activity, BarChart3, Calendar, TrendingUp } from "lucide-react";
import { StatsGrid } from "@/components/stats-grid";
import type { AnalyticsWorkoutSummary } from "@/features/analytics/utils/analytics-workouts";

export interface AnalyticsSummaryCardsProps {
  summary: AnalyticsWorkoutSummary;
}

const weekUnit = (count: number) => (count === 1 ? "week" : "weeks");
const unitClass = "text-sm font-semibold tracking-normal";

export function AnalyticsSummaryCards({ summary }: AnalyticsSummaryCardsProps) {
  const { workoutsThisWeek, currentStreak, longestStreak } = summary;
  const bestText =
    currentStreak > 0 && currentStreak === longestStreak
      ? "Your best yet"
      : `Best: ${longestStreak} ${weekUnit(longestStreak)}`;

  return (
    <StatsGrid
      columns={4}
      cardClassName="xl:px-3"
      items={[
        {
          label: "Workouts (30d)",
          value: summary.totalWorkouts30d,
          icon: Calendar,
        },
        {
          label: "Avg / Week",
          value: summary.avgWorkoutsPerWeek,
          helperText: "Rolling 30 days",
          icon: BarChart3,
        },
        {
          label: "This Week",
          value: workoutsThisWeek,
          icon: Activity,
          valueSuffix: (
            <span className={unitClass}>
              {workoutsThisWeek === 1 ? "workout" : "workouts"}
            </span>
          ),
        },
        {
          label: "Streak",
          value: currentStreak,
          icon: TrendingUp,
          valueSuffix: (
            <span className={unitClass}>{weekUnit(currentStreak)}</span>
          ),
          helperText: bestText,
        },
      ]}
    />
  );
}
