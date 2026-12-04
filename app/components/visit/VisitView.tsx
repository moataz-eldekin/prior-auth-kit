"use client";

import { Check, CircleDashed, CircleX, Download, ExternalLink, FileText, ListChecks, LoaderCircle, PenLine, Play, RotateCcw, Send, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Badge, DemoBadge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Select } from "@/components/ui/Field";
import { JsonTree } from "@/components/ui/JsonTree";
import { blockingIssues } from "@/lib/issues";
import { api, asAppError, postJson } from "@/lib/client";
import { formatDate, formatDay, STATUS_LABELS, visitStatus } from "@/lib/format";
import { findQuote } from "@/lib/quote";
import type { ServiceOption } from "@/lib/criteria";
import { CRITERION_LABELS, criteriaLine, criteriaSummary, opening, requestLines, sectionTitle, signature } from "@/lib/sections";
import type { AppError, CriterionResult, Fact, Issue, Visit } from "@/lib/types";
import { ApiCallsPanel } from "./ApiCallsPanel";
import { RequestFields, requestBody, requestFormFrom, type RequestForm } from "./RequestFields";

type VisitResponse = { visit: Visit };
const TEXT_TO_JSON_PRICE = 0.05;

const KIND_LABELS: Record<Fact["kind"], string> = {
  request: "Request",
  diagnosis: "Diagnosis",
  history: "History",
  exam: "Exam",
  result: "Result",
  negative: "Pertinent negative",
  tried: "Already tried",
  medicine: "Medicine",
  allergy: "Allergy",
  plan: "Plan",
};

/** One prior auth request for staff. `readOnly` (the admin, or a former provider's request) shows results without changing anything. */
export function VisitView({ initialVisit, readOnly, formerProvider, services }: { initialVisit: Visit; readOnly: boolean; formerProvider: boolean; services: ServiceOption[] }) {
  const router = useRouter();
  const [visit, setVisit] = useState(initialVisit);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"note" | "facts">("note");
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [ack, setAck] = useState(false);
  const [service, setService] = useState<string>(initialVisit.service);
  const [editingRequest, setEditingRequest] = useState(false);
  const [form, setForm] = useState<RequestForm>(requestFormFrom(initialVisit.payer, initialVisit.request));

  const running = visit.draft.status === "running";
  const draft = visit.draft.result;
  const status = visitStatus(visit);
  const facts = useMemo(() => visit.facts?.facts ?? [], [visit.facts]);
  const factById = useMemo(() => new Map(facts.map((f) => [f.id, f])), [facts]);
  const problems = draft ? blockingIssues(draft.issues) : [];
  const settingsChanged = draft ? service !== draft.service : false;
  const label = (key: string) => services.find((x) => x.key === key)?.label ?? key;

  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        setVisit((await api<VisitResponse>(`/api/visits/${visit.id}`)).visit);
      } catch {
        // keep the last known state
      }
    }, 2000);
    return () => clearInterval(t);
  }, [running, visit.id]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(asAppError(err));
    } finally {
      setBusy(false);
    }
  }

  const write = () =>
    act(async () => {
      setEditing(false);
      setVisit((await postJson<VisitResponse>(`/api/visits/${visit.id}/write`, { service })).visit);
    });
  const saveEdits = () =>
    act(async () => {
      const body = { edits: Object.entries(edits).map(([id, text]) => ({ id, text })), remove: [...removed] };
      setVisit((await api<VisitResponse>(`/api/visits/${visit.id}/letter`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).visit);
      setEditing(false);
      setEdits({});
      setRemoved(new Set());
      setAck(false);
    });
  const saveRequest = () =>
    act(async () => {
      setVisit((await api<VisitResponse>(`/api/visits/${visit.id}/request`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(requestBody(form)) })).visit);
      setEditingRequest(false);
      setAck(false);
    });
  const approve = () => act(async () => setVisit((await postJson<VisitResponse>(`/api/visits/${visit.id}/approve`, { acknowledge: ack })).visit));
  const send = () => act(async () => setVisit((await postJson<VisitResponse>(`/api/visits/${visit.id}/send`, {})).visit));
  const unapprove = () => act(async () => setVisit((await api<VisitResponse>(`/api/visits/${visit.id}/approve`, { method: "DELETE" })).visit));
  const remove = () =>
    act(async () => {
      if (!window.confirm("Delete this request and its packet? This cannot be undone.")) return;
      await api(`/api/visits/${visit.id}`, { method: "DELETE" });
      router.push("/");
      router.refresh();
    });

  const firstName = visit.patient.name.split(" ")[0];
  const calls = visit.calls.filter((c) => !c.demo);
  const okCalls = calls.filter((c) => c.ok);
  const tokens = calls.reduce((n, c) => n + (c.usage ? c.usage.promptTokens + c.usage.completionTokens : 0), 0);
  const spent =
    okCalls.filter((c) => c.path.includes("text-to-json")).length * TEXT_TO_JSON_PRICE +
    okCalls.reduce((n, c) => n + (c.usage ? (c.usage.promptTokens * 1.5 + c.usage.completionTokens * 4.6) / 1_000_000 : 0), 0);
  const issuesFor = (sentenceId: string) => (draft?.issues ?? []).filter((i) => i.sentenceId === sentenceId);

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-6 pt-10 pb-10">
        <p className="text-[14px] text-graphite">
          {visit.setting} · {formatDay(visit.visitDate)}
        </p>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h1 className="font-serif text-[40px] leading-[1.1] tracking-[-0.03em] md:text-[48px]">
            {firstName}&apos;s <span className="text-sky">prior auth packet</span>
          </h1>
          <div className="flex flex-wrap gap-2">
            {draft ? (
              <Link href={`/packet/${visit.id}`} target="_blank" className={buttonClass(visit.approved ? "primary" : "secondary", "sm")}>
                <ExternalLink aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                {visit.approved ? "Packet and PDF" : "Preview packet"}
              </Link>
            ) : null}
            {readOnly ? null : (
              <Button variant="secondary" size="sm" onClick={remove} disabled={busy || running}>
                <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                Delete
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="outline">{STATUS_LABELS[status]}</Badge>
          <Badge tone="outline">{label(visit.service)}</Badge>
          <Badge tone="outline">{visit.payer.name || "No plan entered"}</Badge>
          {visit.request.priority === "expedited" ? <Badge tone="outline">Expedited</Badge> : null}
          {visit.patient.dob ? <Badge tone="outline">DOB {formatDay(visit.patient.dob)}</Badge> : null}
          <Badge tone="outline">
            {visit.provider.name}, {visit.provider.credentials}
          </Badge>
          {formerProvider ? <Badge>Former provider</Badge> : null}
          {readOnly ? <Badge tone="outline">Read only</Badge> : null}
          {visit.demo ? <DemoBadge /> : null}
        </div>
      </section>

      <section className="bg-cream">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-6 py-10">
          {!readOnly ? (
            <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6 lg:flex-row lg:items-end">
              <label className="flex flex-1 flex-col gap-1.5 text-[14px] font-medium">
                Payer policy to check against
                <Select value={service} onChange={(e) => setService(e.target.value)} disabled={running}>
                  {services.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </Select>
                <span className="text-[12px] font-normal text-graphite">{services.find((o) => o.key === service)?.policy}</span>
              </label>
              <div className="flex flex-col gap-1 lg:items-end">
                <Button onClick={write} disabled={busy || running}>
                  {draft ? <RotateCcw aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <Play aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                  {draft ? (settingsChanged ? "Check against this policy" : "Build again") : "Build packet"}
                </Button>
                <span className="text-[12px] text-graphite">
                  {visit.demo
                    ? "Demo mode: nothing is sent."
                    : visit.facts && visit.facts.textHash
                      ? "Facts already read: about $0.01 (M1 only)."
                      : "About $0.06: one Text to JSON request and one or two M1 calls."}
                </span>
              </div>
            </div>
          ) : null}

          {running ? (
            <div role="status" className="flex items-center gap-3 rounded-[16px] border border-fog bg-paper p-6">
              <LoaderCircle aria-hidden className="h-5 w-5 animate-spin" strokeWidth={1.5} />
              <div className="flex flex-col">
                <span className="font-medium">{visit.draft.progress ?? "Working"}...</span>
                <span className="text-[14px] text-graphite">Text to JSON reads the note, plain code checks the payer criteria, Sully M1 writes the letter, then the app checks it. Usually 15 to 40 seconds.</span>
              </div>
            </div>
          ) : null}
          {visit.draft.status === "error" && visit.draft.error ? <ErrorNotice error={visit.draft.error} /> : null}
          {error ? <ErrorNotice error={error} /> : null}

          {draft ? <CriteriaCard criteria={draft.criteria} factById={factById} selected={selected} onPick={(id) => (setSelected(id), setRightTab("note"))} /> : null}
          {draft ? <ChecksCard visit={visit} problems={problems} /> : null}

          <div className="grid items-start gap-6 lg:grid-cols-[1.15fr_1fr]">
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-6 rounded-[16px] border border-fog bg-paper p-6 md:p-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[24px] font-medium tracking-[-0.02em]">Letter of medical necessity</h2>
                  {draft && !readOnly && !running ? (
                    editing ? (
                      <div className="flex gap-2">
                        <Button size="sm" onClick={saveEdits} disabled={busy}>
                          <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                          Save and re-check
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => (setEditing(false), setEdits({}), setRemoved(new Set()))}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                        <PenLine aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                        Edit
                      </Button>
                    )
                  ) : null}
                </div>
                {!draft ? (
                  <p className="text-graphite">{running ? "The letter is being written." : "Build the packet to see the letter here."}</p>
                ) : (
                  <>
                    {draft.sections.every((s) => !s.sentences.length) ? (
                      <p className="rounded-[16px] border border-ink p-4 text-[15px]">
                        {visit.demo
                          ? "Demo mode only replays the sample requests. Add your Sully keys to .env.local to build packets from your own notes."
                          : "No facts were found in this note, so there is nothing to write. Check that it is a clinical note."}
                      </p>
                    ) : null}
                    <AppText>
                      <p>To the utilization review team at {visit.payer.name || "the health plan"},</p>
                      <p className="pt-2">{opening(visit, label(draft.service))}</p>
                    </AppText>
                    {draft.sections
                      .filter((s) => s.sentences.length)
                      .map((s) => (
                        <section key={s.key} className="flex flex-col gap-2 border-t border-fog pt-4">
                          <h3 className="text-[14px] font-semibold tracking-[0.02em] uppercase">{sectionTitle(s.key)}</h3>
                          <ul className="flex flex-col gap-2">
                            {s.sentences.map((x) => {
                              const own = issuesFor(x.id);
                              const gone = removed.has(x.id);
                              return (
                                <li key={x.id} className={`flex gap-2 text-[16px] leading-relaxed ${gone ? "opacity-40" : ""}`}>
                                  <span aria-hidden className="mt-[12px] h-1 w-1 shrink-0 rounded-full bg-graphite" />
                                  <div className="flex flex-1 flex-col gap-1">
                                    {editing ? (
                                      <div className="flex items-start gap-2">
                                        <textarea
                                          aria-label={`Edit sentence ${x.id}`}
                                          className="min-h-[44px] w-full rounded-[4px] border border-fog p-2 text-[15px] focus:border-ink focus:outline-none"
                                          value={edits[x.id] ?? x.text}
                                          disabled={gone}
                                          onChange={(e) => setEdits({ ...edits, [x.id]: e.target.value })}
                                        />
                                        <button
                                          type="button"
                                          className="rounded-full p-2 hover:bg-cream"
                                          aria-label={gone ? "Keep sentence" : "Remove sentence"}
                                          onClick={() => {
                                            const next = new Set(removed);
                                            if (gone) next.delete(x.id);
                                            else next.add(x.id);
                                            setRemoved(next);
                                          }}
                                        >
                                          {gone ? <Undo2 aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                                        </button>
                                      </div>
                                    ) : (
                                      <span>
                                        {x.text}{" "}
                                        {own.length ? <TriangleAlert aria-label={own.map((i) => i.text).join(" ")} className="inline h-4 w-4 align-[-2px]" strokeWidth={1.5} /> : null}
                                        {x.edited ? (
                                          <Badge tone="fog" className="mr-1 align-baseline">
                                            Edited
                                          </Badge>
                                        ) : null}
                                      </span>
                                    )}
                                    <span className="flex flex-wrap gap-1">
                                      {x.facts.map((id) => (
                                        <FactChip key={id} fact={factById.get(id)} id={id} active={selected === id} onClick={() => (setSelected(id), setRightTab("note"))} />
                                      ))}
                                    </span>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      ))}
                    <AppText>
                      <p>Sincerely,</p>
                      {signature(visit).map((line) => (
                        <p key={line}>{line}</p>
                      ))}
                    </AppText>
                    {draft.dropped.length ? (
                      <details className="rounded-[16px] bg-cream p-4 text-[14px]">
                        <summary className="cursor-pointer font-medium">
                          {draft.dropped.length} {draft.dropped.length === 1 ? "sentence" : "sentences"} removed: not tied to any fact in the note
                        </summary>
                        <ul className="mt-3 flex flex-col gap-2">
                          {draft.dropped.map((d, i) => (
                            <li key={i}>{d.text}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </>
                )}
              </div>

              <RequestCard visit={visit} label={label(visit.service)} readOnly={readOnly} editing={editingRequest} setEditing={(v) => (setEditingRequest(v), setForm(requestFormFrom(visit.payer, visit.request)))} form={form} setForm={setForm} busy={busy || running} onSave={saveRequest} />
              {draft && !readOnly ? <ApproveCard visit={visit} problems={problems} ack={ack} setAck={setAck} busy={busy || running || editing} onApprove={approve} onUnapprove={unapprove} /> : null}
              {draft && visit.approved ? <OutputCard visit={visit} readOnly={readOnly} busy={busy || running} onSend={send} /> : null}
              {draft && readOnly && visit.approved ? (
                <p className="text-[14px] text-graphite">
                  Signed by {visit.approved.by} on {formatDate(visit.approved.at)}.
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6 lg:sticky lg:top-6 lg:max-h-[calc(100vh-48px)] lg:overflow-hidden md:p-8">
              <div role="tablist" aria-label="Source" className="flex w-fit gap-1 rounded-full border border-fog p-1">
                {(["note", "facts"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={rightTab === t}
                    onClick={() => setRightTab(t)}
                    className={`rounded-full px-4 py-1.5 text-[14px] ${rightTab === t ? "bg-ink font-medium text-paper" : "hover:bg-cream"}`}
                  >
                    {t === "note" ? "Visit note" : `Facts · ${facts.length}`}
                  </button>
                ))}
              </div>
              {rightTab === "note" ? <NotePane note={visit.note} fact={selected ? factById.get(selected) : undefined} onClear={() => setSelected(null)} /> : <FactsPane visit={visit} onPick={(id) => (setSelected(id), setRightTab("note"))} />}
            </div>
          </div>

          <ApiCallsPanel calls={visit.calls} />
          {calls.length ? (
            <p className="text-[14px] text-graphite">
              {calls.filter((c) => c.path.includes("text-to-json")).length} Text to JSON requests · {calls.filter((c) => c.path.includes("chat")).length} M1 calls
              {tokens ? ` · ${tokens.toLocaleString()} M1 tokens` : ""} · about ${spent.toFixed(3)} at list prices
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function FactChip({ fact, id, active, onClick }: { fact?: Fact; id: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={fact ? `${fact.label}${fact.quote ? `: "${fact.quote}"` : ""}` : id}
      aria-label={`Show ${id} in the note${fact ? `: ${fact.label}` : ""}`}
      className={`inline-flex max-w-[260px] items-center gap-1 truncate rounded-[30px] border px-2 py-0.5 font-mono text-[11px] whitespace-nowrap hover:border-ink ${active ? "border-ink bg-sky/40" : "border-fog bg-cream"}`}
    >
      <span className="font-semibold">{id}</span>
      {fact ? <span className="truncate">· {fact.label}</span> : null}
    </button>
  );
}

function NotePane({ note, fact, onClear }: { note: string; fact?: Fact; onClear: () => void }) {
  const markRef = useRef<HTMLElement>(null);
  const at = fact ? findQuote(note, fact.quote) : null;
  useEffect(() => {
    markRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [fact?.id]);
  return (
    <div className="flex min-h-0 flex-col gap-3">
      {fact ? (
        <div className="flex items-start gap-2 rounded-[16px] bg-cream p-3 text-[14px]">
          <span className="flex-1">
            <span className="font-mono font-semibold">{fact.id}</span> {fact.label}. {at ? "Highlighted below." : fact.quote ? `Not found word for word: "${fact.quote}"` : "No quote."}
          </span>
          <button type="button" onClick={onClear} aria-label="Clear highlight" className="rounded-full p-1 hover:bg-paper">
            <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      ) : (
        <p className="text-[14px] text-graphite">Click a fact chip under any sentence or criterion to see where it comes from in the note.</p>
      )}
      <pre className="min-h-0 overflow-y-auto font-sans text-[15px] leading-relaxed whitespace-pre-wrap">
        {at ? (
          <>
            {note.slice(0, at.start)}
            <mark ref={markRef} className="rounded-[4px] bg-sky/60 px-0.5 text-ink">
              {note.slice(at.start, at.end)}
            </mark>
            {note.slice(at.end)}
          </>
        ) : (
          note
        )}
      </pre>
    </div>
  );
}

function FactsPane({ visit, onPick }: { visit: Visit; onPick: (id: string) => void }) {
  const facts = visit.facts?.facts ?? [];
  if (!facts.length) return <p className="text-[14px] text-graphite">{visit.facts ? "No facts were found in this note." : "Build the packet to pull out the facts."}</p>;
  return (
    <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
      <p className="text-[14px] text-graphite">What Sully Text to JSON pulled out of the note. The criteria are judged from these, and the letter may only state these.</p>
      <ul className="flex flex-col gap-2">
        {facts.map((f) => (
          <li key={f.id}>
            <button type="button" onClick={() => onPick(f.id)} className="flex w-full items-start gap-3 rounded-[16px] border border-fog p-3 text-left hover:border-ink">
              <span className="font-mono text-[12px] font-semibold">{f.id}</span>
              <span className="flex flex-1 flex-col gap-1">
                <span className="text-[15px]">{f.label}</span>
                <span className="flex flex-wrap gap-1">
                  <Badge tone="outline">{KIND_LABELS[f.kind]}</Badge>
                  {f.kind === "tried" && typeof f.weeks === "number" ? <Badge tone="outline">{f.weeks} weeks (counted by the app)</Badge> : null}
                  {f.found ? <Badge tone="outline">Quote found in note</Badge> : <Badge tone="sky">Quote not found word for word</Badge>}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <details className="text-[14px]">
        <summary className="cursor-pointer font-medium">JSON</summary>
        <div className="mt-2">
          <JsonTree value={facts} />
        </div>
      </details>
    </div>
  );
}

function ChecksCard({ visit, problems }: { visit: Visit; problems: Issue[] }) {
  const draft = visit.draft.result!;
  return (
    <div className={`flex flex-col gap-4 rounded-[16px] border bg-paper p-6 md:p-8 ${problems.length ? "border-ink" : "border-fog"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[24px] font-medium tracking-[-0.02em]">{problems.length ? `${problems.length} thing${problems.length === 1 ? "" : "s"} to check` : "All checks passed"}</h2>
        <span className="text-[14px] text-graphite">{draft.attempts === 2 ? "M1 rewrote the letter once to fix what the first checks found." : "First draft of the letter."}</span>
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {draft.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-[15px]">
            {c.pass ? <Check aria-label="Passed" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} /> : <TriangleAlert aria-label="Needs a look" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />}
            <span>
              <span className="font-medium">{c.label}</span> <span className="text-graphite">· {c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {problems.length ? (
        <ul className="flex flex-col gap-1 border-t border-fog pt-4 text-[14px]">
          {problems.map((p, i) => (
            <li key={i}>• {p.text}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-[12px] text-graphite">Checks are plain code: they compare every sentence with the facts it cites, the facts with the note, and the request form with the code formats. They do not replace your review.</p>
    </div>
  );
}

function ApproveCard({
  visit,
  problems,
  ack,
  setAck,
  busy,
  onApprove,
  onUnapprove,
}: {
  visit: Visit;
  problems: Issue[];
  ack: boolean;
  setAck: (v: boolean) => void;
  busy: boolean;
  onApprove: () => void;
  onUnapprove: () => void;
}) {
  if (visit.approved) {
    return (
      <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-6 md:flex-row md:items-center">
        <Check aria-hidden className="h-5 w-5" strokeWidth={1.5} />
        <p className="flex-1 text-[15px]">
          Signed by {visit.approved.by} on {formatDate(visit.approved.at)}
          {visit.approved.acknowledgedIssues ? `, with ${visit.approved.acknowledgedIssues} flagged item${visit.approved.acknowledgedIssues === 1 ? "" : "s"} accepted` : ""}.
        </p>
        <Button size="sm" variant="secondary" onClick={onUnapprove} disabled={busy}>
          Take back signature
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6">
      <h2 className="text-[18px] font-medium">Sign the packet</h2>
      <p className="text-[14px] text-graphite">Read the letter against the note and the criteria table. Do not submit a request the note does not support: add what is missing to the chart first. Nothing can be printed, downloaded or sent until you sign, and the app never sends it on its own.</p>
      {problems.length ? (
        <label className="flex items-start gap-2 text-[14px]">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1" />I read the {problems.length} flagged item{problems.length === 1 ? "" : "s"} and the packet is right as written.
        </label>
      ) : null}
      <div>
        <Button onClick={onApprove} disabled={busy || (problems.length > 0 && !ack)}>
          <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          Sign packet
        </Button>
      </div>
    </div>
  );
}

function AppText({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[16px] bg-cream p-4 text-[15px]">
      {children}
      <p className="pt-1 text-[12px] text-graphite">Fixed app text. Never written by the model.</p>
    </div>
  );
}

function OutputCard({ visit, readOnly, busy, onSend }: { visit: Visit; readOnly: boolean; busy: boolean; onSend: () => void }) {
  const sent = visit.sent;
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6">
      <h2 className="text-[18px] font-medium">Submit it</h2>
      <p className="text-[14px] text-graphite">
        Print or fax the packet (cover sheet, request form, letter, criteria table), or download it as a FHIR request in the shape of HL7 Da Vinci PAS: a Claim with use &quot;preauthorization&quot; first, then the patient, coverage, plan, clinician and the signed packet. Built in plain code. From January 1, 2027, Medicare Advantage, Medicaid, CHIP and federal Marketplace plans must offer a prior authorization API built on FHIR.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href={`/packet/${visit.id}`} target="_blank" className={buttonClass("secondary", "sm")}>
          <FileText aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          Packet and PDF
        </Link>
        <a href={`/api/visits/${visit.id}/fhir?download`} className={buttonClass("secondary", "sm")}>
          <Download aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          PAS request bundle (JSON)
        </a>
        {!readOnly && visit.sample ? (
          <Button size="sm" onClick={onSend} disabled={busy}>
            <Send aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            {sent?.ok ? "Send again" : "Send to the FHIR test server"}
          </Button>
        ) : null}
      </div>
      {!visit.sample ? <p className="text-[12px] text-graphite">Only the synthetic sample requests can go to the public test server, because anyone can read it. Download the bundle instead.</p> : null}
      <p className="text-[12px] text-graphite">A payer takes the bundle at Claim/$submit. The public test server does not run that operation, so the send stores the same resources as a transaction and shows the IDs that come back.</p>
      {sent ? (
        <div className="flex flex-col gap-2 rounded-[16px] bg-cream p-4 text-[14px]">
          {sent.ok ? (
            <>
              <p className="font-medium">
                Sent to {sent.server} on {formatDate(sent.at)}. {sent.created.length} resources came back:
              </p>
              <ul className="flex flex-col gap-1">
                {sent.created.map((c) => (
                  <li key={`${c.resourceType}/${c.id}`}>
                    <a href={c.url} target="_blank" rel="noreferrer" className="font-mono text-[13px] underline underline-offset-4">
                      {c.resourceType}/{c.id}
                    </a>{" "}
                    <span className="text-graphite">{c.status}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Not sent: {sent.error}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

const STATUS_ICON = {
  met: <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />,
  not_met: <CircleX aria-hidden className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />,
  not_documented: <CircleDashed aria-hidden className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />,
};

function CriteriaCard({ criteria, factById, selected, onPick }: { criteria: CriterionResult[]; factById: Map<string, Fact>; selected: string | null; onPick: (id: string) => void }) {
  const sum = criteriaSummary(criteria);
  const ok = sum.met === criteria.length;
  return (
    <div className={`flex flex-col gap-4 rounded-[16px] border bg-paper p-6 md:p-8 ${ok ? "border-fog" : "border-ink"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[24px] font-medium tracking-[-0.02em]">
          <ListChecks aria-hidden className="h-5 w-5" strokeWidth={1.5} />
          Payer criteria: {criteriaLine(criteria).toLowerCase()}
        </h2>
        <span className="text-[14px] text-graphite">Judged in plain code from the facts. Never by the model.</span>
      </div>
      <ul className="flex flex-col divide-y divide-fog">
        {criteria.map((c) => (
          <CriterionRow key={c.id} c={c} factById={factById} selected={selected} onPick={onPick} />
        ))}
      </ul>
      {!ok ? (
        <p className="rounded-[16px] bg-cream p-4 text-[14px]">
          {sum.notMet ? "A criterion that is not met will likely be denied. " : ""}
          {sum.notDocumented ? "A criterion that is not documented is printed as such, never filled in. If it was done, add it to the note and build again. " : ""}
          The packet still prints the table as it stands.
        </p>
      ) : null}
    </div>
  );
}

function CriterionRow({ c, factById, selected, onPick, child }: { c: CriterionResult; factById: Map<string, Fact>; selected: string | null; onPick: (id: string) => void; child?: boolean }) {
  return (
    <li className={`flex flex-col gap-2 ${child ? "py-2" : "py-3"}`}>
      <div className="flex items-start gap-2">
        {STATUS_ICON[c.status]}
        <div className="flex flex-1 flex-col gap-1">
          <span className={child ? "text-[14px]" : "text-[15px] font-medium"}>{c.text}</span>
          <span className="text-[14px] text-graphite">{c.detail}</span>
          {c.factIds.length && !c.children ? (
            <span className="flex flex-wrap gap-1">
              {c.factIds.map((id) => (
                <FactChip key={id} fact={factById.get(id)} id={id} active={selected === id} onClick={() => onPick(id)} />
              ))}
            </span>
          ) : null}
        </div>
        <Badge tone={c.status === "met" ? "fog" : c.status === "not_met" ? "sky" : "outline"}>{CRITERION_LABELS[c.status]}</Badge>
      </div>
      {c.children ? (
        <ul className="ml-6 flex flex-col border-l border-fog pl-4">
          <li className="text-[12px] text-graphite">{c.logic === "anyOf" ? "Any one of:" : "All of:"}</li>
          {c.children.map((x) => (
            <CriterionRow key={x.id} c={x} factById={factById} selected={selected} onPick={onPick} child />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function RequestCard({
  visit,
  label,
  readOnly,
  editing,
  setEditing,
  form,
  setForm,
  busy,
  onSave,
}: {
  visit: Visit;
  label: string;
  readOnly: boolean;
  editing: boolean;
  setEditing: (v: boolean) => void;
  form: RequestForm;
  setForm: (f: RequestForm) => void;
  busy: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-medium">Request form</h2>
        {!readOnly ? (
          editing ? (
            <div className="flex gap-2">
              <Button size="sm" onClick={onSave} disabled={busy}>
                <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                Save and re-check
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)} disabled={busy}>
              <PenLine aria-hidden className="h-4 w-4" strokeWidth={1.5} />
              Edit
            </Button>
          )
        ) : null}
      </div>
      {editing ? (
        <RequestFields form={form} setForm={setForm} idPrefix="edit" />
      ) : (
        <dl className="grid gap-x-6 gap-y-2 text-[14px] md:grid-cols-[180px_1fr]">
          {requestLines(visit, label).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-graphite">{k}</dt>
              <dd className={v === "Not entered" ? "font-medium" : ""}>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="text-[12px] text-graphite">Typed by staff, checked by plain code (code formats, NPI check digit, dates). The model never writes or suggests a code.</p>
    </div>
  );
}
