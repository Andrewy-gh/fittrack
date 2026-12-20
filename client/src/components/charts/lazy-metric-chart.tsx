import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Skeleton } from "@/components/ui/skeleton";

const ChartBarMetric = lazy(async () => ({
  default: (await import("./chart-bar-metric")).ChartBarMetric,
}));

// Scrolling to a plot for the first time offline must not replace the page
// with a route error. The aggregated values are already available locally.
function MetricTable({
  title,
  description,
  data,
  unit,
}: ComponentProps<typeof ChartBarMetric>) {
  const max = Math.max(1, ...data.map(({ value }) => value));
  const suffix = unit === "vol" ? "lb × reps" : unit;
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      <div className="h-[280px] overflow-auto">
        <button
          type="button"
          className="py-2 text-sm underline"
          onClick={() => window.location.reload()}
        >
          Reload page for the full chart
        </button>
        <table
          aria-label={title}
          className="w-full text-sm tabular-nums"
        >
          <tbody>
            {data.map(({ x, date, value }) => (
              <tr key={x}>
                <th
                  scope="row"
                  className="py-1 text-left font-normal"
                >
                  {date}
                </th>
                <td>
                  <meter
                    aria-hidden="true"
                    className="w-full"
                    value={value}
                    max={max}
                  />
                </td>
                <td className="text-right">
                  {value.toLocaleString(undefined, {
                    maximumFractionDigits: 1,
                  })}{" "}
                  {suffix}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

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
        <ErrorBoundary fallback={<MetricTable {...props} />}>
          <Suspense fallback={placeholder}>
            <ChartBarMetric {...props} />
          </Suspense>
        </ErrorBoundary>
      ) : (
        placeholder
      )}
    </div>
  );
}
