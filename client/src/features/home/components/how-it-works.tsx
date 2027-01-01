import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

// Pre-rendered from guest mode; see scripts/landing-media/README.md.
const STEPS = [
  {
    id: "log",
    title: "Log a set",
    body: "Enter your weight and reps, time your set, then see how much rest you have left.",
    caption:
      "Logging five reps of Bench Press at 195 lb and starting the rest timer.",
  },
  {
    id: "repeat",
    title: "Repeat a workout",
    body: "Open a past workout to copy its exercises and sets into a new draft.",
    caption:
      "Opening Sunday's upper-body session and repeating it as a new draft.",
  },
  {
    id: "review",
    title: "Review your training",
    body: "See how often you train and how your workout volume changes over time.",
    caption:
      "Scrolling analytics: workout pace, the activity map, and daily volume.",
  },
] as const;

type Step = (typeof STEPS)[number];

function StepClip({
  step,
  theme,
  active,
  playing,
  reducedMotion,
  className,
}: {
  step: Step;
  theme: "light" | "dark";
  active: boolean;
  playing: boolean;
  reducedMotion: boolean;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const base = `/media/how-it-works/${step.id}-${theme}`;

  // Rewind when the step stops being current, so it starts fresh next time
  // while a pause/resume on the current step continues where it left off.
  useEffect(() => {
    const video = videoRef.current;
    if (video && !active) video.currentTime = 0;
  }, [active]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = 0.65;
    if (playing && !reducedMotion) {
      video.play().catch(() => {
        // Autoplay can be refused (e.g. data saver); the poster stays visible.
      });
    } else if (!video.paused) {
      video.pause();
    }
  }, [playing, reducedMotion, base]);

  return (
    <video
      ref={videoRef}
      key={base}
      className={className}
      poster={`${base}.webp`}
      muted
      loop
      playsInline
      preload="none"
      aria-hidden="true"
    >
      <source
        src={`${base}.mp4`}
        type="video/mp4"
      />
    </video>
  );
}

// Looping clips run longer than five seconds, so visitors need a way to stop
// them (WCAG 2.2.2). One shared state drives every phone's toggle.
function PlaybackToggle({
  paused,
  onToggle,
}: {
  paused: boolean;
  onToggle: () => void;
}) {
  const Icon = paused ? Play : Pause;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={paused ? "Play demo videos" : "Pause demo videos"}
      className="absolute bottom-3 right-3 z-10 grid h-9 w-9 place-items-center rounded-full border border-border bg-background text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function DemoFrame({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative aspect-[390/844] w-full max-w-[17rem] overflow-hidden rounded-lg border border-border bg-background",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function HowItWorks() {
  const { theme } = useTheme();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [activeIndex, setActiveIndex] = useState(0);
  const [inView, setInView] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const canPlay = inView && !userPaused;
  const togglePlayback = () => setUserPaused((paused) => !paused);
  const sectionRef = useRef<HTMLElement>(null);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);

  // The step crossing the middle of the viewport is the active one. Margins
  // are pixels from the viewport height (percentage margins are not resolved
  // against height consistently), so the observer is rebuilt when it changes.
  useEffect(() => {
    let observer: IntersectionObserver | undefined;
    let observedHeight = 0;
    const observe = () => {
      if (window.innerHeight === observedHeight) return;
      observedHeight = window.innerHeight;
      observer?.disconnect();
      const margin = Math.round(observedHeight * 0.45);
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const index = stepRefs.current.findIndex(
              (step) => step === entry.target,
            );
            if (entry.isIntersecting && index >= 0) setActiveIndex(index);
          }
        },
        { rootMargin: `-${margin}px 0px -${margin}px 0px` },
      );
      for (const step of stepRefs.current) {
        if (step) observer.observe(step);
      }
    };
    observe();
    window.addEventListener("resize", observe);
    return () => {
      window.removeEventListener("resize", observe);
      observer?.disconnect();
    };
  }, []);

  // Only play while the section is on screen.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setInView(entry.isIntersecting);
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-labelledby="how-it-works-heading"
      className="px-6 py-16"
    >
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 text-center lg:mb-0">
          <h2
            id="how-it-works-heading"
            className="text-[length:clamp(1.5rem,calc((100vw-3rem)/11.5),3.75rem)] font-bold leading-snug tracking-[-0.02em] text-foreground"
          >
            How it works
          </h2>
        </div>

        <div className="mx-auto grid max-w-6xl gap-16 lg:grid-cols-2">
          <ol className="lg:py-[10vh]">
            {STEPS.map((step, index) => (
              <li
                key={step.id}
                ref={(node) => {
                  stepRefs.current[index] = node;
                }}
                aria-current={index === activeIndex ? "step" : undefined}
                className={cn(
                  "flex flex-col justify-center py-10 transition-colors duration-500 motion-reduce:transition-none lg:min-h-[75vh] lg:max-w-lg lg:border-l-2 lg:py-0 lg:pl-8",
                  index === activeIndex
                    ? "lg:border-primary"
                    : "lg:border-border",
                )}
              >
                <h3 className="text-2xl font-bold leading-tight text-foreground md:text-4xl">
                  {step.title}
                </h3>
                <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
                <p className="sr-only">{step.caption}</p>

                {/* Below lg each step carries its own phone; lg+ uses the pinned one. */}
                <DemoFrame className="mx-auto mt-10 lg:hidden">
                  <StepClip
                    step={step}
                    theme={theme}
                    active={index === activeIndex}
                    playing={!isDesktop && canPlay && index === activeIndex}
                    reducedMotion={reducedMotion}
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                  {reducedMotion ? null : (
                    <PlaybackToggle
                      paused={userPaused}
                      onToggle={togglePlayback}
                    />
                  )}
                </DemoFrame>
              </li>
            ))}
          </ol>

          {/* On short viewports, shrink the phone to fit below the sticky offset. */}
          <div className="sticky top-[max(5rem,calc(50vh-18rem))] mt-[max(4rem,calc(47.5vh-19rem))] hidden h-fit items-center justify-center self-start lg:flex">
            <DemoFrame className="w-[min(17rem,calc((100vh-9rem)*0.4857))]">
              {STEPS.map((step, index) => (
                <StepClip
                  key={step.id}
                  step={step}
                  theme={theme}
                  active={index === activeIndex}
                  playing={isDesktop && canPlay && index === activeIndex}
                  reducedMotion={reducedMotion}
                  className={cn(
                    "absolute inset-0 h-full w-full object-contain transition-opacity duration-500 motion-reduce:transition-none",
                    index === activeIndex ? "opacity-100" : "opacity-0",
                  )}
                />
              ))}
              {reducedMotion ? null : (
                <PlaybackToggle
                  paused={userPaused}
                  onToggle={togglePlayback}
                />
              )}
            </DemoFrame>
          </div>
        </div>
      </div>
    </section>
  );
}
