---
bump: patch
---

- **Reactivating an equipment make works (closes #671).** The admin "Reactivate" action was rejected by the server because `updateEquipmentMake` did not accept `isActive`. It now takes an optional `isActive`; reactivating is refused if an active make with the same name and category exists. Calls that omit it behave as before.
