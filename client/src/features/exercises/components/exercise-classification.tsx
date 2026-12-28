import { useEffect, useRef, useState } from "react";
import type { ExercisecatalogEntry } from "@/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCatalogLinkMutation } from "@/features/exercises/api/exercise-catalog";
import { ExerciseCatalogPicker } from "./exercise-catalog-picker";

export function ExerciseClassification({
  exerciseId,
  catalog,
}: {
  exerciseId: number;
  catalog?: ExercisecatalogEntry;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [removalStatus, setRemovalStatus] = useState("");
  const mutation = useCatalogLinkMutation();
  const save = (catalogId: string, onSuccess = () => setOpen(false)) =>
    mutation.mutate(
      { path: { id: exerciseId }, body: { catalog_id: catalogId } },
      { onSuccess },
    );

  // The mutation callback can run before the trigger is re-enabled.
  useEffect(() => {
    if (mutation.isSuccess && removalStatus) trigger.current?.focus();
  }, [mutation.isSuccess, removalStatus]);

  return (
    <Card>
      <CardContent className="space-y-3">
        <h2 className="font-semibold">Catalog match</h2>
        {catalog ? (
          <div className="text-sm space-y-1">
            <p>{catalog.name}</p>
            <p>Equipment: {catalog.equipment}</p>
          </div>
        ) : (
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>Not linked to the catalog</p>
            <p>
              Linking adds equipment, and muscles if you haven’t chosen your
              own. Your name and history stay the same.
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => {
              mutation.reset();
              setRemovalStatus("");
              setOpen(true);
            }}
          >
            {catalog ? "Change match" : "Find a match"}
          </Button>
          {catalog && (
            <Button
              type="button"
              variant="ghost"
              disabled={mutation.isPending}
              onClick={() => {
                setRemovalStatus("");
                save("", () => setRemovalStatus("Catalog match removed."));
              }}
            >
              Remove match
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
          <p role="alert">Could not save the match. Please try again.</p>
        )}
        <Dialog
          open={open}
          onOpenChange={(value) => {
            if (!mutation.isPending) setOpen(value);
          }}
        >
          <DialogContent
            className="max-h-[85dvh] overflow-y-auto"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>Find a match</DialogTitle>
              <DialogDescription>
                Choose the same movement. Your name and history stay the same.
              </DialogDescription>
            </DialogHeader>
            <ExerciseCatalogPicker
              disabled={mutation.isPending}
              onSelect={(entry) => save(entry.id)}
            />
            {mutation.isPending && <p role="status">Saving match...</p>}
            {mutation.isError && (
              <p role="alert">Could not save the match. Please try again.</p>
            )}
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
