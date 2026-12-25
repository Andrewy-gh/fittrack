import { Loader2 } from "lucide-react";

export function Spinner() {
  return (
    <span className="flex-col items-center justify-center flex">
      <Loader2 className="animate-spin text-primary size-12" />
    </span>
  );
}
