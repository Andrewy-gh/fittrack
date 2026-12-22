import { createFileRoute } from "@tanstack/react-router";
import { SignedOutPage } from "@/components/signed-out-page";
import { AssistantSettings } from "@/features/account/pages/assistant-settings";

export const Route = createFileRoute("/_layout/settings/assistants")({
  staticData: { title: "Connected Assistants" },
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
      <SignedOutPage
        title="Connected assistants"
        description="Sign in to manage connected assistants. Then reopen the connection from your assistant."
      />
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
