import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import type { ApplicationUser } from "@/lib/application-user";
import { AppBottomBar } from "@/components/nav/app-bottom-bar";
import { LandingTopBar } from "@/components/nav/landing-top-bar";
import { useDisplayMode } from "@/hooks/use-display-mode";
import { SetHistory } from "@/features/workouts/components/set-history";
import { HowItWorks } from "@/features/home/components/how-it-works";

const heroActionClassName =
  "h-auto min-h-12 max-w-full whitespace-normal py-2 text-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function HomePage({ user }: { user: ApplicationUser | null }) {
  const displayMode = useDisplayMode();

  const showPwaGuestBottomBar = displayMode === "pwa" && !user;

  return (
    <div
      className={
        showPwaGuestBottomBar
          ? "min-h-screen pb-[calc(5rem+env(safe-area-inset-bottom))]"
          : "min-h-screen"
      }
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <LandingTopBar user={user} />
      {showPwaGuestBottomBar ? <AppBottomBar user={user} /> : null}

      <main id="main-content">
        <section className="px-6 pb-16 pt-24">
          <div className="@container mx-auto max-w-7xl">
            <div className="space-y-6 text-center">
              {/* Use the content width, excluding padding and visible scrollbars. */}
              <h1 className="text-[length:clamp(1.5rem,calc(100cqw/10.2),4.5rem)] font-bold leading-snug tracking-[-0.02em] text-foreground">
                Lift. Log. Rest.
              </h1>
              <p className="mx-auto max-w-3xl text-lg leading-relaxed text-muted-foreground">
                Track history and goals, or connect ChatGPT and Claude.
              </p>
              <div className="flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button
                  size="action"
                  className={heroActionClassName}
                  asChild
                >
                  <Link
                    to="/workouts"
                    preload={false}
                  >
                    {user ? "Open workouts" : "Try the workout demo"}
                  </Link>
                </Button>
                <Button
                  size="action"
                  variant="outline"
                  className={`${heroActionClassName} border-border bg-transparent text-muted-foreground shadow-none hover:bg-muted hover:text-foreground dark:border-border dark:bg-transparent dark:hover:bg-muted`}
                  asChild
                >
                  <Link
                    to="/exercises"
                    preload={false}
                  >
                    Browse exercise history
                  </Link>
                </Button>
              </div>
              {user ? null : (
                <p className="text-sm text-muted-foreground">
                  No account needed to try.
                </p>
              )}
              <figure className="mx-auto mt-10 max-w-lg rounded-2xl border bg-card p-4 text-left text-card-foreground shadow-xl sm:p-6 [&_table]:text-base sm:[&_table]:text-xl sm:[&_thead]:text-sm">
                <figcaption className="mb-3 text-lg font-semibold sm:text-xl">
                  Bench Press
                </figcaption>
                <SetHistory
                  label="Example bench press set"
                  sets={[
                    {
                      set_id: 1,
                      set_order: 2,
                      set_type: "working",
                      weight: 185,
                      reps: 5,
                      timing: {
                        kind: "lift",
                        seconds: 28,
                        restSeconds: 90,
                        restTargetSeconds: 90,
                      },
                    },
                  ]}
                />
              </figure>
            </div>
          </div>
        </section>

        <HowItWorks />

        <section
          aria-labelledby="also-in-fittrack-heading"
          className="px-6 py-16"
        >
          <div className="mx-auto max-w-4xl">
            <h2
              id="also-in-fittrack-heading"
              className="mb-8 text-center text-2xl font-semibold text-foreground"
            >
              Also in FitTrack
            </h2>
            <div className="grid gap-8 md:grid-cols-2">
              <div>
                <h3 className="text-lg font-semibold text-foreground">
                  Exercise goals
                </h3>
                <p className="mt-2 leading-7 text-muted-foreground">
                  Set a target weight, reps, or weekly frequency for any
                  exercise.
                </p>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-foreground">
                  AI Chat
                </h3>
                <p className="mt-2 leading-7 text-muted-foreground">
                  Ask about your training and get workout drafts you can save.
                  Requires sign-in; paid after a 7-day trial of 30 prompts.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border px-6 py-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>FitTrack</span>
          <div className="flex gap-4">
            <Link
              to="/privacy"
              className="inline-flex min-h-6 items-center hover:text-foreground"
            >
              Privacy Policy
            </Link>
            <a
              href="mailto:support@fittrack.andrewy.me"
              className="inline-flex min-h-6 items-center hover:text-foreground"
            >
              Support
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
