# City Cards

The City Cards panel replaces the retired Murim navigation entry in SailorM
ReManga Helper. Production modules for each mechanic live in their own folder:

- `collection/`: daily rewards, daily reading tasks, archive, laboratory
  results, and expedition loot.
- `calendar/`: separate calendar auto-claim, manual check, server confirmation,
  three-minute retries until completion and the next 02:00 Moscow wakeup.
- `buildings/`: free worker placement, affordable building upgrades, dust loading.
- `expeditions/`: previewed sends, automatic collection, optional server queue.
- `clock/`: native Moscow timestamps and migration of old scheduler receipts.
- `data-loading/`: immediate saved snapshots, progressive background refresh,
  coalesced reads and a bounded rolling request queue.
- `laboratory/`: collection, configured recipes, and explicit one-shot recipes
  consuming a selected artifact or free EV cards.
- `battles/`: squad optimization, raids, PvP, catacombs, native mini-game result,
  potion and scroll activation. The shared battle engine is reused with the new
  per-star costs, attempt schema, result strings, and account storage adapter.
- `inventory/`: awakening, enhancement, rerolls, rune use with target-star and
  consumption limits, bounded enhancement, and searchable paginated collection.
- `equipment/`: manually selected artifacts and building talismans.
- `summon/`: complete banner catalog, card pools, server probability weights,
  owned-deck opening and optional silver purchase. Manual openings support custom
  counts and the available silver balance; requests are batched at ten. Automatic
  openings have separate price, reserve and daily limits. Dust rules are per banner
  and account, disabled by default, and apply only to confirmed receipt cards.
- `automation/`: management UI and archive scheduling policy. Archive collection
  has its own quarter-hour slider from 15 minutes to 24 hours, with optional early
  collection when full. Its interval is anchored to the confirmed collection time.
- `market/`: explicitly selected card listings and optional expired-lot renewal.

`model.js`, `worker.js`, and `panel.js` integrate these modules. Every saved state,
configuration, pending mutation, calendar receipt, and summon quota is keyed by
the authenticated account ID. An owner check is repeated before each mutation.
The previous Murim worker is no longer installed; its alarm names are cleared.

The scheduler uses server reset times, PvP cooldowns, energy timers, operation
finishes, expedition return times, and the configured archive interval/capacity.
Unfinished enabled upgrades, worker placement, expeditions, laboratory work and
automatic summons are checked at the configured retry interval. Completed daily work
sleeps until its next relevant deadline. Calendar claims start at 02:00 Moscow.
Once every daily reward is server-confirmed, its feed is cached until the
server's reset timestamp; other automation does not poll it again. The manual
server-refresh button always performs a fresh audit.
Naive event timestamps follow the native client's Moscow offset. Card pages
are checked for completeness and duplicates; a moving inventory is retried once.
The short-lived card cache is isolated by owner and invalidated by card mutations.
Unconfirmed resource-consuming actions are reconciled before another mutation.
Calendar claims are unique by calendar ID and can only be repeated after a
successful server read proves that this reward is not in the opened list.

Resource-spending automations are off on first use. Enable the desired mechanics
in the Automation subtab; manual buttons perform one bounded cycle.
