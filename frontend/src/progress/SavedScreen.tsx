import { Panes } from "../Panes";
import { useEffect, useState } from "react";

type Score = { id: string; title: string; score: number };
type Answer = {
  id: number;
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
  at: string;
};
type Interview = {
  id: number;
  turns: { role: "candidate" | "interviewer"; text: string }[];
  review: string;
  at: string;
};
type Saved = { answers: Answer[]; interviews: Interview[] };
type Pick = { kind: "answer" | "interview"; id: number };

const day = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const tone = (score: number) =>
  score >= 4 ? "good" : score >= 3 ? "fair" : "low";

/** One score out of five as a bar. */
function Bar({ title, score }: Score) {
  return (
    <div className="score-bar">
      <span>{title}</span>
      <span className="score-track" role="img" aria-label={`${score} out of 5`}>
        <i
          className={tone(score)}
          style={{ width: `${Math.max(4, (score / 5) * 100)}%` }}
        />
      </span>
      <b>{score.toFixed(1).replace(".0", "")}</b>
    </div>
  );
}

/** Everything you have said or written: a list on the left, the chosen one on the right with its scores and the coach's comments. */
export function SavedScreen() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [sure, setSure] = useState(false); // Delete has been pressed once
  const [reading, setReading] = useState(false); // phone: the detail covers the list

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
  const byQuestion = new Map<string, Answer[]>();
  for (const a of saved.answers) byQuestion.set(a.question, [...(byQuestion.get(a.question) ?? []), a]);
  const branches = [...byQuestion.entries()]
    .map(([question, tries]) => ({ question, tries: [...tries].sort((x, y) => x.at.localeCompare(y.at)) }))
    .sort((x, y) => y.tries[y.tries.length - 1].at.localeCompare(x.tries[x.tries.length - 1].at));
  const passed = saved.answers.filter((a) => a.passed).length;
  const mean = saved.answers.length
    ? saved.answers.reduce((n, a) => n + a.average, 0) / saved.answers.length
    : 0;

  return (
    <div className={`saved ${reading ? "is-reading" : ""}`}>
      <aside
        className="panel saved-list"
        aria-label="Saved answers and interviews"
      >
        <p className="saved-totals">
          <span>
            <b>{saved.answers.length}</b> answers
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
        {!saved.answers.length && (
          <p className="muted small-text">
            Each answer you give in Practice, spoken or written, is saved here
            with its scores.
          </p>
        )}
        {/* A graph: each question is a first node, and every attempt at it follows along its branch, oldest first. */}
        <div className="graph" role="tree" aria-label="Questions and your attempts at each">
          {branches.map((b) => (
            <div key={b.question} className="graph-row" role="treeitem" aria-label={b.question}>
              <button
                className={`node node-q ${b.tries.some((a) => is("answer", a.id)) ? "active" : ""} ${b.tries.some((a) => a.passed) ? "passed" : ""}`}
                title={b.question}
                onClick={() => choose({ kind: "answer", id: b.tries[b.tries.length - 1].id })}
              >
                {b.question}
              </button>
              <span className="graph-tries">
                {b.tries.map((a) => (
                  <button
                    key={a.id}
                    className={`node node-a ${tone(a.average)} ${is("answer", a.id) ? "active" : ""}`}
                    title={`Attempt ${a.attempt}, ${day(a.at)}, ${a.written ? "written" : "spoken"}${a.passed ? ", passed" : ""}`}
                    aria-label={`Attempt ${a.attempt}: ${a.average.toFixed(1)} out of 5${a.passed ? ", passed" : ""}`}
                    onClick={() => choose({ kind: "answer", id: a.id })}
                  >
                    {a.average.toFixed(1)}
                  </button>
                ))}
              </span>
            </div>
          ))}
        </div>
      </aside>

      <div className="saved-detail" aria-live="polite">
        <button className="link saved-back" onClick={() => setReading(false)}>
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
                    <div className="saved-scoreboard">
                      <div className={`saved-average ${tone(answer.average)}`}>
                        <b>{answer.average.toFixed(1)}</b>
                        <span>{answer.passed ? "Passed" : "out of 5"}</span>
                      </div>
                      <div className="score-bars">
                        {answer.scores.map((s) => (
                          <Bar key={s.id} {...s} />
                        ))}
                      </div>
                    </div>
                  </section>
                ),
              },
              { id: "answer", label: "Answer", node: <section className="panel"><p className="saved-you">{answer.text}</p></section> },
              answer.strengths.length > 0 && {
                id: "worked",
                label: "Worked",
                node: <section className="panel"><ul>{answer.strengths.map((t) => <li key={t}>{t}</li>)}</ul></section>,
              },
              answer.improvements.length > 0 && {
                id: "change",
                label: "Change",
                node: <section className="panel"><ul>{answer.improvements.map((t) => <li key={t}>{t}</li>)}</ul></section>,
              },
              !!answer.example && { id: "example", label: "Stronger", node: <section className="panel"><p className="saved-example">{answer.example}</p></section> },
            ]}
          />
        )}
        {interview && (
          <Panes
            key={`i${interview.id}`}
            label="Parts of this interview"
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
