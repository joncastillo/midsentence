# MidSentence

Interview practice with a lifelike interviewer.

- Generates interview questions from a supplied resume and job description.
- Asks each one out loud, listens to the spoken answer, scores it and gives advice. Retry until it passes.
- Mock interview mode: a full back-and-forth, with hints along the way and a review at the end.
- Interviewer face and voice can run on the PC or on a rented GPU.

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
