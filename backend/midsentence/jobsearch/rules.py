"""Rules a role must pass before any model sees it, the key a role is kept by, and a pre-score from the resume alone."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from urllib.parse import parse_qsl, urlencode, urlsplit

TITLE_INCLUDE = re.compile(
    r"(software|developer|engineer|programmer|c\+\+|\bjava\b|python|embedded|firmware|low[- ]latency|backend|back[- ]end|"
    r"systems|platform|quant(itative)? dev|\bai\b|machine learning|\bml\b|llm|tooling|devtools|infrastructure)", re.I)
TITLE_EXCLUDE = re.compile(
    r"(\blead\b|\bhead of\b|manager|director|principal|\bstaff\b|architect|\bvp\b|vice president|chief|junior|graduate|\bgrad\b|"
    r"intern\b|internship|apprentice|entry[- ]level|trainee|sales|account exec|recruit|marketing|designer|support engineer|"
    r"customer|solutions? engineer|pre-?sales|mechanical|civil|electrical engineer|hardware engineer|technician|nurse|teacher)", re.I)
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
        s.days = max(1, min(30, int(r.get("days") or 7)))
        return s


def title_ok(title: str, s: Search) -> bool:
    t = title.lower()
    if TITLE_EXCLUDE.search(title) or any(w in t for w in s.exclude):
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


def employer_ok(company: str, s: Search) -> bool:
    c = (company or "").lower()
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
        return f"{p.netloc.lower().removeprefix('www.')}{p.path.rstrip('/')}{'?' + q if q else ''}".lower()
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
