# Historical audit

The 2026 audit used IDs A001–A106. The [original finding register](https://github.com/Andrewy-gh/fittrack/blob/0b13d8187b6b267ed559e69bc3870408ea792d5e/docs/audit-remediation-plan.md) and [decision worksheet](https://github.com/Andrewy-gh/fittrack/blob/0b13d8187b6b267ed559e69bc3870408ea792d5e/docs/audit-review-decisions.md) preserve the findings and unresolved questions at that revision.

Recheck each finding against current code before acting. Treat old status counts and task assignments as historical context only. For example, [migration 36](../server/migrations/00036_index_exercise_historical_1rm_source_workout.sql) covers the index discussed in A079. Current [client checks](../client/docs/audit-static-guardrails.md) and [database isolation checks](../server/scripts/README.md) live with their respective tools.
