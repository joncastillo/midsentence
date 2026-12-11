import pytest

from midsentence.practice import delivery
from midsentence.practice.curriculum import Curriculum, load_curriculum
from midsentence.practice.delivery import Word


def timed(text: str, gap: float = 0.1, word_s: float = 0.3, start: float = 0.5) -> list[Word]:
    """Words spoken evenly; a token like <3> inserts that many seconds of silence."""
    words, t = [], start
    for token in text.split():
        if token.startswith("<") and token.endswith(">"):
            t += float(token[1:-1])
            continue
        words.append(Word(token, t, t + word_s))
        t += word_s + gap
    return words


def test_course_file_is_valid_and_comprehensive():
    course = load_curriculum()
    ids = [s.id for s in course.sections]
    assert ids[:5] == ["elevator_pitch", "behavioral", "custom_intro", "custom_behavioral", "technical"]
    behavioural = course.section("behavioral")
    assert len(behavioural.groups) >= 15 and sum(len(g.questions) for g in behavioural.groups) >= 100
    assert course.section("technical").kind == "generated"
    every = [q.id for s in course.sections for g in s.groups for q in g.questions]
    assert len(every) == len(set(every))                     # attempts are stored per question id
    for rubric in course.rubrics.values():
        assert 4 <= len(rubric.criteria) <= 6 and all(set(c.anchors) == {1, 3, 5} for c in rubric.criteria)


def test_generated_groups_must_not_list_questions():
    bad = {"sections": [{"id": "t", "title": "T", "kind": "generated", "rubric": "r",
                         "groups": [{"id": "g", "title": "G", "questions": [{"id": "q", "text": "?"}]}]}],
           "rubrics": {"r": {"criteria": [{"id": "c", "title": "C", "description": "d"}]}}}
    with pytest.raises(ValueError, match="needs count and guidance"):
        Curriculum.model_validate(bad)


def test_counts_fillers_but_not_ordinary_words():
    d = delivery.analyse(timed("Um, so I, uh, led the migration, you know, and I like the result. It looks like a win, like, basically."))
    assert d["fillers"]["um"] == 2                      # "um" and "uh" are one family
    assert d["fillers"]["you know"] == 1 and d["fillers"]["basically"] == 1
    assert d["fillers"]["like"] == 1                    # only the comma-set "like,", not "I like" or "looks like"
    assert d["filler_total"] == 5


def test_pace_pauses_and_length():
    d = delivery.analyse(timed("I planned the rollout <3> then I measured the result and shared it with the team"), (60, 120))
    assert d["long_pauses"] == 1 and d["longest_pause_seconds"] >= 3
    assert d["length"] == "short" and d["start_delay_seconds"] == 0.5
    assert any("long pause" in n for n in d["notes"]) and any("ran" in n for n in d["notes"])
    fast = delivery.analyse(timed(" ".join(["word"] * 120), gap=0.02, word_s=0.2))
    assert fast["words_per_minute"] > 200 and any("fast" in n for n in fast["notes"])


def test_delivery_score_falls_with_fillers():
    clean = delivery.analyse(timed(" ".join(["clear"] * 150)))
    messy = delivery.analyse(timed(" ".join(["um", "clear", "uh", "clear", "clear"] * 30)))
    assert clean["score"] >= 4 and messy["score"] <= 2
    assert delivery.analyse(timed("yes"))["score"] == 1    # nothing said


def test_presence_score_from_camera_summary():
    assert delivery.presence_score(None) is None
    assert delivery.presence_score({"framesAnalysed": 0}) is None
    good = delivery.presence_score({"framesAnalysed": 200, "eyeContactPct": 85, "longestGazeAwaySeconds": 1.2, "expressiveness": 0.4, "notes": []})
    poor = delivery.presence_score({"framesAnalysed": 200, "eyeContactPct": 40, "longestGazeAwaySeconds": 7, "expressiveness": 0.4,
                                    "notes": ["You looked down for about 7 seconds."]})
    assert good[0] == 5 and "85%" in good[1][0]
    assert poor[0] == 1 and poor[1] == ["You looked down for about 7 seconds."]
