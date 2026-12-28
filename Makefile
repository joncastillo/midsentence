.PHONY: dev test install companion pair text passthrough standby

install:
	uv sync --project backend
	pnpm --dir frontend install

dev:
	uv run --project backend python scripts/dev.py

test:
	uv run --project backend pytest backend/tests -q
	pnpm --dir frontend run build

# Connect with a key generated under Add a companion on the hosted site.
companion:
	python frontend/public/midsentence-helper.py $(ARGS)

# Claude Code only, for written answers: no face, no voice, the graphics card is not used.
text:
	uv run --project backend python -m midsentence.companion --text $(ARGS)

# Claude Code and Codex only, handed straight through: no model runs here at all, not on the processor either.
passthrough:
	python frontend/public/midsentence-helper.py --mode passthrough $(ARGS)

# The companion with a pairing code and a throwaway tunnel, for use from another device without the administrator's sign-in.
pair:
	uv run --project backend python -m midsentence.companion --pair $(ARGS)

# A fresh copy of the site's D1 databases for the standby on the TX2 (failover/).
standby:
	python failover/copy_from_d1.py
