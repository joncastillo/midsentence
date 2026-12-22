"""Job search on the companion: the rules, the key, the pre-score, the feed detection and the model's replies. No network."""
from __future__ import annotations

from datetime import date

from midsentence.jobsearch import boards, rules, scoring, sites

S = rules.Search.of({"places": ["sydney", "nsw"], "country": ["australia", "apac"], "days": 7})


def test_title_rules_keep_engineers_and_drop_leads_and_juniors():
    assert rules.title_ok("Senior C++ Engineer - Trading", S)
    assert rules.title_ok("Core Java Developer", S)
    assert rules.title_ok("Engineering Manager, Data", S)
    assert rules.title_ok("Junior Software Engineer", S)
    assert rules.title_ok("Staff AI Engineer (Product)", S)
    assert not rules.title_ok("Staff AI Engineer (Product)", rules.Search.of({"exclude": ["staff"]}))
    assert not rules.title_ok("Account Executive", S)
    assert rules.title_ok("Quant Researcher", rules.Search.of({"include": ["quant researcher"]}))
    assert not rules.title_ok("Senior DevOps Engineer", rules.Search.of({"exclude": ["devops"]}))


def test_places_take_sydney_and_remote_open_to_australia_only():
    assert rules.place_ok("Sydney, NSW (Hybrid)", S)
    assert rules.place_ok("Remote", S)
    assert rules.place_ok("Australia (Remote) / Singapore", S)
    assert rules.place_ok("", S)
    assert not rules.place_ok("Remote - US", S)
    assert not rules.place_ok("Melbourne, Victoria", S)
    assert not rules.place_ok("Remote", rules.Search.of({"remote_ok": False}))


def test_agencies_and_talent_platforms_are_dropped():
    assert not rules.employer_ok("Hays", S)
    assert not rules.employer_ok("Westbury Partners", S)
    assert not rules.employer_ok("Kake", S)
    assert rules.employer_ok("Macquarie Group", S)
    assert not rules.employer_ok("Acme", rules.Search.of({"exclude_employers": ["acme"]}))


def test_ignored_employers_are_matched_by_their_whole_name():
    s = rules.Search.of({"ignored": ["Arm Ltd"]})
    assert not rules.employer_ok("ARM", s) and not rules.employer_ok("Arm Australia", s)
    assert rules.employer_ok("Charm", s) and rules.employer_ok("Pharma Co", s) and rules.employer_ok("", s)


def test_key_matches_the_site_rule():
    assert rules.job_key("https://www.Example.com/jobs/123/?utm_source=x&gh_src=y", "A", "B") == "example.com/jobs/123"
    assert rules.job_key("https://au.seek.com/job/456", "A", "B") == rules.job_key("https://www.seek.com.au/job/456", "A", "B") == "seek.com.au/job/456"
    assert rules.job_key("", "Acme ", " C++  Engineer") == "acme|c++ engineer"


def test_dates():
    assert rules.fresh("", date(2026, 12, 15), 7)
    assert rules.fresh("2026-12-10", date(2026, 12, 15), 7)
    assert not rules.fresh("2026-12-01", date(2026, 12, 15), 7)
    assert boards.listed_to_date("2d ago", date(2026, 12, 15)) == "2026-12-13"
    assert boards.listed_to_date("3h ago", date(2026, 12, 15)) == "2026-12-15"


def test_pre_score_favours_roles_that_share_the_resume_languages():
    resume = rules.terms_in("C++, Java (Spring, low latency), Python. Embedded Linux, payments, FX trading, LLM evaluation, Docker")
    cpp = rules.pre_score(resume, "Senior C++ Engineer", "Modern C++ on Linux for low latency trading systems, Python tooling.")
    web = rules.pre_score(resume, "Frontend Engineer", "React and TypeScript web apps, CSS, Figma.")
    assert cpp > 60 > web, (cpp, web)


def test_feeds_found_behind_careers_pages():
    page = '<script src="https://boards.greenhouse.io/embed/job_board/js?for=acmeco"></script> <a href="https://jobs.lever.co/widgets">x</a>'
    assert ("greenhouse", "acmeco") in sites.detect(page)
    assert ("lever", "widgets") in sites.detect(page)
    wd = sites.detect("https://cba.wd3.myworkdayjobs.com/en-US/CommBank_Careers/job/Sydney/x_REQ1")
    assert wd[0] == ("workday", "cba.wd3.myworkdayjobs.com|cba|CommBank_Careers")
    assert sites.detect("https://jobs.ashbyhq.com/xero/7954") == [("ashby", "xero")]
    assert sites.detect("nothing here") == []


def test_recipes_and_batches():
    assert sites.recipe_of('{"jobs_url": "https://x.com/jobs", "link_selector": "a[href*=\\"/job/\\"]"}')["jobs_url"] == "https://x.com/jobs"
    assert sites.recipe_of("SuccessFactors site: /search/?q=") is None
    cos = [dict(slug="a", careers_url="https://a", site_checked="2026-12-01", sydney=True), dict(slug="b", careers_url="https://b", site_checked=""),
           dict(slug="c", careers_url="https://c", ats="lever"), dict(slug="d", careers_url="https://d", site_checked="2026-12-10", sydney=True)]
    assert [c["slug"] for c in sites.pick_batch(cos, 3, ["d"])] == ["d", "b", "a"]


def test_model_replies_are_read_leniently():
    got = scoring.parse('Here: {"results": [{"n": 1, "fit": 82.4, "reason": "C++ fits \\u2014 good"}, {"n": 2, "fit": "x"}]}')
    assert got == {1: (82, "C++ fits , good")}
    assert scoring.parse("no json") == {}
    roles = [dict(title="C++ Engineer", company="A", description="C++"), dict(title="Java Dev", company="B")]
    calls = scoring.score(roles, "resume", "", lambda _i, _p: '{"results": [{"n": 1, "fit": 90, "reason": "r"}, {"n": 2, "fit": 40, "reason": "s"}]}')
    # several requests at once score every batch, each role once
    many = [dict(title=f"Role {i}", company="Acme") for i in range(7)]
    assert scoring.score(many, "resume", "", lambda _i, _p: '{"results": [{"n": 1, "fit": 70, "reason": "r"}, {"n": 2, "fit": 50, "reason": "s"}]}', batch=2, workers=3) == 4
    assert [r.get("fit") for r in many] == [70, 50, 70, 50, 70, 50, 70]
    assert calls == 1 and roles[0]["fit"] == 90 and roles[1]["fit"] == 40


def test_linkedin_cards_are_read_from_the_public_list():
    html = ('<li><div data-entity-urn="urn:li:jobPosting:4500366911"><h3 class="base-search-card__title">C++ Engineer</h3>'
            '<h4 class="base-search-card__subtitle"><a>Macquarie Group</a></h4><span class="job-search-card__location">Sydney, NSW</span>'
            '<time datetime="2026-12-15">today</time></div></li>')
    assert boards.linkedin_cards(html) == [dict(id="4500366911", title="C++ Engineer", company="Macquarie Group", location="Sydney, NSW", posted="2026-12-15")]


def test_postings_outside_the_search_area_are_remembered_for_that_area_only():
    from midsentence.jobsearch import elsewhere
    seen = elsewhere.Seen(["sydney"], ["australia"], True)
    assert "arm.com/job/1" not in seen
    seen.add("arm.com/job/1")
    seen.save()
    assert "arm.com/job/1" in elsewhere.Seen(["sydney"], ["australia"], True)
    assert "arm.com/job/1" not in elsewhere.Seen(["sydney", "lund"], ["australia"], True), "a changed area forgets them"


def test_a_careers_site_posting_is_kept_only_in_the_search_area():
    from midsentence.jobsearch import rules
    s = rules.Search.of({"places": ["sydney", "nsw"], "country": ["australia", "apac", "anz"], "remote_ok": True})
    place = lambda text: rules.posting_place_ok("", text, s)  # noqa: E731
    assert place("AI Engineer\nJob ID\n1\nLocation\nShanghai, China\nCategory\nremote friendly") == (False, "Shanghai, China")
    assert place("Compiler Engineer\nLocation Lund, Sweden; Cambridge, United Kingdom\n") == (False, "Lund, Sweden; Cambridge, United Kingdom")
    assert place("Engineer\nLocation: Sydney, NSW, Australia\nAbout") == (True, "Sydney, NSW, Australia")
    assert place("Engineer\nLocation: Remote - Australia\n")[0] and not place("Engineer\nLocation: Remote, United States\n")[0]
    # none stated: the member's place or country must be named near the top; a bare "remote" is not enough
    assert place("Engineer\nJoin our Sydney office") == (True, "") and place("Engineer\nA remote first company in Berlin") == (False, "")


def test_a_feeds_only_scan_scores_only_the_shortlist(monkeypatch):
    from midsentence.jobsearch import runner
    from midsentence.jobsearch.feeds import Feeds

    roles = [dict(company="Acme", company_slug="acme", title="Senior C++ Engineer", location="Sydney", url="https://acme.com/j/1", posted=date.today().isoformat(),
                  description="Modern C++ and Python on Linux for trading", source="Acme careers feed", direct=True, commitment="Contract"),
             dict(company="Acme", company_slug="acme", title="Frontend Engineer", location="Sydney", url="https://acme.com/j/2", posted=date.today().isoformat(),
                  description="React, CSS", source="Acme careers feed", direct=True),
             dict(company="Acme", company_slug="acme", title="Senior Java Developer", location="Sydney", url="https://acme.com/j/3", posted=date.today().isoformat(),
                  description="Java Spring payments", source="Acme careers feed", direct=True)]
    monkeypatch.setattr(Feeds, "scan", lambda self, cos, keep, days, progress=None, limit=0: (roles, [dict(slug="acme", ok=True)]))
    asked: list[str] = []

    def ask(_ins: str, prompt: str) -> str:
        asked.append(prompt)
        return '{"results": [{"n": 1, "fit": 88, "reason": "C++ and trading"}, {"n": 2, "fit": 55, "reason": "Java fits, seniority unclear"}]}'

    out = runner.run(dict(sources={"seek": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False, "sites": False},
                          companies=[dict(slug="acme", name="Acme", ats="lever", ats_slug="acme")], resume="C++ Java Spring Python trading payments Linux",
                          known=["acme.com/j/3"], min_pre=35), ask, lambda _m: None, lambda _m: None)
    assert len(asked) == 1 and "Frontend" not in asked[0], "the frontend role is below the pre-score and never reaches the model"
    assert [j["title"] for j in out["jobs"]] == ["Senior C++ Engineer"]  # the Java one is already known, the others below 60
    assert out["jobs"][0]["employment_type"] == "contract" and out["jobs"][0]["direct"] is True
    from datetime import datetime, timezone
    stamp = datetime.fromisoformat(out["companies"][0]["last_checked"])
    assert abs((datetime.now(timezone.utc) - stamp).total_seconds()) < 60


def test_scan_stop_and_latest(monkeypatch, tmp_path):
    """Stop scanning ends a running scan at its next step, and the latest scan stays for a page to collect."""
    import time

    from midsentence.jobsearch import runner

    monkeypatch.setattr(runner, "LAST", tmp_path / "last.json")

    def slow(payload, ask, progress, log):
        for i in range(200):
            progress(f"step {i}")
            time.sleep(0.02)
        return {"jobs": [], "companies": [], "stats": {}}

    monkeypatch.setattr(runner, "run", slow)
    scans = runner.Scans()
    jid = scans.start({}, None)["id"]
    time.sleep(0.1)
    assert scans.latest()["status"] == "running"
    scans.stop(jid)
    for _ in range(50):
        if scans.state(jid)["status"] != "running":
            break
        time.sleep(0.05)
    assert scans.state(jid)["status"] == "stopped"
    assert runner.Scans().latest()["status"] == "stopped"  # a restarted companion still has it


def test_pause_units_and_resume(monkeypatch):
    """A scan does at most pause_items units; the next one carries on with the rest, and a finished round starts over."""
    from midsentence.jobsearch import profile_scan, runner
    monkeypatch.setattr(runner.browser, "chrome_profiles", lambda: [{"dir": "Default"}])

    units = [("seek", "a"), ("seek", "b"), ("seek", "c"), ("apsjobs", "")]
    todo, done = runner.next_units(units, set(), 3)
    assert todo == units[:3] and done == set()
    todo, done = runner.next_units(units, {"seek:a", "seek:b", "seek:c"}, 3)
    assert todo == [("apsjobs", "")]
    todo, done = runner.next_units(units, {runner.unit_key(u) for u in units}, 3)
    assert todo == units[:3] and done == set(), "everything done: a new round"

    seen: list[str] = []

    def fake(self, kind, keyword, *args):
        seen.append(keyword)
        return []

    monkeypatch.setattr(profile_scan.Session, "search", fake)
    base = {"my_chrome": True, "my_chrome_profile": "Default", "keywords": ["a", "b", "c", "d"], "sources": {"feeds": False, "glassdoor": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False, "sites": False}, "pause_items": 3}
    first = runner.run(dict(base), None, lambda m: None, lambda m: None)
    assert first["progress"]["ran"] == 3 and first["progress"]["remaining"] == 1 and len(first["progress"]["done"]) == 3
    assert seen == ["a", "b", "c"]
    second = runner.run(dict(base, done=first["progress"]["done"]), None, lambda m: None, lambda m: None)
    assert second["progress"]["ran"] == 1 and second["progress"]["remaining"] == 0 and second["progress"]["done"] == []
    assert seen == ["a", "b", "c", "d"]


def test_scan_adds_employers_it_sees_and_keeps_salary(monkeypatch):
    """Employers seen in a scan join the list (not the ones already there), and a salary range goes through."""
    from midsentence.jobsearch import profile_scan, runner
    monkeypatch.setattr(runner.browser, "chrome_profiles", lambda: [{"dir": "Default"}])

    def fake(self, kind, keyword, *args):
        return [dict(company="Nasdaq", company_slug="", title="Senior Java Developer", location="Sydney, NSW", url="https://x.test/1", posted="", salary="$180k - $200k", source="Your Chrome"),
                dict(company="Cisco Systems Australia", company_slug="", title="Software Engineer", location="North Sydney NSW (Remote)", url="https://x.test/2", posted="", salary="", source="Your Chrome")]

    monkeypatch.setattr(profile_scan.Session, "search", fake)
    payload = {"my_chrome": True, "my_chrome_profile": "Default", "keywords": ["java"], "sources": {"feeds": False, "glassdoor": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False, "sites": False},
               "companies": [{"name": "Cisco Systems Australia", "slug": "cisco-systems-australia"}], "search": {"places": ["sydney", "nsw"]}, "resume": "senior java developer, software engineer, nasdaq trading systems", "min_pre": 0}
    out = runner.run(payload, None, lambda m: None, lambda m: None)
    slugs = {c["slug"]: c for c in out["companies"]}
    assert "nasdaq" in slugs and slugs["nasdaq"]["sydney"] == 1 and slugs["nasdaq"]["notes"].startswith("Found in a scan")
    assert "cisco-systems-australia" not in slugs, "an employer already listed is left as it is"
    assert any(j.get("salary") == "$180k - $200k" for j in out["jobs"])


def test_salary_ranges_are_read_as_written_and_nothing_is_guessed():
    from midsentence.jobsearch import rules

    f = rules.salary_in_text
    assert f("Base salary $150,000 - $180,000 plus super.") == "$150,000 - $180,000 plus super"
    assert f("Package of $150k to $180k + super") == "$150k to $180k + super"
    assert f("AUD 140,000 – 170,000 per annum") == "AUD 140,000 – 170,000 per annum"
    assert f("$90 - $110 per hour contract") == "$90 - $110 per hour"
    assert f("We raised $50 - 60 million and have 120-150 staff") == ""
    assert f("Competitive salary, great culture") == ""
    assert rules.pay_text(150000, 180000, "AUD") == "A$150,000 - A$180,000"
    assert rules.pay_text(None, None) == ""


def test_searches_read_lately_are_left_alone(monkeypatch):
    """A search read within reread_days is skipped; the others run, and what ran is stamped for the site to keep."""
    from datetime import datetime, timedelta, timezone

    from midsentence.jobsearch import profile_scan, runner
    monkeypatch.setattr(runner.browser, "chrome_profiles", lambda: [{"dir": "Default"}])

    seen: list[str] = []
    monkeypatch.setattr(profile_scan.Session, "search", lambda self, kind, keyword, *a, **k: (seen.append(keyword), [])[1])
    stamp = lambda days: (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    base = {"my_chrome": True, "my_chrome_profile": "Default", "keywords": ["a", "b", "c"], "sources": {"feeds": False, "glassdoor": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False, "sites": False},
            "read": {"chrome:Default:seek:a": stamp(1), "chrome:Default:seek:b": stamp(5)}}
    out = runner.run(dict(base), None, lambda m: None, lambda m: None)
    assert seen == ["b", "c"], "a was read a day ago: left alone; b (5 days) and c run"
    assert out["progress"]["skipped"] == 1 and set(out["progress"]["read"]) == {"chrome:Default:seek:b", "chrome:Default:seek:c"}
    seen.clear()
    out = runner.run(dict(base, reread_days=0), None, lambda m: None, lambda m: None)
    assert len(seen) == 3 and out["progress"]["skipped"] == 0, "0 days: read everything"
    seen.clear()
    out = runner.run(dict(base, read={"chrome:Default:seek:a": stamp(1), "chrome:Default:seek:b": stamp(1), "chrome:Default:seek:c": stamp(1)}), None, lambda m: None, lambda m: None)
    assert seen == [] and out["progress"]["total"] == 0 and out["progress"]["skipped"] == 3


def test_work_mode_is_read_from_the_posting_and_never_guessed():
    from midsentence.jobsearch import rules

    f = rules.work_mode_of
    assert f("Sydney NSW (Hybrid)") == "hybrid"
    assert f("Remote - Australia") == "remote"
    assert f("North Sydney, NSW (Remote)") == "remote"
    assert f("Sydney / Remote / Hybrid") == "hybrid", "hybrid wins"
    assert f("Sydney, on-site") == "onsite"
    assert f("Sydney NSW", "This is a hybrid role with three days in the office.") == "hybrid"
    assert f("Sydney NSW", "A fully remote position open across Australia.") == "remote"
    assert f("Sydney NSW", "You will work on-site at our Sydney office.") == "onsite"
    assert f("Sydney NSW", "We value flexibility and great culture.") == "", "silence is not a mode"
    assert rules.mode_from("OnSite") == "onsite" and rules.mode_from("Hybrid") == "hybrid" and rules.mode_from("") == ""


def test_individual_companies_are_read_oldest_first_up_to_the_limit(monkeypatch):
    """At most companies_per_scan companies a scan, those not looked at for longest first; the next scan carries on."""
    from midsentence.jobsearch import runner
    from midsentence.jobsearch.feeds import Feeds

    asked: list[list[str]] = []

    def fake(self, cos, keep, days, progress=None, limit=0):
        asked.append([c["slug"] for c in cos])
        return [], [dict(slug=c["slug"], ok=True) for c in cos]

    monkeypatch.setattr(Feeds, "scan", fake)
    cos = [dict(slug=s, name=s, ats="greenhouse", ats_slug=s, last_checked=d) for s, d in (("a", "2026-12-14"), ("b", ""), ("c", "2026-12-10"), ("d", "2026-12-15"))]
    payload = {"sources": {"feeds": True, "sites": False, "seek": False, "glassdoor": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False}, "companies": cos, "employer_days": 0, "companies_per_scan": 2}
    out = runner.run(dict(payload), None, lambda m: None, lambda m: None)
    assert asked[-1] == ["b", "c"], "never read first, then the oldest"
    stamped = {c["slug"] for c in out["companies"] if c.get("slug") in ("b", "c")}
    assert stamped == {"b", "c"}
    nxt = [dict(c, last_checked="2026-12-16") if c["slug"] in ("b", "c") else c for c in cos]
    runner.run(dict(payload, companies=nxt), None, lambda m: None, lambda m: None)
    assert asked[-1] == ["a", "d"], "pressing Scan again carries on with the next ones"
    runner.run(dict(payload, companies_per_scan=0), None, lambda m: None, lambda m: None)
    assert len(asked[-1]) == 4, "0: all of them"


def test_feed_roles_use_the_feed_window_and_boards_the_scan_window(monkeypatch):
    from datetime import datetime, timedelta, timezone

    from midsentence.jobsearch import profile_scan, runner
    monkeypatch.setattr(runner.browser, "chrome_profiles", lambda: [{"dir": "Default"}])
    from midsentence.jobsearch.feeds import Feeds

    old = (datetime.now(timezone.utc) - timedelta(days=20)).date().isoformat()
    monkeypatch.setattr(Feeds, "scan", lambda self, cos, keep, days, progress=None, limit=0: ([dict(company="Feed Co", company_slug="feed-co", title="Software Engineer", location="Sydney NSW", url="https://f.test/1", posted=old, description="java", direct=True, source="Feed Co careers feed")], []))
    monkeypatch.setattr(profile_scan.Session, "search", lambda *a, **k: [dict(company="Board Co", company_slug="", title="Software Engineer", location="Sydney NSW", url="https://b.test/1", posted=old, description="java", direct=False, source="SEEK")])
    payload = {"my_chrome": True, "my_chrome_profile": "Default", "keywords": ["java"], "sources": {"feeds": True, "sites": False, "glassdoor": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False},
               "companies": [dict(slug="feed-co", name="Feed Co", ats="greenhouse", ats_slug="x")], "search": {"days": 7, "places": ["sydney"]}, "resume": "java software engineer", "min_pre": 0}
    out = runner.run(dict(payload), None, lambda m: None, lambda m: None)
    assert [j["company"] for j in out["jobs"]] == ["Feed Co"], "a 20 day old feed role is inside the 30 day feed window; the same age on a board is past 7 days"


def test_finder_saves_only_what_it_can_check(monkeypatch):
    """A job board is kept only when its feed answers with roles; a careers page when it is an address; nothing is guessed."""
    from midsentence.jobsearch import finder
    from midsentence.jobsearch.feeds import Feeds

    assert finder.slug_from_board("ashby", "https://jobs.ashbyhq.com/mistral.ai") == "mistral.ai"
    assert finder.slug_from_board("greenhouse", "https://job-boards.greenhouse.io/aechelontechnology") == "aechelontechnology"
    assert finder.slug_from_board("lever", "https://jobs.lever.co/shieldai/abc") == "shieldai"
    assert finder.slug_from_board("workable", "https://apply.workable.com/acme/") == "acme"
    assert finder.slug_from_board("workday", "https://telstra.wd3.myworkdayjobs.com/en-US/Telstra_Careers") == "telstra.wd3.myworkdayjobs.com|telstra|Telstra_Careers"
    assert finder.slug_from_board("lever", "https://evil.example/shieldai") == "", "a board address must be that system's own"

    asked: list[str] = []
    answer = '{"companies":[{"name":"Mistral AI","careers_url":"https://mistral.ai/careers","ats":"ashby","board":"https://jobs.ashbyhq.com/mistral.ai"},' \
             '{"name":"Ghost Co","careers_url":"https://ghost.test/jobs","ats":"lever","board":"https://jobs.lever.co/ghost"},{"name":"Nobody Ltd","careers_url":"","ats":"","board":""}]}'
    monkeypatch.setattr(finder, "ask_web", lambda prompt, model, stop, timeout_s=420, **_k: (asked.append(prompt), "I looked.\n" + answer)[1])
    monkeypatch.setattr(finder, "available", lambda: None)
    monkeypatch.setattr(Feeds, "fetch", lambda self, ats, slug, now, search_text="": [{"title": "x"}] * 5 if slug == "mistral.ai" else [])
    cos = [dict(slug="mistral-ai", name="Mistral AI", sector="AI", sydney=0, site_checked="2026-12-01"), dict(slug="ghost-co", name="Ghost Co", site_checked=""),
           dict(slug="nobody-ltd", name="Nobody Ltd", site_checked=""), dict(slug="has-feed", name="Has Feed", ats="greenhouse", ats_slug="x"), dict(slug="late", name="Late One", site_checked="2026-12-10")]
    out = finder.run({"companies": cos, "limit": 3, "batch": 5}, None, lambda m: None, lambda m: None)
    got = {c["slug"]: c for c in out["companies"]}
    assert set(got) == {"ghost-co", "nobody-ltd", "mistral-ai"}, "never searched first, then the longest ago; one with a feed is left alone; the limit is 3"
    assert len(asked) == 1 and "Late One" not in asked[0] and "Has Feed" not in asked[0]
    assert got["ghost-co"]["ats"] == "" and got["ghost-co"]["careers_url"] == "https://ghost.test/jobs", "a board with no roles is not kept, the careers page is"
    assert got["nobody-ltd"]["careers_url"] == "" and "nothing found" in got["nobody-ltd"]["notes"]
    m = got["mistral-ai"]
    assert m["ats"] == "ashby" and m["ats_slug"] == "mistral.ai" and out["stats"]["feeds"] == 1


def test_company_spellings_are_one_employer_and_different_employers_stay_apart():
    from midsentence.jobsearch import rules

    k = rules.company_key
    for a, b in (("AC3", "AC3 Pty Limited"), ("Cochlear", "Cochlear Limited."), ("Fiserv", "Fiserv Australia"), ("Lendi", "Lendi Group"),
                 ("SEEK", "SEEK Limited"), ("Gilmour Space", "Gilmour Space Technologies"), ("Lockheed Martin", "Lockheed Martin Australia Pty Ltd")):
        assert k(a) == k(b), (a, b)
    for a, b in (("Australian Unity", "Unity Technologies"), ("Macquarie Group", "Macquarie Technology Group"), ("Shield", "Shield AI"), ("Applied Intuition", "Applied Materials")):
        assert k(a) != k(b), (a, b)
    assert rules.is_search_link("https://www.linkedin.com/jobs/search/?keywords=Java&location=Sydney")
    assert rules.is_search_link("https://au.seek.com/developer-jobs/in-All-Sydney-NSW")
    assert not rules.is_search_link("https://au.seek.com/job/456")
    assert not rules.is_search_link("https://www.linkedin.com/jobs/view/4499366135")


def test_one_role_found_several_ways_is_kept_once_with_the_real_link(monkeypatch):
    from midsentence.jobsearch import profile_scan, runner
    monkeypatch.setattr(runner.browser, "chrome_profiles", lambda: [{"dir": "Default"}])

    def fake(self, kind, keyword, *args):
        base = dict(company="Nasdaq", title="Senior Core Java Developer - Trading", location="Sydney, NSW", posted="", source="Your Chrome", description="java trading")
        return [dict(base, url="https://www.linkedin.com/jobs/search/?keywords=java&location=Sydney"), dict(base, url="https://www.linkedin.com/jobs/view/4499366135", description="java trading, much longer detail"),
                dict(base, url="https://www.linkedin.com/jobs/search/?keywords=other&location=Sydney"),
                dict(base, company="Nasdaq Inc", url="https://x.test/nasdaq/1")]

    monkeypatch.setattr(profile_scan.Session, "search", fake)
    payload = {"my_chrome": True, "my_chrome_profile": "Default", "keywords": ["java"], "sources": {"feeds": False, "glassdoor": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False, "sites": False},
               "companies": [dict(slug="nasdaq", name="Nasdaq")], "resume": "senior java developer trading", "min_pre": 0, "search": {"places": ["sydney"]}}
    out = runner.run(payload, None, lambda m: None, lambda m: None)
    assert len(out["jobs"]) == 1, [j["url"] for j in out["jobs"]]
    assert out["jobs"][0]["url"] in ("https://www.linkedin.com/jobs/view/4499366135", "https://x.test/nasdaq/1")
    assert all("Nasdaq" not in c["name"] for c in out["companies"]), "an employer already listed is not added again under another spelling"
    assert out["jobs"][0]["company_slug"] == "nasdaq"

def test_codex_scan_uses_profile_without_claude_and_retries_blocked_searches(monkeypatch):
    from types import SimpleNamespace
    from midsentence.jobsearch import browser, chrome_agent, runner

    def forbidden(*args, **kwargs):
        raise AssertionError("Codex selected but Claude was invoked")

    monkeypatch.setattr(chrome_agent, "scan", forbidden)
    monkeypatch.setattr(chrome_agent, "full_text", forbidden)
    monkeypatch.setattr(browser, "available", lambda: None)
    monkeypatch.setattr(browser, "create", lambda name: None)
    monkeypatch.setattr(browser, "Browser", lambda *a, **kw: SimpleNamespace(page=lambda: object(), close=lambda: None))
    tried = []

    def blocked(page, keywords, *args):
        tried.extend(keywords)
        raise boards.BoardUnavailable("SEEK denied access")

    monkeypatch.setattr(boards, "seek", blocked)
    payload = {"my_chrome": False, "model": "codex:gpt-5", "keywords": ["a", "b"],
               "sources": {"feeds": False, "linkedin": False, "iworkfornsw": False, "apsjobs": False, "sites": False}}
    messages = []
    result = runner.run(payload, None, lambda *args: None, messages.append)
    assert tried == ["a"]
    assert result["progress"]["read"] == {}
    assert any("SEEK denied access" in msg for msg in messages)


def test_codex_careers_lookup_never_invokes_claude(monkeypatch):
    from midsentence.jobsearch import finder

    def forbidden(*args):
        raise AssertionError("Unexpected Claude call")

    monkeypatch.setattr(finder, "available", forbidden)
    monkeypatch.setattr(finder, "ask_web", forbidden)
    payload = {"model": "codex", "companies": [{"name": "Example", "slug": "example"}]}
    reply = '{"companies":[{"name":"Example","careers_url":"https://example.org/jobs"}]}'
    result = finder.run(payload, lambda *args: reply, lambda *args: None, lambda msg: None)
    assert result["companies"][0]["careers_url"] == "https://example.org/jobs"


def test_job_fit_uses_direct_address_with_neutral_fallback():
    from midsentence.jobsearch.scoring import fit_reason
    assert fit_reason("Your background meets the role.") == "Your background meets the role."
    assert fit_reason("She has C++ experience. Her AI work is relevant.") == "The candidate has C++ experience. The candidate's AI work is relevant."
    assert fit_reason("It suits him and his interests.") == "It suits the candidate and the candidate's interests."


class _SitePage:
    """A careers site whose job links moved from /jobs/ to /openings/."""

    def __init__(self):
        self.url = ""

    def on(self, *_a):
        pass

    def goto(self, url, **_k):
        self.url = url

    def wait_for_timeout(self, _ms):
        pass

    def content(self):
        return "<html></html>"

    def evaluate(self, js, sel=None):
        if sel is None:
            return [{"text": "Open roles", "href": "https://x.example/openings"}]
        return [{"title": "Engineer", "href": "https://x.example/openings/1", "card": "Sydney"}] if "openings" in sel and self.url.endswith("/openings") else []


def test_a_stale_recipe_is_learned_again():
    import json as _json
    from midsentence.jobsearch import sites
    old = {"jobs_url": "https://x.example/jobs", "link_selector": 'a[href*="/jobs/"]'}
    company = {"name": "X", "careers_url": "https://x.example/careers", "site_how": _json.dumps(old)}
    asked = []

    def ask(_ins, prompt):
        asked.append(prompt)
        return '{"jobs_url": "https://x.example/openings", "link_selector": "a[href*=\\"/openings/\\"]"}'

    v = sites.visit(_SitePage(), company, lambda *_a: 0, ask, lambda _m: None)
    assert len(v["roles"]) == 1 and v["recipe"]["jobs_url"].endswith("/openings") and "no longer finds" in asked[0]
    # the new recipe works, so nothing is asked; one that lists nothing is not asked about again for RELEARN_DAYS
    company["site_how"] = _json.dumps(v["recipe"])
    assert len(sites.visit(_SitePage(), company, lambda *_a: 0, ask, lambda _m: None)["roles"]) == 1 and len(asked) == 1
    company["site_how"] = _json.dumps({**old, "relearned": sites.date.today().isoformat()})
    v = sites.visit(_SitePage(), company, lambda *_a: 0, ask, lambda _m: None)
    assert v["roles"] == [] and len(asked) == 1 and v["note"] == "0 roles listed"


def test_a_posting_keeps_its_layout_and_every_word():
    from midsentence.jobsearch.feeds import clean
    page = ('<div><p>Intro &amp; more <strong>bold</strong>, text.</p><p><strong>Key Responsibilities</strong></p>'
            '<ul><li>Design things</li><li><p>Support 24x7</p></li></ul><h3>About you</h3><p>Line one<br>Line two</p></div>')
    assert clean(page).split("\n") == ["Intro & more bold, text.", "## Key Responsibilities", "- Design things", "- Support 24x7",
                                       "## About you", "Line one", "Line two"]
    assert clean("&lt;p&gt;Escaped&lt;/p&gt;&lt;ul&gt;&lt;li&gt;x&lt;/li&gt;&lt;/ul&gt;") == "Escaped\n- x"
    assert clean("Plain line\n\n  second   line") == "Plain line\nsecond line"


def test_a_scored_role_names_its_model():
    from midsentence.jobsearch.runner import scored_by
    assert scored_by("sonnet") == "Claude Code (sonnet)"
    assert scored_by("code:opus") == "Claude Code (opus)"
    assert scored_by("codex:gpt-5") == "Codex (gpt-5)"
    assert scored_by("codex") == "Codex"
    assert scored_by(None) == "Claude Code"


def test_an_open_model_is_named_and_asked(monkeypatch):
    from midsentence.jobsearch import openmodel
    from midsentence.jobsearch.runner import judge, scored_by
    assert openmodel.name_of("ollama:qwen3:14b") == "qwen3:14b"
    assert openmodel.name_of("sonnet") == "" and openmodel.name_of("ollama:bad name; rm") == ""
    assert scored_by(judge({"model": "sonnet", "open_model": "qwen3:14b"})) == "Ollama (qwen3:14b)"
    assert scored_by(judge({"model": "sonnet"})) == "Claude Code (sonnet)"
    sent = []

    class Reply:
        status_code, text = 200, ""
        def raise_for_status(self): pass
        def json(self): return {"message": {"content": "<think>hm</think>{\"results\": []}"}}

    monkeypatch.setattr(openmodel.httpx, "post", lambda url, json, timeout: sent.append((url, json)) or Reply())
    assert openmodel.answer("qwen3:14b", "rules", "roles") == '{"results": []}'
    assert sent[0][0].endswith("/api/chat") and sent[0][1]["model"] == "qwen3:14b" and sent[0][1]["messages"][0]["content"] == "rules"


def test_a_learned_recipe_is_kept_in_the_repository_file():
    from midsentence.jobsearch import recipes
    co = {"slug": "acme", "name": "Acme", "careers_url": "https://acme.test/careers"}
    assert recipes.known(co) is None
    recipes.remember(co, {"jobs_url": "https://acme.test/jobs", "link_selector": "a.job", "note": "n"})
    recipes.remember({"slug": "", "name": "No slug"}, {"jobs_url": "x", "link_selector": "y"})
    assert recipes.known(co) == {"jobs_url": "https://acme.test/jobs", "link_selector": "a.job", "note": "n"}
    assert list(recipes.load()) == ["acme"] and recipes.load()["acme"]["careers_url"] == "https://acme.test/careers"
    assert recipes.known({"slug": "other"}) is None


def test_the_list_and_the_file_are_brought_to_the_latest():
    import json as j
    from midsentence.jobsearch import recipes
    how = lambda url, day="": j.dumps({"jobs_url": url, "link_selector": "a", **({"learned": day} if day else {})})  # noqa: E731
    recipes.remember({"slug": "only-file", "name": "F", "careers_url": "https://f.test/careers"}, {"jobs_url": "https://f.test/jobs", "link_selector": "a"}, "2026-12-01")
    recipes.remember({"slug": "file-newer", "name": "N"}, {"jobs_url": "https://n.test/new", "link_selector": "a"}, "2026-12-10")
    recipes.remember({"slug": "list-newer", "name": "L"}, {"jobs_url": "https://l.test/old", "link_selector": "a"}, "2026-12-01")
    recipes.remember({"slug": "undated", "name": "U"}, {"jobs_url": "https://u.test/file", "link_selector": "a"}, "")
    recipes.remember({"slug": "noted", "name": "P"}, {"jobs_url": "https://p.test/jobs", "link_selector": "a"}, "2026-12-01")
    cos = [
        {"slug": "only-file", "name": "F", "site_how": "", "careers_url": "", "ats": ""},
        {"slug": "file-newer", "name": "N", "site_how": how("https://n.test/old", "2026-12-02"), "careers_url": "https://n.test"},
        {"slug": "list-newer", "name": "L", "site_how": how("https://l.test/new", "2026-12-15")},
        {"slug": "undated", "name": "U", "site_how": how("https://u.test/list")},
        {"slug": "only-list", "name": "O", "site_how": how("https://o.test/jobs", "2026-12-05")},
        {"slug": "noted", "name": "P", "site_how": "ask for Sam at the front desk"},
        {"slug": "neither", "name": "X", "site_how": ""},
    ]
    to_list, to_file = recipes.align(cos)
    took = {c["slug"]: f for c, f in to_list}
    assert set(took) == {"only-file", "file-newer"} and to_file == 3
    assert took["only-file"]["careers_url"] == "https://f.test/careers" and "f.test/jobs" in took["only-file"]["site_how"]
    assert "n.test/new" in took["file-newer"]["site_how"] and "careers_url" not in took["file-newer"]
    data = recipes.load()
    assert data["list-newer"]["jobs_url"] == "https://l.test/new" and data["list-newer"]["learned"] == "2026-12-15"
    assert data["undated"]["jobs_url"] == "https://u.test/list" and data["only-list"]["jobs_url"] == "https://o.test/jobs"
    for c, f in to_list:
        c.update(f)
    assert recipes.align(cos) == ([], 0)   # aligned once, nothing left to do


def test_the_job_list_is_found_from_the_shape_of_the_links():
    from midsentence.jobsearch import sites
    links = [{"text": t, "href": h} for t, h in [
        ("About us", "https://x.example/about"), ("Careers", "https://x.example/careers"), ("Privacy", "https://x.example/privacy"),
        ("Senior Software Engineer", "https://x.example/careers/jobs/12345-senior-software-engineer"),
        ("Product Manager Sydney", "https://x.example/careers/jobs/12346-product-manager"),
        ("Data Analyst", "https://x.example/careers/jobs/12350-data-analyst"),
        ("Partner portal", "https://x.example/partners/portal"), ("Find a Partner", "https://x.example/partners/find"),
        ("Our engineering blog", "https://x.example/blog/engineering-at-x"), ("Meet the developer team", "https://x.example/blog/developer-team"),
    ]]
    selector, found = sites.job_group(links)
    assert selector == 'a[href*="/careers/jobs/"]' and [a["text"] for a in found] == ["Senior Software Engineer", "Product Manager Sydney", "Data Analyst"]
    assert sites.job_group(links[:3] + links[6:]) is None
    by_id = [{"text": "Software Engineer", "href": "https://jobs.example/apply?jobid=1"}, {"text": "Test Engineer", "href": "https://jobs.example/apply?jobid=2"}]
    assert sites.job_group(by_id)[0] == 'a[href*="jobid="]'


def test_a_job_counts_its_tokens_and_cost():
    import time as _time
    from midsentence.jobsearch.runner import Scans

    def work(payload, ask, step, log):
        ask("rules", "x" * 400)                                             # exact: the writer says what it used
        payload["_meter"]({"tokens_in": 1000, "tokens_out": 50, "usd": 0.02})   # a web search reports its own
        return {"jobs": [], "companies": [], "stats": {}}

    exact = lambda ins, prompt: "ok"  # noqa: E731
    exact.take_usage = lambda: {"tokens_in": 120, "tokens_out": 8, "usd": 0.001}
    scans = Scans(work=work, persist=False)
    jid = scans.start({"model": "sonnet"}, exact)["id"]
    for _ in range(100):
        if scans.state(jid)["status"] != "running":
            break
        _time.sleep(0.02)
    assert scans.state(jid)["usage"] == {"calls": 2, "tokens_in": 1120, "tokens_out": 58, "usd": 0.021, "estimated": False}
    _time.sleep(0.1)
    jid = scans.start({"model": "codex"}, lambda ins, prompt: "y" * 40)["id"]   # no figures from the writer: four characters a token
    for _ in range(100):
        if scans.state(jid)["status"] != "running":
            break
        _time.sleep(0.02)
    u = scans.state(jid)["usage"]
    assert u["estimated"] and u["tokens_in"] == 1000 + (5 + 400) // 4 and u["tokens_out"] == 50 + 10 and u["usd"] == 0.02
