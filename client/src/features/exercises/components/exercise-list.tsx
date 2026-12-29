import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ChevronRight, Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useExerciseCatalog } from "@/features/exercises/api/exercise-catalog";
import {
  type OwnExercise,
  searchExercises,
} from "@/features/exercises/utils/exercise-search";
import { ExerciseAddDialog } from "./exercise-add-dialog";
import { ExerciseMarks } from "./exercise-marks";
import type { ExerciseExerciseResponse } from "@/client";

export interface ExerciseListProps {
  exercises: ExerciseExerciseResponse[];
  userId?: string;
}

export function ExerciseList({ exercises, userId }: ExerciseListProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [pickerSearch, setPickerSearch] = useState<string>();
  const [addedName, setAddedName] = useState<string>();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement>(null);

  const catalog = useExerciseCatalog({ isEnabled: Boolean(userId) });
  const entries = catalog.status === "ready" ? catalog.entries : [];
  const results = searchExercises(exercises, entries, searchQuery);
  const catalogCount = results.catalog.length;

  function openPicker(search: string, returnFocus = addButtonRef.current) {
    returnFocusRef.current = returnFocus;
    setPickerSearch(search);
  }

  function handleAdded(exercise: OwnExercise) {
    returnFocusRef.current = addButtonRef.current;
    setPickerSearch(undefined);
    setAddedName(exercise.name);
    if (!searchExercises([exercise], entries, searchQuery).own.length) {
      setSearchQuery("");
    }
  }

  return (
    <main id="main-content">
      <div className="max-w-2xl mx-auto space-y-6 px-4 pb-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight [overflow-wrap:anywhere]">
              Exercises
            </h1>
          </div>
          <Button
            ref={addButtonRef}
            type="button"
            size="sm"
            onClick={() => openPicker(searchQuery.trim())}
          >
            <Plus className="w-4 h-4 mr-2" />
            Add Exercise
          </Button>
        </div>

        {/* MARK: Search */}
        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4"
            aria-hidden="true"
          />
          <Input
            autoFocus
            aria-label="Search your exercises"
            placeholder="Search your exercises"
            value={searchQuery}
            onChange={(e) => {
              setAddedName(undefined);
              setSearchQuery(e.target.value);
            }}
            className="pl-10"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 has-[p:empty]:sr-only">
          <p
            role="status"
            className="min-w-0 text-sm [overflow-wrap:anywhere]"
          >
            {addedName && `Added ${addedName}`}
          </p>
          {addedName && (
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={(event) => openPicker("", event.currentTarget)}
            >
              Add another
            </Button>
          )}
        </div>

        {/* MARK: Exercise List */}
        <Card className="py-0">
          <CardContent className="p-0">
            {results.own.length === 0 ? (
              <div className="space-y-3 px-4 py-8 text-center text-muted-foreground">
                <p>
                  {searchQuery.trim()
                    ? "None of your exercises match."
                    : "You haven’t added any exercises yet."}
                </p>
                {catalogCount > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 text-foreground"
                    onClick={() => openPicker(searchQuery.trim())}
                  >
                    See {catalogCount} in the catalog
                  </Button>
                )}
              </div>
            ) : (
              results.own.map(({ exercise, entry }) => (
                <Link
                  to="/exercises/$exerciseId"
                  params={{ exerciseId: exercise.id }}
                  key={exercise.id}
                  data-testid="exercise-card"
                  className="flex min-w-0 items-center justify-between gap-3 p-4 hover:bg-muted/50 focus-visible:outline-none focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring transition-colors cursor-pointer border-b border-border last:border-b-0"
                >
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <h2 className="font-semibold">{exercise.name}</h2>
                    <ExerciseMarks
                      isLinked={Boolean(userId && exercise.catalog_id)}
                      entry={entry}
                    />
                  </div>
                  <ChevronRight className="w-5 h-5 shrink-0 text-muted-foreground" />
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        {/* MARK: Results Count */}
        <p
          role="status"
          className="text-center text-sm text-muted-foreground"
        >
          {searchQuery &&
            `${results.own.length} exercise${results.own.length !== 1 ? "s" : ""} found`}
        </p>
      </div>
      {pickerSearch !== undefined && (
        <ExerciseAddDialog
          exercises={exercises}
          initialSearch={pickerSearch}
          onAdded={handleAdded}
          onClose={() => setPickerSearch(undefined)}
          triggerRef={returnFocusRef}
          userId={userId}
        />
      )}
    </main>
  );
}
