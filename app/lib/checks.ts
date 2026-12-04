/**
 * Step 4: plain-code checks on the packet. No model is involved here.
 *
 *   cited      every sentence states at least one fact from the note (others were removed)
 *   coverage   every fact pulled from the note is in the letter
 *   numbers    every number in a sentence is in the facts that sentence cites (so "3 weeks"
 *              of therapy cannot become "6 weeks"), and every result, date and duration is kept
 *   sides      every "left" or "right" in a sentence is in the facts it cites
 *   medicines  each medicine is named with its dose; started, stopped or changed is said;
 *              no medicine appears that the facts do not name
 *   negatives  pertinent negatives are kept, with their negative word
 *   added      no "indicating", "due to", "warrants" unless the cited facts say it
 *   codes      no billing or diagnosis code in the letter: codes come from the request form
 *   criteria   the letter does not claim the patient meets criteria; every criterion that is
 *              not met or not documented must be read by the clinician before signing
 *   request    the request form is complete: plan, member ID, codes in the right format,
 *              quantity, dates, a valid NPI
 */
import { normalizeForMatch } from "./quote";
import { DRUGS } from "./drugs";
import { requestProblems } from "./request";
import { CRITERION_LABELS, criteriaLine } from "./sections";
import type { AuthRequest, CheckId, CheckResult, CriterionResult, Fact, Issue, Letter, Payer, Section } from "./types";

export const CHECK_LABELS: Record<CheckId, string> = {
  cited: "Every sentence comes from the note",
  coverage: "Every fact from the note is in the letter",
  numbers: "Numbers, dates and durations match",
  sides: "Left and right match the note",
  medicines: "Medicines and doses match the note",
  negatives: "Pertinent negatives kept",
  added: "No interpretation the note does not make",
  codes: "No codes written by the model",
  criteria: "Payer criteria",
  request: "Request form complete",
};

export function allSentences(sections: Section[]) {
  return sections.flatMap((s) => s.sentences.map((x) => ({ ...x, section: s.key })));
}

type Input = { sections: Section[]; dropped: Letter["dropped"]; age: number | null; visitDate: string; criteria: CriterionResult[]; payer: Payer; request: AuthRequest; npi?: string };

export function runChecks(input: Input, facts: Fact[]): { checks: CheckResult[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const { sections } = input;
  const sentences = allSentences(sections);
  const byId = new Map(facts.map((f) => [f.id, f]));
  const textOf = (ids: string[]) => ids.map((id) => byId.get(id)).filter((f): f is Fact => Boolean(f)).map(factText).join(" ");
  const letterText = sentences.map((s) => s.text).join(" ");

  // coverage
  const cited = new Set(sentences.flatMap((s) => s.facts));
  for (const f of facts) if (!cited.has(f.id)) issues.push({ check: "coverage", factId: f.id, text: `Left out: ${f.label} (${f.id}).` });

  // numbers: each sentence against the facts it cites
  for (const s of sentences) {
    const allowed = allowedNumbers(textOf(s.facts));
    if (input.age !== null) allowed.add(String(input.age));
    for (const n of numbersIn(s.text)) {
      if (!allowed.has(n) && !allowed.has(String(Number(n)))) issues.push({ check: "numbers", sentenceId: s.id, text: `"${n}" is not in the facts this sentence cites (${s.facts.join(", ")}): "${s.text}"` });
    }
  }
  // every result keeps its value and date, every treatment its duration and when, as written.
  // (Computed start and end dates are for the criteria only: a month in the note must not become a day in the letter.)
  for (const f of facts.filter((x) => x.kind === "result" || x.kind === "tried")) {
    const said = sentences.filter((x) => x.facts.includes(f.id)).map((x) => x.text).join(" ");
    if (!said) continue;
    const keep = f.kind === "result" ? `${f.value ?? ""} ${f.date && f.date !== input.visitDate ? f.date : ""}` : `${f.duration ?? ""} ${f.when ?? ""}`;
    for (const n of keyNumbers(keep)) {
      if (!hasNumber(said, n)) issues.push({ check: "numbers", factId: f.id, text: `"${n}" from ${f.id} (${f.label}) is missing from the letter.` });
    }
  }

  // sides
  for (const s of sentences) {
    const source = textOf(s.facts).toLowerCase();
    for (const side of new Set(s.text.toLowerCase().match(/\b(left|right)\b/g) ?? [])) {
      if (!new RegExp(`\\b${side}\\b|\\b(?:${side === "left" ? "lt|l" : "rt|r"})\\b|\\b${side === "left" ? "l" : "r"}(?:ul|ll|ml|le|ue|ke|k)\\b`).test(source)) issues.push({ check: "sides", sentenceId: s.id, text: `"${side}" is not in the facts this sentence cites: "${s.text}"` });
    }
  }

  // medicines
  for (const m of facts.filter((f) => f.kind === "medicine")) {
    const about = sentences.filter((s) => s.facts.includes(m.id));
    if (!about.length) continue; // reported by coverage
    const text = normalizeForMatch(about.map((s) => s.text).join(" "));
    const name = (m.name ?? "").toLowerCase().split(/[\s/(]+/)[0];
    if (name && !text.includes(normalizeForMatch(name))) issues.push({ check: "medicines", factId: m.id, text: `The sentence about ${m.name} does not name it.` });
    const doseNumbers = numbersIn(m.dose ?? "");
    if (m.action !== "stop" && doseNumbers.length && !doseNumbers.every((n) => numbersIn(text).includes(n))) {
      issues.push({ check: "medicines", factId: m.id, text: `The dose of ${m.name} (${m.dose}) is missing or different.` });
    }
    if (m.action && m.action !== "current" && !ACTION_WORDS[m.action].test(text)) {
      issues.push({ check: "medicines", factId: m.id, text: `Say plainly that ${m.name} was ${{ start: "started", stop: "stopped", change: "changed" }[m.action]}.` });
    }
  }
  for (const s of sentences) {
    const lower = s.text.toLowerCase();
    const source = textOf(s.facts).toLowerCase();
    for (const drug of DRUGS) {
      if (new RegExp(`\\b${drug}\\b`).test(lower) && !source.includes(drug)) issues.push({ check: "medicines", sentenceId: s.id, text: `"${drug}" is not in the facts this sentence cites: "${s.text}"` });
    }
  }

  // negatives
  for (const f of facts.filter((x) => x.kind === "negative")) {
    const about = sentences.filter((s) => s.facts.includes(f.id));
    if (about.length && !about.some((s) => NEGATION.test(s.text))) issues.push({ check: "negatives", factId: f.id, text: `Keep the negative: ${f.label} (${f.id}). The letter states it without "no", "denies" or "negative".` });
  }

  // added interpretation
  for (const s of sentences) {
    const hit = s.text.match(INTERPRETATION);
    if (hit && !textOf(s.facts).toLowerCase().includes(hit[0].toLowerCase())) issues.push({ check: "added", sentenceId: s.id, text: `"${hit[0]}" adds an interpretation the facts do not state. State the fact only: "${s.text}"` });
  }

  // codes: only staff enter codes
  const staffCodes = [...input.request.services, ...input.request.diagnoses].map((c) => c.code.toLowerCase());
  for (const s of sentences) {
    const lower = s.text.toLowerCase();
    const hit = s.text.match(CODE_LIKE) ?? staffCodes.map((c) => (c.length >= 4 && lower.includes(c) ? [c] : null)).find(Boolean);
    if (hit && !textOf(s.facts).toLowerCase().includes(hit[0].toLowerCase())) issues.push({ check: "codes", sentenceId: s.id, text: `"${hit[0]}" looks like a billing or diagnosis code. Codes come only from the request form: "${s.text}"` });
  }

  // criteria: the letter states facts; the table judges them
  for (const s of sentences) {
    const hit = s.text.match(CLAIMS);
    if (hit) issues.push({ check: "criteria", sentenceId: s.id, text: `"${hit[0]}" argues that the request should be approved. State the facts only; the criteria table shows what the note documents: "${s.text}"` });
  }
  for (const c of input.criteria.filter((x) => x.status !== "met")) {
    issues.push({ check: "criteria", noRewrite: true, text: `${CRITERION_LABELS[c.status]}: ${c.text}. ${c.detail}` });
  }

  // request form
  for (const p of requestProblems(input.payer, input.request, input.npi)) issues.push({ check: "request", noRewrite: true, text: `Request form: ${p}` });

  void letterText;
  const checks: CheckResult[] = (Object.keys(CHECK_LABELS) as CheckId[]).map((id) => {
    const mine = issues.filter((i) => i.check === id);
    let detail: string;
    if (id === "cited") detail = input.dropped.length ? `${input.dropped.length} sentence${input.dropped.length === 1 ? "" : "s"} removed: no fact from the note` : `${sentences.length} sentences, each tied to a fact`;
    else if (id === "coverage") detail = mine.length ? `${mine.length} left out` : `${facts.length} facts, all included`;
    else if (id === "criteria") detail = criteriaLine(input.criteria) + (mine.some((i) => !i.noRewrite) ? "; the letter argues approval" : "");
    else if (id === "request") detail = mine.length ? `${mine.length} to fill in` : "Plan, member ID, codes, dates and NPI";
    else detail = mine.length ? `${mine.length} to fix` : "Passed";
    return { id, label: CHECK_LABELS[id], pass: id === "cited" ? true : mine.length === 0, detail };
  });
  return { checks, issues };
}

export { blockingIssues, rewritableIssues } from "./issues";

function factText(f: Fact): string {
  return [f.label, f.quote, f.value, f.when, f.date, f.dose, f.previousDose, f.frequency, f.reaction, f.name, f.duration, f.outcome].filter(Boolean).join(" ");
}

// ---------- Numbers ----------

/** "8.9", "1,000", "1/2" and "8,9" come out as "8.9", "1000", "1/2", "8.9". */
export function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)*(?:\/\d+)?/g) ?? []).map((n) => (/^\d{1,3}(,\d{3})+$/.test(n) ? n.replace(/,/g, "") : n.replace(",", ".")));
}

const WORD_NUMBERS: Record<string, string> = {
  once: "1", one: "1", daily: "1", qd: "1", nightly: "1", qhs: "1",
  twice: "2", two: "2", bid: "2", three: "3", tid: "3", four: "4", qid: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", twelve: "12",
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Every number in the text, plus the parts of its dates and numbers implied by words like BID. */
export function allowedNumbers(text: string): Set<string> {
  const set = new Set<string>(numbersIn(text));
  for (const n of [...set]) {
    set.add(String(Number(n.split("/")[0])));
    for (const part of n.split("/")) set.add(String(Number(part)));
  }
  for (const m of text.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) [m[1], String(+m[2]), String(+m[3])].forEach((x) => set.add(x));
  for (const m of text.matchAll(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/g)) {
    set.add(String(+m[1]));
    set.add(String(+m[2]));
    if (m[3]) set.add(m[3].length === 2 ? `20${m[3]}` : m[3]);
  }
  const lower = text.toLowerCase();
  for (const [w, n] of Object.entries(WORD_NUMBERS)) if (new RegExp(`\\b${w}\\b`).test(lower)) set.add(n);
  // a month name plus a year lets the letter write the same date as digits
  for (const [i, m] of MONTHS.entries()) if (new RegExp(`\\b${m}`).test(lower)) set.add(String(i + 1));
  return set;
}

/** Numbers that must reach the letter: the value, and the day and year of a date. */
export function keyNumbers(text: string): string[] {
  const out: string[] = [];
  const rest = text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_m, y, _mo, d) => (out.push(String(+y), String(+d)), " "));
  out.push(...numbersIn(rest));
  return [...new Set(out)];
}

/** True when the text states the number (a date like 11/02/2026 states 2 and 2026). */
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function hasNumber(text: string, n: string): boolean {
  if (numbersIn(text).includes(n)) return true;
  // A short date may be written out: "10/27" as "October 27", "11/2025" as "November 2025".
  const d = n.match(/^(\d{1,2})\/(\d{1,4})$/);
  if (d && +d[1] >= 1 && +d[1] <= 12) {
    const month = new RegExp(`\\b(${MONTH_NAMES[+d[1] - 1]}|${MONTH_NAMES[+d[1] - 1].slice(0, 3)}\\.?)\\s+${+d[2]}\\b`, "i");
    if (month.test(text)) return true;
  }
  const parts = (text.match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x)));
  return parts.includes(String(Number(n)));
}

// ---------- Word lists ----------

const ACTION_WORDS: Record<"start" | "stop" | "change", RegExp> = {
  start: /\b(start|started|starting|began|begun|new|newly|initiat\w*|add|added|commenced)\b/,
  stop: /\b(stop|stopped|stopping|discontinu\w*|held|hold|holding|ceased?|no longer)\b/,
  change: /\b(increas\w*|decreas\w*|reduc\w*|chang\w*|adjust\w*|titrat\w*|rais\w*|lower\w*|switch\w*|from .{1,30} to)\b/,
};

const INTERPRETATION = /\b(indicat\w*|suggest\w*|consistent with|concerning for|which means|due to|therefore|thus|confirm\w*|so (she|he|they|the patient) (does |do )?(need|needs|has|have|is|should)|warrant\w*|justif\w*)\b/i;

const NEGATION = /\b(no|not|denies|denied|negative|normal|without|absent|none|unremarkable|nor|never|free of)\b/i;

/** ICD-10-CM with a dot (M54.16), HCPCS (E2103, J0135), a 5-digit CPT, or an 11-digit NDC. */
const CODE_LIKE = /\b([A-TV-Z]\d{2}\.[0-9A-Z]{1,4}|[A-V]\d{4}|\d{5}|\d{4,5}-\d{3,4}-\d{1,2})\b/;

/** Words that argue for approval instead of stating facts. */
const CLAIMS = /\b(meets?|met|satisf\w*|qualif\w*|fulfill?\w*)\b[^.]{0,40}\b(criteri\w*|polic\w*|guideline\w*|requirement\w*)\b|\bmedically necessary\b|\bmedical necessity\b|\b(is|are) (clinically )?(appropriate|indicated|required|warranted)\b/i;
