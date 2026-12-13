import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { ChevronDown, Minus, Pause, Play, Plus, RotateCcw } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { ExercisecatalogEntry } from "@/client";
import type { ExercisePlayer } from "@/vendor/eae-player";
import demonstrations from "../demonstrations.json";

const clips = import.meta.glob<string>("../clips/*.eae", {
  query: "?url&no-inline",
  import: "default",
  eager: true,
});
const byCatalog = new Map(Object.entries(demonstrations));

export function ExerciseDemonstration({
  catalog,
}: {
  catalog: ExercisecatalogEntry;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const clip = byCatalog.get(catalog.id);
  if (!clip) return null;
  const url = clips[`../clips/${clip}.eae`];
  if (!url) return null;

  return (
    <Collapsible
      key={catalog.id}
      className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm"
    >
      <CollapsibleTrigger
        ref={trigger}
        className="group flex w-full items-center justify-between gap-2 px-4 py-3 text-sm font-semibold hover:bg-muted/50 focus-visible:outline-offset-[-3px]"
      >
        Exercise demonstration
        <ChevronDown
          aria-hidden
          className="size-4 group-data-[state=open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Playback
          trigger={trigger}
          url={url}
          name={catalog.name}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function Playback({
  url,
  name,
  trigger,
}: {
  url: string;
  name: string;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const { theme } = useTheme();
  const panel = useRef<HTMLDivElement>(null);
  const preserveFocus = useCallback(() => {
    if (panel.current?.contains(document.activeElement))
      trigger.current?.focus({ preventScroll: true });
  }, [trigger]);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<ExercisePlayer | null>(null);
  const [status, setStatus] = useState<
    "loading" | "ready" | "recovering" | "error"
  >("loading");
  const [playing, setPlaying] = useState(false);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const currentTheme = useEffectEvent(() => theme);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function start() {
      const [{ ExercisePlayer }, bytes] = await Promise.all([
        import("@/vendor/eae-player"),
        fetch(url, { signal }).then(async (response) => {
          if (!response.ok) throw new Error("Clip unavailable");
          return new Uint8Array(await response.arrayBuffer());
        }),
      ]);
      if (signal.aborted || !host.current) return;
      const instance = new ExercisePlayer(host.current, bytes, {
        quality: "compact",
        theme: currentTheme(),
        onError: () => {
          if (signal.aborted) return;
          preserveFocus();
          player.current = null;
          controller.abort();
          setStatus("error");
        },
      });
      player.current = instance;
      instance.canvas.addEventListener(
        "webglcontextlost",
        () => {
          preserveFocus();
          setStatus("recovering");
        },
        { signal },
      );
      instance.canvas.addEventListener(
        "webglcontextrestored",
        () => {
          preserveFocus();
          setPlaying(instance.playing);
          setStatus("ready");
        },
        { signal },
      );
      setPlaying(instance.playing);
      setStatus("ready");
      const reduced = matchMedia("(prefers-reduced-motion: reduce)");
      reduced.addEventListener(
        "change",
        () => {
          if (reduced.matches) setPlaying(false);
        },
        { signal },
      );
    }
    void start().catch(() => {
      if (!signal.aborted) setStatus("error");
    });
    return () => {
      controller.abort();
      player.current?.dispose();
      player.current = null;
    };
  }, [url, attempt, preserveFocus]);

  useEffect(() => {
    player.current?.setTheme(theme);
  }, [theme]);

  function retry() {
    preserveFocus();
    setSlow(false);
    setStatus("loading");
    setAttempt((n) => n + 1);
  }

  if (status === "error")
    return (
      <div
        ref={panel}
        className="space-y-3 border-t p-4"
      >
        <p
          role="status"
          className="text-sm"
        >
          This demonstration couldn’t load. Check your connection and WebGL
          support.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={retry}
        >
          Retry
        </Button>
      </div>
    );
  return (
    <div
      ref={panel}
      className="border-t pb-3 text-center"
    >
      <div className="relative mx-auto aspect-square w-full max-w-[320px]">
        <div
          ref={host}
          role="img"
          aria-label={name + " movement demonstration"}
          className="absolute inset-0"
        />
        {status === "recovering" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card">
            <p
              role="status"
              className="text-sm"
            >
              Restoring the demonstration…
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={retry}
            >
              Retry
            </Button>
          </div>
        )}
        {status === "loading" && (
          <p
            role="status"
            className="absolute inset-0 grid place-items-center text-sm"
          >
            Loading demonstration…
          </p>
        )}
      </div>
      {status === "ready" && (
        <>
          <div className="flex flex-wrap justify-center gap-2 px-2 pt-3">
            <Button
              type="button"
              onClick={() => {
                const instance = player.current;
                if (!instance) return;
                if (instance.playing) instance.pause();
                else instance.play();
                setPlaying(instance.playing);
              }}
            >
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
              {playing ? "Pause" : "Play"}
            </Button>
            <Button
              type="button"
              variant={slow ? "secondary" : "outline"}
              aria-pressed={slow}
              onClick={() => {
                player.current?.setSpeed(slow ? 1 : 0.5);
                setSlow(!slow);
              }}
            >
              0.5× speed
            </Button>
          </div>
          <div
            role="group"
            aria-label="Camera controls"
            className="flex flex-wrap justify-center gap-1 px-2 pt-2"
          >
            <Button
              type="button"
              variant="outline"
              className="px-3"
              onClick={() => player.current?.setCamera("front")}
            >
              Front
            </Button>
            <Button
              type="button"
              variant="outline"
              className="px-3"
              onClick={() => player.current?.setCamera("left")}
            >
              Side
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Zoom out"
              onClick={() => player.current?.zoomBy(0.8)}
            >
              <Minus aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Zoom in"
              onClick={() => player.current?.zoomBy(1.25)}
            >
              <Plus aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Reset view"
              onClick={() => player.current?.setCamera("reset")}
            >
              <RotateCcw aria-hidden />
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Drag to rotate · Pinch or scroll to zoom
          </p>
        </>
      )}
    </div>
  );
}
