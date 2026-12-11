# MidSentence

An interview coach that talks. It asks a question out loud, listens to the answer, scores it and says what to fix, then
asks again until the answer is right. The questions come from the candidate's resume and the job they are applying for.

For the real thing there is a mock interview: a back-and-forth conversation with hints when stuck and a write-up at the
end.

It runs in two ways from one codebase:

- **Hosted site** (`hosted/`): a Cloudflare Worker with a D1 database. Works on a phone.
- **PC app** (`backend/` + `frontend/`): everything on one computer, with local models.

A small **companion** program on the PC can give the hosted site the interviewer's moving face and voice.

## Run it on a PC

Needs `uv`, `pnpm` and, for the local models, an NVIDIA graphics card and Ollama.

    make install
    make dev          # backend http://127.0.0.1:8765, frontend http://localhost:5173
    make companion    # optional: the companion for the hosted site
    make test

Copy `.env.example` to `.env` for keys. Settings are in `config/default.yaml`; local changes go in `config/local.yaml`.

## More

- `CLAUDE.md`: how the project is laid out, the rules it keeps, and what has not been seen working.
- `docs/REFERENCE.md`: protocol notes, measurements and set-up recipes.
- `docs/LICENSES.md`: licences of the models and assets. Personal, non-commercial use.
