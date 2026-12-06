# Compact event layout

Five main groups replace the twelve-item flat navigation: overview, city,
battles, collection and management. Only the current group's child tabs are
shown. Returning to a group restores its last child tab in this panel session.

Buildings use a compact responsive grid. Parameters, inventory filters,
individual card actions, equipment forms and automation categories use native
disclosures; expanded state survives data updates and section switches. It is
cleared on an account switch. All existing commands and limits remain wired to
the worker, and no additional polling is introduced.

`layout.js` supplies navigation, inline SVG icons and styles. `panel.js` owns
the session's UI state. Live read-only verification covers all twelve sections,
disclosure persistence, filter selection, light/dark themes and narrow widths.
