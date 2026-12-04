/**
 * Step 2: the payer criteria engine. Plain code, no model.
 *
 * Each service in config/payer-criteria.json has a list of criteria. Each
 * criterion is judged from the facts Text to JSON pulled out of the note:
 *
 *   met             a fact shows it, and every number, date and duration passes
 *   not_met         a fact shows it fails (3 weeks of therapy where 6 are needed,
 *                   a TB test older than the policy allows, BMI under the limit)
 *   not_documented  the note does not say. It is never filled in.
 *
 * Rule types:
 *   documented  a fact of the given kinds matches a word pattern (negated facts
 *               such as "no saddle numbness" never count as present, unless the
 *               rule asks for negatives)
 *   tried       a treatment tried for at least minWeeks, or stopped for a reason
 *               in acceptStop (side effects, contraindication)
 *   result      a result (or exam measurement) matching the name, dated within
 *               maxDays of the visit, whose value matches metValue or is within min / max
 *   anyOf, allOf  groups
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { CriterionResult, CriterionStatus, Fact, FactKind, StopReason } from "./types";

/** `short` names an option inside a group, e.g. "Physical therapy". */
type Base = { id: string; text: string; short?: string };
export type Rule =
  | (Base & { type: "documented"; kinds: FactKind[]; patterns: string[] })
  | (Base & { type: "tried"; patterns: string[]; minWeeks: number; acceptStop?: StopReason[] })
  | (Base & { type: "result"; patterns: string[]; maxDays?: number; metValue?: string; notMetValue?: string; min?: number; max?: number })
  | (Base & { anyOf: Rule[] })
  | (Base & { allOf: Rule[] });

export type Service = { label: string; category: "imaging" | "procedure" | "drug" | "equipment" | "test"; policy: string; criteria: Rule[] };

export const CRITERIA_FILE = path.join(process.cwd(), "config", "payer-criteria.json");

function load(): Record<string, Service> {
  try {
    return (JSON.parse(readFileSync(CRITERIA_FILE, "utf8")) as { services: Record<string, Service> }).services ?? {};
  } catch {
    return {};
  }
}

export type ServiceOption = { key: string; label: string; policy: string };

export function listServices(): ServiceOption[] {
  return Object.entries(load()).map(([key, v]) => ({ key, label: v.label, policy: v.policy }));
}
export function getService(key: string): Service | undefined {
  return load()[key];
}
export function serviceLabel(key: string): string {
  return load()[key]?.label ?? key.replace(/_/g, " ");
}
export function isService(key: string): boolean {
  return Boolean(load()[key]);
}

// ---------- Judging ----------

const NEGATED = /^\s*(no|not|denies|denied|negative for|without|absence of|absent|never)\b/i;

function regexes(patterns: string[]): RegExp[] {
  return patterns.flatMap((p) => {
    try {
      return [new RegExp(p, "i")];
    } catch {
      return [];
    }
  });
}
const text = (f: Fact) => `${f.label} ${f.quote ?? ""}`;
const fmtWeeks = (w: number) => `${Number.isInteger(w) ? w : w.toFixed(1)} week${w === 1 ? "" : "s"}`;

/** Days from a result's date to the visit, or null. Takes YYYY-MM-DD, or MM/DD/YYYY as written. */
export function daysBefore(f: Fact, visitDate: string): number | null {
  let d = f.date ?? null;
  const m = !d ? `${f.when ?? ""} ${f.quote ?? ""}`.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/) : null;
  if (m) d = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  if (!d) return null;
  const ms = Date.parse(`${visitDate}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null;
}

function firstNumber(v: string | null | undefined): number | null {
  const m = v?.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function combine(rule: Base, logic: "anyOf" | "allOf", rules: Rule[], children: CriterionResult[]): CriterionResult {
  const name = (i: number) => rules[i].short ?? children[i].text;
  const has = (s: CriterionStatus) => children.some((c) => c.status === s);
  let status: CriterionStatus;
  if (logic === "anyOf") status = has("met") ? "met" : has("not_met") ? "not_met" : "not_documented";
  else status = children.every((c) => c.status === "met") ? "met" : has("not_met") ? "not_met" : "not_documented";
  const met = children.filter((c) => c.status === "met");
  const detail =
    logic === "anyOf"
      ? status === "met"
        ? `Met by: ${met.map((c) => name(children.indexOf(c))).join("; ")}.`
        : `None of the options is met. ${children.map((c, i) => `${name(i)}: ${c.detail}`).join(" ")}`
      : status === "met"
        ? "Every part is met."
        : children.map((c, i) => (c.status === "met" ? null : `${name(i)}: ${c.detail}`)).filter(Boolean).join(" ");
  return { id: rule.id, text: rule.text, status, detail, factIds: [...new Set(children.flatMap((c) => c.factIds))], logic, children };
}

function judge(rule: Rule, facts: Fact[], visitDate: string): CriterionResult {
  if ("anyOf" in rule) return combine(rule, "anyOf", rule.anyOf, rule.anyOf.map((r) => judge(r, facts, visitDate)));
  if ("allOf" in rule) return combine(rule, "allOf", rule.allOf, rule.allOf.map((r) => judge(r, facts, visitDate)));
  const res = regexes(rule.patterns);
  const base = { id: rule.id, text: rule.text };

  if (rule.type === "documented") {
    const wantsNegatives = rule.kinds.includes("negative");
    const hits = facts.filter((f) => rule.kinds.includes(f.kind) && res.some((re) => re.test(text(f))) && (wantsNegatives && f.kind === "negative" ? true : !NEGATED.test(f.label)));
    return hits.length
      ? { ...base, status: "met", detail: `Documented (${hits.map((f) => f.id).join(", ")}).`, factIds: hits.map((f) => f.id) }
      : { ...base, status: "not_documented", detail: "Not in the note.", factIds: [] };
  }

  if (rule.type === "tried") {
    // Medicines on the list (taken now, or stopped at this visit) also count as tried, without a known duration.
    const hits = facts.filter((f) => (f.kind === "tried" || f.kind === "medicine") && res.some((re) => re.test(text(f))));
    if (!hits.length) return { ...base, status: "not_documented", detail: "No trial of it is documented.", factIds: [] };
    const accepted = hits.filter((f) => f.stopReason && rule.acceptStop?.includes(f.stopReason));
    if (accepted.length) return { ...base, status: "met", detail: `Stopped for ${accepted[0].stopReason === "side_effects" ? "side effects" : "a contraindication"} (${accepted[0].id}), which the policy accepts.`, factIds: accepted.map((f) => f.id) };
    if (rule.minWeeks <= 0) return { ...base, status: "met", detail: `Tried (${hits.map((f) => f.id).join(", ")}).`, factIds: hits.map((f) => f.id) };
    const known = hits.filter((f) => typeof f.weeks === "number");
    const long = known.filter((f) => (f.weeks as number) >= rule.minWeeks);
    if (long.length) return { ...base, status: "met", detail: `${fmtWeeks(long[0].weeks as number)} documented (${long[0].id}). The policy asks for at least ${fmtWeeks(rule.minWeeks)}.`, factIds: long.map((f) => f.id) };
    if (known.length) {
      const most = known.reduce((a, b) => ((a.weeks as number) >= (b.weeks as number) ? a : b));
      return { ...base, status: "not_met", detail: `${fmtWeeks(most.weeks as number)} documented (${most.id}). The policy asks for at least ${fmtWeeks(rule.minWeeks)}.`, factIds: known.map((f) => f.id) };
    }
    return { ...base, status: "not_documented", detail: `Tried (${hits.map((f) => f.id).join(", ")}), but how long is not documented. The policy asks for at least ${fmtWeeks(rule.minWeeks)}.`, factIds: hits.map((f) => f.id) };
  }

  // result
  // Measurements such as BMI are sometimes written in the exam, so exam facts count too.
  const hits = facts.filter((f) => (f.kind === "result" || f.kind === "exam") && res.some((re) => re.test(`${f.name ?? ""} ${f.label}`)));
  if (!hits.length) return { ...base, status: "not_documented", detail: "No such result is documented.", factIds: [] };
  const verdicts = hits.map((f) => {
    const problems: string[] = [];
    let unknown: string | null = null;
    if (rule.maxDays !== undefined) {
      const age = daysBefore(f, visitDate);
      if (age === null) unknown = `the date of ${f.id} is not documented`;
      else if (age > rule.maxDays) problems.push(`${f.id} is ${age} days old; the policy accepts up to ${rule.maxDays}`);
    }
    const value = f.value ?? "";
    if (rule.notMetValue && new RegExp(rule.notMetValue, "i").test(value)) problems.push(`${f.id} is "${value}"`);
    else if (rule.metValue && !new RegExp(rule.metValue, "i").test(value)) unknown ??= `the value of ${f.id} does not show it`;
    if (rule.min !== undefined || rule.max !== undefined) {
      const n = firstNumber(value);
      if (n === null) unknown ??= `${f.id} has no number`;
      else {
        if (rule.min !== undefined && n < rule.min) problems.push(`${f.id} is ${n}; the policy needs at least ${rule.min}`);
        if (rule.max !== undefined && n > rule.max) problems.push(`${f.id} is ${n}; the policy allows up to ${rule.max}`);
      }
    }
    const status: CriterionStatus = problems.length ? "not_met" : unknown ? "not_documented" : "met";
    return { f, status, why: problems.join("; ") || unknown || `${f.label}` };
  });
  const pick = verdicts.find((v) => v.status === "met") ?? verdicts.find((v) => v.status === "not_met") ?? verdicts[0];
  const sentence = (w: string) => `${w[0].toUpperCase()}${w.slice(1)}.`;
  return { ...base, status: pick.status, detail: pick.status === "met" ? `${pick.f.label} (${pick.f.id}).` : sentence(pick.why), factIds: [pick.f.id] };
}

/** Every criterion of the service, judged from the facts. */
export function runCriteria(serviceKey: string, facts: Fact[], visitDate: string): CriterionResult[] {
  return (getService(serviceKey)?.criteria ?? []).map((rule) => judge(rule, facts, visitDate));
}
