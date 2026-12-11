# MidSentence

An interview coach you talk to. It asks you a question out loud, listens to your answer, scores it and tells you what to
fix, and you go again until you get it right. The questions come from your resume and the job you're applying for.

When you're ready for the real thing, run a mock interview: a back-and-forth conversation with hints if you get stuck
and a write-up at the end.

It runs in two ways from one codebase:

- **Hosted site** (`hosted/`): a Cloudflare Worker with a D1 database. Works on a phone.
- **PC app** (`backend/` + `frontend/`): everything on your own computer, with local models.

A small **companion** program on the PC can give the hosted site the interviewer's moving face and voice.

## Run it on a PC

Needs `uv`, `pnpm` and, for the local models, an NVIDIA graphics card and Ollama.

    make install
    make dev          # backend http://127.0.0.1:8765, frontend http://localhost:5173
    make companion    # optional: the companion for the hosted site
    make test

Copy `.env.example` to `.env` for keys. Settings are in `config/default.yaml`; your own changes go in `config/local.yaml`.

## More

- `CLAUDE.md`: how the project is laid out, the rules it keeps, and what has not been seen working.
- `docs/REFERENCE.md`: protocol notes, measurements and set-up recipes.
- `docs/LICENSES.md`: licences of the models and assets. Personal, non-commercial use.
