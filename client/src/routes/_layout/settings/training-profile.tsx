import { createFileRoute } from "@tanstack/react-router";
import { SignedOutPage } from "@/components/signed-out-page";
import { TrainingProfilePage } from "@/features/training-profile/pages/training-profile-page";

export const Route = createFileRoute("/_layout/settings/training-profile")({
  staticData: { title: "Training Profile" },
  component: TrainingProfileRoute,
});

function TrainingProfileRoute() {
  const { user } = Route.useRouteContext();

  if (!user) {
    return (
      <SignedOutPage
        title="Training Profile"
        description="Sign in to manage your training profile."
      />
    );
  }

  return (
    <TrainingProfilePage
      key={user.id}
      userId={user.id}
    />
  );
}
