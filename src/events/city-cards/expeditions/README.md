# Expeditions

Before a send, the server preview must meet the configured success chance and
the city must hold enough dust. Squad and occupied cards are excluded. Sends,
queue changes, and collection use persisted probes to confirm server state.
Manual recall is available while scouting. Removing a queue entry removes only
the last entry, as in the native client. Both operations verify the live slot;
card assignments are reloaded after expedition changes.

If no send qualifies, the City journal records the best server preview chance,
the configured threshold, selected card count/power, or the exact dust shortage.
Unchanged diagnostics are deduplicated per account. A dust shortage at one
destination does not prevent checking a cheaper qualified destination.
Incomplete preview data never authorizes a send. The selected chance threshold
is preserved; no automatic downgrade to risky expeditions takes place.
