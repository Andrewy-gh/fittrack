# FitTrack workflow inventory

Baseline: `04fa4deb` (local `origin/main` at inspection). This is a source audit, not evidence of a production failure. A workflow belongs here when the **same event means something different depending on what already happened**. A loading spinner alone is not a reason to introduce a reducer.

## First decision: model the account-deletion boundary, not the whole app

In `client/src/features/account/pages/account-settings-page.tsx`, the server can already have deleted the user's data while the page is still busy, local cleanup can still fail, and signing out or navigating home can still fail. “Failed” alone cannot tell the user what to do next. The page encodes this sequence as one feature-local `AccountDeletionState` tagged union so those recovery distinctions stay explicit and unbreakable.

| Event | What is known | Safe next action |
|---|---|---|
| User confirms and submits | Request in flight | Wait; do not issue a second request |
| Delete request rejects | Success not confirmed | Show the existing request error; do not claim success |
| Delete request resolves | Remote deletion confirmed | Clear this user's device data |
| Device cleanup throws | Remote data gone; device cleanup incomplete | Retry **only** device cleanup |
| Cleanup succeeds | Remote deletion and device cleanup complete | Sign out, then navigate home |
| Sign-out or navigation rejects | Remote data still gone | Preserve the existing recovery message; never repeat deletion |

Keep the independent history-delete and billing actions separate. Use the adjacent `account-settings-page.test.tsx` as the behavior-test entry point: verify the message, enabled action and remote-delete call count when cleanup fails and the user retries. Preserve the API, confirmation wording, storage keys and existing navigation. This gives users the right recovery action and gives maintainers and agents one place to answer “is retry safe?”

## Other owners to consult before changing behavior

Paths below are relative to `client/src/` unless prefixed with `server/`. The rows group related machines; they are not instructions to merge them.

| Workflow | State boundary / event that matters | Source owner |
|---|---|---|
| Delete chat history | Explicit `ChatHistoryDeletionState` tagged union: confirmation → remote delete → client cleanup. Local cleanup errors offer "Retry local cleanup" without re-issuing remote deletion. | `features/account/pages/account-settings-page.tsx`, `features/chat/utils/chat-history-deletion.ts` |
| Return from checkout / portal | A successful redirect is not proof of entitlement. Billing and feature access may converge later; polling, cancellation and refresh affect the notice. | `features/chat/hooks/use-ai-chat-billing-access.ts`; `server/internal/{billing,featureaccess}/service.go` |
| Chat operation / transport | Already explicit: idle, starting, streaming, stopping, recovering. Stop uncertainty is not a terminal server outcome; late attempt callbacks carry identity. Do not add a second reducer. | `features/chat/utils/chat-operation-state.ts` |
| Persisted chat run | Stop, resume and terminal persistence outlive the browser attachment. Browser disconnect is not a persisted stop. | `server/internal/aichat/{run_lifecycle,repository_stop,repository_recovery,service_stream}.go` |
| Conversation history / message actions | Selection, edit or delete confirmation, pending mutation and refresh are distinct from a running chat operation. | `features/chat/hooks/use-chat-history-entry.ts`, `features/chat/components/chat-message-actions.tsx` |
| Workout draft and template replacement | Ordinary draft vs Luna draft changes storage and submit destination; pending template selection and clearing can replace unsaved input. | `features/workouts/hooks/use-new-workout-form-workflow.ts`, `lib/local-storage.ts` |
| Log Luna workout and return | Successful logging and successful return to chat are different outcomes. Retrying navigation must not log another workout. | `features/workouts/hooks/use-new-workout-form-workflow.ts`, `server/internal/aichat/log_edited_workout.go` |
| Workout edit/delete/reorder | Form edits, validation, confirm/cancel and mutation completion; dragging has its own shorter lifetime. | `features/workouts/pages/edit-workout-page.tsx`, `features/workouts/components/form/{delete-dialog.tsx,use-exercise-reorder.ts}` |
| Exercise catalog, classification, goals and deletion | Selection/editing, pending save or confirmation, cancel and completion; persisted goals are distinct from open editors. | `features/exercises/components/{exercise-catalog-picker,exercise-classification,exercise-goals-card,exercise-delete-dialog}.tsx` |
| Training profile | Editor values and the saved query result have different lifetimes across submit and refresh. | `features/training-profile/pages/training-profile-page.tsx` |
| Install prompt | Eligibility is derived, but “already shown for this user” is remembered. Leaving an eligible route hides the prompt; returning is not a fresh first visit. Dismissal can survive reload; storage failure changes that guarantee. | `components/pwa-install-prompt.tsx` |
| App update | Service-worker readiness, user dismissal and reload belong to the update prompt, not the installation prompt. | `components/reload-prompt.tsx` |
| Shell and transient UI | Drawer, keyboard visibility, display mode, theme, comboboxes and date picker are local interactions or browser-derived signals. Keep their existing owners unless transitions cross components. | `components/nav/`, `hooks/use-display-mode.ts`, `components/{theme-provider,generic-combobox}.tsx`, `components/form/date-picker.tsx` |

## Coverage and limits

Discovery included the client hook/effect/mutation call sites, feature directories and server lifecycle/repository owners on the named revision. TanStack Query's fetch/retry/cache phases, router navigation and browser-controlled focus are external machines: consume their state rather than copying it. This is not an exhaustive enumeration of database triggers, third-party SDK internals, every local toggle, or all runtime interleavings. Before using this inventory on a different revision, check the named owner and its existing caller-facing tests. No runtime migration or new dependency is needed to use it.
