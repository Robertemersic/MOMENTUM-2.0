// Turns a block of pasted text (for example a plan written in a Claude chat)
// into the fields of a Daily page. It is forgiving about formatting: bullets,
// bold markers and quote marks are ignored, and anything it does not
// recognise is skipped and counted.
//
// Lines it understands:
//   Grateful: ...            Intention: ...
//   ★ task  /  MIT: task     2: task ... 5: task     (add "Target 3" for sessions)
//   18:00 thing              19:00-20:30 thing
//   Highlight: ...  Learned: ...  Remember: ...  Notes: ...

const pad = (n) => String(n).padStart(2, "0");

function clean(line) {
  return line
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .replace(/`/g, "")
    .replace(/^[\s>]*(?:[-•*]\s+)?/, "")
    .trim();
}

function splitTarget(text) {
  let target = "";
  let t = text;
  const m =
    t.match(/[\s.,;(|]*\(?\btarget:?\s*(\d+)\)?[.\s]*$/i) ||
    t.match(/\s*\|\s*(\d+)\s*$/);
  if (m) {
    target = m[1];
    t = t.slice(0, m.index);
  }
  return { text: t.replace(/[\s.]+$/, "").trim(), target };
}

const FIELD_LABELS = [
  [/^(?:i['’]?m\s+)?grateful(?:\s+for)?\s*[:\-–]\s*/i, "grateful"],
  [/^gratitude\s*[:\-–]\s*/i, "grateful"],
  [/^intention(?:\s+for\s+the\s+day)?\s*[:\-–]\s*/i, "intention"],
  [/^highlight(?:\s+of\s+the\s+day)?\s*[:\-–]\s*/i, "highlight"],
  [/^(?:what\s+did\s+i\s+learn(?:\s+today)?\??|learned|learnt)\s*[:\-–]\s*/i, "learned"],
  [/^(?:what\s+do\s+i\s+want\s+to\s+remember(?:\s+from\s+today)?\??|remember)\s*[:\-–]\s*/i, "remember"],
  [/^notes?\s*[:\-–]\s*/i, "notes"],
];

export function parsePlan(raw) {
  const out = { fields: {}, tasks: {}, schedule: {}, skipped: 0 };
  if (!raw) return out;

  for (const original of String(raw).split(/\r?\n/)) {
    const line = clean(original);
    if (!line) continue;

    // 1) time lines: "18:00 thing" or "19:00-20:30 thing"
    const tm = line.match(
      /^(\d{1,2})[:.](\d{2})\s*(?:[-–—]|to)?\s*(?:(\d{1,2})[:.](\d{2}))?\s*[:\-–]?\s+(.+)$/
    );
    if (tm) {
      const h = Number(tm[1]);
      const mi = Number(tm[2]);
      if (h <= 23 && mi <= 59) {
        const text = tm[5].trim();
        let start = h * 60 + (mi < 30 ? 0 : 30);
        let end = start + 30;
        if (tm[3] !== undefined) {
          end = Number(tm[3]) * 60 + Number(tm[4]);
          if (end <= start) end = 24 * 60;
        }
        end = Math.min(end, 24 * 60);
        let first = true;
        for (let t = start; t < end; t += 30) {
          const key = `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
          out.schedule[key] = first ? text : `↳ ${text}`;
          first = false;
        }
        continue;
      }
    }

    // 2) named fields
    let matched = false;
    for (const [re, key] of FIELD_LABELS) {
      if (re.test(line)) {
        const v = line.replace(re, "").trim();
        if (v) out.fields[key] = out.fields[key] ? `${out.fields[key]}\n${v}` : v;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 3) tasks: "★ ...", "MIT: ...", "Most important task: ...", "2: ..." to "5: ..."
    let idx = -1;
    let rest = "";
    let m;
    if ((m = line.match(/^★\s*(?:(?:mit|most\s+important\s+task)\s*[:\-–]\s*)?(.+)$/i))) {
      idx = 0;
      rest = m[1];
    } else if ((m = line.match(/^(?:mit|most\s+important\s+task)\s*[:\-–]\s*(.+)$/i))) {
      idx = 0;
      rest = m[1];
    } else if ((m = line.match(/^(?:(?:secondary|additional)\s+task\s+)?([1-5])\s*[:.)]\s+(.+)$/i))) {
      idx = Number(m[1]) - 1;
      rest = m[2];
    }
    if (idx >= 0) {
      const { text, target } = splitTarget(rest.trim());
      if (text) {
        out.tasks[idx] = { text, target };
        continue;
      }
    }

    out.skipped++;
  }
  return out;
}

export function planSummary(p) {
  const parts = [];
  const nf = Object.keys(p.fields).length;
  const nt = Object.keys(p.tasks).length;
  const ns = Object.keys(p.schedule).length;
  if (nf) parts.push(`${nf} ${nf === 1 ? "field" : "fields"}`);
  if (nt) parts.push(`${nt} ${nt === 1 ? "task" : "tasks"}`);
  if (ns) parts.push(`${ns} time ${ns === 1 ? "slot" : "slots"}`);
  return parts.join(", ");
}

// Merges a parsed plan into a day's existing data. Only what the plan
// contains is changed; everything else on the page is left as it is.
export function applyPlan(day, p, emptyTask) {
  const d = { ...(day || {}) };
  for (const [k, v] of Object.entries(p.fields)) d[k] = v;
  if (Object.keys(p.tasks).length) {
    const tasks = (d.tasks || Array.from({ length: 5 }, emptyTask)).map((t) => ({ ...t }));
    for (const [i, t] of Object.entries(p.tasks)) {
      const cur = tasks[i] || emptyTask();
      const same = (cur.text || "").trim() === t.text;
      tasks[i] = {
        ...cur,
        text: t.text,
        done: same ? cur.done : false,
        sessions: {
          ...(cur.sessions || {}),
          target: t.target || (same ? cur.sessions?.target || "" : ""),
          actual: same ? cur.sessions?.actual || "" : "",
          filled: same ? cur.sessions?.filled || 0 : 0,
        },
      };
    }
    d.tasks = tasks;
  }
  if (Object.keys(p.schedule).length) d.schedule = { ...(d.schedule || {}), ...p.schedule };
  return d;
}
