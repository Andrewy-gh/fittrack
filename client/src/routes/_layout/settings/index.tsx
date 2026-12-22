import { createFileRoute } from "@tanstack/react-router";
import { SignedOutPage } from "@/components/signed-out-page";
import { AccountSettingsPage } from "@/features/account/pages/account-settings-page";

export const Route = createFileRoute("/_layout/settings/")({
  staticData: { title: "Settings" },
  component: SettingsRoute,
});

function SettingsRoute() {
  const { user } = Route.useRouteContext();

  if (!user) {
    return (
      <SignedOutPage
        title="Account settings"
        description="Sign in to manage your account settings."
      />
    );
  }

  return <AccountSettingsPage user={user} />;
}
