-- 2026-12-13: MidSentence tables and rows nothing reads or writes any more. Only midsentence_* objects; never users,
-- sessions or attempts (they belong to Utility Forge). Run once against utility-forge:
--   npx wrangler d1 execute utility-forge --remote --file migrations/drop_unused_2026-12-13.sql   (from hosted/)

-- The older rented-interview path (PUT /api/runtime, the /ws/interview relay): removed from the Worker; machines rented
-- from the site are in midsentence_rentals.
DROP TABLE IF EXISTS midsentence_runtime;

-- Settings rows only that path wrote or read (a sealed member Vast key among them).
DELETE FROM midsentence_settings WHERE key IN ('rental_key', 'rental_owner', 'rental_pair');

-- Fish Audio's live mode (removed): its daily seconds were counted in midsentence_usage under 'fish:<day>'.
DELETE FROM midsentence_usage WHERE day LIKE 'fish:%';
