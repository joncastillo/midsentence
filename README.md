# MidSentence

Interview practice with a spoken interviewer: an elevator pitch, a bank of behavioural questions and technical questions
written from your resume and job description. You answer aloud, get scores and advice, and try again. There is also a
turn-based mock interview with hints and a review at the end.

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
