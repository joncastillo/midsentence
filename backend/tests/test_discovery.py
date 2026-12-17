import json
from datetime import datetime, timedelta, timezone

from midsentence.jobsearch import discovery, finder, runner


def test_discovery_filters_and_deduplicates(monkeypatch):
    release = dict(parties=[dict(id="1", name="Robot Systems Pty Ltd", roles=["supplier"],
                   address=dict(countryName="Australia", region="NSW"), additionalIdentifiers=[dict(scheme="AU-ABN", id="12345678901")])],
                   awards=[dict(id="a", suppliers=[dict(id="1")])],
                   contracts=[dict(id="CN123", awardID="a", description="Embedded systems software development")])
    class Response:
        def raise_for_status(self):
            return self

        def json(self):
            return dict(releases=[release], links=dict(next="https://invalid.example/"))

    monkeypatch.setattr(discovery, "PROFILES", {"Existing Pty Ltd": 1})
    lookups = []
    candidates = discovery.shortlist([dict(name="Existing")], lambda *_: [dict(name="Other", profile="https://invalid.example")],
                                    print, print, get=lambda url, **kw: lookups.append(url) or Response())
    assert len(lookups) == 1
    assert [c["name"] for c in candidates] == ["Robot Systems Pty Ltd"]
    monkeypatch.setattr(discovery, "shortlist", lambda *_: candidates)
    payload = dict(discover=True, model="codex", companies=[])
    row = dict(name=candidates[0]["name"], software=True, nsw=True, evidence_url="https://robot.example/about",
               careers_url="https://robot.example/careers")
    answer = lambda *_: json.dumps(dict(companies=[row]))
    assert runner.company_slug(row["name"]) == finder.run(payload, answer, print, print)["companies"][0]["slug"]
    row["nsw"] = False
    assert not finder.run(payload, answer, print, print)["companies"]
    row.update(remote=True, careers_url="https://www.seek.com.au/job/123")
    assert not finder.run(payload, answer, print, print)["companies"]


def test_queue_waits_one_day_and_stamps_in_completion_order(monkeypatch):
    now = datetime.now(timezone.utc)
    cos = [dict(name=k, slug=k, ats="lever", ats_slug=k, last_checked=(now - timedelta(hours=h)).isoformat())
           for k, h in (("a", 25), ("b", 23), ("c", 26), ("d", 27))]
    def fake(self, companies, *args):
        assert [c["slug"] for c in companies] == ["c", "a"]
        return [], [dict(slug="a", ok=True), dict(slug="c", ok=True)]
    monkeypatch.setattr(runner.Feeds, "scan", fake)
    payload = dict(companies=cos, pending_employers=["a", "b", "c"], employer_days=1,
                   sources=dict(seek=False, linkedin=False, apsjobs=False, iworkfornsw=False))
    result = runner.run(payload, None, print, print)
    a, c = result["companies"]
    assert a["slug"] == "a" and c["slug"] == "c"
    assert a["last_checked"] < c["last_checked"]
