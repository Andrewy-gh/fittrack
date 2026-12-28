import {
  type ReactNode,
  type RefObject,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { ChevronRight, Plus, Search } from "lucide-react";
import type { ExercisecatalogEntry } from "@/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useExerciseCatalog } from "@/features/exercises/api/exercise-catalog";
import {
  type CatalogMatch,
  findSameName,
  type OwnExercise,
  type OwnMatch,
  searchExercises,
} from "@/features/exercises/utils/exercise-search";
import { cn } from "@/lib/utils";
import { validateWorkoutText } from "@/lib/workout-text";
import { ExerciseMarks } from "./exercise-marks";

/** What the user picked. */
export type ExerciseChoice<Exercise extends OwnExercise> =
  | { readonly type: "own"; readonly exercise: Exercise }
  | { readonly type: "catalog"; readonly entry: ExercisecatalogEntry }
  /** The entry's name belongs to an unlinked exercise, so that one is used. */
  | {
      readonly type: "same-name";
      readonly exercise: Exercise;
      readonly entry: ExercisecatalogEntry;
    }
  | { readonly type: "new"; readonly name: string };

type Filter = "all" | "own" | "catalog";

/** In All, longer lists are cut so the catalog's matches stay on screen. */
const OWN_LIMIT = 4;
const OWN_PREVIEW = 3;

/** Searches the user's exercises and the catalog together, or creates a new one. */
export function ExercisePicker<Exercise extends OwnExercise>({
  exercises,
  isDemoMode,
  initialSearch = "",
  ownAction,
  isBusy = false,
  onChoose,
}: {
  exercises: readonly Exercise[];
  isDemoMode: boolean;
  initialSearch?: string;
  /** What choosing a saved exercise does, for its accessible name. */
  ownAction: "Use" | "Open";
  isBusy?: boolean;
  onChoose: (choice: ExerciseChoice<Exercise>) => void;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState<Filter>("all");
  const [showAllOwn, setShowAllOwn] = useState(false);
  const resultList = useRef<HTMLDivElement>(null);
  const ownList = useRef<HTMLUListElement>(null);
  const catalogHeading = useRef<HTMLHeadingElement>(null);
  const nameErrorId = useId();
  const catalog = useExerciseCatalog({ isEnabled: !isDemoMode });
  const entries = catalog.status === "ready" ? catalog.entries : undefined;
  const results = useMemo(
    () => searchExercises(exercises, entries ?? [], search),
    [exercises, entries, search],
  );

  const name = search.trim();
  const nameError = validateWorkoutText(name, "Exercise name");
  const canCreate = name !== "" && !findSameName(exercises, name);
  const isCut =
    filter === "all" &&
    name !== "" &&
    !showAllOwn &&
    results.own.length > OWN_LIMIT;
  const shownOwn = isCut ? results.own.slice(0, OWN_PREVIEW) : results.own;
  const showsCatalog =
    catalog.status !== "hidden" &&
    (filter === "catalog" ||
      (filter === "all" &&
        name !== "" &&
        (catalog.status !== "ready" || results.catalog.length > 0)));

  const showsOwn =
    filter === "own" ||
    (filter === "all" && (results.own.length > 0 || !showsCatalog));

  function choose(choice: ExerciseChoice<Exercise>) {
    if (!isBusy) onChoose(choice);
  }

  function resetResultScroll() {
    if (resultList.current) resultList.current.scrollTop = 0;
  }

  // These controls remove themselves, so focus moves to what they reveal.
  function showAll() {
    flushSync(() => setShowAllOwn(true));
    ownList.current?.querySelectorAll("button")[OWN_PREVIEW]?.focus();
  }
  function browseCatalog() {
    flushSync(() => setFilter("catalog"));
    catalogHeading.current?.focus();
  }

  return (
    <div className="grid min-h-11 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(2.75rem,1fr)] gap-3 overflow-y-auto">
      <div className="space-y-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            autoFocus
            aria-label={
              isDemoMode ? "Search exercises" : "Search exercises and catalog"
            }
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? nameErrorId : undefined}
            placeholder={
              isDemoMode
                ? "Search or add exercises"
                : "Search yours and catalog"
            }
            value={search}
            readOnly={isBusy}
            onChange={(event) => {
              setSearch(event.target.value);
              setShowAllOwn(false);
              resetResultScroll();
            }}
            className="h-11 pl-10 text-base focus-visible:ring-inset"
          />
        </div>
        {nameError && (
          <p
            id={nameErrorId}
            role="alert"
            className="text-sm text-destructive"
          >
            {nameError}
          </p>
        )}

        {catalog.status !== "hidden" && (
          <FilterSwitch
            filter={filter}
            ownCount={results.own.length}
            catalogCount={entries && results.catalog.length}
            onChange={(next) => {
              setFilter(next);
              resetResultScroll();
            }}
          />
        )}
        <p
          role="status"
          className="sr-only"
        >
          {name !== "" &&
            resultSummary(filter, results.own.length, {
              status: catalog.status,
              count: results.catalog.length,
            })}
        </p>
      </div>

      {/* Let the results give up space before the search and Create controls.
          If even those controls cannot fit, the outer picker can also scroll. */}
      <div
        ref={resultList}
        className="space-y-4 overflow-y-auto"
      >
        {showsOwn && (
          <Section title="Your exercises">
            {shownOwn.length > 0 ? (
              <RowList listRef={ownList}>
                {shownOwn.map((match) => (
                  <OwnRow
                    key={match.exercise.id}
                    match={match}
                    showMarks={catalog.status !== "hidden"}
                    action={ownAction}
                    isBusy={isBusy}
                    onClick={() =>
                      choose({ type: "own", exercise: match.exercise })
                    }
                  />
                ))}
                {isCut && (
                  <li>
                    <button
                      type="button"
                      onClick={showAll}
                      className="min-h-11 w-full cursor-pointer px-4 py-2 text-sm font-medium text-primary outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:text-brand-accent"
                    >
                      Show all {results.own.length}
                    </button>
                  </li>
                )}
              </RowList>
            ) : (
              <EmptyMessage>
                {name === ""
                  ? "You haven’t added any exercises yet."
                  : "None of your exercises match."}
              </EmptyMessage>
            )}
          </Section>
        )}

        {showsCatalog && (
          <Section
            title="From the catalog"
            headingRef={catalogHeading}
          >
            {catalog.status === "ready" ? (
              results.catalog.length > 0 ? (
                <RowList>
                  {results.catalog.map((match) => (
                    <CatalogRow
                      key={match.entry.id}
                      match={match}
                      isBusy={isBusy}
                      onClick={() => choose(catalogChoice(match))}
                    />
                  ))}
                </RowList>
              ) : (
                <EmptyMessage>No other catalog exercises match.</EmptyMessage>
              )
            ) : catalog.status === "failed" ? (
              <EmptyMessage>
                <span role="alert">Could not load the catalog.</span>
                <Button
                  type="button"
                  variant="outline"
                  className="mx-auto mt-3 flex h-11"
                  onClick={() => {
                    catalogHeading.current?.focus();
                    catalog.retry();
                  }}
                >
                  Retry
                </Button>
              </EmptyMessage>
            ) : (
              <EmptyMessage>Loading the catalog…</EmptyMessage>
            )}
          </Section>
        )}

        {catalog.status !== "hidden" && filter === "all" && name === "" && (
          <Section title="Looking for something else?">
            <RowList>
              <Row
                title="Browse the catalog"
                icon="open"
                isBusy={isBusy}
                onClick={browseCatalog}
              >
                {entries && (
                  <RowDetail>{results.catalog.length} more exercises</RowDetail>
                )}
              </Row>
            </RowList>
          </Section>
        )}
      </div>

      {canCreate && (
        <Section title="Not listed?">
          <RowList>
            <Row
              title={`Create “${name}”`}
              icon="add"
              disabled={Boolean(nameError)}
              isBusy={isBusy}
              onClick={() => choose({ type: "new", name })}
            >
              {!isDemoMode && (
                <RowDetail>New exercise, not linked to the catalog</RowDetail>
              )}
            </Row>
          </RowList>
        </Section>
      )}
    </div>
  );
}

function catalogChoice<Exercise extends OwnExercise>({
  entry,
  sameName,
}: CatalogMatch<Exercise>): ExerciseChoice<Exercise> {
  if (!sameName) return { type: "catalog", entry };
  // Offering a link here would replace the one the user already chose.
  if (sameName.catalog_id) return { type: "own", exercise: sameName };
  return { type: "same-name", exercise: sameName, entry };
}

function resultSummary(
  filter: Filter,
  ownCount: number,
  catalog: { status: string; count: number },
) {
  const own = `${ownCount} of your exercises`;
  const others =
    catalog.status === "ready"
      ? `${catalog.count} from the catalog`
      : catalog.status === "loading"
        ? "catalog loading"
        : "";
  const parts =
    filter === "own" ? [own] : filter === "catalog" ? [others] : [own, others];
  const text = parts.filter(Boolean).join(", ");
  return text && `Matches: ${text}`;
}

function FilterSwitch({
  filter,
  ownCount,
  catalogCount,
  onChange,
}: {
  filter: Filter;
  ownCount: number;
  catalogCount?: number;
  onChange: (filter: Filter) => void;
}) {
  const options = [
    { value: "all", label: "All" },
    { value: "own", label: `Yours (${ownCount})` },
    {
      value: "catalog",
      label:
        catalogCount === undefined ? "Catalog" : `Catalog (${catalogCount})`,
    },
  ] as const;
  return (
    <div
      role="group"
      aria-label="Show"
      className="flex flex-wrap gap-1 rounded-lg bg-muted p-1"
    >
      {options.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={filter === value}
          onClick={() => onChange(value)}
          className="min-h-11 flex-1 cursor-pointer rounded-md px-2 text-sm outline-none transition-colors not-aria-pressed:hover:bg-background/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-background aria-pressed:font-semibold aria-pressed:shadow-sm dark:aria-pressed:bg-muted-foreground/35"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Section({
  title,
  headingRef,
  children,
}: {
  title: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="space-y-2"
    >
      <h2
        id={id}
        ref={headingRef}
        tabIndex={-1}
        className="px-1 text-sm font-semibold outline-none"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function RowList({
  listRef,
  children,
}: {
  listRef?: RefObject<HTMLUListElement | null>;
  children: ReactNode;
}) {
  return (
    <Card
      asChild
      className="gap-0 divide-y overflow-hidden py-0"
    >
      <ul ref={listRef}>{children}</ul>
    </Card>
  );
}

function EmptyMessage({ children }: { children: ReactNode }) {
  return (
    <Card className="block px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </Card>
  );
}

function OwnRow<Exercise extends OwnExercise>({
  match: { exercise, entry },
  showMarks,
  action,
  isBusy,
  onClick,
}: {
  match: OwnMatch<Exercise>;
  showMarks: boolean;
  action: "Use" | "Open";
  isBusy: boolean;
  onClick: () => void;
}) {
  const isLinked = showMarks && Boolean(exercise.catalog_id);
  return (
    <Row
      title={exercise.name}
      label={[
        `${action} your exercise ${exercise.name}`,
        isLinked && entry?.equipment,
        isLinked && "linked to the catalog",
      ]
        .filter(Boolean)
        .join(", ")}
      icon="open"
      isBusy={isBusy}
      onClick={onClick}
    >
      <ExerciseMarks
        isLinked={isLinked}
        entry={entry}
      />
    </Row>
  );
}

function CatalogRow<Exercise extends OwnExercise>({
  match: { entry, sameName },
  isBusy,
  onClick,
}: {
  match: CatalogMatch<Exercise>;
  isBusy: boolean;
  onClick: () => void;
}) {
  const muscles = entry.primaryMuscles.join(", ");
  return (
    <Row
      title={entry.name}
      label={[
        `Add from catalog ${entry.name}`,
        entry.equipment,
        muscles,
        sameName && "you have this",
      ]
        .filter(Boolean)
        .join(", ")}
      icon="add"
      isBusy={isBusy}
      onClick={onClick}
    >
      <RowDetail>
        <span className="inline-block first-letter:uppercase">
          {entry.equipment}
        </span>
        {" · "}
        <span className="inline-block first-letter:uppercase">{muscles}</span>
        {sameName && " · You have this"}
      </RowDetail>
    </Row>
  );
}

function RowDetail({ children }: { children: ReactNode }) {
  return (
    <span className="mt-0.5 block text-sm font-normal text-muted-foreground">
      {children}
    </span>
  );
}

function Row({
  title,
  label,
  icon,
  disabled = false,
  isBusy,
  onClick,
  children,
}: {
  title: string;
  /** Replaces the visible text for assistive technology. */
  label?: string;
  icon: "open" | "add";
  disabled?: boolean;
  /** Keeps focus on the row while a choice is saved. */
  isBusy: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  const Icon = icon === "add" ? Plus : ChevronRight;
  return (
    <li>
      <button
        type="button"
        aria-label={label}
        aria-disabled={isBusy || undefined}
        disabled={disabled}
        onClick={onClick}
        className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block font-semibold">{title}</span>
          {children}
        </span>
        <Icon
          aria-hidden="true"
          className={cn(
            "size-5 shrink-0",
            icon === "add"
              ? "text-primary dark:text-brand-accent"
              : "text-muted-foreground",
          )}
        />
      </button>
    </li>
  );
}
