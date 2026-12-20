import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Skeleton } from "@/components/ui/skeleton";

const ChartBarMetric = lazy(async () => ({
  default: (await import("./chart-bar-metric")).ChartBarMetric,
}));

/** Load the plot on first visibility, then keep its scroll position offscreen. */
export function LazyMetricChart(props: ComponentProps<typeof ChartBarMetric>) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    if (visible || !container.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [visible]);

  // Keep the real heading so wrapped descriptions reserve their exact height.
  const placeholder = (
    <section className="space-y-3">
      <div>
        <h3 className="text-lg font-semibold">{props.title}</h3>
        {props.description && (
          <p className="text-sm text-muted-foreground">{props.description}</p>
        )}
      </div>
      <Skeleton className="h-[280px]" />
    </section>
  );

  return (
    <div ref={container}>
      {visible ? (
        <Suspense fallback={placeholder}>
          <ChartBarMetric {...props} />
        </Suspense>
      ) : (
        placeholder
      )}
    </div>
  );
}
