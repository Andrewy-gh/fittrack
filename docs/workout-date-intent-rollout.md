# Workout date compatibility

A calendar selection stays on the chosen day. An instant uses the requested time zone. Leave unmarked historical dates unchanged.

Keep migrations 00038 and 00039 installed during binary rollback. A timestamp change by a legacy client clears the stored intent. The current writer saves intent separately in the same transaction. An older API may reject `dateIntent` with HTTP 400. Keep the draft for retry on a compatible server. Stripping the field changes the meaning of the date.
