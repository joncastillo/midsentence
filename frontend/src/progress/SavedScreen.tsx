import { Icon } from "../Icons";
import { Panes } from "../Panes";
import { SavedChat } from "./SavedChat";
import { AnswerTrackers, DeliveryGauges, KeepChange, ScoreBoard } from "../practice/FeedbackVisual";
import { practiceApi, type AttemptResult, type Course } from "../practice/practiceApi";
import { GENERIC_SECTIONS, practiseAgain } from "../practice/practiseAgain";
import { useEffect, useRef, useState, type ReactNode } from "react";

type Score = { id: string; title: string; score: number };
type Answer = {
  id: number;
  section?: string; // the course section it was asked in
  group?: string;
  question_id?: string;
  replaced?: boolean; // Regenerate wrote other questions since: this one can no longer be practised
  question: string;
  attempt: number;
  text: string;
  written: boolean;
  scores: Score[];
  average: number;
  passed: boolean;
  strengths: string[];
  improvements: string[];
  example: string;
  delivery?: AttemptResult["delivery"] | null;
  face?: Parameters<typeof AnswerTrackers>[0]["face"];
  at: string;
};
type Interview = {
  id: number;
  turns: { role: "candidate" | "interviewer"; text: string }[];
  review: string;
  at: string;
};
const GENERIC = GENERIC_SECTIONS;
type Saved = { answers: Answer[]; interviews: Interview[] };
type Pick = { kind: "answer" | "interview"; id: number };

const day = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const PASS = 4; // config/curriculum.yaml pass_average
const tone = (score: number) =>
  score >= 4 ? "good" : score >= 3 ? "fair" : "low";

/** A branch's attempts. More than fit: drag them sideways (mouse or finger); it opens at the newest. A drag is not a click. */
function Tries({ children }: { children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const count = Array.isArray(children) ? children.length : 1;
  const mark = () => {
    const el = box.current;
    if (el) setMore({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    mark();
  }, [count]); // only when an attempt is added or removed: picking a node must not move the branch
  return (
    <span
      ref={box}
      className={`graph-tries ${more.left ? "more-left" : ""} ${more.right ? "more-right" : ""}`}
      onScroll={mark}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") drag.current = { x: e.clientX, left: box.current?.scrollLeft ?? 0, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !box.current) return;
        if (!d.moved && Math.abs(e.clientX - d.x) > 4) {
          d.moved = true;
          box.current.setPointerCapture(e.pointerId); // keep following the mouse outside the branch
        }
        if (d.moved) box.current.scrollLeft = d.left - (e.clientX - d.x);
      }}
      onPointerUp={() => setTimeout(() => (drag.current = null), 0)}
      onPointerCancel={() => (drag.current = null)}
      onClickCapture={(e) => {
        if (drag.current?.moved) (e.stopPropagation(), e.preventDefault());
      }}
    >
      {children}
    </span>
  );
}

/** Everything you have said or written: a list on the left, the chosen one on the right with its scores and the coach's comments. */
export function SavedScreen() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [part, setPart] = useState<"generic" | "custom">("generic");
  const [sure, setSure] = useState(false); // Delete has been pressed once
  const [reading, setReading] = useState(false); // phone: the detail covers the list
  const [course, setCourse] = useState<Course | null>(null); // only for the sections' and groups' titles and order
  const [shut, setShut] = useState<Set<string>>(new Set()); // sections folded away

  useEffect(() => {
    practiceApi.course().then((r) => setCourse(r.course)).catch(() => undefined);
  }, []);

  useEffect(() => {
    fetch("/api/saved", { credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok)
          return setError(
            r.status === 404
              ? "Saved answers are kept on the website only."
              : "Your saved answers could not be loaded.",
          );
        const s = (await r.json()) as Saved;
        setSaved(s);
        setPick(
          s.answers[0]
            ? { kind: "answer", id: s.answers[0].id }
            : s.interviews[0]
              ? { kind: "interview", id: s.interviews[0].id }
              : null,
        );
      })
      .catch(() => setError("Your saved answers could not be loaded."));
  }, []);

  const choose = (p: Pick) => {
    setPick(p);
    setSure(false);
    setReading(true);
  };
  const remove = async () => {
    if (!pick || !saved) return;
    if (!sure) return setSure(true);
    setSure(false);
    const r = await fetch("/api/saved/delete", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pick),
    });
    if (!r.ok && r.status !== 404)
      return setError("That could not be deleted.");
    setSaved({
      answers:
        pick.kind === "answer"
          ? saved.answers.filter((a) => a.id !== pick.id)
          : saved.answers,
      interviews:
        pick.kind === "interview"
          ? saved.interviews.filter((i) => i.id !== pick.id)
          : saved.interviews,
    });
    setPick(null);
    setReading(false);
  };

  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!saved)
    return (
      <p className="muted" role="status">
        Loading...
      </p>
    );
  const answer =
    pick?.kind === "answer"
      ? saved.answers.find((a) => a.id === pick.id)
      : undefined;
  const interview =
    pick?.kind === "interview"
      ? saved.interviews.find((i) => i.id === pick.id)
      : undefined;
  const is = (kind: Pick["kind"], id: number) =>
    pick?.kind === kind && pick.id === id;
  // One branch a question, most recently practised first; its attempts in the order they were made.
  // Two lists (user, 2026-12-11): the fixed course, and the questions written for this person and job.
  const answers = saved.answers.filter((a) => GENERIC.has(a.section ?? "") === (part === "generic"));
  const byQuestion = new Map<string, Answer[]>();
  for (const a of answers) byQuestion.set(a.question, [...(byQuestion.get(a.question) ?? []), a]);
  const branches = [...byQuestion.entries()]
    .map(([question, tries]) => ({ question, tries: [...tries].sort((x, y) => x.at.localeCompare(y.at)) }))
    .sort((x, y) => y.tries[y.tries.length - 1].at.localeCompare(x.tries[x.tries.length - 1].at));
  // By category (user, 2026-12-14): section, then group, in the course's order; ones the course no longer has go last,
  // named from their ids. A question's newest attempt decides where it sits.
  const named = (id: string) => (id ? id.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Other");
  const sectionAt = (id: string) => {
    const i = course?.sections.findIndex((x) => x.id === id) ?? -1;
    return i < 0 ? 999 : i;
  };
  const sections = new Map<string, Map<string, typeof branches>>();
  for (const b of branches) {
    const last = b.tries[b.tries.length - 1];
    const groups = sections.get(last.section ?? "") ?? new Map<string, typeof branches>();
    groups.set(last.group ?? "", [...(groups.get(last.group ?? "") ?? []), b]);
    sections.set(last.section ?? "", groups);
  }
  const categories = [...sections.entries()]
    .sort(([a], [b]) => sectionAt(a) - sectionAt(b) || a.localeCompare(b))
    .map(([sid, groups]) => {
      const sec = course?.sections.find((x) => x.id === sid);
      const groupAt = (id: string) => {
        const i = sec?.groups.findIndex((g) => g.id === id) ?? -1;
        return i < 0 ? 999 : i;
      };
      return {
        id: sid,
        title: sec?.title ?? named(sid),
        groups: [...groups.entries()]
          .sort(([a], [b]) => groupAt(a) - groupAt(b) || a.localeCompare(b))
          .map(([gid, list]) => ({ id: gid, title: sec?.groups.find((g) => g.id === gid)?.title ?? named(gid), branches: list })),
      };
    });
  const fold = (id: string) =>
    setShut((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const passed = answers.filter((a) => a.passed).length;
  const mean = answers.length
    ? answers.reduce((n, a) => n + a.average, 0) / answers.length
    : 0;

  return (
    <div className={`saved ${reading ? "is-reading" : ""}`}>
      <aside
        className="panel saved-list"
        aria-label="Saved answers and interviews"
      >
        <p className="saved-split" role="tablist" aria-label="Which questions">
          {([["generic", "Generic"], ["custom", "Bespoke"]] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={part === id} className={part === id ? "active" : ""} onClick={() => setPart(id)}>
              {label}
            </button>
          ))}
        </p>
        <p className="saved-totals">
          <span>
            <b>{answers.length}</b> answers
          </span>
          <span>
            <b>{passed}</b> passed
          </span>
          <span>
            <b>{mean ? mean.toFixed(1) : "-"}</b> average
          </span>
        </p>
        {saved.interviews.length > 0 && <h4>Interviews</h4>}
        {saved.interviews.map((i) => (
          <button
            key={`i${i.id}`}
            className={`saved-item ${is("interview", i.id) ? "active" : ""}`}
            onClick={() => choose({ kind: "interview", id: i.id })}
          >
            <span className="saved-title">
              {i.turns
                .find((t) => t.role === "interviewer")
                ?.text.slice(0, 80) || "Interview"}
            </span>
            <span className="saved-meta">
              {day(i.at)} |{" "}
              {i.turns.filter((t) => t.role === "candidate").length} answers
            </span>
          </button>
        ))}
        <h4>Questions and your attempts</h4>
        {!answers.length && (
          <p className="muted small-text">
            Each answer you give in Practice, spoken or written, is saved here
            with its scores.
          </p>
        )}
        {/* By category, then a graph: each question is a first node, and every attempt at it follows along its branch, oldest first. */}
        {categories.map((c) => {
          const open = !shut.has(c.id);
          const passedHere = c.groups.reduce((n, g) => n + g.branches.filter((b) => b.tries.some((a) => a.passed)).length, 0);
          return (
            <section key={c.id} className="saved-cat">
              <button className="saved-cat-head" aria-expanded={open} onClick={() => fold(c.id)}>
                <span className="saved-cat-title">{c.title}</span>
                <span className="saved-cat-count">
                  {c.groups.reduce((n, g) => n + g.branches.length, 0)} questions | {passedHere} passed
                </span>
              </button>
              {open &&
                c.groups.map((g) => (
                  <div key={g.id} className="saved-group">
                    {(c.groups.length > 1 || g.title !== c.title) && <h5>{g.title}</h5>}
        <div className="graph" role="tree" aria-label={`${g.title}: questions and your attempts at each`}>
          {g.branches.map((b) => (
            <div key={b.question} className={`graph-row ${b.tries.every((a) => a.replaced) ? "replaced" : ""}`} role="treeitem" aria-label={b.tries.every((a) => a.replaced) ? `${b.question} (replaced)` : b.question}>
              <button
                className={`node node-q ${b.tries.some((a) => is("answer", a.id)) ? "active" : ""} ${b.tries.some((a) => a.passed) ? "passed" : ""}`}
                title={b.tries.every((a) => a.replaced) ? `${b.question}\n(replaced by Regenerate: it cannot be practised any more)` : b.question}
                onClick={() => choose({ kind: "answer", id: b.tries[b.tries.length - 1].id })}
              >
                {b.question}
              </button>
              <Tries>
                {b.tries.map((a) => (
                  <button
                    key={a.id}
                    className={`node node-a ${tone(a.average)} ${is("answer", a.id) ? "active" : ""}`}
                    title={`Attempt ${a.attempt}, ${day(a.at)}, ${a.written ? "written" : "spoken"}${a.passed ? ", passed" : ""}`}
                    aria-label={`Attempt ${a.attempt}: ${a.average.toFixed(1)} out of 5${a.passed ? ", passed" : ""}`}
                    onClick={() => choose({ kind: "answer", id: a.id })}
                  >
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      {a.written ? (
                        <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />
                      ) : (
                        <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
                      )}
                    </svg>
                    {a.average.toFixed(1)}
                  </button>
                ))}
              </Tries>
            </div>
          ))}
        </div>
                  </div>
                ))}
            </section>
          );
        })}
      </aside>

      <div className="saved-detail" aria-live="polite">
        <button className="link saved-back" onClick={() => setReading(false)}>
          <Icon name="back" />
          Back to all saved
        </button>
        {!answer && !interview && (
          <p className="panel muted">
            Choose an answer or an interview to read it again.
          </p>
        )}
        {answer && (
          <Panes
            key={`a${answer.id}`}
            label="Parts of this answer"
            keep // the chat survives a look at another tab
            items={[
              {
                id: "scores",
                label: "Scores",
                node: (
                  <section className="panel">
                    <p className="eyebrow">
                      {day(answer.at)} | {answer.written ? "written" : "spoken"} | attempt {answer.attempt}
                    </p>
                    <h3>{answer.question}</h3>
                    {answer.replaced && (
                      <p className="saved-replaced">This question was replaced when the questions were regenerated, so it cannot be practised again. Your answer and scores stay here.</p>
                    )}
                    {!answer.replaced && answer.section && answer.group && answer.question_id && (
                      <button
                        className="primary practise-again"
                        title="Opens this question in its tab and starts it straight away"
                        onClick={() => practiseAgain({ section: answer.section!, group: answer.group!, question: answer.question_id! })}
                      >
                        Practise this question
                      </button>
                    )}
                    <ScoreBoard scores={answer.scores} average={answer.average} pass={PASS} passed={answer.passed} history={(saved?.answers ?? []).filter((a) => a.question === answer.question && a.attempt <= answer.attempt).sort((a, b) => a.attempt - b.attempt).map((a) => a.average)} />
                  </section>
                ),
              },
              { id: "answer", label: "Answer", node: <section className="panel"><p className="saved-you">{answer.text}</p></section> },
              !answer.written && answer.delivery && {
                id: "delivery",
                label: "Delivery",
                node: (
                  <section className="panel">
                    <DeliveryGauges delivery={answer.delivery} />
                    <AnswerTrackers delivery={answer.delivery} face={answer.face} />
                  </section>
                ),
              },
              (answer.strengths.length > 0 || answer.improvements.length > 0) && {
                id: "feedback",
                label: "Feedback",
                node: <section className="panel"><KeepChange strengths={answer.strengths} improvements={answer.improvements} passed={answer.passed} example={answer.example} /></section>,
              },
              { id: "chat", label: "Chat about this", node: <SavedChat kind="answer" id={answer.id} /> },
            ]}
          />
        )}
        {interview && (
          <Panes
            key={`i${interview.id}`}
            label="Parts of this interview"
            keep // the chat survives a look at another tab
            items={[
              {
                id: "talk",
                label: "Conversation",
                node: (
                  <section className="panel">
                    <p className="eyebrow">Interview | {day(interview.at)}</p>
                    <div className="saved-talk">
                      {interview.turns.map((t, n) => (
                        <p key={n} className={t.role === "candidate" ? "saved-you" : "saved-her"}>
                          <b>{t.role === "candidate" ? "You" : "Interviewer"}</b>
                          {t.text}
                        </p>
                      ))}
                    </div>
                  </section>
                ),
              },
              !!interview.review && { id: "review", label: "How it went", node: <section className="panel"><p className="saved-review">{interview.review}</p></section> },
              { id: "chat", label: "Chat about this", node: <SavedChat kind="interview" id={interview.id} /> },
            ]}
          />
        )}
        {(answer || interview) && (
          <p className="saved-delete">
            <button
              className="danger"
              onClick={() => void remove()}
              onBlur={() => setSure(false)}
            >
              {sure ? "Press again to delete" : "Delete"}
            </button>
            {sure && answer && (
              <span className="muted small-text">
                {" "}
                It also leaves your progress for that question.
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
