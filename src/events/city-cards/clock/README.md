# City event clock

The native City Cards client appends `+03:00` to a timestamp that has no zone
(native module 55467). Live verification against the HTTP Date and actual
energy regeneration confirmed this on 2026-10-28. Explicit timezone offsets
remain unchanged. This applies to City Cards only, not the billing ledger.
