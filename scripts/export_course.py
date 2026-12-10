"""Writes the course as JSON for the hosted Worker (it cannot read YAML or run the Python validators)."""
import json
import sys

from midsentence.practice.curriculum import curriculum

with open(sys.argv[1], "w", encoding="utf-8") as f:
    json.dump(curriculum().model_dump(), f, ensure_ascii=False)
