import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { queryClient } from "./lib/api/api.ts";
import { useEffect, useState } from "react";
import {
  WorkoutAlertContext,
  useWorkoutAlertSession,
} from "@/features/workouts/hooks/use-workout-alerts";
import { bindReminderSession } from "@/features/workouts/utils/workout-reminders";
import { createAppRouter } from "./router";
import "./lib/api/client-config.ts";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { ReloadPrompt } from "./components/reload-prompt";
import { Toaster } from "@/components/ui/sonner";
import type { ApplicationUser } from "@/lib/application-user";

export function App({ user }: { user: ApplicationUser | null }) {
  useEffect(() => bindReminderSession(user?.id), [user?.id]);
  return (
    <QueryClientProvider client={queryClient}>
      <SessionRouter
        key={JSON.stringify(user?.id ?? null)}
        user={user}
      />
      <ReactQueryDevtools initialIsOpen={false} />
      <ReloadPrompt />
      <Toaster position="bottom-right" />
    </QueryClientProvider>
  );
}

// Route matches and pending dialogs belong to one principal, not just one URL.
function SessionRouter({ user }: { user: ApplicationUser | null }) {
  const [router] = useState(() => createAppRouter(user));
  const alerts = useWorkoutAlertSession(user?.id);
  return (
    <WorkoutAlertContext.Provider value={alerts}>
      <RouterProvider
        router={router}
        context={{ queryClient, user }}
      />
    </WorkoutAlertContext.Provider>
  );
}
