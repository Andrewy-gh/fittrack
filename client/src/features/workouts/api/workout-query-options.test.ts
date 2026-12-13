import { describe, expect, it } from "vitest";
import type { ApplicationUser } from "@/lib/application-user";
import {
  getNewWorkoutContextQueryOptions,
  getWorkoutByIdQueryOptions,
  getWorkoutContributionQueryOptions,
  getWorkoutListQueryOptions,
  getWorkoutsFocusQueryOptions,
} from "./workout-query-options";

describe("workout query ownership", () => {
  it("keeps each account and demo data in separate caches", () => {
    const alpha = { id: "synthetic-alpha" } as ApplicationUser;
    const beta = { id: "synthetic-beta" } as ApplicationUser;
    for (const select of [
      getWorkoutListQueryOptions,
      (user: ApplicationUser | null) => getWorkoutByIdQueryOptions(user, 1),
      getNewWorkoutContextQueryOptions,
      getWorkoutContributionQueryOptions,
      getWorkoutsFocusQueryOptions,
    ]) {
      expect(select(alpha).queryKey).not.toEqual(select(beta).queryKey);
      expect(select(alpha).queryKey).not.toEqual(select(null).queryKey);
    }
  });
});
