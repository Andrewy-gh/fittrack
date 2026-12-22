import { Card } from "@/components/ui/card";
import { type LucideIcon } from "lucide-react";
import type { ReactElement } from "react";
import { formatWeight } from "@/lib/utils";

export type StatsValue = string | number;

export type StatsCardItem = {
  label: string;
  value: StatsValue;
  icon: LucideIcon;
  helperText?: string;
  valueSuffix?: string | ReactElement;
  hideLabelOnMobile?: boolean;
  labelShort?: string;
  valueFormatter?: (value: StatsValue) => string;
};

export interface StatsGridProps {
  items: StatsCardItem[];
  columns?: 2 | 3 | 4;
  cardClassName?: string;
}

const defaultFormatter = (value: StatsValue) => String(value);

export function StatsGrid({
  items,
  columns = 2,
  cardClassName,
}: StatsGridProps) {
  const columnClass =
    columns === 3
      ? "grid-cols-1 sm:grid-cols-3"
      : columns === 4
        ? "grid-cols-2 xl:grid-cols-4"
        : "grid-cols-2";

  return (
    <div className={`grid ${columnClass} gap-4`}>
      {items.map((item) => {
        const Icon = item.icon;
        const formattedValue = item.valueFormatter
          ? item.valueFormatter(item.value)
          : defaultFormatter(item.value);
        return (
          <Card
            className={`gap-1.5 p-4 ${cardClassName ?? ""}`}
            key={item.label}
          >
            <div className="flex items-center gap-2 text-muted-foreground">
              <Icon
                className="h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              {item.hideLabelOnMobile ? (
                <>
                  <span className="text-xs font-medium hidden md:inline">
                    {item.label}
                  </span>
                  {item.labelShort && (
                    <span className="text-xs font-medium md:hidden">
                      {item.labelShort}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-xs font-medium">{item.label}</span>
              )}
            </div>
            <div className="text-2xl text-card-foreground font-bold tabular-nums tracking-tight">
              {formattedValue}
              {item.valueSuffix && <> {item.valueSuffix}</>}
            </div>
            {item.helperText && (
              <div className="text-xs text-muted-foreground">
                {item.helperText}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

export const weightFormatter = (value: StatsValue) => {
  if (typeof value === "number") {
    return formatWeight(value);
  }
  return defaultFormatter(value);
};
