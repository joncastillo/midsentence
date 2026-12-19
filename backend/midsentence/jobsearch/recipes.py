"""How each employer's careers site lists its jobs, kept in the repository (user, 2026-12-19: "would that information be
stored in the repo? it should"): config/careers_sites.json, one entry an employer by its slug: the careers page, the jobs
list address and the selector for its job links, as a model worked them out (sites.py). A scan writes a newly learned
recipe there, and a company that has none of its own starts from the file's, so nothing is learned twice. Facts about
public careers sites only: nothing of a member's."""
from __future__ import annotations

import json
import threading
from datetime import date
from pathlib import Path

FILE = Path(__file__).resolve().parents[3] / "config" / "careers_sites.json"
_lock = threading.Lock()


def load() -> dict[str, dict]:
    try:
        data = json.loads(FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def known(company: dict) -> dict | None:
    """The recipe the file has for this employer, or None."""
    r = load().get(str(company.get("slug") or ""))
    if not isinstance(r, dict) or not (r.get("jobs_url") and r.get("link_selector")):
        return None
    return {"jobs_url": str(r["jobs_url"]), "link_selector": str(r["link_selector"]), "note": str(r.get("note") or "")}


def remember(company: dict, recipe: dict) -> None:
    """Writes the recipe under the employer's slug. A failure to write never stops a scan."""
    slug = str(company.get("slug") or "")
    if not slug or not (recipe.get("jobs_url") and recipe.get("link_selector")):
        return
    with _lock:
        data = load()
        data[slug] = {"name": str(company.get("name") or ""), "careers_url": str(company.get("careers_url") or ""),
                      "jobs_url": str(recipe["jobs_url"]), "link_selector": str(recipe["link_selector"]),
                      "note": str(recipe.get("note") or ""), "learned": date.today().isoformat()}
        try:
            tmp = FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(dict(sorted(data.items())), indent=1, ensure_ascii=True) + "\n", encoding="utf-8")
            tmp.replace(FILE)
        except OSError:
            pass
