"""Rules a role must pass before any model sees it, the key a role is kept by, and a pre-score from the resume alone."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from urllib.parse import parse_qsl, urlencode, urlsplit

TITLE_INCLUDE = re.compile(
    r"(software|developer|engineer|programmer|c\+\+|\bjava\b|python|embedded|firmware|low[- ]latency|backend|back[- ]end|"
    r"systems|platform|quant(itative)? dev|\bai\b|machine learning|\bml\b|llm|tooling|devtools|infrastructure)", re.I)
AGENCIES = re.compile(
    r"(westbury|\bhays\b|robert half|michael page|randstad|talent international|paxus|\bhudson\b|\bu&u\b|charterhouse|aspen partners|"
    r"bluefin|interpro|halcyon knights|hydrogen group|peoplebank|m&t resources|davidson|oxford knight|big wave digital|"
    r"toptal|\bturing\b|mercor|micro1|invisible technologies|andela|braintrust|upwork|outlier|dataannotation|\bkake\b|"
    r"recruitment|recruiting|staffing|our client)", re.I)
REMOTE = re.compile(r"(remote|anywhere|worldwide|distributed|work from home|wfh)", re.I)
TRACKING = re.compile(r"^(utm_|ref|refid|trackingid|source|src|gh_src|lever-|ebp)", re.I)


@dataclass
class Search:
    """What the member asked for (the page's Search settings)."""

    places: list[str] = field(default_factory=lambda: ["sydney", "nsw", "new south wales"])  # where they will work on site
    country: list[str] = field(default_factory=lambda: ["australia", "au", "apac", "asia pacific", "anz"])  # remote roles open here
    remote_ok: bool = True
    include: list[str] = field(default_factory=list)  # extra title words to look for
    exclude: list[str] = field(default_factory=list)  # extra title words to drop
    exclude_employers: list[str] = field(default_factory=list)
    ignored: set[str] = field(default_factory=set)  # company_key of the employers on the member's ignore list
    days: int = 7

    @staticmethod
    def of(raw: dict | None) -> "Search":
        r = raw or {}
        words = lambda k, d: [str(x).strip().lower() for x in (r.get(k) or d) if str(x).strip()][:40]  # noqa: E731
        s = Search()
        s.places = words("places", s.places)
        s.country = words("country", s.country)
        s.remote_ok = bool(r.get("remote_ok", True))
        s.include = words("include", [])
        s.exclude = words("exclude", [])
        s.exclude_employers = words("exclude_employers", [])
        s.ignored = {ignore_key(str(x)) for x in r.get("ignored") or [] if str(x).strip()}
        s.days = max(1, min(30, int(r.get("days") or 7)))
        return s


def title_ok(title: str, s: Search) -> bool:
    t = title.lower()
    if any(w in t for w in s.exclude):
        return False
    return bool(TITLE_INCLUDE.search(title) or any(w in t for w in s.include))


def _has(words: list[str], text: str) -> bool:
    return any(re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", text) for w in words)


def place_ok(location: str, s: Search) -> bool:
    """On site or hybrid in one of the member's places, or remote and open to their country (or anywhere)."""
    loc = (location or "").lower()
    if not loc.strip():
        return True  # unknown: the model and the member decide
    if _has(s.places, loc):
        return True
    if s.remote_ok and REMOTE.search(loc):
        rest = re.sub(r"(remote|hybrid|on-?site|anywhere|worldwide|distributed|full[- ]?time|[-/,;|()]|\s)+", "", loc)
        return rest == "" or _has(s.country, loc) or bool(re.search(r"anywhere|worldwide|global", loc))
    return False


# A posting read from a careers site has no location field: it is found in the page's own words (user, 2026-12-19: roles
# in Shanghai, Lund and Bengaluru were listed). "Location: Sydney", or the label on a line and the place on the next.
STATED = re.compile(r"^[ \t]*(?:job |primary |work |office )?locations?[ \t]*(?:[:\-|][ \t]*)?(.*)$", re.I | re.M)


def stated_location(text: str) -> str:
    """Where a posting says the job is, from the top of its words; "" when it does not say."""
    top = (text or "")[:4000]
    for m in STATED.finditer(top):
        said = m.group(1).strip()
        if not said:   # the label alone: the place is the next line with words
            rest = top[m.end():].lstrip().splitlines()
            said = rest[0].strip() if rest else ""
        if 2 < len(said) <= 160 and not said.endswith("?"):
            return said
    return ""


def posting_place_ok(card: str, text: str, s: Search) -> tuple[bool, str]:
    """A careers-site posting: (may it be kept, the place it states). A stated place decides, by the same rule as every
    other source; with none stated, the posting must name one of the member's places, or their country near the top (a
    bare "remote" is not enough: it is said of jobs anywhere)."""
    said = stated_location(text) or stated_location(card)
    if said:
        return place_ok(said, s), said
    # the member's own places anywhere in the posting (Betashares names Sydney only in its last lines); a country only
    # near the top, where a footer listing every office does not reach
    low = (card + " " + text).lower()
    return _has(s.places, low) or _has([*[c for c in s.country if len(c) > 2], "australia"], low[:3000]), ""


def employer_ok(company: str, s: Search) -> bool:
    c = (company or "").lower()
    if ignore_key(company or "") in s.ignored:
        return False
    return not AGENCIES.search(company or "") and not any(w in c for w in s.exclude_employers)


def fresh(posted: str, today: date, days: int) -> bool:
    """A role with no posting date passes (it is shown as "Posting date unknown")."""
    if not posted:
        return True
    try:
        return (today - date.fromisoformat(posted[:10])).days <= days
    except ValueError:
        return True


def job_key(url: str, company: str, title: str) -> str:
    """Same rule as jobKey in hosted/src/jobs.ts: the tidied address, else company and title."""
    if url:
        p = urlsplit(url)
        q = urlencode([(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True) if not TRACKING.match(k)])
        host = p.netloc.lower().removeprefix("www.")
        host = "seek.com.au" if host == "au.seek.com" else host  # SEEK moved: one job, one key
        return f"{host}{p.path.rstrip('/')}{'?' + q if q else ''}".lower()
    return re.sub(r"\s+", " ", f"{company.strip()}|{title.strip()}".lower())


# Terms a resume and a role can share. Weighted: a language or domain counts more than a tool.
TERMS: dict[str, float] = {
    **{t: 3.0 for t in ["c++", "c#", "java", "python", "go", "golang", "rust", "kotlin", "swift", "typescript", "javascript", "scala", "c"]},
    **{t: 2.5 for t in ["embedded", "firmware", "low latency", "low-latency", "trading", "fx", "payments", "fintech", "banking",
                        "automotive", "rtos", "freertos", "linux", "kernel", "llm", "rag", "machine learning", "ai", "computer vision",
                        "robotics", "real-time", "real time", "distributed systems", "spring", "market data", "capital markets"]},
    **{t: 1.0 for t in ["docker", "kubernetes", "aws", "azure", "gcp", "ci/cd", "jenkins", "teamcity", "git", "sql", "react",
                        "gtest", "google test", "junit", "pytest", "tdd", "can", "i2c", "spi", "uart", "jtag", "yocto", "stm32",
                        "microservices", "kafka", "grpc", "rest", "terraform", "langchain", "mcp", "pytorch"]},
}
_TERM_RE = {t: re.compile(rf"(?<![a-z0-9+#]){re.escape(t)}(?![a-z0-9+#])") for t in TERMS}


def terms_in(text: str) -> set[str]:
    low = (text or "").lower()
    return {t for t, r in _TERM_RE.items() if r.search(low)}


def pre_score(resume_terms: set[str], title: str, description: str) -> float:
    """0-100 from the resume terms the role mentions, weighted, with the title counting double. No model."""
    role = terms_in(description) | terms_in(title)
    if not role:
        return 30.0 if TITLE_INCLUDE.search(title) else 10.0
    shared = role & resume_terms
    got = sum(TERMS[t] for t in shared) + sum(TERMS[t] for t in terms_in(title) & resume_terms)
    want = sum(TERMS[t] for t in role) or 1.0
    senior = 5.0 if re.search(r"\bsenior\b|\bsr\.?\b", title, re.I) else 0.0
    return round(min(100.0, 100.0 * got / (want + 4.0) + senior), 1)


_MONEY = r"(?:A\$|AU\$|AUD\s?|US\$|USD\s?|NZ\$|S\$|C\$|\$|£|€)\s?"
_NUM = r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s?[kK]\b|\d+(?:\.\d+)?"
SALARY = re.compile(rf"({_MONEY})(?P<a>{_NUM})\s*(?:-|–|—|to)\s*(?:{_MONEY})?(?P<b>{_NUM})(?P<tail>\s*(?:/|per\s)?\s*(?:hr|hour|day|annum|year|yr|p\.?a\.?)\b)?(?:\s*(?:\+|plus|incl\.?|including)\s*super\w*)?", re.I)


def _amount(t: str) -> float:
    t = t.strip().lower().replace(",", "")
    return float(t[:-1]) * 1000 if t.endswith("k") else float(t)


def salary_in_text(text: str) -> str:
    """A pay range stated in a posting ("$150,000 - $180,000", "$150k to $180k + super", "$90 - $110 per hour"), as written; ''
    when there is none. Both ends must be a believable yearly pay (30k to 1M) or an hourly or daily rate, so funding rounds
    and headcounts are not read as pay. Nothing is guessed."""
    for m in SALARY.finditer(text or ""):
        try:
            a, b = _amount(m.group("a")), _amount(m.group("b"))
        except ValueError:
            continue
        tail = (m.group("tail") or "").lower()
        hourly = bool(re.search(r"hr|hour", tail))
        daily = "day" in tail
        if b < a and not m.group("a").lower().endswith("k") and m.group("b").lower().endswith("k"):
            a *= 1000   # "$150 - 180k"
        ok = (20 <= a <= 500 and 20 <= b <= 500 and hourly) or (200 <= a <= 3000 and 200 <= b <= 3000 and daily) or (30_000 <= a <= 1_000_000 and a <= b <= 1_000_000)
        if ok:
            return re.sub(r"\s+", " ", m.group(0)).strip()[:120]
    return ""


def pay_text(lo: float | None, hi: float | None, cur: str = "", per: str = "") -> str:
    """A range from a job system's own pay fields, as text."""
    if not lo and not hi:
        return ""
    sym = {"AUD": "A$", "USD": "US$", "NZD": "NZ$", "GBP": "£", "EUR": "€", "SGD": "S$", "CAD": "C$"}.get((cur or "").upper(), (cur + " ") if cur else "")
    f = lambda v: f"{sym}{int(round(v)):,}"  # noqa: E731
    rng = f(lo) if lo and (not hi or lo == hi) else f"{f(lo)} - {f(hi)}" if lo and hi else f(hi)
    return rng + (f" {per}" if per else "")


def work_mode_of(location: str, description: str = "") -> str:
    """'remote', 'hybrid' or 'onsite' when the posting says so, else ''. The place text is read first ("Sydney NSW (Hybrid)"),
    then plain statements in the description ("this is a hybrid role", "fully remote", "on-site in Sydney"). Hybrid wins over remote
    when both appear ("Remote / hybrid" is a hybrid policy). Nothing is guessed from silence."""
    loc = (location or "").lower()
    if "hybrid" in loc:
        return "hybrid"
    if re.search(r"\bremote\b|work from home|\bwfh\b", loc):
        return "remote"
    if re.search(r"on[- ]?site|in[- ]office|in[- ]person", loc):
        return "onsite"
    d = (description or "").lower()
    if re.search(r"\bhybrid (?:role|position|work|working|model|arrangement|environment|policy|setup|set-up)\b|\bthis is a hybrid\b|\b\d days? (?:a|per|in the) (?:week )?(?:in|at the) (?:the )?office\b|\bhybrid\b", d):
        return "hybrid"
    if re.search(r"\bfully remote\b|\b100% remote\b|\bremote[- ]first\b|\bthis is a remote\b|\bremote (?:role|position)\b|\bwork from anywhere\b", d):
        return "remote"
    if re.search(r"\bon[- ]?site (?:role|position|in|at)\b|\bin[- ]office (?:role|position)\b|\bfully on[- ]?site\b|\bfull[- ]time in the office\b", d):
        return "onsite"
    return ""


def mode_from(v: object) -> str:
    """A job system's own workplace field ("Remote", "Hybrid", "OnSite", "on-site") as ours."""
    t = str(v or "").lower().replace("-", "").replace(" ", "")
    return {"remote": "remote", "hybrid": "hybrid", "onsite": "onsite", "inoffice": "onsite", "office": "onsite"}.get(t, "")


_TRAIL = {"pty", "ltd", "limited", "inc", "incorporated", "llc", "plc", "corp", "corporation", "co", "company", "group", "holdings", "australia",
          "australian", "anz", "apac", "nz", "pacific", "technologies"}


def company_key(name: str) -> str:
    """The same employer under its different spellings has one key: legal and country words at the END are dropped ("AC3 Pty Limited",
    "Fiserv Australia", "Lendi Group"), words in the middle stay, so "Macquarie Technology Group" is not "Macquarie Group" and
    "Australian Unity" is not "Unity Technologies". Same rule as companyKey in hosted/src/jobs.ts."""
    toks = re.sub(r"[^a-z0-9 ]+", " ", (name or "").lower()).split()
    while len(toks) > 1 and toks[-1] in _TRAIL:
        toks.pop()
    return "".join(toks)


def ignore_key(name: str) -> str:
    """Same rule as ignoreKey in hosted/src/jobs.ts: the whole name, so ignoring "Arm" does not touch "Charm"."""
    return company_key(name) or name.strip().lower()


def is_search_link(url: str) -> bool:
    """A job board's search page, not one posting (LinkedIn's results page when it shows no link for each role)."""
    return bool(re.search(r"linkedin\.com/jobs/search|[?&](?:keywords|q)=.*[?&]location=|seek\.com(?:\.au)?/[^?]*-jobs(?:/|\?|$)", url or "", re.I))
