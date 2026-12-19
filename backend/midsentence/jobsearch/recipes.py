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


def _when(recipe: dict) -> str:
    """The day a recipe was last worked out; "" for one kept before days were written."""
    return max(str(recipe.get("learned") or ""), str(recipe.get("relearned") or ""))


def align(companies: list[dict]) -> tuple[list[tuple[dict, dict]], int]:
    """Checks the member's companies against the file and brings both to the latest (user, 2026-12-19: "can it check and
    align", "use whatever is latest info"). Returns (what the list should take from the file: (company, fields to set),
    how many recipes the file took from the list). The later day wins; with no day to tell them apart the list's stays,
    since its scans are what last used it."""
    data, to_list, to_file = load(), [], 0
    for c in companies:
        mine = None
        try:
            got = json.loads(c.get("site_how") or "")
            mine = got if isinstance(got, dict) and got.get("jobs_url") and got.get("link_selector") else None
        except ValueError:
            pass
        kept = data.get(str(c.get("slug") or ""))
        kept = kept if isinstance(kept, dict) and kept.get("jobs_url") and kept.get("link_selector") else None
        same = bool(mine and kept) and (mine["jobs_url"], mine["link_selector"]) == (kept["jobs_url"], kept["link_selector"])
        if kept and not same and (mine is None or _when(kept) > _when(mine)):
            if c.get("site_how") and mine is None:
                continue   # notes a person wrote there: left alone
            fields: dict = {"site_how": json.dumps({k: kept[k] for k in ("jobs_url", "link_selector", "note", "learned") if kept.get(k)})}
            if not c.get("careers_url") and not c.get("ats") and kept.get("careers_url"):
                fields["careers_url"] = kept["careers_url"]
            to_list.append((c, fields))
        elif mine and not same:
            remember(c, mine, _when(mine))
            to_file += 1
    return to_list, to_file


def remember(company: dict, recipe: dict, learned: str | None = None) -> None:
    """Writes the recipe under the employer's slug. A failure to write never stops a scan."""
    slug = str(company.get("slug") or "")
    if not slug or not (recipe.get("jobs_url") and recipe.get("link_selector")):
        return
    with _lock:
        data = load()
        data[slug] = {"name": str(company.get("name") or ""), "careers_url": str(company.get("careers_url") or ""),
                      "jobs_url": str(recipe["jobs_url"]), "link_selector": str(recipe["link_selector"]),
                      "note": str(recipe.get("note") or ""), "learned": date.today().isoformat() if learned is None else learned}
        try:
            tmp = FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(dict(sorted(data.items())), indent=1, ensure_ascii=True) + "\n", encoding="utf-8")
            tmp.replace(FILE)
        except OSError:
            pass
