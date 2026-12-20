import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

function ExerciseContextCard({ goalSummary }: { goalSummary: string | null }) {
  if (!goalSummary) {
    return null;
  }

  return (
    <Card className="border-0 shadow-sm backdrop-blur-sm">
      <CardContent className="space-y-4 pt-6">
        <div className="space-y-2">
          <Badge
            variant="outline"
            className="border-primary/20 bg-primary/10 text-primary dark:border-brand-accent/40 dark:bg-brand-accent/15 dark:text-foreground"
          >
            Goal
          </Badge>
          <p className="text-sm font-medium">{goalSummary}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function ExerciseContextPanel({
  goalSummary,
}: {
  goalSummary: string | null;
}) {
  return <ExerciseContextCard goalSummary={goalSummary} />;
}
