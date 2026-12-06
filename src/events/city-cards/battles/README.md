# Battles

The City Cards adapter reuses the shared battle engine with account-scoped
storage. It reads per-star catacomb costs, active attempt IDs, and sends the
native `outcome: "won"` mini-game resolution when skip is enabled. Expensive
unconfirmed actions never expire into permission to repeat.
