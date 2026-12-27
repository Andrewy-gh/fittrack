import { useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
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
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Plus } from "lucide-react";
import { getWorkoutListQueryOptions } from "@/features/workouts/api/workout-query-options";
import { useWorkoutDraftStatus } from "@/lib/local-storage";
import { WorkoutResumeBar } from "../components/workout-resume-bar";
import { AssistantDrafts } from "@/features/workouts/components/assistant-drafts";
import { WorkoutSummaryCards } from "@/features/workouts/components/workout-summary-cards";
import { RenameWorkoutFocus } from "../components/rename-workout-focus";
import { RecentWorkoutsList } from "@/features/workouts/components/recent-workouts-list";
import {
  filterWorkoutsByFocus,
  getFocusAreas,
  paginateWorkouts,
  sortWorkoutsByDate,
} from "@/features/workouts/utils/workouts-filters";

export type WorkoutsSearch = {
  draft?: string;
  focusArea?: string;
  exactFocus?: string;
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
  const { sortOrder, itemsPerPage, page } = search;
  // Older links used focusArea=all for the unfiltered view.
  const focusArea =
    search.exactFocus ??
    (search.focusArea === "all" ? undefined : search.focusArea);
  const navigate = useNavigate({ from: "/workouts/" });

  const { data: workouts } = useSuspenseQuery(getWorkoutListQueryOptions(user));

  const { sessions, assistantDraftId, blockedBy } = useWorkoutDraftStatus(
    user?.id,
  );

  const newWorkoutLink = "/workouts/new";
  const normalizedSortOrder = sortOrder ?? "desc";
  const normalizedItemsPerPage = [10, 20, 50].includes(itemsPerPage ?? 10)
    ? (itemsPerPage ?? 10)
    : 10;

  const focusAreas = useMemo(() => getFocusAreas(workouts), [workouts]);
  // Keep the "all" control distinct from a saved focus literally named "all".
  const normalizedFocusArea =
    focusArea && focusAreas.includes(focusArea) ? focusArea : "";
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

  const logged =
    search.draft && workouts.find((w) => w.assistantDraftId === search.draft);
  if (logged)
    return (
      <Navigate
        to="/workouts/$workoutId"
        params={{ workoutId: logged.id }}
        replace
      />
    );
  return (
    <main
      id="main-content"
      data-resumable={sessions.length ? true : undefined}
      className={sessions.length ? "flex min-h-0 flex-1 flex-col" : undefined}
    >
      <div
        data-page-scroll={sessions.length ? true : undefined}
        className={
          sessions.length
            ? "min-h-0 flex-1 overflow-y-auto space-y-6 px-[max(1rem,calc(50%-21rem))] pb-8"
            : "max-w-2xl mx-auto space-y-6 px-4 pb-8"
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-4">
          <h1 className="text-3xl font-bold tracking-tight wrap-anywhere">
            Workouts
          </h1>
          {!blockedBy && (
            <Button
              size="sm"
              className="ml-auto h-auto min-h-8 max-w-full py-1 whitespace-normal"
              asChild
            >
              <Link to={newWorkoutLink}>
                <Plus className="size-4 mr-2" />
                New Workout
              </Link>
            </Button>
          )}
        </div>

        {user ? (
          <AssistantDrafts
            key={JSON.stringify([user.id, search.draft, assistantDraftId])}
            userId={user.id}
            selected={search.draft}
            blockedBy={blockedBy}
            activeId={assistantDraftId}
            logged={workouts}
          />
        ) : search.draft ? (
          <p role="status">
            Sign in to the FitTrack account you connected to view this draft.
          </p>
        ) : null}
        <div className="@container @max-[17rem]:[&>div]:grid-cols-1">
          <WorkoutSummaryCards workouts={workouts} />
        </div>

        <section
          aria-labelledby="recent-workouts-heading"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="recent-workouts-heading"
              className="text-xl font-semibold"
            >
              Recent Workouts
            </h2>
            {user && focusAreas.length > 0 && (
              <RenameWorkoutFocus
                key={user.id}
                userId={user.id}
                workouts={workouts}
                names={focusAreas}
                activeFocus={normalizedFocusArea}
                onChanged={({ source, destination }) => {
                  if (focusArea === source)
                    void navigate({
                      replace: true,
                      search: (prev) => ({
                        ...prev,
                        focusArea: undefined,
                        exactFocus: destination,
                        page: 1,
                      }),
                    });
                }}
              />
            )}
          </div>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
            <div className="space-y-1.5">
              <Label
                htmlFor="focus-area-compact"
                className="text-xs font-medium text-muted-foreground uppercase tracking-wide"
              >
                Focus Area
              </Label>
              <Select
                value={normalizedFocusArea ? `:${normalizedFocusArea}` : "all"}
                onValueChange={(value) =>
                  navigate({
                    search: (prev) => ({
                      ...prev,
                      focusArea: undefined,
                      exactFocus: value === "all" ? undefined : value.slice(1),
                      page: 1,
                    }),
                  })
                }
              >
                <SelectTrigger
                  id="focus-area-compact"
                  className="min-h-9 max-w-full py-1.5 data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-2! *:data-[slot=select-value]:whitespace-normal *:data-[slot=select-value]:wrap-anywhere"
                >
                  <SelectValue placeholder="Select focus area" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Focus Areas</SelectItem>
                  {focusAreas.map((focus) => (
                    <SelectItem
                      key={focus}
                      value={`:${focus}`}
                    >
                      {focus}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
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
                aria-label={`Sort order: ${normalizedSortOrder === "asc" ? "Ascending" : "Descending"}`}
                className="w-full px-3 py-1.5 inline-flex items-center justify-start gap-2"
              >
                <span className="text-sm">
                  {normalizedSortOrder === "asc" ? "Ascending" : "Descending"}
                </span>
                {normalizedSortOrder === "asc" ? (
                  <ArrowUpNarrowWide className="w-4 h-4 opacity-70" />
                ) : (
                  <ArrowDownWideNarrow className="w-4 h-4 opacity-70" />
                )}
              </Toggle>
            </div>
          </div>

          <RecentWorkoutsList workouts={pagedWorkouts} />

          <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between [&_[data-slot=pagination-content]]:flex-wrap [&_[data-slot=pagination-content]]:justify-center">
            <div className="flex shrink-0 items-center gap-2">
              <Label
                htmlFor="items-per-page"
                className="text-xs whitespace-nowrap text-muted-foreground"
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
              <span className="text-xs whitespace-nowrap text-muted-foreground">
                per page
              </span>
            </div>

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
          </div>
        </section>
      </div>
      <WorkoutResumeBar
        key={user?.id}
        sessions={sessions}
      />
    </main>
  );
}
