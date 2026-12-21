import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { showAuthError } from "@/components/guest-user-button";
import { stackClientApp } from "@/stack";

/** The page a signed-out visitor sees on an account-only route. */
export function SignedOutPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <main
      id="main-content"
      className="mx-auto max-w-2xl px-4 py-6"
    >
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      {stackClientApp && (
        <Button
          className="mt-4"
          onClick={() =>
            stackClientApp?.redirectToSignIn().catch(showAuthError)
          }
        >
          <LogIn />
          Sign in
        </Button>
      )}
    </main>
  );
}
