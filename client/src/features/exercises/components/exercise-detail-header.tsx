import { Button } from "@/components/ui/button";
import { Edit, Trash } from "lucide-react";

export interface ExerciseDetailHeaderProps {
  exerciseName: string;
  onEdit: () => void;
  onDelete: () => void;
}

export function ExerciseDetailHeader({
  exerciseName,
  onEdit,
  onDelete,
}: ExerciseDetailHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pt-4">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 className="text-3xl font-bold tracking-tight">{exerciseName}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={onEdit}
        >
          <Edit className="mr-2 hidden h-4 w-4 md:block" />
          Edit
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="text-destructive hover:text-destructive"
          onClick={onDelete}
          data-testid="delete-exercise-button"
        >
          <Trash className="mr-2 hidden h-4 w-4 md:block" />
          Delete
        </Button>
      </div>
    </div>
  );
}
