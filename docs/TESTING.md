# Testing

## Automated

`make test` runs the backend unit tests and the frontend type-check and build.

Covered so far: config validation (limits, enums, unknown keys, override round-trip), secrets never serialising,
schema creation and cascade deletes.

## Manual checklist

### Phase 1 - skeleton
- [ ] `make dev` starts both servers; http://localhost:5173 loads and the header shows "Backend v... | schema 1".
- [ ] Stop the backend only: the header switches to "Backend unreachable" within 5 s.
- [ ] Settings shows every section of `config/default.yaml`.

Audio, video, avatar and rental checks are added here as each phase lands.

### Phase 2 - Vast manager

Automated: every limit excludes an offer, cap boundary, bid caps, blocklist, regions, cost formula, ranking, speed-test verdicts
(warm-up, median, p10, boundary), and dry-run manager flows (confirmation, fail -> blocklist -> next offer, limit gate, budget cap,
idle timeout and keep-alive, orphan label matching).

Dry run (set `vast.dry_run: true` in Settings):
- [ ] Vast screen: chart shows green/grey points, limit lines, hover details; clicking a point selects it in the table.
- [ ] "Show excluded offers and why" lists the limit that excluded each row.
- [ ] Rent: first machine fails the speed test and appears under Blocked machines; second passes; HUD appears and ticks.
- [ ] HUD "Shut down" destroys the instance and the HUD disappears.
- [ ] Set `idle_minutes` to 3: the countdown banner appears for the last 2 minutes; "Keep alive" resets it; letting it expire destroys.

Real rental (costs money; only with the owner's go-ahead):
- [ ] First rental shows the confirmation dialog with the offer and price.
- [ ] Speed test only: instance is destroyed afterwards; Vast console shows no instances; total cost is reported in Rental activity.
- [ ] Watchdog log line says "armed" (CONTAINER_API_KEY present).
- [ ] Kill the backend while an instance is ready: within `heartbeat_timeout_minutes` the instance destroys itself.
- [ ] Restart the app with an instance left running: the "Instances left running" dialog offers to destroy it.
