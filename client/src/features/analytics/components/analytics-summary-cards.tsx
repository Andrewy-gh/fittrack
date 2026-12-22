import { Activity, BarChart3, Calendar, TrendingUp } from "lucide-react";
import { StatsGrid } from "@/components/stats-grid";
import type { AnalyticsWorkoutSummary } from "@/features/analytics/utils/analytics-workouts";

export interface AnalyticsSummaryCardsProps {
  summary: AnalyticsWorkoutSummary;
}

export function AnalyticsSummaryCards({ summary }: AnalyticsSummaryCardsProps) {
  return (
    <StatsGrid
      columns={4}
      items={[
        {
          label: "Workouts (30d)",
          value: summary.totalWorkouts30d,
          icon: Calendar,
        },
        {
          label: "Avg / Week",
          value: summary.avgWorkoutsPerWeek,
          icon: BarChart3,
        },
        {
          label: "Current Streak",
          value: summary.currentStreak,
          icon: Activity,
          valueSuffix: summary.currentStreak === 1 ? "week" : "weeks",
        },
        {
          label: "Longest Streak",
          value: summary.longestStreak,
          icon: TrendingUp,
          valueSuffix: summary.longestStreak === 1 ? "week" : "weeks",
        },
      ]}
    />
  );
}
