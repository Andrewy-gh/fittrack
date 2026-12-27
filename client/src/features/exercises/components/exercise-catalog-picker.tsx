import { useState } from "react";
import { ChevronDown, Plus, Search } from "lucide-react";
import type { ExercisecatalogEntry } from "@/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { useExerciseCatalog } from "@/features/exercises/api/exercise-catalog";
import { matchesCatalogEntry } from "@/features/exercises/utils/exercise-search";

/** Search reviewed exercises, inspect their metadata, and explicitly select one. */
export function ExerciseCatalogPicker({
  onSelect,
  disabled = false,
}: {
  onSelect: (entry: ExercisecatalogEntry) => void;
  disabled?: boolean;
}) {
  const [search, setSearch] = useState("");
  const catalog = useExerciseCatalog({ isEnabled: true });
  const entries =
    catalog.status === "ready"
      ? catalog.entries.filter((entry) => matchesCatalogEntry(entry, search))
      : [];

  return (
    <div className="space-y-6">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4" />
        <Input
          autoFocus
          aria-label="Search catalog"
          placeholder="Search name, equipment or muscle"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          disabled={disabled}
          className="pl-10 text-base"
        />
      </div>
      {catalog.status === "loading" && <p role="status">Loading catalog...</p>}
      {catalog.status === "failed" && (
        <div role="alert">
          <p>Could not load the catalog.</p>
          <Button
            type="button"
            variant="outline"
            onClick={catalog.retry}
          >
            Retry
          </Button>
        </div>
      )}
      {catalog.status === "ready" && (
        <>
          <Card className="py-0">
            <CardContent className="p-0">
              {entries.length === 0 && (
                <div className="px-4 py-8 text-center text-muted-foreground">
                  No catalog matches. Your exercise works without one.
                </div>
              )}
              {entries.map((entry) => (
                <CatalogEntryRow
                  key={entry.id}
                  entry={entry}
                  disabled={disabled}
                  onSelect={() => onSelect(entry)}
                />
              ))}
            </CardContent>
          </Card>
          {search.length > 0 && (
            <p className="text-center text-sm text-muted-foreground">
              {entries.length} exercise{entries.length !== 1 ? "s" : ""} found
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Details expand independently of selection. */
function CatalogEntryRow({
  entry,
  disabled,
  onSelect,
}: {
  entry: ExercisecatalogEntry;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <Collapsible className="border-b border-border last:border-b-0">
      <div className="flex flex-wrap items-stretch">
        <CollapsibleTrigger
          disabled={disabled}
          aria-label={`Details for ${entry.name}`}
          className="group flex min-w-0 grow basis-48 items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-gray-100/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50"
        >
          <span className="min-w-0 [overflow-wrap:anywhere] font-semibold md:text-sm">
            {entry.name}
          </span>
          <ChevronDown className="w-5 h-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </CollapsibleTrigger>
        <button
          type="button"
          aria-label={entry.name}
          title={`Select ${entry.name}`}
          disabled={disabled}
          className="ml-auto shrink-0 px-4 py-3 text-primary transition-colors hover:bg-gray-100/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50"
          onClick={onSelect}
        >
          <Plus className="w-5 h-5" />
        </button>
      </div>
      <CollapsibleContent className="min-w-0 [overflow-wrap:anywhere] space-y-1 px-4 pb-4 text-sm text-muted-foreground">
        <p>Equipment: {entry.equipment}</p>
        <p>Primary: {entry.primaryMuscles.join(", ")}</p>
        <p>Secondary: {entry.secondaryMuscles.join(", ") || "None listed"}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
