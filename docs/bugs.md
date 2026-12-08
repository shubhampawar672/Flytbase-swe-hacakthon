# Bugs

## double_join
- Level: backend + frontend
- Requirement broken: the same participant session should join an incident only once
- Symptom: submitting the join action twice in quick succession can show the same person listed twice

## stale_as_live
- Level: frontend
- Requirement broken: freshness must reflect when each data item was last updated
- Symptom: when telemetry updates stop for a drone while the connection remains active, position/telemetry/video can continue to appear current
