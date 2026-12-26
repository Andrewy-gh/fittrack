# Workout date compatibility

A calendar selection stays on the chosen day. An instant uses the requested time zone, and so does an older workout with no saved intent. Leave those rows unmarked.

One rule answers this: `workout_day` in SQL and `workoutDay` in the client, for demo mode and for days worked out on the device. Call it rather than writing the rule out again.

Keep migrations 00038, 00039 and 00053 installed during binary rollback. Migration 00054 dropped `chat_workout_day`, which releases before #589 call for chat. Reverse 00054 before rolling the app back to one of them. Before reversing 00053, roll back the app and wait until no new instance is serving: its queries call `workout_day`. When a timestamp changes on a row with saved intent, the database trigger clears that intent and calendar date. The current server writes the new intent separately in the same transaction. Avoid intermediate build `a0f7b626`, which tried to write both at once. An older API may reject `dateIntent` with HTTP 400. Keep the draft for retry on a compatible server. Stripping the field changes the meaning of the date.
