"""The course: sections, question groups and scoring rubrics, from config/curriculum.yaml."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..config import REPO_ROOT

CURRICULUM_PATH = REPO_ROOT / "config" / "curriculum.yaml"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Question(_Strict):
    id: str
    text: str
    target_seconds: tuple[int, int] = (60, 150)
    listen_for: list[str] = []
    tip: str = ""


class Group(_Strict):
    id: str
    title: str
    summary: str = ""
    questions: list[Question] = []
    count: int | None = Field(None, ge=1, le=12)     # generated groups only
    guidance: str = ""


class Section(_Strict):
    id: str
    title: str
    summary: str = ""
    kind: Literal["fixed", "generated"] = "fixed"
    rubric: str
    groups: list[Group]


class Criterion(_Strict):
    id: str
    title: str
    description: str
    anchors: dict[int, str] = {}


class Rubric(_Strict):
    criteria: list[Criterion]


class Curriculum(_Strict):
    version: int = 1
    pass_average: float = Field(4.0, ge=1, le=5)
    max_attempts: int = Field(5, ge=1, le=20)
    sections: list[Section]
    rubrics: dict[str, Rubric]

    @model_validator(mode="after")
    def _consistent(self) -> "Curriculum":
        for section in self.sections:
            if section.rubric not in self.rubrics:
                raise ValueError(f"section {section.id}: unknown rubric {section.rubric}")
            for group in section.groups:
                if section.kind == "generated" and (group.questions or not group.count or not group.guidance):
                    raise ValueError(f"generated group {section.id}/{group.id} needs count and guidance, and no questions")
                if section.kind == "fixed" and not group.questions:
                    raise ValueError(f"group {section.id}/{group.id} has no questions")
        return self

    def section(self, section_id: str) -> Section:
        for section in self.sections:
            if section.id == section_id:
                return section
        raise KeyError(section_id)

    def find(self, section_id: str, group_id: str, question_id: str) -> Question | None:
        for group in self.section(section_id).groups:
            if group.id == group_id:
                for question in group.questions:
                    if question.id == question_id:
                        return question
        return None


def load_curriculum(path: Path = CURRICULUM_PATH) -> Curriculum:
    return Curriculum.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


@lru_cache(maxsize=1)
def curriculum() -> Curriculum:
    return load_curriculum()
