"""Merge duplicate companies and roles for one member (user, 2026-12-16), from dumps of their midsentence_companies and midsentence_jobs.

    wrangler d1 execute utility-forge --remote --json --command "SELECT * FROM midsentence_companies WHERE user_id = 2" > data/dup_companies.json
    wrangler d1 execute utility-forge --remote --json --command "SELECT * FROM midsentence_jobs WHERE user_id = 2" > data/dup_jobs.json
    python scripts/merge_duplicates.py 2 data/dup_companies.json data/dup_jobs.json     # prints the plan, writes data/merge_duplicates.sql

Same rules as the scan and the Worker: an employer is one by company_key (legal and country words at the end dropped), a role is one by
employer, title and place. The keeper is the copy with the most advanced status (applied, interested, dismissed, new), then a real
posting link, then the better score; it takes what the others knew. Only that member's own midsentence rows are touched."""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from midsentence.jobsearch.rules import company_key, is_search_link  # noqa: E402

STATUS = {"applied": 4, "interested": 3, "not_interested": 2, "new": 1}


def q(v) -> str:
    if v is None:
        return "NULL"
    return str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'"


def load(p: str) -> list[dict]:
    return json.loads(Path(p).read_text(encoding="utf-8"))[0]["results"]


def main() -> int:
    uid, cpath, jpath = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    cos, jobs = load(cpath), load(jpath)
    sql: list[str] = []
    plan: list[str] = []

    # companies
    groups: dict[str, list[dict]] = {}
    for c in cos:
        groups.setdefault(company_key(c["name"]), []).append(c)
    for k, g in groups.items():
        if len(g) < 2 or not k:
            continue
        g.sort(key=lambda c: (not (c["ats"] and c["ats_slug"]), not c["careers_url"], c["notes"].startswith("Found in a scan"), len(c["name"])))
        keep, rest = g[0], g[1:]
        ats, ats_slug, url = keep["ats"], keep["ats_slug"], keep["careers_url"]
        notes = [keep["notes"]] if keep["notes"] else []
        for o in rest:
            if not ats and o["ats"] and o["ats_slug"]:
                ats, ats_slug = o["ats"], o["ats_slug"]
            url = url or o["careers_url"]
            if o["notes"] and not o["notes"].startswith("Found in a scan") and o["notes"] not in notes:
                notes.append(o["notes"])
        sql.append(f"UPDATE midsentence_companies SET ats = {q(ats)}, ats_slug = {q(ats_slug)}, careers_url = {q(url)}, sydney = {max(c['sydney'] for c in g)}, notes = {q(chr(10).join(notes)[:1000])} WHERE user_id = {uid} AND id = {keep['id']};")
        for o in rest:
            sql.append(f"UPDATE midsentence_jobs SET company_slug = {q(keep['slug'])} WHERE user_id = {uid} AND company_slug = {q(o['slug'])};")
            sql.append(f"DELETE FROM midsentence_companies WHERE user_id = {uid} AND id = {o['id']};")
        plan.append(f"company: keep {keep['name']!r} ({'feed' if ats else 'page' if url else 'bare'}), drop {[o['name'] for o in rest]}")

    # a feed that belongs to another employer (ashby "applied" is Applied Intuition, not Applied Materials)
    for c in cos:
        if c["name"] == "Applied Materials" and c["ats"] == "ashby" and c["ats_slug"] == "applied":
            sql.append(f"UPDATE midsentence_companies SET ats = '', ats_slug = '', notes = 'Ashby board applied is Applied Intuition, not this company (cleared 2026-12-16).' WHERE user_id = {uid} AND id = {c['id']};")
            plan.append("company: Applied Materials loses the Ashby 'applied' feed (it is Applied Intuition's)")

    # roles
    jg: dict[tuple[str, str, str], list[dict]] = {}
    for j in jobs:
        jg.setdefault((company_key(j["company"]), j["title"].lower().strip(), (j["location"] or "").lower().strip()), []).append(j)
    for g in jg.values():
        if len(g) < 2:
            continue
        real = lambda j: bool(j["url"]) and not is_search_link(j["url"])  # noqa: E731
        g.sort(key=lambda j: (-STATUS.get(j["status"], 1), not real(j), -(j["fit"] or -1), -len(j["description"] or "")))
        keep, rest = g[0], g[1:]
        status = max((j["status"] for j in g), key=lambda s: STATUS.get(s, 1))
        url = keep["url"] if real(keep) else next((j["url"] for j in g if real(j)), "")
        pick = lambda f: next((j[f] for j in g if j[f]), "" if f != "fit" else None)  # noqa: E731
        fit = max((j["fit"] for j in g if j["fit"] is not None), default=None)
        notes = "\n".join(dict.fromkeys(j["notes"] for j in g if j["notes"]))[:8000]
        sql.append("UPDATE midsentence_jobs SET " + ", ".join([
            f"status = {q(status)}", f"url = {q(url)}", f"fit = {q(fit)}", f"fit_reason = {q(keep['fit_reason'] or pick('fit_reason'))}",
            f"salary = {q(pick('salary'))}", f"work_mode = {q(pick('work_mode'))}", f"description = {q(keep['description'] or pick('description'))}",
            f"notes = {q(notes)}", f"cover_letter = {q(keep['cover_letter'] or pick('cover_letter'))}", f"direct = {max(j['direct'] for j in g)}"]) +
            f" WHERE user_id = {uid} AND id = {keep['id']};")
        for o in rest:
            sql.append(f"UPDATE midsentence_applications SET job_id = {keep['id']} WHERE user_id = {uid} AND job_id = {o['id']};")
            sql.append(f"DELETE FROM midsentence_jobs WHERE user_id = {uid} AND id = {o['id']};")
        plan.append(f"role: keep {keep['title']!r} at {keep['company']!r} ({status}, fit {fit}), drop {len(rest)} copies")

    for p in plan:
        print(p)
    Path("data/merge_duplicates.sql").write_text("\n".join(sql) + "\n", encoding="utf-8")
    print(f"{len(plan)} changes, {len(sql)} statements -> data/merge_duplicates.sql")
    return 0


if __name__ == "__main__":
    sys.exit(main())
