import { BarChart3, Check, CircleHelp, Plus, Share2, ThumbsUp, Timer as TimerIcon, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type ActivityView, LIMITS, type PollView, clockLeft, pollSummary } from "../../shared/activity";
import { playChime } from "../media/chime";
import type { RoomSocket } from "../room/useRoomSocket";
import "./activities.css";
import { BreakoutTab } from "./Breakout";

type Sub = "polls" | "qa" | "timer" | "rooms";

// Open polls you haven't answered yet: the number on the Activities button.
export function pendingPolls(a: ActivityView) {
  return a.polls.filter((p) => p.open && p.mine === null).length;
}

export function ActivitiesPane({ rs, isHost, canAsk, selfPid = "" }: { rs: RoomSocket; isHost: boolean; canAsk: boolean; selfPid?: string }) {
  // Breakout rooms are for hosts in a main room (no rooms inside rooms).
  const roomsTab = isHost && !rs.room?.parent;
  const a = rs.activity;
  const [sub, setSub] = useState<Sub>(() => (a.timer && !a.polls.length ? "timer" : "polls"));
  const act = (msg: Record<string, unknown>) => rs.send({ t: "act", ...msg });
  const openQs = a.questions.filter((q) => !q.answered).length;
  return (
    <div className="panel-body acts">
      <div className={`seg acts-seg ${roomsTab ? "four" : ""}`} role="group" aria-label="Activities">
        <button type="button" aria-pressed={sub === "polls"} onClick={() => setSub("polls")}>
          Polls{pendingPolls(a) ? <span className="acts-dot" aria-label="new" /> : null}
        </button>
        <button type="button" aria-pressed={sub === "qa"} onClick={() => setSub("qa")}>
          Q&amp;A{openQs ? <span className="acts-num">{openQs}</span> : null}
        </button>
        <button type="button" aria-pressed={sub === "timer"} onClick={() => setSub("timer")}>
          Timer{a.timer ? <span className="acts-dot" aria-label="running" /> : null}
        </button>
        {roomsTab && (
          <button type="button" aria-pressed={sub === "rooms"} onClick={() => setSub("rooms")}>
            Rooms{rs.room?.breakout ? <span className="acts-dot" aria-label="open" /> : null}
          </button>
        )}
      </div>
      {sub === "polls" && <Polls polls={a.polls} isHost={isHost} act={act} toChat={(text) => rs.send({ t: "chat", text })} />}
      {sub === "qa" && <Questions a={a} isHost={isHost} canAsk={canAsk} act={act} />}
      {sub === "timer" && <TimerTab a={a} isHost={isHost} skew={rs.clockSkew} act={act} />}
      {sub === "rooms" && roomsTab && <BreakoutTab rs={rs} selfPid={selfPid} />}
    </div>
  );
}

function Empty({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="panel-empty">
      <span className="empty-ring">{icon}</span>
      <p className="muted">{children}</p>
    </div>
  );
}

// ---------- polls ----------

function NewPoll({ act, onDone }: { act: (m: Record<string, unknown>) => void; onDone: () => void }) {
  const [q, setQ] = useState("");
  // Each option keeps its own id so removing one from the middle doesn't move typing focus to its neighbour.
  const nextId = useRef(2);
  const [options, setOptions] = useState([
    { id: 0, text: "" },
    { id: 1, text: "" },
  ]);
  const filled = options.map((o) => o.text.trim()).filter(Boolean);
  const dupes = new Set(filled.map((o) => o.toLowerCase())).size !== filled.length;
  const ok = q.trim() && filled.length >= 2 && !dupes;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    act({ op: "poll", q, options: filled });
    onDone();
  };
  return (
    <form className="set-section acts-form" onSubmit={submit}>
      <label className="field">
        <span className="small muted">Question</span>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} maxLength={LIMITS.pollQ} placeholder="What should we decide?"
          // biome-ignore lint/a11y/noAutofocus: the form opens because the person just pressed New poll, so the question box is where they expect to type
          autoFocus
        />
      </label>
      <div className="acts-options">
        {options.map((o, i) => (
          <div className="acts-option" key={o.id}>
            <input
              className="input"
              value={o.text}
              maxLength={LIMITS.option}
              placeholder={`Option ${i + 1}`}
              aria-label={`Option ${i + 1}`}
              onChange={(e) => setOptions((all) => all.map((x) => (x.id === o.id ? { ...x, text: e.target.value } : x)))}
            />
            {options.length > 2 && (
              <button type="button" className="icon-btn" aria-label={`Remove option ${i + 1}`} onClick={() => setOptions((all) => all.filter((x) => x.id !== o.id))}>
                <X size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
      {dupes && <span className="small acts-warn">Two options say the same thing.</span>}
      <div className="acts-row">
        {options.length < LIMITS.options && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOptions((all) => [...all, { id: nextId.current++, text: "" }])}>
            <Plus size={14} /> Add option
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn btn-sm" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={!ok}>
          Launch
        </button>
      </div>
    </form>
  );
}

function PollCard({ p, isHost, act, toChat }: { p: PollView; isHost: boolean; act: (m: Record<string, unknown>) => void; toChat: (t: string) => void }) {
  // People see results once they vote or the poll closes; hosts always do.
  const showResults = isHost || p.mine !== null || !p.open;
  const top = Math.max(...p.counts);
  return (
    <section className="set-section acts-poll" aria-label={`Poll: ${p.q}`}>
      <div className="acts-head">
        <strong>{p.q}</strong>
        <span className={`chip ${p.open ? "chip-live" : ""}`}>{p.open ? "Open" : "Closed"}</span>
      </div>
      <div className="acts-choices" role="radiogroup" aria-label={p.q}>
        {p.options.map((o, i) => {
          const pct = p.total ? Math.round((p.counts[i] / p.total) * 100) : 0;
          const picked = p.mine === i;
          return (
            <button type="button"
              key={o}
              role="radio"
              aria-checked={picked}
              className={`acts-choice ${picked ? "picked" : ""} ${showResults && p.counts[i] === top && top > 0 ? "lead" : ""}`}
              disabled={!p.open}
              onClick={() => act({ op: "vote", id: p.id, option: i })}
            >
              {showResults && <span className="acts-fill" style={{ width: `${pct}%` }} aria-hidden="true" />}
              <span className="acts-choice-text">
                {picked && <Check size={14} />} {o}
              </span>
              {showResults && (
                <span className="acts-pct">
                  {pct}% <span className="muted">({p.counts[i]})</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="acts-row small muted">
        <span>
          {p.total} vote{p.total === 1 ? "" : "s"} · by {p.by}
          {p.open && p.mine === null && !isHost ? " · Tap an answer to vote" : ""}
        </span>
      </div>
      {isHost && (
        <div className="acts-row">
          <button type="button" className="btn btn-sm" onClick={() => act({ op: "pollOpen", id: p.id, on: !p.open })}>
            {p.open ? "Close poll" : "Reopen"}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => toChat(`Poll results: ${pollSummary(p)}`)}>
            <Share2 size={14} /> Post results
          </button>
          <span className="grow" />
          <button type="button" className="icon-btn" onClick={() => act({ op: "pollRemove", id: p.id })} aria-label={`Delete the poll ${p.q}`} title="Delete poll">
            <Trash2 size={16} />
          </button>
        </div>
      )}
    </section>
  );
}

function Polls({ polls, isHost, act, toChat }: { polls: PollView[]; isHost: boolean; act: (m: Record<string, unknown>) => void; toChat: (t: string) => void }) {
  const [making, setMaking] = useState(false);
  return (
    <>
      {isHost && !making && (
        <button type="button" className="btn btn-primary acts-new" onClick={() => setMaking(true)}>
          <Plus size={16} /> New poll
        </button>
      )}
      {isHost && making && <NewPoll act={act} onDone={() => setMaking(false)} />}
      {polls.length === 0 && !making && <Empty icon={<BarChart3 size={26} />}>{isHost ? "Ask everyone a quick question and see the answers live." : "No polls yet. When a host starts one, it shows up here."}</Empty>}
      {[...polls].reverse().map((p) => (
        <PollCard key={p.id} p={p} isHost={isHost} act={act} toChat={toChat} />
      ))}
    </>
  );
}

// ---------- questions ----------

function Questions({ a, isHost, canAsk, act }: { a: ActivityView; isHost: boolean; canAsk: boolean; act: (m: Record<string, unknown>) => void }) {
  const [text, setText] = useState("");
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    act({ op: "ask", text });
    setText("");
  };
  return (
    <>
      {canAsk ? (
        <form className="acts-ask" onSubmit={ask}>
          <label className="sr-only" htmlFor="ask-q">
            Ask a question
          </label>
          <textarea id="ask-q" className="input" rows={2} value={text} maxLength={LIMITS.question} placeholder="Ask a question" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && ask(e)} />
          <button className="btn btn-sm btn-primary" type="submit" disabled={!text.trim()}>
            Ask
          </button>
        </form>
      ) : (
        <p className="small muted acts-off">The host turned off chat, so new questions are off too.</p>
      )}
      {a.questions.length === 0 && <Empty icon={<CircleHelp size={26} />}>No questions yet. Upvote the ones you want answered and the host sees them in order.</Empty>}
      {a.questions.map((q) => (
        <article className={`acts-q ${q.answered ? "done" : ""}`} key={q.id}>
          <button type="button" className={`acts-up ${q.upped ? "on" : ""}`} onClick={() => act({ op: "upvote", id: q.id })} disabled={q.mine || q.answered} aria-pressed={q.upped} aria-label={`${q.upped ? "Remove your upvote" : "Upvote"}, ${q.ups} so far`}>
            <ThumbsUp size={15} />
            <span>{q.ups}</span>
          </button>
          <div className="acts-q-main">
            <p>{q.text}</p>
            <span className="small muted">
              {q.mine ? "You" : q.name}
              {q.answered ? " · Answered" : ""}
            </span>
          </div>
          <div className="acts-q-tools">
            {isHost && (
              <button type="button" className="icon-btn" onClick={() => act({ op: "answered", id: q.id, on: !q.answered })} aria-label={q.answered ? "Mark as not answered" : "Mark as answered"} title={q.answered ? "Not answered" : "Answered"}>
                <Check size={16} />
              </button>
            )}
            {(isHost || q.mine) && (
              <button type="button" className="icon-btn" onClick={() => act({ op: "unask", id: q.id })} aria-label="Delete question" title="Delete">
                <Trash2 size={16} />
              </button>
            )}
          </div>
        </article>
      ))}
    </>
  );
}

// ---------- timer ----------

export function useCountdown(endsAt: number | null, skew: number) {
  const [left, setLeft] = useState(() => (endsAt ? endsAt - (Date.now() + skew) : 0));
  useEffect(() => {
    if (!endsAt) return;
    const tick = () => setLeft(endsAt - (Date.now() + skew));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [endsAt, skew]);
  return endsAt ? left : 0;
}

const PRESETS = [1, 3, 5, 10, 15];

function TimerTab({ a, isHost, skew, act }: { a: ActivityView; isHost: boolean; skew: number; act: (m: Record<string, unknown>) => void }) {
  const left = useCountdown(a.timer?.endsAt ?? null, skew);
  const [mins, setMins] = useState("5");
  const [label, setLabel] = useState("");
  const start = (m: number) => act({ op: "timer", secs: Math.round(m * 60), label });
  const custom = Number(mins);
  const customOk = Number.isFinite(custom) && custom * 60 >= LIMITS.timerMin && custom * 60 <= LIMITS.timerMax;
  return (
    <>
      {a.timer ? (
        <section className="set-section acts-clock" aria-live="off">
          <span className="small muted">{a.timer.label || `Timer from ${a.timer.by}`}</span>
          <strong className={left <= 0 ? "up" : ""}>{left > 0 ? clockLeft(left) : "Time's up"}</strong>
          <div className="acts-bar" aria-hidden="true">
            <span style={{ width: `${Math.max(0, Math.min(100, (left / (a.timer.secs * 1000)) * 100))}%` }} />
          </div>
          {isHost && (
            <button type="button" className="btn btn-sm" onClick={() => act({ op: "timerStop" })}>
              {left > 0 ? "Stop timer" : "Clear"}
            </button>
          )}
        </section>
      ) : (
        !isHost && <Empty icon={<TimerIcon size={26} />}>No timer running. A host can start one for breaks or time-boxed talks; everyone sees the same countdown.</Empty>
      )}
      {isHost && (
        <section className="set-section">
          <label className="field">
            <span className="small muted">Label (optional)</span>
            <input className="input" value={label} maxLength={LIMITS.label} placeholder="Break, Demo, Q&A" onChange={(e) => setLabel(e.target.value)} />
          </label>
          <div className="acts-presets">
            {PRESETS.map((m) => (
              <button type="button" key={m} className="btn btn-sm" onClick={() => start(m)}>
                {m} min
              </button>
            ))}
          </div>
          <form
            className="acts-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (customOk) start(custom);
            }}
          >
            <label className="sr-only" htmlFor="t-mins">
              Minutes
            </label>
            <input id="t-mins" className="input acts-mins" type="number" inputMode="decimal" min={0.5} max={180} step="any" value={mins} onChange={(e) => setMins(e.target.value)} />
            <span className="small muted">minutes</span>
            <span className="grow" />
            <button className="btn btn-sm btn-primary" type="submit" disabled={!customOk}>
              {a.timer ? "Restart" : "Start"}
            </button>
          </form>
        </section>
      )}
    </>
  );
}

// The countdown everyone sees on the stage. It chimes once when time runs out and fades a few seconds later.
export function TimerPill({ rs, onOpen }: { rs: RoomSocket; onOpen: () => void }) {
  const timer = rs.activity.timer;
  const left = useCountdown(timer?.endsAt ?? null, rs.clockSkew);
  const rang = useRef<number | null>(null);
  useEffect(() => {
    if (!timer || left > 0 || rang.current === timer.endsAt) return;
    rang.current = timer.endsAt;
    // Only ring if it ran out while we watched, not when someone joins long after.
    if (left > -3000) playChime("timer");
  }, [timer, left]);
  if (!timer || left < -15_000) return null;
  return (
    <button type="button" className={`timer-pill ${left <= 0 ? "up" : left < 30_000 ? "soon" : ""}`} onClick={onOpen} aria-label={left > 0 ? `Timer, ${clockLeft(left)} left${timer.label ? `, ${timer.label}` : ""}` : "Time's up"}>
      <TimerIcon size={16} />
      <span className="timer-left">{left > 0 ? clockLeft(left) : "Time's up"}</span>
      {timer.label && <span className="timer-label">{timer.label}</span>}
    </button>
  );
}
