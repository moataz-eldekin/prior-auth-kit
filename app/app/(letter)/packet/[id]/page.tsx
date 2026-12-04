import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PrintBar } from "@/components/visit/PrintBar";
import { canView, requirePageUser } from "@/lib/auth";
import { getClinic } from "@/lib/clinic";
import { serviceLabel } from "@/lib/criteria";
import { closing, CRITERION_LABELS, criteriaLine, longDay, opening, packetPlainText, PRIORITY_LABELS, requestLines, sectionTitle, signature } from "@/lib/sections";
import { getVisit } from "@/lib/store";
import type { ReactNode } from "react";
import type { CriterionResult, Fact } from "@/lib/types";

/**
 * The packet, print-ready (Print, or Save as PDF in the print dialog): fax cover
 * sheet, request form, letter of medical necessity, payer criteria table with the
 * note's own words. A packet not yet signed carries a draft banner.
 */
export default async function PacketPage({ params }: PageProps<"/packet/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const visit = await getVisit(id);
  if (!visit || !canView(user, visit) || !visit.draft.result) notFound();
  const d = visit.draft.result;
  const clinic = getClinic();
  const label = serviceLabel(d.service);
  const facts = new Map((visit.facts?.facts ?? []).map((f) => [f.id, f]));
  const pages = 4;

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-6 py-10 font-serif print:max-w-none print:px-0 print:py-0">
      <PrintBar text={packetPlainText(visit, d, clinic, label)} approved={Boolean(visit.approved)} backHref={`/visits/${visit.id}`} />
      {!visit.approved ? <p className="rounded-[16px] border border-ink p-4 font-sans text-[15px] font-medium">Draft: not signed yet. Do not send this packet.</p> : null}

      {/* 1. Fax cover sheet */}
      <section className="flex flex-col gap-4 font-sans">
        <Letterhead clinic={clinic} />
        <h1 className="text-[28px] font-medium tracking-[-0.02em]">Fax: prior authorization request</h1>
        <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-[15px]">
          <dt className="text-graphite">To</dt>
          <dd>{visit.payer.name || "Health plan"}, utilization management</dd>
          <dt className="text-graphite">Fax</dt>
          <dd>{visit.payer.fax ?? "From the plan's prior authorization form"}</dd>
          <dt className="text-graphite">From</dt>
          <dd>
            {visit.provider.name}
            {visit.provider.credentials ? `, ${visit.provider.credentials}` : ""}, {clinic.name}
          </dd>
          <dt className="text-graphite">Phone / fax</dt>
          <dd>{[clinic.phone, clinic.fax].filter(Boolean).join(" / ") || "Not set"}</dd>
          <dt className="text-graphite">Date</dt>
          <dd>{longDay((visit.approved?.at ?? new Date().toISOString()).slice(0, 10))}</dd>
          <dt className="text-graphite">Pages</dt>
          <dd>{pages}, including this one</dd>
          <dt className="text-graphite">Re</dt>
          <dd>
            {label} for member {visit.payer.memberId || "(member ID not entered)"} · {PRIORITY_LABELS[visit.request.priority]} review
          </dd>
        </dl>
        <p className="rounded-[16px] border border-fog p-4 text-[13px] text-graphite">
          Confidential health information. If you received this fax in error, notify the sender at the number above and destroy all pages.
        </p>
      </section>

      {/* 2. Request form */}
      <section className="flex flex-col gap-4 border-t border-ink pt-6 font-sans break-before-page print:border-0 print:pt-0">
        <Letterhead clinic={clinic} />
        <h2 className="text-[22px] font-medium tracking-[-0.02em]">Prior authorization request</h2>
        <dl className="grid grid-cols-[180px_1fr] gap-y-2 text-[15px]">
          {requestLines(visit, label).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-graphite">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
          <dt className="text-graphite">Payer criteria</dt>
          <dd>{criteriaLine(d.criteria)} (page 4)</dd>
        </dl>
      </section>

      {/* 3. Letter of medical necessity */}
      <section className="flex flex-col gap-4 border-t border-ink pt-6 text-[16px] leading-relaxed break-before-page print:border-0 print:pt-0">
        <Letterhead clinic={clinic} />
        <p>{longDay(visit.visitDate)}</p>
        <p className="font-sans text-[14px] font-semibold">
          Letter of medical necessity · {label}
          <br />
          <span className="font-normal">
            Re: {visit.patient.name}
            {visit.patient.dob ? `, DOB ${longDay(visit.patient.dob)}` : ""} · Member ID {visit.payer.memberId || "not entered"}
          </span>
        </p>
        <p>To the utilization review team at {visit.payer.name || "the health plan"},</p>
        <p>{opening(visit, label)}</p>
        {d.sections
          .filter((s) => s.sentences.length)
          .map((s) => (
            <div key={s.key} className="flex flex-col gap-1 break-inside-avoid">
              <h3 className="font-sans text-[13px] font-semibold tracking-[0.04em] uppercase">{sectionTitle(s.key)}</h3>
              <p>{s.sentences.map((x) => x.text).join(" ")}</p>
            </div>
          ))}
        <p>{closing(clinic)}</p>
        <div className="flex flex-col pt-2">
          <p>Sincerely,</p>
          <div className="h-10" />
          {signature(visit).map((line, i) => (
            <p key={line} className={i === 0 ? "font-medium" : "text-[14px] text-graphite"}>
              {line}
            </p>
          ))}
        </div>
      </section>

      {/* 4. Criteria table */}
      <section className="flex flex-col gap-4 border-t border-ink pt-6 font-sans break-before-page print:border-0 print:pt-0">
        <h2 className="text-[22px] font-medium tracking-[-0.02em]">Payer criteria: {criteriaLine(d.criteria).toLowerCase()}</h2>
        <p className="text-[13px] text-graphite">Each criterion of the plan&apos;s policy, with the words from the visit note that document it. &quot;Not documented&quot; means the note does not say; nothing was filled in.</p>
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-ink text-left">
              <th className="py-2 pr-3 font-semibold">Criterion</th>
              <th className="py-2 pr-3 font-semibold">Status</th>
              <th className="py-2 font-semibold">From the note</th>
            </tr>
          </thead>
          <tbody>
            {d.criteria.flatMap((c) => rows(c, facts, 0))}
          </tbody>
        </table>
      </section>

      {visit.approved ? (
        <footer className="border-t border-fog pt-3 font-sans text-[12px] text-graphite">
          Reviewed and signed by {visit.approved.by} on {longDay(visit.approved.at.slice(0, 10))}. Drafted with Sully from the visit note.
        </footer>
      ) : null}
    </div>
  );
}

function rows(c: CriterionResult, facts: Map<string, Fact>, depth: number): ReactNode[] {
  const quotes = c.children ? [] : c.factIds.map((id) => facts.get(id)).filter((f): f is Fact => Boolean(f));
  return [
    <tr key={`${c.id}-${depth}`} className="border-b border-fog align-top break-inside-avoid">
      <td className="py-2 pr-3" style={{ paddingLeft: depth * 16 }}>
        {depth ? "· " : ""}
        {c.text}
      </td>
      <td className="py-2 pr-3 font-semibold whitespace-nowrap">{CRITERION_LABELS[c.status]}</td>
      <td className="py-2">
        <span className="text-graphite">{c.detail}</span>
        {quotes.map((f) => (
          <span key={f.id} className="mt-1 block font-serif">
            {f.quote ? `"${f.quote}"` : f.label}
          </span>
        ))}
      </td>
    </tr>,
    ...(c.children ?? []).flatMap((x) => rows(x, facts, depth + 1)),
  ];
}

function Letterhead({ clinic }: { clinic: ReturnType<typeof getClinic> }) {
  return (
    <header className="flex flex-col gap-1 border-b border-ink pb-3 font-sans">
      <p className="text-[20px] font-medium tracking-[-0.02em]">{clinic.name}</p>
      {clinic.address ? <p className="text-[13px] text-graphite">{clinic.address}</p> : null}
      <p className="text-[13px] text-graphite">{[clinic.phone && `Phone ${clinic.phone}`, clinic.fax && `Fax ${clinic.fax}`].filter(Boolean).join(" · ")}</p>
    </header>
  );
}
