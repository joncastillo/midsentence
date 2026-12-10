# Testing

## Automated

`make test` runs the backend unit tests and the frontend type-check and build.

Covered so far: config validation (limits, enums, unknown keys, override round-trip), secrets never serialising,
schema creation and cascade deletes.

## Manual checklist

### Phase 1 — skeleton
- [ ] `make dev` starts both servers; http://localhost:5173 loads and the header shows "Backend v… · schema 1".
- [ ] Stop the backend only: the header switches to "Backend unreachable" within 5 s.
- [ ] Settings shows every section of `config/default.yaml`.

Audio, video, avatar and rental checks are added here as each phase lands.
