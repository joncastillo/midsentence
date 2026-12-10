"""Borrowed from Agent Assist: recognition loops are dropped, ready-made words are accepted by an attempt."""

import json

import pytest
from fastapi import HTTPException

from midsentence.practice.delivery import Word
from midsentence.practice.routes import parse_words
from midsentence.practice.transcribe import drop_loops


def _words(text: str) -> list[Word]:
    return [Word(" " + t, i * 0.3, i * 0.3 + 0.2) for i, t in enumerate(text.split())]


def test_a_phrase_stuck_on_repeat_is_kept_once():
    got = drop_loops(_words("so we shipped it thank you for watching thank you for watching thank you for watching and then"))
    assert " ".join(w.text.strip() for w in got) == "so we shipped it thank you for watching and then"


def test_ordinary_repeats_are_part_of_the_delivery_and_stay():
    for text in ("I I think that we we should", "it was really really good", "I think so I think so yes"):   # twice is not a loop
        assert len(drop_loops(_words(text))) == len(text.split())


def test_words_from_the_page_are_checked_for_shape():
    good = json.dumps([{"text": " hello", "start": 0.0, "end": 0.4}, {"text": " there", "start": 0.5, "end": 0.9}])
    assert [w.text for w in parse_words(good)] == [" hello", " there"]
    for bad in ("not json", json.dumps([{"text": "x"}]), json.dumps([{"text": "x", "start": 5, "end": 1}]),
                json.dumps([{"text": "x", "start": 0, "end": 99999}])):
        with pytest.raises(HTTPException):
            parse_words(bad)
