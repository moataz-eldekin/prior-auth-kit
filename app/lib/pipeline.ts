/**
 * The whole pipeline for one prior auth request:
 *   1. Text to JSON pulls the facts out of the note (cached by the note's hash)
 *   2. plain code judges every payer criterion from the facts
 *   3. Sully M1 writes the letter of medical necessity from the facts only
 *   4. plain-code checks; if a fixable check fails, M1 gets one rewrite with the exact problems
 *   5. the packet is saved for the clinician to review and sign. Nothing is sent automatically.
 *
 * Never runs twice at once for the same visit, and never retries a billable request.
 */
import { rewritableIssues, runChecks } from "./checks";
import { isDemoMode } from "./config";
import { templateLetter } from "./demo";
import { toAppError } from "./errors";
import { extractFacts, factsInput, factsKey, FACTS_SCHEMA } from "./extract";
import { runCriteria, serviceLabel } from "./criteria";
import { callWriter, factsMessage, letterRequest, rewriteMessage, systemPrompt, validateSections } from "./letter";
import { ageOn } from "./sections";
import { findQuote } from "./quote";
import { demoResults } from "./samples";
import { demoCall, SullyError, TEXT_TO_JSON_PATH, type ChatMessage } from "./sully";
import { getVisit, updateVisit } from "./store";
import type { ApiCall, Fact, Letter, Section, Visit } from "./types";

const STALE_MS = 5 * 60_000;

/** Marks the draft as running. Returns false if a run is already in progress. */
export async function claimRun(id: string): Promise<boolean> {
  let claimed = false;
  await updateVisit(id, (v) => {
    const running = v.draft.status === "running" && v.draft.startedAt && Date.now() - new Date(v.draft.startedAt).getTime() < STALE_MS;
    if (running) return;
    const cached = v.facts?.textHash === factsKey(v.note);
    v.draft = { ...v.draft, status: "running", startedAt: new Date().toISOString(), finishedAt: undefined, error: undefined, progress: cached ? "Checking the criteria and writing the letter" : "Reading the note" };
    claimed = true;
  });
  return claimed;
}

export type RunHooks = {
  /** Called before each billable call. Return false to stop (for example a daily cap). */
  allowCall?: () => Promise<boolean>;
};

export async function runLetter(id: string, hooks: RunHooks = {}): Promise<Visit | undefined> {
  const start = await getVisit(id);
  if (!start) return undefined;
  const demo = isDemoMode();
  const recorded = await demoResults(start.sample);
  const calls: ApiCall[] = [];
  let limited = false;
  const allow = async () => {
    if (demo) return false;
    if (!hooks.allowCall) return true;
    const ok = await hooks.allowCall();
    if (!ok) limited = true;
    return ok;
  };

  try {
    // 1. Facts
    let facts: Fact[];
    const textHash = factsKey(start.note);
    if (start.facts?.textHash === textHash) {
      facts = start.facts.facts;
    } else {
      let requestId: string | undefined;
      const body = { text: factsInput(start.note, start.visitDate, start.setting), schema: FACTS_SCHEMA };
      if (await allow()) {
        try {
          const r = await extractFacts(start.note, start.visitDate, start.setting);
          facts = r.facts;
          requestId = r.call.requestId;
          calls.push(r.call);
        } catch (err) {
          if (err instanceof SullyError) calls.push(err.call);
          throw err;
        }
      } else if (recorded) {
        facts = recorded.facts.map((f) => ({ ...f, found: Boolean(findQuote(start.note, f.quote)) }));
        calls.push(recordedCall("Pull out the prior auth facts", body, recorded.facts, TEXT_TO_JSON_PATH, demo));
      } else if (limited) {
        throw limitError();
      } else {
        facts = [];
        const call = demoCall("Pull out the prior auth facts", body, { data: {} }, TEXT_TO_JSON_PATH);
        call.note = "Demo mode: no recorded run for this note, so no facts were pulled out. Add your Sully keys to read it.";
        calls.push(call);
      }
      await updateVisit(id, (v) => {
        v.facts = { facts, requestId, textHash, at: new Date().toISOString() };
        v.calls.push(...calls.splice(0));
        v.draft.progress = "Checking the criteria and writing the letter";
      });
    }

    // 2. Criteria, in plain code. 3 and 4. Write, check, rewrite once
    const visit = (await getVisit(id))!;
    const label = serviceLabel(visit.service);
    const age = ageOn(visit.patient.dob, visit.visitDate);
    const criteria = runCriteria(visit.service, facts, visit.visitDate);
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt(label) },
      { role: "user", content: factsMessage(facts, { age, sex: visit.patient.sex, visitDate: visit.visitDate, setting: visit.setting, serviceLabel: label }) },
    ];
    const evaluate = (raw: unknown) => {
      const { sections, dropped } = validateSections(raw, facts);
      const checked = runChecks({ sections, dropped, age, visitDate: visit.visitDate, criteria, payer: visit.payer, request: visit.request, npi: visit.provider.npi }, facts);
      return { sections, dropped, ...checked };
    };

    let attempt;
    let attempts = 1;
    const key = visit.service;
    if (await allow()) {
      const first = await writeOnce(messages, "Write the letter", calls);
      attempt = evaluate(first.raw);
      const problems = rewritableIssues(attempt.issues);
      if (problems.length && (await allow())) {
        await updateVisit(id, (v) => {
          v.draft.progress = `Fixing ${problems.length} problem${problems.length === 1 ? "" : "s"} the checks found`;
          v.calls.push(...calls.splice(0));
        });
        const retry = [...messages, { role: "assistant" as const, content: first.content }, { role: "user" as const, content: rewriteMessage(problems) }];
        const second = await writeOnce(retry, "Rewrite to fix the checks", calls);
        const next = evaluate(second.raw);
        attempts = 2;
        if (rewritableIssues(next.issues).length <= problems.length) attempt = next;
      }
    } else if (recorded?.letters[key]) {
      attempt = evaluate(recorded.letters[key]);
      calls.push(recordedCall("Write the letter", letterRequest(messages), recorded.letters[key], undefined, demo));
    } else if (limited) {
      throw limitError();
    } else {
      attempt = evaluate(templateLetter(facts));
      calls.push(demoCall("Write the letter", letterRequest(messages), { note: "Built from the facts by plain templates in demo mode." }));
    }

    const letter: Letter = {
      service: visit.service,
      sections: attempt.sections,
      dropped: attempt.dropped,
      checks: attempt.checks,
      issues: attempt.issues,
      criteria,
      attempts,
    };
    return await updateVisit(id, (v) => {
      v.draft = { status: "done", startedAt: v.draft.startedAt, finishedAt: new Date().toISOString(), result: letter };
      v.approved = undefined;
      v.sent = undefined;
      v.calls.push(...calls.splice(0));
    });
  } catch (err) {
    return await updateVisit(id, (v) => {
      v.draft = { ...v.draft, status: "error", finishedAt: new Date().toISOString(), progress: undefined, error: toAppError(err) };
      v.calls.push(...calls.splice(0));
      if (err instanceof SullyError && !v.calls.some((c) => c.id === err.call.id)) v.calls.push(err.call);
    });
  }
}

async function writeOnce(messages: ChatMessage[], label: string, calls: ApiCall[]) {
  try {
    const r = await callWriter(messages, label);
    calls.push(r.call);
    return r;
  } catch (err) {
    if (err instanceof SullyError) calls.push(err.call);
    throw err;
  }
}

function recordedCall(label: string, body: unknown, response: unknown, path: string | undefined, demo: boolean): ApiCall {
  const call = demoCall(`${label}${demo ? "" : " (recorded)"}`, body, response, path);
  call.note = demo ? "Demo mode: this request was not sent. The response is a recorded live run." : "Today's live limit is used up, so this is a recorded live run. The request was not sent.";
  return call;
}

function limitError() {
  return new Error("Today's live limit for this demo is used up. Try a sample request, which replays a recorded run, or come back tomorrow.");
}

/** Re-checks the packet after the clinician edits the letter or staff edit the request form (plain code, free). */
export function recheck(visit: Visit, sections: Section[]): Letter {
  const prev = visit.draft.result!;
  const facts = visit.facts?.facts ?? [];
  const criteria = runCriteria(prev.service, facts, visit.visitDate);
  const checked = runChecks({ sections, dropped: prev.dropped, age: ageOn(visit.patient.dob, visit.visitDate), visitDate: visit.visitDate, criteria, payer: visit.payer, request: visit.request, npi: visit.provider.npi }, facts);
  return { ...prev, sections, criteria, ...checked };
}
