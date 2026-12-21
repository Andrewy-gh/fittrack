import { type KeyboardEvent, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronUp } from "lucide-react";
import { format, parseISO, subDays } from "date-fns";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  ContributionGraph,
  ContributionGraphBlock,
  ContributionGraphCalendar,
  ContributionGraphFooter,
  ContributionGraphLegend,
  type Activity,
} from "@/components/kibo-ui/contribution-graph";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { WorkoutContributionDataResponse } from "@/client";

export interface WorkoutContributionGraphProps {
  data: WorkoutContributionDataResponse;
  defaultOpen?: boolean;
  variant?: "card" | "inline";
}

export function WorkoutContributionGraph({
  data,
  defaultOpen = true,
  variant = "card",
}: WorkoutContributionGraphProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const navigate = useNavigate();
  const isSmallScreen = useMediaQuery("(max-width: 639px)");
  const isTouchDevice = useMediaQuery("(pointer: coarse)");
  const isLinkingEnabled = !(isSmallScreen || isTouchDevice);

  // Transform API response to Activity[] format and track workout IDs
  const activities: Activity[] =
    data.days?.map((day) => ({
      date: day.date || "",
      count: day.count || 0,
      level: day.level || 0,
    })) || [];

  // Ensure new or sparse accounts always render at least a 12-week calendar grid.
  const MIN_CALENDAR_DAYS = 84;
  if (activities.length > 0) {
    let earliest = activities[0].date;
    let latest = activities[0].date;
    for (const activity of activities) {
      if (activity.date && activity.date < earliest) earliest = activity.date;
      if (activity.date && activity.date > latest) latest = activity.date;
    }
    if (latest) {
      const floorDate = format(
        subDays(parseISO(latest), MIN_CALENDAR_DAYS - 1),
        "yyyy-MM-dd",
      );
      if (floorDate < earliest) {
        activities.unshift({ date: floorDate, count: 0, level: 0 });
      }
    }
  }

  // Create a map of date to workout IDs for navigation
  const workoutIdsByDate = new Map<string, number[]>(
    data.days?.map((day) => [
      day.date || "",
      day.workouts
        ?.map((w) => w.id)
        .filter((id): id is number => id !== undefined) || [],
    ]) || [],
  );

  // Create a map of workout ID to workout details from contribution data
  const workoutDetailsById = new Map(
    data.days?.flatMap(
      (day) =>
        day.workouts?.map((workout) => [
          workout.id,
          {
            id: workout.id,
            time: workout.time,
            focus: workout.focus,
          },
        ]) || [],
    ) || [],
  );

  // Empty state: no workouts in 52-week period
  if (activities.length === 0) {
    if (variant === "inline") {
      return (
        <section className="space-y-4">
          <h2 className="text-2xl font-semibold tracking-tight">Activity</h2>
          <p className="text-muted-foreground">
            Start your fitness journey! Log your first workout to see your
            progress here.
          </p>
        </section>
      );
    }

    return (
      <Card className="p-8 text-center">
        <p className="text-muted-foreground">
          Start your fitness journey! Log your first workout to see your
          progress here.
        </p>
      </Card>
    );
  }

  const graph = (
    <ContributionGraph data={activities}>
      <ContributionGraphCalendar
        // The graph scrolls sideways, so keyboard users need a stop to scroll it.
        tabIndex={0}
        role="region"
        aria-label="Workout activity"
        className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {({ activity, dayIndex, weekIndex }) => {
          const formattedDate = format(
            parseISO(activity.date),
            "EEEE, MMM d, yyyy",
          );
          const workingSets = activity.count;
          const workingSetsText =
            workingSets === 1 ? "1 working set" : `${workingSets} working sets`;

          const workoutIds = workoutIdsByDate.get(activity.date) || [];
          const hasSingleWorkout = workoutIds.length === 1;
          const hasMultipleWorkouts = workoutIds.length > 1;
          const isInteractiveDay =
            isLinkingEnabled && (hasSingleWorkout || hasMultipleWorkouts);

          const handleClick = () => {
            if (!isLinkingEnabled) return;
            if (hasSingleWorkout) {
              navigate({
                to: "/workouts/$workoutId",
                params: { workoutId: workoutIds[0] },
              });
            }
          };

          const handleKeyDown = (event: KeyboardEvent<SVGRectElement>) => {
            if (!isInteractiveDay) return;
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            if (hasSingleWorkout) {
              handleClick();
            } else if (hasMultipleWorkouts) {
              setOpenPopover((prev) =>
                prev === activity.date ? null : activity.date,
              );
            }
          };

          const block = (
            <ContributionGraphBlock
              activity={activity}
              dayIndex={dayIndex}
              weekIndex={weekIndex}
              onClick={handleClick}
              onKeyDown={isInteractiveDay ? handleKeyDown : undefined}
              tabIndex={isInteractiveDay ? 0 : undefined}
              role={isInteractiveDay ? "button" : undefined}
              aria-label={
                isInteractiveDay
                  ? `${formattedDate}: ${workingSetsText}`
                  : undefined
              }
              className={cn(
                "data-[level='0']:fill-muted data-[level='1']:fill-brand-accent/20 data-[level='2']:fill-brand-accent/40 data-[level='3']:fill-brand-accent/60 data-[level='4']:fill-brand-accent/80",
                isInteractiveDay
                  ? "cursor-pointer stroke-primary dark:stroke-brand-accent stroke-[1px] focus-visible:outline-none focus-visible:stroke-foreground focus-visible:stroke-2"
                  : "cursor-default",
              )}
            />
          );

          // For multiple workouts, wrap with Popover
          if (hasMultipleWorkouts && isLinkingEnabled) {
            return (
              <Popover
                open={openPopover === activity.date}
                onOpenChange={(open) =>
                  setOpenPopover(open ? activity.date : null)
                }
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>{block}</PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent>
                    <div className="text-center">
                      <div className="font-medium">{formattedDate}</div>
                      <div className="text-xs">{workingSetsText}</div>
                    </div>
                  </TooltipContent>
                </Tooltip>
                <PopoverContent className="w-64 p-2">
                  <div className="space-y-1">
                    <div className="px-2 py-1.5 text-sm font-semibold">
                      Select a workout
                    </div>
                    {workoutIds.map((workoutId) => {
                      const workout = workoutDetailsById.get(workoutId);
                      if (!workout || !workout.time) return null;

                      const time = format(parseISO(workout.time), "h:mm a");
                      return (
                        <button
                          key={workoutId}
                          type="button"
                          onClick={() => {
                            navigate({
                              to: "/workouts/$workoutId",
                              params: { workoutId },
                            });
                          }}
                          className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
                        >
                          <div className="font-medium">{time}</div>
                          {workout.focus && (
                            <div className="text-xs text-muted-foreground">
                              {workout.focus}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>
            );
          }

          // For single or no workouts, just show tooltip
          return (
            <Tooltip>
              <TooltipTrigger asChild>{block}</TooltipTrigger>
              <TooltipContent>
                <div className="text-center">
                  <div className="font-medium">{formattedDate}</div>
                  <div className="text-xs">{workingSetsText}</div>
                </div>
              </TooltipContent>
            </Tooltip>
          );
        }}
      </ContributionGraphCalendar>
      <ContributionGraphFooter>
        <ContributionGraphLegend>
          {({ level }) => (
            <svg
              height={12}
              width={12}
            >
              <title>{`Level ${level}`}</title>
              <rect
                className={cn(
                  "stroke-[1px] stroke-border",
                  'data-[level="0"]:fill-muted',
                  'data-[level="1"]:fill-brand-accent/20',
                  'data-[level="2"]:fill-brand-accent/40',
                  'data-[level="3"]:fill-brand-accent/60',
                  'data-[level="4"]:fill-brand-accent/80',
                )}
                data-level={level}
                height={12}
                rx={2}
                ry={2}
                width={12}
              />
            </svg>
          )}
        </ContributionGraphLegend>
      </ContributionGraphFooter>
    </ContributionGraph>
  );

  if (variant === "inline") {
    return (
      <section className="space-y-4">
        <h2 className="text-2xl font-semibold tracking-tight">Activity</h2>
        {graph}
      </section>
    );
  }

  return (
    <Card>
      <Collapsible
        open={isOpen}
        onOpenChange={setIsOpen}
      >
        <div className="flex items-center justify-between">
          <CardHeader>
            <CardTitle className="text-xl font-semibold">Activity</CardTitle>
          </CardHeader>

          <CollapsibleTrigger className="px-6 hover:bg-muted rounded-md transition-colors">
            {isOpen ? (
              <ChevronUp className="h-5 w-5" />
            ) : (
              <ChevronDown className="h-5 w-5" />
            )}
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <CardContent className="pt-4">{isOpen && graph}</CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
