import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ChevronRight, Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ExerciseCreateDialog } from "./exercise-create-dialog";
import type { ExerciseExerciseResponse } from "@/client";

export interface ExerciseListProps {
  exercises: ExerciseExerciseResponse[];
  userId?: string;
}

export function ExerciseList({ exercises, userId }: ExerciseListProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const filteredExercises = exercises.filter((exercise) =>
    exercise.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );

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
            onClick={() => setIsCreating(true)}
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
            aria-label="Search exercises"
            placeholder="Search/add exercises..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>

        {/* MARK: Exercise List */}
        <Card className="py-0">
          <CardContent className="p-0">
            {filteredExercises.length === 0 ? (
              <div className="px-4 py-8 text-center [overflow-wrap:anywhere] text-muted-foreground">
                No exercises found matching "{searchQuery}"
              </div>
            ) : (
              filteredExercises.map((exercise) => (
                <Link
                  to="/exercises/$exerciseId"
                  params={{ exerciseId: exercise.id }}
                  key={exercise.id}
                  data-testid="exercise-card"
                  className="flex min-w-0 items-center justify-between gap-3 p-4 hover:bg-muted/50 focus-visible:outline-none focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring transition-colors cursor-pointer border-b border-border last:border-b-0"
                >
                  <h2 className="min-w-0 [overflow-wrap:anywhere] font-semibold">
                    {exercise.name}
                  </h2>
                  <ChevronRight className="w-5 h-5 shrink-0 text-muted-foreground" />
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        {/* MARK: Results Count */}
        {searchQuery && (
          <div className="text-center text-sm text-muted-foreground">
            {filteredExercises.length} exercise
            {filteredExercises.length !== 1 ? "s" : ""} found
          </div>
        )}
      </div>
      {isCreating && (
        <ExerciseCreateDialog
          exercises={exercises}
          initialName={searchQuery.trim()}
          onClose={() => setIsCreating(false)}
          triggerRef={addButtonRef}
          userId={userId}
        />
      )}
    </main>
  );
}
