"""Writes cases for hosted/test/delivery.test.mjs: inputs and what the Python delivery code returns for them.

The hosted Worker has its own copy of the delivery scoring (hosted/src/delivery.ts); the test there replays these cases.
Run after changing backend/midsentence/practice/delivery.py:  uv run --project backend python scripts/export_delivery_cases.py
"""
import json
import random
import sys
from pathlib import Path

from midsentence.practice.delivery import Word, analyse, presence_score

VOCAB = ["I", "led", "the", "team", "um", "uh", "like", "like,", "you", "know", "basically", "we", "shipped", "it,", "so", "yeah",
         "hmm", "er", "kind", "of", "results", "improved", "by", "forty", "percent.", "looks", "would", "actually", "ah", "mean",
         "sort", "or", "something", "the", "project", "was", "late", "and", "then", "customers", "42", "--"]


def main() -> None:
    rng = random.Random(7)
    cases = []
    for n in range(300):
        count = rng.choice([0, 3, 7, 8, 20, 60, 150, 300])
        t = rng.choice([0.0, 0.4, 2.3])
        words = []
        for _ in range(count):
            dur = rng.choice([0.12, 0.2, 0.31, 0.45])
            words.append({"text": (" " if rng.random() < 0.7 else "") + rng.choice(VOCAB), "start": round(t, 2), "end": round(t + dur, 2)})
            t += dur + rng.choice([0.0, 0.05, 0.1, 0.3, 0.3, 0.6, 2.0, 2.5, 5.2] if rng.random() < 0.15 else [0.0, 0.05, 0.1])
        target = rng.choice([None, [30, 60], [60, 120], [60, 180]])
        got = analyse([Word(**w) for w in words], tuple(target) if target else None)
        cases.append({"words": words, "target": target, "expect": got})
    faces = []
    for _ in range(60):
        face = rng.choice([None, {}, {"framesAnalysed": rng.choice([0, 200]), "eyeContactPct": rng.choice([10, 35, 49.5, 50, 64.5, 65, 80, 93.5]),
                                       "longestGazeAwaySeconds": rng.choice([0, 4.9, 5, 9]), "expressiveness": rng.choice([0.05, 0.12, 0.4]),
                                       "notes": rng.choice([[], ["Good eye contact."], ["a", "b", "c", "d"]])}])
        got = presence_score(face)
        faces.append({"face": face, "expect": list(got) if got else None})
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "hosted/test/delivery_cases.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"delivery": cases, "presence": faces}), encoding="utf-8")
    print(len(cases), "delivery cases,", len(faces), "presence cases ->", out)


if __name__ == "__main__":
    main()
