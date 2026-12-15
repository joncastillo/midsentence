"""Turns the Job Hunt page's company export (a CSV) into MidSentence's starter list and, for one account, a SQL import.

    python scripts/import_companies.py "C:/Users/<you>/Downloads/Job Hunt Companies.csv" [--sql USER_ID]

Writes frontend/public/companies_seed.json (what the Companies tab's "Add the starter list" reads: public, so no notes, no
visa remarks, nothing personal) and, with --sql, data/companies_import.sql: the same rows WITH their notes for that member's own
midsentence_companies (git-ignored; run it with wrangler d1 execute). The slug rule is slugOf in hosted/src/jobs.ts.
"""
import argparse
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ATS = {"greenhouse", "lever", "ashby", "smartrecruiters", "workable", "workday"}
SIZES = {"Startup", "Scale-up", "Enterprise"}


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:80]


def yes(v: str) -> int:
    return 1 if str(v).strip().lower() in ("true", "1", "yes") else 0


def url(v: str) -> str:
    v = (v or "").strip()
    return v if re.match(r"^https?://", v) else ""


def rows(path: Path) -> list[dict]:
    seen: dict[str, dict] = {}
    for r in csv.DictReader(path.open(encoding="utf-8-sig", newline="")):
        name = (r.get("name") or "").strip()[:200]
        if not name:
            continue
        ats = (r.get("ats") or "").strip().lower()
        c = dict(slug=slug(r.get("slug") or name) or slug(name), name=name, sector=(r.get("sector") or "").strip()[:80],
                 size=r.get("size") if r.get("size") in SIZES else "", sydney=yes(r.get("sydney")), remote=yes(r.get("remote")),
                 careers_url=url(r.get("careersUrl")), ats=ats if ats in ATS else "", ats_slug=(r.get("atsSlug") or "").strip()[:200],
                 last_checked=(r.get("lastChecked") or "").strip()[:10], site_checked=(r.get("siteChecked") or "").strip()[:10],
                 added_on=(r.get("addedOn") or "").strip()[:10], notes=(r.get("notes") or "").strip()[:1000])
        if not c["ats"]:
            c["ats_slug"] = ""
        old = seen.get(c["slug"])
        if old is None or (c["ats"] and not old["ats"]):   # the same employer twice: the one with a job feed wins
            seen[c["slug"]] = c
    return sorted(seen.values(), key=lambda c: c["name"].lower())


def q(v) -> str:
    return "'" + str(v).replace("'", "''") + "'"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("--sql", type=int, default=0, help="member's user id: also write data/companies_import.sql with their notes")
    a = ap.parse_args()
    cs = rows(Path(a.csv))
    public = [{k: c[k] for k in ("name", "sector", "size", "sydney", "remote", "careers_url", "ats", "ats_slug", "added_on", "last_checked")} for c in cs]
    out = ROOT / "frontend" / "public" / "companies_seed.json"
    out.write_text(json.dumps(public, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(cs)} companies, {sum(1 for c in cs if c['ats'])} with a job feed, {sum(1 for c in cs if c['careers_url'])} with a careers page -> {out}")
    if a.sql:
        lines = []
        for c in cs:
            vals = (a.sql, c["slug"], c["name"], c["sector"], c["size"], c["sydney"], c["remote"], c["careers_url"], c["ats"], c["ats_slug"], "",
                    c["last_checked"], c["site_checked"], c["added_on"] or "2026-12-16", c["notes"])
            lines.append("INSERT INTO midsentence_companies (user_id, slug, name, sector, size, sydney, remote, careers_url, ats, ats_slug, site_how, last_checked, site_checked, added_on, notes) VALUES ("
                         + ",".join(str(v) if isinstance(v, int) else q(v) for v in vals)
                         + ") ON CONFLICT (user_id, slug) DO UPDATE SET name = excluded.name, sector = excluded.sector, size = excluded.size, sydney = excluded.sydney, remote = excluded.remote, "
                         "careers_url = excluded.careers_url, ats = excluded.ats, ats_slug = excluded.ats_slug, last_checked = excluded.last_checked, site_checked = excluded.site_checked, notes = excluded.notes;")
        sql = ROOT / "data" / "companies_import.sql"
        sql.parent.mkdir(exist_ok=True)
        sql.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"SQL for user {a.sql} -> {sql}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
