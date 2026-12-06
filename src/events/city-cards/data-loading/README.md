# Event data loading

Opening the panel verifies the current account, then returns that account's
persisted snapshot immediately. Snapshots older than 30 seconds refresh in the
background; the manual refresh button always requests a fresh audit. Opening
the panel performs no game mutations and does not change automation settings.

Fresh fields are published progressively. A slow optional route occupies one
read slot rather than holding an entire batch. The account-scoped read queue
allows at most six requests, coalesces identical in-flight GETs, and loads known
inventory pages three at a time. Full refreshes share one job. A mutation
invalidates requests already in flight and forces a new refresh before actions
can use the result.

Unavailable fields retain their last good values for display with a warning;
those values are removed from snapshots returned to automation. Every partial
publication checks the current account. Settings and inventory filters stay
usable while data refreshes, and unrelated section updates do not remount the
visible card/media list.

Run `npm.cmd run test:city` for slow-route, account-switch, coalescing, mutation
race, pagination and panel preservation checks. Live timing reports are under
`mechanic/remanga/city-cards/data-loading/`.
