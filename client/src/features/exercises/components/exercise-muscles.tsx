import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  ExercisecatalogEntry,
  ExerciseExerciseDetailResponse,
  ExerciseMuscles as Muscles,
} from "@/client";
import {
  getExercisesByIdQueryKey,
  putExercisesByIdMusclesMutation,
} from "@/client/@tanstack/react-query.gen";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

type Role = keyof Muscles;
type Muscle = Muscles[Role][number];
type Draft = Partial<Record<Muscle, Role>>;

const regions = [
  "Chest and shoulders",
  "Back",
  "Arms",
  "Core",
  "Legs",
] as const;

interface MuscleDetail {
  region: (typeof regions)[number];
  hint?: string;
}

/** In display order. The check requires every muscle the API accepts. */
const details = {
  chest: { region: "Chest and shoulders" },
  shoulders: { region: "Chest and shoulders" },
  traps: { region: "Back", hint: "top of back" },
  lats: { region: "Back", hint: "sides of back" },
  "middle back": { region: "Back" },
  "lower back": { region: "Back" },
  biceps: { region: "Arms" },
  triceps: { region: "Arms" },
  forearms: { region: "Arms" },
  abdominals: { region: "Core" },
  glutes: { region: "Legs" },
  quadriceps: { region: "Legs" },
  hamstrings: { region: "Legs" },
  calves: { region: "Legs" },
  adductors: { region: "Legs", hint: "inner thigh" },
  abductors: { region: "Legs", hint: "outer hip" },
} satisfies Record<Muscle, MuscleDetail>;
// SAFETY: details is a literal whose keys are exactly the Muscle union.
const allMuscles = Object.keys(details) as Muscle[];
const roles: Role[] = ["primary", "secondary"];

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);
const withRole = (draft: Draft, role: Role) =>
  allMuscles.filter((muscle) => draft[muscle] === role);
const namesOf = (muscles: readonly string[]) =>
  muscles.length ? capitalize(muscles.join(", ")) : "None";

function draftFrom(primary: readonly string[], secondary: readonly string[]) {
  const draft: Draft = {};
  for (const muscle of allMuscles) {
    if (primary.includes(muscle)) draft[muscle] = "primary";
    else if (secondary.includes(muscle)) draft[muscle] = "secondary";
  }
  return draft;
}

/** Shows the muscles an exercise works. The user's own choice replaces the catalog's. */
export function ExerciseMuscles({
  exerciseId,
  exerciseName,
  catalog,
  muscles,
}: {
  exerciseId: number;
  exerciseName: string;
  catalog?: ExercisecatalogEntry;
  muscles?: Muscles;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const [removalStatus, setRemovalStatus] = useState("");
  const queryClient = useQueryClient();
  const mutation = useMutation({
    ...putExercisesByIdMusclesMutation(),
    // Offline saves must fail here, not wait in a dialog that cannot close.
    networkMode: "always",
    retry: false,
    meta: { skipGlobalErrorHandler: true },
    onSuccess: async (_, { path, body }) => {
      const queryKey = getExercisesByIdQueryKey({ path });
      // Show the saved choice even if the refresh fails, and do not let an
      // older request overwrite it.
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<ExerciseExerciseDetailResponse>(
        queryKey,
        (detail) =>
          detail && {
            ...detail,
            exercise: {
              ...detail.exercise,
              muscles: body.primary.length ? body : undefined,
            },
          },
      );
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const catalogDraft =
    catalog && draftFrom(catalog.primaryMuscles, catalog.secondaryMuscles);
  const shown = muscles
    ? draftFrom(muscles.primary, muscles.secondary)
    : catalogDraft;

  const save = (body: Muscles, onSuccess?: () => void) =>
    mutation.mutate({ path: { id: exerciseId }, body }, { onSuccess });
  const removeChoice = (onSuccess?: () => void) =>
    save({ primary: [], secondary: [] }, onSuccess);

  // The mutation callback can run before the trigger is re-enabled.
  useEffect(() => {
    if (mutation.isSuccess && removalStatus) trigger.current?.focus();
  }, [mutation.isSuccess, removalStatus]);

  return (
    <Card>
      <CardContent className="space-y-3">
        <h2 className="font-semibold">Muscles worked</h2>
        {shown ? (
          <div className="space-y-1 text-sm">
            <p>Primary: {namesOf(withRole(shown, "primary"))}</p>
            <p>Secondary: {namesOf(withRole(shown, "secondary"))}</p>
            <p className="text-muted-foreground">
              {muscles ? "Chosen by you" : `From the catalog: ${catalog?.name}`}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No muscles chosen</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            // The picker returns focus here as a save finishes.
            disabled={mutation.isPending && !open}
            onClick={() => {
              mutation.reset();
              setRemovalStatus("");
              setDraft(shown ?? {});
              setOpen(true);
            }}
          >
            {shown ? "Edit muscles" : "Choose muscles"}
          </Button>
          {muscles && (
            <Button
              type="button"
              variant="ghost"
              disabled={mutation.isPending}
              onClick={() => {
                setRemovalStatus("");
                removeChoice(() =>
                  setRemovalStatus(
                    catalog
                      ? "Muscles reset to the catalog."
                      : "Muscles cleared.",
                  ),
                );
              }}
            >
              {catalog ? "Reset to catalog" : "Clear muscles"}
            </Button>
          )}
          <p
            role="status"
            className="sr-only"
          >
            {removalStatus}
          </p>
        </div>
        {mutation.isError && !open && (
          <p role="alert">Could not save muscles. Please try again.</p>
        )}
        <MusclePicker
          open={open}
          exerciseName={exerciseName}
          draft={draft}
          isSaving={mutation.isPending}
          hasError={mutation.isError}
          onChange={setDraft}
          onClose={() => {
            if (!mutation.isPending) setOpen(false);
          }}
          onSave={() => {
            // Keep following the catalog when the choice is the same.
            const isCatalog =
              catalogDraft &&
              allMuscles.every(
                (muscle) => draft[muscle] === catalogDraft[muscle],
              );
            if (isCatalog) removeChoice();
            else
              save({
                primary: withRole(draft, "primary"),
                secondary: withRole(draft, "secondary"),
              });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        />
      </CardContent>
    </Card>
  );
}

function MusclePicker({
  open,
  exerciseName,
  draft,
  isSaving,
  hasError,
  onChange,
  onClose,
  onSave,
  onCloseAutoFocus,
}: {
  open: boolean;
  exerciseName: string;
  draft: Draft;
  isSaving: boolean;
  hasError: boolean;
  onChange: (draft: Draft) => void;
  onClose: () => void;
  onSave: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const sheet = useRef<HTMLDivElement>(null);
  const [role, setRole] = useState<Role>("primary");
  const [moved, setMoved] = useState("");
  const primary = withRole(draft, "primary");
  const secondary = withRole(draft, "secondary");

  function start(event: Event) {
    setRole("primary");
    setMoved("");
    // Focus the sheet itself so a phone does not outline the first control.
    if (isDesktop) return;
    event.preventDefault();
    sheet.current?.focus();
  }

  function toggle(muscle: Muscle) {
    const previous = draft[muscle];
    onChange({ ...draft, [muscle]: previous === role ? undefined : role });
    setMoved(
      previous && previous !== role
        ? `${capitalize(muscle)} moved to ${role}.`
        : "",
    );
  }

  const roleSwitch = (
    <div
      role="group"
      aria-label="Role to assign"
      className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
    >
      {roles.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={role === option}
          disabled={isSaving}
          onClick={() => {
            setRole(option);
            setMoved("");
          }}
          className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1 text-sm outline-none transition-colors disabled:pointer-events-none disabled:opacity-50 not-aria-pressed:hover:bg-background/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-background aria-pressed:font-semibold aria-pressed:shadow-sm md:min-h-9 dark:aria-pressed:bg-muted-foreground/35"
        >
          <RoleMark role={option} />
          <span>
            {capitalize(option)} (
            {option === "primary" ? primary.length : secondary.length})
          </span>
        </button>
      ))}
    </div>
  );

  // Phones run the regions together so all 16 muscles fit with little scrolling.
  const choices = (
    <div className="relative flex flex-wrap gap-1.5 md:block md:space-y-3">
      {regions.map((region) => (
        <div
          key={region}
          role="group"
          aria-label={region}
          className="contents md:block"
        >
          <p
            aria-hidden="true"
            className="mb-1.5 hidden text-xs font-semibold text-muted-foreground md:block"
          >
            {region}
          </p>
          <div className="contents md:flex md:flex-wrap md:gap-2">
            {allMuscles
              .filter((muscle) => details[muscle].region === region)
              .map((muscle) => (
                <MuscleChip
                  key={muscle}
                  muscle={muscle}
                  assigned={draft[muscle]}
                  isPressed={draft[muscle] === role}
                  disabled={isSaving}
                  onClick={() => toggle(muscle)}
                />
              ))}
          </div>
        </div>
      ))}
    </div>
  );

  // One row each, so a long list cannot resize the sheet and move the chips.
  const summary = (
    <div className="min-h-15 min-w-0 flex-1 text-sm leading-5 text-muted-foreground">
      <p className="truncate">
        <b className="font-semibold text-foreground">Primary:</b>{" "}
        {namesOf(primary)}
      </p>
      <p className="truncate">
        <b className="font-semibold text-foreground">Secondary:</b>{" "}
        {namesOf(secondary)}
      </p>
      <p
        role="status"
        className="text-foreground"
      >
        {isSaving
          ? "Saving…"
          : primary.length === 0
            ? "Choose a primary muscle to save."
            : moved}
      </p>
      {hasError && (
        <p
          role="alert"
          className="text-destructive"
        >
          Could not save muscles. Please try again.
        </p>
      )}
    </div>
  );

  const cancelButton = (
    <Button
      type="button"
      variant={isDesktop ? "outline" : "ghost"}
      className={isDesktop ? undefined : "h-11"}
      disabled={isSaving}
      onClick={onClose}
    >
      Cancel
    </Button>
  );
  const saveButton = (
    <Button
      type="button"
      variant={isDesktop ? "default" : "ghost"}
      className={
        isDesktop
          ? undefined
          : "h-11 font-semibold text-primary dark:text-brand-accent"
      }
      disabled={isSaving || primary.length === 0}
      onClick={onSave}
    >
      Save
    </Button>
  );

  const onOpenChange = (value: boolean) => {
    if (!value) onClose();
  };

  if (isDesktop) {
    return (
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
      >
        <DialogContent
          onOpenAutoFocus={start}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <DialogHeader>
            <DialogTitle>Muscles worked</DialogTitle>
            <DialogDescription className="break-words">
              {exerciseName}
            </DialogDescription>
          </DialogHeader>
          {roleSwitch}
          {choices}
          <DialogFooter className="min-w-0 items-end justify-between sm:justify-between">
            {summary}
            <div className="flex shrink-0 gap-2">
              {cancelButton}
              {saveButton}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
    >
      <DrawerContent
        ref={sheet}
        className="outline-none data-[vaul-drawer-direction=bottom]:max-h-[92dvh]"
        onOpenAutoFocus={start}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="flex shrink-0 items-center justify-between gap-1 border-b px-1 py-1">
          {cancelButton}
          <div className="min-w-0 text-center">
            <DrawerTitle>Muscles worked</DrawerTitle>
            <DrawerDescription className="truncate text-xs">
              {exerciseName}
            </DrawerDescription>
          </div>
          {saveButton}
        </div>
        <div className="shrink-0 px-4 pt-3 pb-2">{roleSwitch}</div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2">
          {choices}
        </div>
        <div className="shrink-0 border-t px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {summary}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

/** Always the same size, so assigning a role never moves the other muscles. */
function RoleMark({ role, onFill }: { role?: Role; onFill?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] text-xs leading-none font-bold",
        !role && "border-muted-foreground/70",
        role === "primary" &&
          (onFill
            ? "border-white bg-white text-primary"
            : "border-primary bg-primary text-primary-foreground"),
        role === "secondary" &&
          "border-primary bg-primary text-primary-foreground dark:border-brand-accent dark:bg-brand-accent dark:text-black",
      )}
    >
      {role?.charAt(0).toUpperCase()}
    </span>
  );
}

function MuscleChip({
  muscle,
  assigned,
  isPressed,
  disabled,
  onClick,
}: {
  muscle: Muscle;
  assigned?: Role;
  isPressed: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const { hint }: MuscleDetail = details[muscle];
  return (
    <button
      type="button"
      aria-label={
        capitalize(muscle) +
        (hint ? ` ${hint}` : "") +
        (assigned ? `, ${assigned}` : "")
      }
      aria-pressed={isPressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 cursor-pointer touch-manipulation items-center gap-2 rounded-full border border-muted-foreground/50 py-1 pr-3.5 pl-2.5 text-left text-sm outline-none transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-9",
        !assigned && "hover:bg-accent",
        assigned === "primary" &&
          "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
        assigned === "secondary" &&
          "border-primary bg-primary/15 hover:bg-primary/20 dark:border-brand-accent dark:bg-primary/25 dark:hover:bg-primary/35",
      )}
    >
      <RoleMark
        role={assigned}
        onFill
      />
      <span>
        {capitalize(muscle)}
        {hint && (
          <small
            className={cn("text-xs", !assigned && "text-muted-foreground")}
          >
            {" "}
            {hint}
          </small>
        )}
      </span>
    </button>
  );
}
