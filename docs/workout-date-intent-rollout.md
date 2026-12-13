# Workout date compatibility

A calendar selection stays on the chosen day. An instant uses the requested time zone. Leave unmarked historical dates unchanged.

Keep migrations 00038 and 00039 installed during binary rollback. When a timestamp changes on a row with saved intent, the database trigger clears that intent and calendar date. The current server writes the new intent separately in the same transaction. Avoid intermediate build `a0f7b626`, which tried to write both at once. An older API may reject `dateIntent` with HTTP 400. Keep the draft for retry on a compatible server. Stripping the field changes the meaning of the date.
