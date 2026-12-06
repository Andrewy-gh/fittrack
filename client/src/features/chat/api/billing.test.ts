import { describe, expect, it } from "vitest";
import { billingStatusQueryOptions } from "./billing";

describe("billing api wrapper", () => {
  it("scopes the billing status query cache by user", () => {
    expect(billingStatusQueryOptions("user-123").queryKey).toEqual([
      "billing",
      "ai-chatbot",
      "status",
      "user-123",
    ]);
  });
});
