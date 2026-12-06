# Read performance

`read-cache.js` stores display snapshots separately for each verified account.
Snapshots can be shown for up to a day, with their original checked time; views
older than one minute refresh in the background. They are never used to skip
server preflight before merging or spending. Manual refresh remains live.

The inventory API limits a page to 50 groups and omits the total. Bounded
three-page windows load independent pages together and accept results only
through the confirmed final page. Missing required pages, overlap and throttling
cannot become a successful empty or incomplete inventory.

The shared API transport coalesces only simultaneous GETs with the same auth
context and headers. It never reuses completed responses, and mutations split
the read generation. Requests with a caller's cancellation signal stay separate.

Main inventory/customization retain account-scoped snapshots. Packs avoid a new
scan on every navigation; opening/choosing still uses fresh instance checks.
Battlepass retains its current rendered page and pauses hidden task-view polling.
City Cards loads only the fields needed by each view; its large persisted state
is read into an event-synchronized memory record rather than repeatedly decoded
from Chrome storage. Full execution audits still refresh all required data.
