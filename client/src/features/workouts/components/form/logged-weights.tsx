import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { postAiWorkoutDraftLoggedWeights } from "@/client";
import type {
  AichatDraftLoggedWeight,
  WorkoutCreateWorkoutRequest,
} from "@/client";

type Draft = WorkoutCreateWorkoutRequest;
type Offer = AichatDraftLoggedWeight & {
  exerciseIndex: number;
  setIndex: number;
};
const pageSize = 6;
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const offerKey = ({
  exerciseIndex,
  setIndex,
}: Pick<Offer, "exerciseIndex" | "setIndex">) => `${exerciseIndex}:${setIndex}`;
const matchKey = (name: string, reps: number, type: string) =>
  JSON.stringify([name, reps, type]);

function findOffers(
  baseline: Draft,
  values: Draft,
  history: AichatDraftLoggedWeight[],
): Offer[] {
  if (new Date(baseline.date).getTime() !== new Date(values.date).getTime())
    return [];
  const original = new Map(baseline.exercises.map((e) => [e.name, e]));
  const duplicates = (draft: Draft) => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const exercise of draft.exercises) {
      if (seen.has(exercise.name)) repeated.add(exercise.name);
      seen.add(exercise.name);
    }
    return repeated;
  };
  const ambiguous = new Set([...duplicates(baseline), ...duplicates(values)]);
  const matches = new Map(
    history.map((row) => [matchKey(row.name, row.reps, row.setType), row]),
  );
  return values.exercises.flatMap((e, exerciseIndex) => {
    const prior = original.get(e.name);
    if (
      !prior ||
      ambiguous.has(e.name) ||
      prior.catalog_id !== e.catalog_id ||
      prior.sets.length !== e.sets.length ||
      !prior.sets.every(
        (s, i) =>
          s.reps === e.sets[i]?.reps && s.setType === e.sets[i]?.setType,
      )
    )
      return [];
    return e.sets.flatMap((set, setIndex) => {
      if (set.weight != null || prior.sets[setIndex]?.weight != null) return [];
      const logged = matches.get(matchKey(e.name, set.reps, set.setType));
      if (
        !logged ||
        (e.catalog_id != null && e.catalog_id !== logged.catalogId) ||
        !(logged.weight > 0 && logged.weight <= 999999999.9) ||
        !Number.isFinite(Date.parse(logged.workoutDate))
      )
        return [];
      return [{ ...logged, exerciseIndex, setIndex }];
    });
  });
}

type Props = {
  userId: string;
  baseline: Draft;
  values: Draft;
  readValues: () => Draft;
  updateExercises: (exercises: Draft["exercises"]) => void;
};

export function LoggedWeights({
  userId,
  baseline,
  values,
  readValues,
  updateExercises,
}: Props) {
  const exerciseNames = [
    ...new Set(
      baseline.exercises
        .filter((e) => e.sets.some((s) => s.weight == null))
        .map((e) => e.name),
    ),
  ];
  const queryClient = useQueryClient();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const queryKey = [
    "draft-logged-weights",
    userId,
    baseline.date,
    timezone,
    exerciseNames,
  ];
  const history = useQuery({
    queryKey,
    enabled: exerciseNames.length > 0 && exerciseNames.length <= 100,
    refetchOnMount: "always",
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await postAiWorkoutDraftLoggedWeights({
          body: { date: baseline.date, exerciseNames, timezone },
          signal,
          throwOnError: true,
        })
      ).data,
  });
  // Cached history from an earlier edit session is not an actionable preview.
  const rows =
    history.isFetchedAfterMount &&
    history.isSuccess &&
    history.fetchStatus === "idle"
      ? history.data
      : undefined;
  const offers = rows ? findOffers(baseline, values, rows) : [];
  const [reviewOpen, setReviewOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<Offer[]>([]);
  const [lastApply, setLastApply] = useState<{
    previous: Draft["exercises"];
    appliedSnapshot: string;
  }>();
  const canUndo =
    lastApply !== undefined &&
    JSON.stringify(values.exercises) === lastApply.appliedSnapshot;

  function undo() {
    if (
      lastApply &&
      JSON.stringify(readValues().exercises) === lastApply.appliedSnapshot
    ) {
      updateExercises(lastApply.previous);
      setLastApply(undefined);
    }
  }

  function apply(requested: Offer[]) {
    const currentHistory = queryClient.getQueryState(queryKey);
    if (
      !rows ||
      currentHistory?.fetchStatus !== "idle" ||
      currentHistory.status !== "success" ||
      currentHistory.data !== rows
    )
      return;
    const current = readValues();
    const candidates = new Map(
      findOffers(baseline, current, rows).map((o) => [offerKey(o), o]),
    );
    const approved = new Map<string, number>();
    for (const shown of requested) {
      const latest = candidates.get(offerKey(shown));
      // A changed exercise, set, or refreshed history must be previewed again.
      if (
        latest &&
        latest.exerciseId === shown.exerciseId &&
        latest.catalogId === shown.catalogId &&
        latest.name === shown.name &&
        latest.reps === shown.reps &&
        latest.setType === shown.setType &&
        latest.weight === shown.weight &&
        latest.workoutDate === shown.workoutDate
      ) {
        approved.set(offerKey(shown), shown.weight);
      }
    }
    if (!approved.size) return;
    const next = current.exercises.map((exercise, exerciseIndex) => ({
      ...exercise,
      sets: exercise.sets.map((set, setIndex) => {
        const weight = approved.get(offerKey({ exerciseIndex, setIndex }));
        return weight === undefined ? set : { ...set, weight };
      }),
    }));
    setLastApply({
      previous: current.exercises,
      appliedSnapshot: JSON.stringify(next),
    });
    updateExercises(next);
  }

  // Keep an open dialog mounted even if a refetch or an edit removes every match.
  if (!offers.length && !reviewOpen && !canUndo) return null;

  const visiblePage = Math.min(
    page,
    Math.max(0, Math.ceil(offers.length / pageSize) - 1),
  );
  const first = visiblePage * pageSize;
  const visible = offers.slice(first, first + pageSize);
  const checked = (offer: Offer) =>
    selection.some(
      (s) =>
        offerKey(s) === offerKey(offer) &&
        s.exerciseId === offer.exerciseId &&
        s.name === offer.name &&
        s.reps === offer.reps &&
        s.setType === offer.setType &&
        s.weight === offer.weight &&
        s.workoutDate === offer.workoutDate,
    );
  const selected = visible.filter(checked);
  function changePage(next: number) {
    setPage(next);
    setSelection([]);
  }

  return (
    <section
      className="my-4 min-w-0 space-y-3 rounded-lg border border-primary/40 bg-card p-4"
      aria-label="Last logged weights"
    >
      <h2 className="text-sm font-semibold">Last logged weights</h2>
      <Dialog
        open={reviewOpen}
        onOpenChange={(open) => {
          setReviewOpen(open);
          changePage(0);
        }}
      >
        {offers.length > pageSize || reviewOpen ? (
          <>
            <DialogTrigger asChild>
              <Button type="button">
                Review {number.format(offers.length)} matches
              </Button>
            </DialogTrigger>
            <DialogContent
              showCloseButton={false}
              className="max-h-[min(28rem,calc(100dvh-2rem))] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-4"
            >
              <DialogTitle>Last logged weights</DialogTitle>
              <DialogDescription className="sr-only">
                Select the logged weights to copy to the workout.
              </DialogDescription>
              <ul className="min-h-0 min-w-0 divide-y overflow-y-auto overscroll-contain">
                {visible.map((offer) => (
                  <li key={offerKey(offer)}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2">
                      <input
                        type="checkbox"
                        className="mt-1 accent-primary"
                        checked={checked(offer)}
                        onChange={(e) =>
                          setSelection((old) =>
                            e.target.checked
                              ? [...old, offer]
                              : old.filter(
                                  (o) => offerKey(o) !== offerKey(offer),
                                ),
                          )
                        }
                      />
                      <OfferDetails offer={offer} />
                    </label>
                  </li>
                ))}
              </ul>
              <footer className="space-y-2 border-t pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={visiblePage === 0}
                    onClick={() => changePage(visiblePage - 1)}
                  >
                    Back
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {offers.length
                      ? `${first + 1}–${first + visible.length} of ${number.format(offers.length)}`
                      : "No matches"}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={first + pageSize >= offers.length}
                    onClick={() => changePage(visiblePage + 1)}
                  >
                    Next
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={!selected.length}
                    onClick={() => {
                      apply(selected);
                      setReviewOpen(false);
                      setSelection([]);
                    }}
                  >
                    {selected.length
                      ? `Apply ${selected.length} selected`
                      : "Apply selected"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setReviewOpen(false)}
                  >
                    Done
                  </Button>
                </div>
              </footer>
            </DialogContent>
          </>
        ) : offers.length > 0 ? (
          <>
            <ul className="divide-y">
              {offers.map((offer) => (
                <li
                  key={offerKey(offer)}
                  className="py-2"
                >
                  <OfferDetails offer={offer} />
                </li>
              ))}
            </ul>
            <Button
              type="button"
              className="h-auto min-h-10 max-w-full whitespace-normal text-left"
              onClick={() => apply(offers)}
            >
              Use these logged weights
            </Button>
          </>
        ) : null}
      </Dialog>
      {canUndo && (
        <div className="flex items-center gap-3">
          <p
            className="text-sm text-muted-foreground"
            role="status"
          >
            Weights applied
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={undo}
          >
            Undo
          </Button>
        </div>
      )}
    </section>
  );
}

function OfferDetails({ offer }: { offer: Offer }) {
  return (
    <div className="@container min-w-0 flex-1 text-sm">
      <div className="grid min-w-0 gap-x-3 gap-y-1 @[14rem]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 wrap-anywhere">
          <div>{offer.name}</div>
          <div className="text-xs text-muted-foreground">
            Set {number.format(offer.setIndex + 1)} ·{" "}
            {number.format(offer.reps)} {offer.reps === 1 ? "rep" : "reps"} ·{" "}
            {offer.setType === "warmup" ? "warm-up" : "working"}
          </div>
        </div>
        <div className="whitespace-nowrap tabular-nums @[14rem]:text-right">
          <div className="font-semibold">{number.format(offer.weight)} lb</div>
          <time
            className="text-xs text-muted-foreground"
            dateTime={offer.workoutDate}
          >
            {day.format(new Date(offer.workoutDate))}
          </time>
        </div>
      </div>
    </div>
  );
}
