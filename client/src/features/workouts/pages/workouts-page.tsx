import { useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Toggle } from "@/components/ui/toggle";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PaginationControl } from "@/components/ui/pagination-control";
import { ArrowDownAz, ArrowUpAz, Clock, Plus } from "lucide-react";
import { getWorkoutListQueryOptions } from "@/features/workouts/api/workout-query-options";
import { useWorkoutDraftStatus } from "@/lib/local-storage";
import { AssistantDrafts } from "@/features/workouts/components/assistant-drafts";
import { WorkoutSummaryCards } from "@/features/workouts/components/workout-summary-cards";
import { RecentWorkoutsList } from "@/features/workouts/components/recent-workouts-list";
import { WorkoutDistributionCard } from "@/features/workouts/components/workout-distribution-card";
import {
  filterWorkoutsByFocus,
  getFocusAreas,
  paginateWorkouts,
  sortWorkoutsByDate,
} from "@/features/workouts/utils/workouts-filters";

export type WorkoutsSearch = {
  draft?: string;
  focusArea?: string;
  sortOrder?: "asc" | "desc";
  itemsPerPage?: number;
  page?: number;
};

export function WorkoutsPage({
  user,
  search,
}: {
  user: ApplicationUser | null;
  search: WorkoutsSearch;
}) {
  const { focusArea, sortOrder, itemsPerPage, page } = search;
  const navigate = useNavigate({ from: "/workouts/" });

  const { data: workouts } = useSuspenseQuery(getWorkoutListQueryOptions(user));

  const { hasWorkoutInProgress, assistantResumeId, lunaResumeId } =
    useWorkoutDraftStatus(user?.id);

  const newWorkoutLink = "/workouts/new";
  const normalizedFocusArea = focusArea ?? "all";
  const normalizedSortOrder = sortOrder ?? "desc";
  const normalizedItemsPerPage = [10, 20, 50].includes(itemsPerPage ?? 10)
    ? (itemsPerPage ?? 10)
    : 10;

  const focusAreas = useMemo(() => getFocusAreas(workouts), [workouts]);
  const filteredWorkouts = useMemo(
    () => filterWorkoutsByFocus(workouts, normalizedFocusArea),
    [normalizedFocusArea, workouts],
  );
  const sortedWorkouts = useMemo(
    () => sortWorkoutsByDate(filteredWorkouts, normalizedSortOrder),
    [filteredWorkouts, normalizedSortOrder],
  );
  const { pagedWorkouts, totalPages, currentPage } = useMemo(
    () => paginateWorkouts(sortedWorkouts, normalizedItemsPerPage, page),
    [sortedWorkouts, normalizedItemsPerPage, page],
  );

  return (
    <main>
      <div className="max-w-lg mx-auto space-y-6 px-4 pb-8">
        {/* Header */}
        <div className="flex items-center justify-between pt-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Workouts</h1>
          </div>
          <Button
            size="sm"
            asChild
          >
            <Link to={newWorkoutLink}>
              {hasWorkoutInProgress ? (
                <Clock className="w-4 h-4 mr-2" />
              ) : (
                <Plus className="w-4 h-4 mr-2" />
              )}
              {hasWorkoutInProgress ? "In Progress" : "New Workout"}
            </Link>
          </Button>
        </div>

        {assistantResumeId && (
          <Button
            asChild
            variant="outline"
          >
            <Link
              to="/workouts/new"
              search={{ assistantCopy: assistantResumeId }}
            >
              <Clock className="w-4 h-4 mr-2" />
              Resume assistant workout
            </Link>
          </Button>
        )}

        {lunaResumeId && (
          <section
            aria-labelledby="luna-in-progress-heading"
            className="space-y-2"
          >
            <h2
              id="luna-in-progress-heading"
              className="text-sm font-semibold"
            >
              In Progress
            </h2>
            <Button
              asChild
              variant="outline"
            >
              <Link
                to="/workouts/new"
                search={{ lunaDraft: lunaResumeId }}
              >
                <Clock className="w-4 h-4 mr-2" />
                Resume Luna workout draft
              </Link>
            </Button>
          </section>
        )}

        {user ? (
          <AssistantDrafts
            key={user.id}
            userId={user.id}
            selected={search.draft}
            inProgress={hasWorkoutInProgress || !!assistantResumeId}
          />
        ) : search.draft ? (
          <p role="status">
            Sign in to the FitTrack account you connected to view this draft.
          </p>
        ) : null}
        <WorkoutSummaryCards workouts={workouts} />

        <section
          aria-labelledby="recent-workouts-heading"
          className="space-y-4"
        >
          <h2
            id="recent-workouts-heading"
            className="text-xl font-semibold"
          >
            Recent Workouts
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label
                htmlFor="focus-area-compact"
                className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide"
              >
                Focus Area
              </Label>
              <Select
                value={normalizedFocusArea}
                onValueChange={(value) =>
                  navigate({
                    search: (prev) => ({
                      ...prev,
                      focusArea: value,
                      page: 1,
                    }),
                  })
                }
              >
                <SelectTrigger
                  id="focus-area-compact"
                  className="h-9"
                >
                  <SelectValue placeholder="Select focus area" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Focus Areas</SelectItem>
                  {focusAreas.map((focus) => (
                    <SelectItem
                      key={focus}
                      value={focus}
                    >
                      {focus}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">
                Sort Order
              </Label>
              <Toggle
                pressed={normalizedSortOrder === "asc"}
                onPressedChange={(pressed) =>
                  navigate({
                    search: (prev) => ({
                      ...prev,
                      sortOrder: pressed ? "asc" : "desc",
                      page: 1,
                    }),
                  })
                }
                aria-label="Toggle sort order"
                className="w-full px-3 py-1.5 inline-flex items-center justify-start gap-2"
              >
                <span className="text-sm">
                  {normalizedSortOrder === "asc" ? "Ascending" : "Descending"}
                </span>
                {normalizedSortOrder === "asc" ? (
                  <ArrowUpAz className="w-4 h-4 opacity-70" />
                ) : (
                  <ArrowDownAz className="w-4 h-4 opacity-70" />
                )}
              </Toggle>
            </div>
          </div>

          <div className="flex items-center gap-2 justify-center">
            <Label
              htmlFor="items-per-page"
              className="text-xs whitespace-nowrap"
            >
              Show
            </Label>
            <Select
              value={String(normalizedItemsPerPage)}
              onValueChange={(value) =>
                navigate({
                  search: (prev) => ({
                    ...prev,
                    itemsPerPage: Number(value),
                    page: 1,
                  }),
                })
              }
            >
              <SelectTrigger
                id="items-per-page"
                className="h-8 w-[70px]"
              >
                <SelectValue placeholder="10" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10</SelectItem>
                <SelectItem value="20">20</SelectItem>
                <SelectItem value="50">50</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">per page</span>
          </div>

          <RecentWorkoutsList
            workouts={pagedWorkouts}
            hasWorkoutInProgress={hasWorkoutInProgress}
            newWorkoutLink={newWorkoutLink}
          />

          <PaginationControl
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={(nextPage) =>
              navigate({
                search: (prev) => ({
                  ...prev,
                  page: nextPage,
                }),
              })
            }
          />
        </section>

        {/* Workout Distribution */}
        <WorkoutDistributionCard workouts={workouts} />
      </div>
    </main>
  );
}
