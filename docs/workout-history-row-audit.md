# Workout history row audit

**Result:** Both page-boundary rows opened the correct workout, but the date and focus are not reliably readable on narrow screens. No runtime or layout changes are included in this audit.

## Observed in the app

Local guest `/workouts`, Firefox 162 on Linux (UTC), at source `5a80347`. The test used 11 workouts, with a 256-character unbroken focus on the last row of page 1 and no focus on the only row of page 2. Widths are CSS pixels; enlarged text means a 32px root instead of 16px (the date text measured 28px instead of 14px). This tests reflow, not physical devices or browser zoom.

| Width / root | Max focus, shipped date/time | Missing focus, shipped date/time | Long-date stress probe (max / missing focus) |
| --- | --- | --- | --- |
| 320 / 16 | Focus clips and overlaps the date | Fits | Time ends 27px / 15px beyond viewport; date/time crosses the chevron in both |
| 375 / 16 | Focus clips and overlaps the date | Fits | Date/time crosses the chevron in both, without viewport overflow |
| 768 / 16 | Focus clips; date/time fits | Fits | No date/time overflow or chevron collision in either |
| 320 / 32 | Focus clips; date/time crosses the chevron and ends 169px beyond viewport | Crosses chevron and ends 140px beyond viewport | Time ends 373px / 349px beyond viewport |
| 375 / 32 | Focus clips; date/time crosses the chevron and ends 114px beyond viewport | Crosses chevron and ends 85px beyond viewport | Time ends 318px / 294px beyond viewport |
| 768 / 32 | Focus clips and overlaps the date | Fits | Date/time crosses chevron with max focus only |

At 320px with the default root size, a screenshot also showed short focus labels such as `SESSION 9` overlapping their date. For the max-focus row, the badge's right edge was x=249 and the date started at x=55; the badge clipped a scroll width of 1442px into a 218px client width. These are separate problems: focus text can be cut off even when there is no horizontal page overflow, and enlarged dates overflow even without a focus badge.

**Locale scope:** The shipped date/time observed here was `Mon 09/21/2026 • 11:59 PM` or `Sun 09/20/2026 • 11:59 PM`. Calendar date and time formatting are pinned to `en-US`; the legacy date path uses hardcoded English abbreviations. The long-date column substitutes `Mittwoch, 30. September 2026` for the rendered date only, leaving time, CSS, and pagination unchanged. It probes layout tolerance if date localization is introduced; it is not a current German-locale bug.

**Navigation at 320px / 32px root:** Page 1 showed IDs 9001–9010 in order, with Previous disabled. Next showed only ID 9011, with Next disabled. Clicking that row opened `/workouts/9011` and showed its unique note. Browser Back restored page 2; Previous restored 9001–9010. Clicking the last row opened `/workouts/9010` and showed its different note. No skipped, duplicated, or misrouted boundary row was observed.

## Reproduce with local guest data

1. Start the frontend in an isolated local worktree ([setup](worktrees.md)); use a fresh browser profile or context and no signed-in account. Open `/workouts`, wait for the guest rows, then seed disposable browser storage (this replaces that context's guest workouts and sets):

   ```js
   const workouts = Array.from({ length: 11 }, (_, i) => {
     const date = `2026-09-${30 - i}`;
     const time = `${date}T23:59:00Z`;
     return {
       id: 9001 + i,
       date,
       dateIntent: { kind: "calendar", date },
       user_id: "demo-user",
       notes: `History audit workout ${9001 + i}`,
       created_at: time,
       updated_at: time,
       ...(i === 10 ? {} : { workout_focus: i === 9 ? "m".repeat(256) : `Session ${i + 1}` }),
     };
   });
   localStorage.setItem("fittrack-demo-workouts", JSON.stringify(workouts));
   localStorage.setItem("fittrack-demo-sets", "[]");
   location.assign("/workouts?page=1");
   ```

2. Set the viewport to 320×800, 375×800, or 768×800. For enlarged text, set `document.documentElement.style.fontSize = "32px"` (reset to `"16px"` for baseline). For the table's clock time use UTC. Inspect `/workouts/9010` on page 1 and `/workouts/9011` on page 2. In the inspector, compare the time text's right edge with the viewport and the date/time bounds with the chevron; for the badge compare `scrollWidth` to `clientWidth` and inspect whether the first date line overlaps it.
3. For the synthetic case, edit only the date span's text in DevTools: replace `Mon 09/21/2026` or `Sun 09/20/2026` with `Mittwoch, 30. September 2026`.
4. Navigate to `/workouts?page=1` and reload to clear the synthetic date. Set the viewport to 320×800 and reapply the 32px root font size. Use Next, open the only row, and verify `/workouts/9011` and `History audit workout 9011`. Go Back, use Previous, open the last row, and verify `/workouts/9010` and `History audit workout 9010`. Close the disposable context afterward.

## Deferred implementation

The two-column grid in [`recent-workouts-list.tsx`](../client/src/features/workouts/components/recent-workouts-list.tsx) keeps the date/time together in a nonwrapping group and leaves the badge competing for the remaining width. A follow-up should let focus and date/time take separate lines when needed, allow an unbroken focus to wrap inside its track, and reserve room for the chevron. Accept when both boundary rows still open the intended workout and their focus/date/time remain readable without collision or horizontal scrolling at 320px with default and enlarged text. Physical-device behavior was not evaluated.
