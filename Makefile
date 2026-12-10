.PHONY: dev test install

install:
	uv sync --project backend
	pnpm --dir frontend install

dev:
	uv run --project backend python scripts/dev.py

test:
	uv run --project backend pytest backend/tests -q
	pnpm --dir frontend run build
