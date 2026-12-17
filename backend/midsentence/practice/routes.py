"""Practice drill API: the course, each person's profile and generated questions, and scored attempts."""

from __future__ import annotations

import asyncio
import json
import logging
from contextlib import closing
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel

from ..auth import current_user
from ..store.db import connect
from . import coach, delivery, tts
from .curriculum import Question, curriculum
from .documents import DocumentError, extract_text
from .transcribe import transcribe

log = logging.getLogger("midsentence.practice")
router = APIRouter(prefix="/api/practice")
User = Depends(current_user)


def _conn(request: Request):
    cfg = request.app.state.config
    return connect(cfg.paths.resolve(cfg.paths.db_file))


def _profile(request: Request, user_id: int) -> dict[str, Any]:
    with closing(_conn(request)) as conn:
        row = conn.execute("SELECT resume, resume_name, job_description, job_description_name, generated_json "
                           "FROM practice_profiles WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        return {"resume": "", "resume_name": "", "job_description": "", "job_description_name": "", "generated": {}}
    return {"resume": row[0], "resume_name": row[1], "job_description": row[2], "job_description_name": row[3],
            "generated": json.loads(row[4])}


def _save_profile(request: Request, user_id: int, **fields: Any) -> None:
    profile = {**_profile(request, user_id), **fields}
    with closing(_conn(request)) as conn, conn:
        conn.execute(
            "INSERT INTO practice_profiles (user_id, resume, resume_name, job_description, job_description_name, generated_json) "
            "VALUES (?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET resume = excluded.resume, resume_name = excluded.resume_name, "
            "job_description = excluded.job_description, job_description_name = excluded.job_description_name, "
            "generated_json = excluded.generated_json, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            (user_id, profile["resume"], profile["resume_name"], profile["job_description"], profile["job_description_name"],
             json.dumps(profile["generated"])))


def _public_profile(profile: dict[str, Any]) -> dict[str, str]:
    return {k: profile[k] for k in ("resume", "resume_name", "job_description", "job_description_name")}


def _find_question(request: Request, user_id: int, section_id: str, group_id: str, question_id: str) -> Question:
    course = curriculum()
    try:
        section = course.section(section_id)
    except KeyError:
        raise HTTPException(404, detail="Unknown section") from None
    if section.kind == "generated":
        for q in _profile(request, user_id)["generated"].get(f"{section_id}/{group_id}", []):
            if q["id"] == question_id:
                return Question.model_validate(q)
    elif (found := course.find(section_id, group_id, question_id)) is not None:
        return found
    raise HTTPException(404, detail="Unknown question")


def _progress(request: Request, user_id: int) -> dict[str, dict[str, Any]]:
    """Best result per question: {"section/group/question": {attempts, best, passed}}."""
    with closing(_conn(request)) as conn:
        rows = conn.execute(
            "SELECT section_id, group_id, question_id, COUNT(*), MAX(average), MAX(passed) FROM practice_attempts "
            "WHERE user_id = ? GROUP BY section_id, group_id, question_id", (user_id,)).fetchall()
    return {f"{s}/{g}/{q}": {"attempts": n, "best": round(best, 2), "passed": bool(passed)} for s, g, q, n, best, passed in rows}


@router.get("/course")
def get_course(request: Request, user_id: int = User) -> dict[str, Any]:
    data = curriculum().model_dump()
    profile = _profile(request, user_id)
    for section in data["sections"]:
        if section["kind"] == "generated":
            for group in section["groups"]:
                group["questions"] = profile["generated"].get(f"{section['id']}/{group['id']}", [])
    return {"course": data, "progress": _progress(request, user_id), "profile": _public_profile(profile)}


class ProfileText(BaseModel):
    resume: str = ""
    job_description: str = ""


@router.put("/profile")
def put_profile(body: ProfileText, request: Request, user_id: int = User) -> dict[str, str]:
    """Saves text typed or pasted into the fields. A field edited by hand no longer carries its file name."""
    old = _profile(request, user_id)
    _save_profile(request, user_id, resume=body.resume, job_description=body.job_description,
                  resume_name=old["resume_name"] if body.resume == old["resume"] else "",
                  job_description_name=old["job_description_name"] if body.job_description == old["job_description"] else "")
    return _public_profile(_profile(request, user_id))


class ImportedResume(BaseModel):
    resume: str
    resume_name: str
    previous: str


@router.put("/profile/resume")
def import_resume(body: ImportedResume, request: Request, user_id: int = User) -> dict[str, bool]:
    """Restore just the master resume, preserving the current role and questions."""
    if not body.resume.strip() or len(body.resume) > 40000 or len(body.resume_name) > 120:
        raise HTTPException(422, detail="Invalid resume or filename.")
    with closing(_conn(request)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT resume FROM practice_profiles WHERE user_id = ?", (user_id,)).fetchone()
        if (row[0] if row else "") != body.previous:
            raise HTTPException(409, detail="The master resume changed. Preview the file again.")
        conn.execute("INSERT INTO practice_profiles (user_id, resume, resume_name) VALUES (?,?,?) "
                     "ON CONFLICT(user_id) DO UPDATE SET resume=excluded.resume, resume_name=excluded.resume_name, "
                     "updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')", (user_id, body.resume, body.resume_name))
    return {"ok": True}


@router.post("/document")
def upload_document(request: Request, kind: Literal["resume", "job_description"] = Form(...), file: UploadFile = File(...),
                    user_id: int = User) -> dict[str, str]:
    """A resume or job description as PDF, Word (.docx) or text. Only the extracted text is kept, not the file."""
    name = (file.filename or "document")[:120]
    try:
        text = extract_text(name, file.file.read())
    except DocumentError as e:
        raise HTTPException(422, detail=str(e)) from e
    _save_profile(request, user_id, **{kind: text, f"{kind}_name": name})
    return _public_profile(_profile(request, user_id))


@router.get("/question-models")
def question_models(request: Request, user_id: int = User) -> dict[str, list[str]]:
    try:
        return {"models": coach.question_models(request.app.state.config)}
    except coach.CoachError as e:
        raise HTTPException(409, detail=str(e)) from e


@router.post("/generate/{section_id}/{group_id}")
def generate(section_id: str, group_id: str, request: Request, user_id: int = User, model: str = "") -> dict[str, Any]:
    """Writes this group's questions from the job description (never the resume: they are for the role). Replaces the
    group's previous questions."""
    course = curriculum()
    try:
        section = course.section(section_id)
    except KeyError:
        raise HTTPException(404, detail="Unknown section") from None
    group = next((g for g in section.groups if g.id == group_id), None)
    if section.kind != "generated" or group is None:
        raise HTTPException(404, detail="This group is not generated")
    profile = _profile(request, user_id)
    generated = profile["generated"]
    avoid = [q["text"] for name, qs in generated.items() if name != "_serial" for q in qs]
    serial = int(generated.get("_serial", 0)) + 1          # new ids, so progress on replaced questions is not inherited
    try:
        cfg = request.app.state.config
        if model:
            if model not in coach.question_models(cfg):
                raise coach.CoachError("The selected question model is unavailable.")
            cfg = cfg.model_copy(update={"coach": cfg.coach.model_copy(update={"model": model})})
        questions = coach.generate_questions(cfg, group, profile, avoid)
    except coach.CoachError as e:
        raise HTTPException(409, detail=str(e)) from e
    generated[f"{section_id}/{group_id}"] = [{**q.model_dump(), "id": f"{q.id}_v{serial}"} for q in questions]
    generated["_serial"] = serial
    _save_profile(request, user_id, generated=generated)
    return {"questions": generated[f"{section_id}/{group_id}"]}


def _transcribe(request: Request, data: bytes) -> tuple[str, list[delivery.Word]]:
    cfg = request.app.state.config
    if len(data) < 2000:
        raise HTTPException(422, detail="No audio was recorded. Check the microphone and try again.")
    try:
        return transcribe(data, model=cfg.practice.transcribe_model, device=cfg.practice.transcribe_device,
                          language=cfg.sophon.language)
    except Exception as e:  # decoding or model errors become one readable message
        log.exception("transcription failed")
        raise HTTPException(500, detail=f"Could not transcribe the answer: {e}") from e


def parse_words(raw: str) -> list[delivery.Word]:
    """Timed words sent back by the page after /transcribe. They are the person's own practice data, so the check is
    for shape and size, not for honesty."""
    try:
        items = json.loads(raw)
        words = [delivery.Word(str(w["text"])[:60], float(w["start"]), float(w["end"])) for w in items]
    except (ValueError, TypeError, KeyError):
        raise HTTPException(422, detail="The answer's words could not be read. Try again.") from None
    if len(words) > 3000 or any(not (0 <= w.start <= w.end <= 3600) for w in words):
        raise HTTPException(422, detail="The answer's words could not be read. Try again.")
    return words


@router.post("/transcribe")
def transcribe_now(request: Request, audio: UploadFile = File(...), _user: int = User) -> dict[str, Any]:
    """Speech to timed words, nothing stored. The page calls this as soon as you pause, so the wait that decides you have
    finished is spent transcribing; /attempt then takes the words instead of the audio."""
    text, words = _transcribe(request, audio.file.read())
    return {"text": text, "words": [{"text": w.text, "start": w.start, "end": w.end} for w in words]}


@router.post("/attempt")
def attempt(request: Request, section_id: str = Form(...), group_id: str = Form(...), question_id: str = Form(...),
            face: str = Form(""), words: str = Form(""), audio: UploadFile | None = File(None),
            user_id: int = User) -> dict[str, Any]:
    """One spoken answer: transcribe (unless the words were already made by /transcribe), measure delivery, score against
    the rubric, store, and return the feedback."""
    course = curriculum()
    question = _find_question(request, user_id, section_id, group_id, question_id)
    section = course.section(section_id)
    rubric = course.rubrics[section.rubric]
    cfg = request.app.state.config
    if words:
        timed = parse_words(words)
        text = "".join(w.text for w in timed).strip()
    elif audio is not None:
        text, timed = _transcribe(request, audio.file.read())
    else:
        raise HTTPException(422, detail="No audio was recorded. Check the microphone and try again.")
    words = timed  # type: ignore[assignment]
    spoken = delivery.analyse(words, question.target_seconds)
    if spoken["words"] < 5:
        raise HTTPException(422, detail="I could not hear an answer. Speak after pressing Answer, then press Done.")

    where = "user_id = ? AND section_id = ? AND group_id = ? AND question_id = ?"
    ids = (user_id, section_id, group_id, question_id)
    with closing(_conn(request)) as conn:
        last = conn.execute(f"SELECT attempt_no, feedback_json, average FROM practice_attempts WHERE {where} "
                            "ORDER BY attempt_no DESC LIMIT 1", ids).fetchone()
    attempt_no = last[0] + 1 if last else 1
    previous = json.loads(last[1]) if last else None
    try:
        feedback = coach.evaluate(cfg, section_title=section.title, question=question, rubric=rubric, transcript=text,
                                  delivery=spoken, attempt=attempt_no, pass_average=course.pass_average, previous=previous,
                                  profile=_profile(request, user_id))
    except coach.CoachError as e:
        raise HTTPException(409, detail=str(e)) from e

    try:
        face_summary = json.loads(face) if face else None
    except json.JSONDecodeError:
        face_summary = None
    presence = delivery.presence_score(face_summary)
    scores = [{"id": c.id, "title": c.title, "score": feedback["scores"][c.id]} for c in rubric.criteria]
    scores.append({"id": "delivery", "title": "Delivery", "score": spoken["score"]})
    if presence:
        scores.append({"id": "presence", "title": "Eye contact and presence", "score": presence[0]})
    average = round(sum(s["score"] for s in scores) / len(scores), 2)
    passed = average >= course.pass_average
    with closing(_conn(request)) as conn, conn:
        conn.execute(
            "INSERT INTO practice_attempts (user_id, section_id, group_id, question_id, question_text, attempt_no, transcript, "
            "seconds, scores_json, average, passed, delivery_json, face_json, feedback_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (*ids, question.text, attempt_no, text, spoken["seconds"], json.dumps(scores), average, int(passed),
             json.dumps(spoken), json.dumps(face_summary), json.dumps(feedback)))
    return {
        "attempt": attempt_no, "max_attempts": course.max_attempts, "pass_average": course.pass_average,
        "transcript": text, "scores": scores, "average": average, "passed": passed,
        "previous_average": last[2] if last else None,
        "strengths": feedback["strengths"], "improvements": feedback["improvements"], "example": feedback["example"],
        "spoken": feedback["spoken"], "delivery": spoken, "presence_notes": presence[1] if presence else [],
    }


class Say(BaseModel):
    text: str


@router.post("/say")
async def say(body: Say, request: Request, user_id: int = User) -> dict[str, Any]:
    """The interviewer says this aloud (question or feedback). Any speech in progress is cut first."""
    cfg, neural = request.app.state.config, request.app.state.neural
    text = body.text.strip()
    if not text:
        raise HTTPException(422, detail="Nothing to say")
    if not neural.connected:
        raise HTTPException(409, detail="The interviewer is not running.")
    p = cfg.practice
    try:
        pcm, rate = await asyncio.to_thread(tts.synthesise, text[:1200], cfg.paths.resolve(p.tts_dir), p.tts_voice, p.tts_speed)
    except Exception as e:  # download or model problems become one readable message
        log.exception("speech synthesis failed")
        raise HTTPException(500, detail=f"Could not make the interviewer's voice: {e}") from e
    await neural.interrupt()
    neural.play_pcm(pcm, rate)
    return {"ok": True, "seconds": round(len(pcm) / 2 / rate, 1)}


@router.get("/models")
def models(request: Request, _user: int = Depends(current_user)) -> dict[str, Any]:
    """What is doing each job right now, in plain terms, for the Models screen."""
    cfg = request.app.state.config
    local = "127.0.0.1" in cfg.coach.base_url or "localhost" in cfg.coach.base_url
    return {
        "coach": {"model": coach.model_name(cfg), "where": "This computer" if local else cfg.coach.base_url},
        "transcription": {"model": f"Whisper {cfg.practice.transcribe_model}", "where": "This computer"},
        "interviewer": {"model": "SoulX-FlashHead Lite", "where": "This computer"},
        # One voice for the person; two engines speak it (Kokoro reads the coach's text, the conversation model clones it).
        "speech": {"model": f"{cfg.sophon.voice.capitalize()} (Kokoro {cfg.practice.tts_voice} in practice, cloned for live conversation)",
                   "where": "This computer"},
        "voice": ({"model": cfg.sophon.local_model, "where": "This computer"} if cfg.sophon.source == "local"
                  else {"model": cfg.sophon.model_repo, "where": "Rented GPU (Vast)"}),
    }
