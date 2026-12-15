import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, ClipboardList, Ellipsis } from "lucide-react";
import {
  deleteAssistantDraftsById,
  getAssistantDrafts,
} from "@/client/sdk.gen";
import type { AssistantDraft } from "@/client/types.gen";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";
import "@/lib/api/client-config";
import { startWorkoutDraft } from "@/lib/local-storage";
import { createNewWorkoutValues } from "./form/form-options";

export function AssistantDrafts({
  userId,
  selected,
  activeId,
  blockedBy,
  logged,
}: {
  userId: string;
  selected?: string;
  activeId?: string;
  blockedBy?: string;
  logged: ReadonlyArray<{ assistantDraftId?: string }>;
}) {
  const [picked, pick] = useState<string>();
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

  async function start({ id, proposal }: AssistantDraft) {
    const result = await startWorkoutDraft(userId, {
      ...createNewWorkoutValues(),
      assistantDraftId: id,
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
      setIssue(
        "Finish or discard your current workout before starting a draft.",
      );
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
      setIssue("Draft copied. Choose Resume to continue.");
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
  const savedIds = new Set(
    logged.map((w) => w.assistantDraftId).filter(Boolean),
  );
  const waiting = query.data.filter(
    (d) => d.id !== activeId && !savedIds.has(d.id),
  );
  const linked = waiting.find((d) => d.id === selected);
  const draft =
    waiting.find((d) => d.id === picked) ??
    linked ??
    (blockedBy || selected ? undefined : waiting[0]);
  const missing =
    selected && selected !== activeId && !linked && !query.isFetching;
  if (!waiting.length && !missing && !issue) return null;
  return (
    <section
      aria-label="Assistant drafts"
      className="space-y-3"
    >
      {missing && (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >
          This draft isn’t available on this account. Check which FitTrack
          account you connected.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {draft && (
          <h2 className="flex items-center gap-2 font-semibold">
            <ClipboardList
              aria-hidden="true"
              className="size-4"
            />
            Assistant drafts
          </h2>
        )}
        {waiting.length > (draft ? 1 : 0) && (
          <Dialog>
            <DialogTrigger asChild>
              <Button
                variant={draft ? "link" : "outline"}
                className={draft ? "px-0" : "w-full"}
              >
                {draft ? "View all" : "Other suggestions"} ({waiting.length})
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Assistant drafts</DialogTitle>
                <DialogDescription>
                  {waiting.length} available · {query.data.length} of 10 slots
                  used
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                {waiting.map((item) => (
                  <DialogClose
                    key={item.id}
                    asChild
                  >
                    <button
                      type="button"
                      onClick={() => {
                        pick(item.id);
                        setIssue(undefined);
                        setConfirm(undefined);
                      }}
                      className="block w-full rounded-xl border bg-card p-3 text-left hover:bg-accent"
                    >
                      <span className="block break-words font-semibold">
                        {item.proposal.focus}
                      </span>
                      <DraftMeta draft={item} />
                    </button>
                  </DialogClose>
                ))}
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
      {draft && (
        <article
          key={draft.id}
          className="space-y-3 rounded-xl border bg-card p-4 text-sm"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="break-words text-base font-semibold">
                {draft.proposal.focus}
              </h3>
              <DraftMeta draft={draft} />
            </div>
            <Dialog
              open={confirm === draft.id}
              onOpenChange={(open) => setConfirm(open ? draft.id : undefined)}
            >
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Suggestion options"
                >
                  <Ellipsis />
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Remove suggestion?</DialogTitle>
                  <DialogDescription>
                    Remove “{draft.proposal.focus}” from your account? Your
                    logged workouts and local edits stay unchanged.
                  </DialogDescription>
                </DialogHeader>
                {remove.isError && (
                  <p role="alert">Couldn’t remove the draft. Please retry.</p>
                )}
                <Button
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(draft.id)}
                >
                  Remove suggestion
                </Button>
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
              </DialogContent>
            </Dialog>
          </div>
          <p className="break-words">
            {draft.proposal.exercises.map((e) => e.name).join(" · ")}
          </p>
          <ProposalDetails proposal={draft.proposal} />
          {blockedBy ? (
            <p className="break-words text-muted-foreground">
              Finish or discard “{blockedBy}” before starting this workout.
            </p>
          ) : (
            <Button
              className="w-full"
              disabled={remove.isPending}
              onClick={() => start(draft)}
            >
              Start workout
            </Button>
          )}
        </article>
      )}
      {issue && <p role="alert">{issue}</p>}
    </section>
  );
}
function DraftMeta({ draft }: { draft: AssistantDraft }) {
  const count = draft.proposal.exercises.length;
  return (
    <span className="block text-sm text-muted-foreground">
      {draft.client} · {new Date(draft.createdAt).toLocaleDateString()} ·{" "}
      {count} {count === 1 ? "exercise" : "exercises"}
    </span>
  );
}
function ProposalDetails({
  proposal,
}: {
  proposal: AssistantDraft["proposal"];
}) {
  return (
    <details className="group space-y-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-muted-foreground">
        <ChevronDown className="size-4 group-open:rotate-180" />
        Review sets and notes
      </summary>
      {proposal.notes && (
        <p className="whitespace-pre-wrap break-words">{proposal.notes}</p>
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
    </details>
  );
}
