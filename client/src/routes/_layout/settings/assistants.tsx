import { createFileRoute } from "@tanstack/react-router";
import { AssistantSettings } from "@/features/account/pages/assistant-settings";

export const Route = createFileRoute("/_layout/settings/assistants")({
  validateSearch: (search) => ({
    mcp: typeof search.mcp === "string" ? search.mcp : undefined,
  }),
  component: AssistantsRoute,
});
function AssistantsRoute() {
  const { user } = Route.useRouteContext();
  const { mcp } = Route.useSearch();
  if (!user)
    return (
      <main className="p-6">
        Sign in to manage connected assistants. Then reopen the connection from
        your assistant.
      </main>
    );
  return (
    <AssistantSettings
      key={JSON.stringify([user.id, mcp])}
      userId={user.id}
      accountLabel={user.primaryEmail || user.displayName}
      request={mcp}
    />
  );
}
