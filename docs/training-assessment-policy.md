# Strength session reference

Policy version `strength-session-reference-v1`.

## Scope

Analytics shows an exercise-level set comparison beside existing Session Metrics when strength is a selected profile goal. It is a general healthy-adult reference, not verified personal suitability, a prescription, a minimum effective dose, or a prediction of progress. There is no combined weekly physiological verdict or cross-goal score.

The reference is 2–3 sets per exercise per session, drawn from ACSM's 2026 guidance, with Krieger's multiple-set research as context. The application compares with its lower edge. Four or more sets are neither excessive nor optimal by this assessment.

## Counting and states

One exact `working` row with positive reps and absent, zero, or finite nonnegative weight contributes one set. Warmups and other types do not qualify. An invalid working row is counted separately and makes that session `cannot_assess`, without silently turning it into a zero. Existing `training-evidence-v1` raw counts remain unchanged.

A session is a distinct saved workout. Distinct local training days are descriptive. No frequency requirement is imposed on every exercise, and no minimum number of sessions is needed to show a numerical comparison. Catalog classification is unnecessary for exercise-level counts; names are not guessed or combined.

- One eligible set: `below_reference`.
- Two or more eligible sets: `reference_met`, explicitly the lower reference in logged training.
- No working sets, invalid working rows, or an unfinished period: `cannot_assess`, with a specific reason.
- No logged exercise sessions: empty evidence, never a below-reference verdict.

A 1-set workout plus a 5-set workout remains one below-reference and one reference-met session. An average of three must not erase the difference. The period summary reports how many sessions reached the lower reference; it does not claim enough weekly training.

## Time

The API accepts a start date and IANA timezone. The window is seven local calendar days with an exclusive end and one captured observation time; future-dated workouts are excluded. Calendar behavior reuses the tested training-evidence period logic, including DST. The UI defaults to the last completed Monday–Sunday week, a product convention rather than a biological boundary. Current-week navigation shows facts only, with no comparison badges. There is no extrapolation or two-week minimum.

## Loading, goals, and limitations

Existing Session Metrics remain informational. Historical 1RM can be manually entered or estimated, its update date is not necessarily a test date, and session fallback is an estimate. No 80% pass/fail assessment is added. Missing weight does not suppress a set-count comparison.

Other selected goals receive concise coverage explanations: hypertrophy shows reviewed muscle contributions with incomplete attribution and no volume verdict (see [muscle contributions](muscle-contributions.md)); endurance needs muscular/aerobic distinction and appropriate measurements; general fitness includes activity beyond these logs; weight loss cannot be inferred from workout logs alone; mobility lacks range-of-motion measurements. Absence of strength does not silently substitute a strength assessment. No goals prompts profile setup.

Health, age, effort, real-world log completeness, and deload intent are not inferred. The assessment uses existing owned records.

## Contract and verification

`GET /api/exercises/{id}/assessment?startDate=YYYY-MM-DD&timezone=IANA` requires authentication and exercise ownership. The query includes only owned set/workout/exercise joins, has no row cap, and fails on retrieval errors. Responses expose period/provenance, valid and invalid per-session counts, reason codes, source, applicability, and limitations.

Acceptance cases include 1+5 sessions, a single two-set session, 4+ sets, warmup-only/empty evidence, null/zero weight, invalid legacy data, unclassified exercises, incomplete periods, timezone/DST boundaries, future exclusion, and ownership isolation. Frontend checks cover selected-goal behavior, period navigation, mixed outcomes, current-week suppression, and post-save navigation.

## Evidence and limits

The set reference follows [ACSM guidance](https://acsm.org/resistance-training-guidelines-update-2026/) and [Krieger](https://pubmed.ncbi.nlm.nih.gov/19661829/). [Frequency research](https://pubmed.ncbi.nlm.nih.gov/29470825/) and [variation in reps at a given load](https://pubmed.ncbi.nlm.nih.gov/37792272/) explain why the comparison makes no personal frequency or intensity judgment. These are group-level references. The original review used abstracts and selected excerpts.

After saving a workout, Analytics resolves the first saved exercise by its exact name and opens its local week. A lookup failure must leave the successful save intact.

[Archived research and decision record](https://github.com/Andrewy-gh/fittrack/blob/0b13d8187b6b267ed559e69bc3870408ea792d5e/docs/training-assessment-research.md)
