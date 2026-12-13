import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, ClipboardList } from "lucide-react";
import {
  deleteAssistantDraftsById,
  getAssistantDrafts,
} from "@/client/sdk.gen";
import type { AssistantDraft } from "@/client/types.gen";
import { Button } from "@/components/ui/button";
import "@/lib/api/client-config";
import { startWorkoutDraft } from "@/lib/local-storage";
import { createNewWorkoutValues } from "./form/form-options";

export function AssistantDrafts({
  userId,
  selected,
  inProgress,
}: {
  userId: string;
  selected?: string;
  inProgress: boolean;
}) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const queryKey = ["assistant-drafts", userId];
  const headers = { "x-fittrack-expected-user": userId };
  const [confirm, setConfirm] = useState<string>();
  const [issue, setIssue] = useState<string>();
  const query = useQuery({
    queryKey,
    staleTime: 0,
    retry: false,
    meta: { skipGlobalErrorHandler: true },
    queryFn: async ({ signal }) =>
      (await getAssistantDrafts({ headers, throwOnError: true, signal })).data,
  });
  const remove = useMutation({
    meta: { skipGlobalErrorHandler: true },
    mutationFn: async (id: string) => {
      await deleteAssistantDraftsById({
        headers,
        path: { id },
        throwOnError: true,
      });
    },
    onSuccess: async (_, id) => {
      setConfirm(undefined);
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, (old: AssistantDraft[] | undefined) =>
        old?.filter((d) => d.id !== id),
      );
      await cache.invalidateQueries({ queryKey });
    },
  });

  async function start(proposal: AssistantDraft["proposal"]) {
    const result = await startWorkoutDraft(userId, {
      ...createNewWorkoutValues(),
      workoutFocus: proposal.focus,
      notes: proposal.notes ?? "",
      exercises: proposal.exercises.map((e) => ({
        name: e.name,
        sets: e.sets.map((s) => ({
          reps: s.reps,
          setType: s.setType ?? "working",
          weight: s.weightLb,
        })),
      })),
    });
    if (result === "occupied") {
      setIssue("Finish or clear your current workout before starting a draft.");
      return;
    }
    if (result === "unavailable") {
      setIssue(
        "Couldn’t save on this device. Your draft is still in FitTrack.",
      );
      return;
    }
    setIssue(undefined);
    try {
      await navigate({
        to: "/workouts/new",
        search: { assistantCopy: result.id },
      });
    } catch {
      setIssue("Draft copied. Choose Resume assistant workout to continue.");
    }
  }

  if (query.isPending)
    return selected ? (
      <p role="status">
        {query.fetchStatus === "paused"
          ? "Connect to the internet to load your draft."
          : "Checking for your draft…"}
      </p>
    ) : null;
  if (query.isError)
    return (
      <p
        role="status"
        className="text-sm text-muted-foreground"
      >
        Couldn’t load workout drafts.{" "}
        <Button
          variant="link"
          onClick={() => query.refetch()}
        >
          Retry
        </Button>
      </p>
    );
  const first = query.data.find((d) => d.id === selected);
  if (!selected && !query.data.length) return null;
  const drafts = first
    ? [first, ...query.data.filter((d) => d !== first)]
    : query.data;
  return (
    <section
      aria-label="Assistant drafts"
      className="space-y-3"
    >
      {selected && !first && !query.isFetching && (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >
          This draft isn’t available on this account. Check which FitTrack
          account you connected.
        </p>
      )}
      {drafts.length > 0 && (
        <h2 className="flex items-center gap-2 font-semibold">
          <ClipboardList
            aria-hidden="true"
            className="size-4"
          />
          Assistant drafts
        </h2>
      )}
      {drafts.map(({ id, client, proposal, createdAt }) => (
        <details
          key={id}
          open={id === selected}
          className="group rounded-xl border bg-card"
        >
          <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
            <span className="min-w-0 flex-1">
              <span className="block break-words font-semibold">
                {proposal.focus}
              </span>
              <span className="block text-sm text-muted-foreground">
                {client} · {new Date(createdAt).toLocaleDateString()} ·{" "}
                {proposal.exercises.length}{" "}
                {proposal.exercises.length === 1 ? "exercise" : "exercises"}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 group-open:rotate-180"
            />
          </summary>
          <div className="space-y-3 px-4 pb-4 text-sm">
            {proposal.notes && (
              <p className="whitespace-pre-wrap break-words">
                {proposal.notes}
              </p>
            )}
            <ol className="divide-y border-y">
              {proposal.exercises.map((e) => (
                <li
                  key={e.name}
                  className="py-2"
                >
                  <p className="break-words font-medium">{e.name}</p>
                  <p className="text-muted-foreground">
                    {e.sets
                      .map((s) =>
                        [
                          s.setType === "warmup" ? "Warm-up " : "",
                          s.reps === 1 ? "1 rep" : s.reps + " reps",
                          s.weightLb == null ? "" : " × " + s.weightLb + " lb",
                        ].join(""),
                      )
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ol>
            <p className="text-muted-foreground">
              {inProgress
                ? "Finish or clear your current workout first."
                : "Start an editable copy for today. Only saving it adds to your history."}
            </p>
            {confirm === id ? (
              <div className="space-y-2">
                <p>
                  Remove this proposal from your account? Your logged workouts
                  and local copy stay unchanged.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="destructive"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(id)}
                  >
                    Confirm removal
                  </Button>
                  <Button
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={() => setConfirm(undefined)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={inProgress || remove.isPending}
                  onClick={() => start(proposal)}
                >
                  Start workout
                </Button>
                <Button
                  variant="ghost"
                  disabled={remove.isPending}
                  onClick={() => setConfirm(id)}
                >
                  Remove
                </Button>
              </div>
            )}
          </div>
        </details>
      ))}
      {issue && <p role="alert">{issue}</p>}
      {remove.isError && (
        <p role="alert">Couldn’t remove the draft. Please retry.</p>
      )}
    </section>
  );
}
