/**
 * Packet layout shared by the server and the browser: letter sections, labels,
 * and the fixed app text (opening, request block, criteria table, signature).
 * The model never writes any of these.
 */
import type { Clinic } from "./clinic";
import type { AuthRequest, Code, CriterionResult, CriterionStatus, FactKind, Letter, Priority, SectionKey, Visit } from "./types";

type SectionDef = { key: SectionKey; title: string; kinds: FactKind[]; rule: string };

export const SECTIONS: SectionDef[] = [
  { key: "request", title: "Request and diagnosis", kinds: ["request", "diagnosis"], rule: "What is requested, the reason the note gives, and every diagnosis with its severity and side." },
  { key: "history", title: "Clinical history", kinds: ["history"], rule: "The history of the problem: symptoms with how long they have lasted, how they affect daily life, and relevant past history. Keep every side, duration and date exactly." },
  { key: "findings", title: "Exam and results", kinds: ["exam", "result", "negative"], rule: "Every exam finding, every result with its value and its date, and every pertinent negative, kept as a negative." },
  { key: "tried", title: "Treatment already tried", kinds: ["tried"], rule: "Every treatment already tried: what, how long or when, how it went, and why it ended, exactly as the facts say. Never lengthen a duration." },
  { key: "medicines", title: "Current medicines and allergies", kinds: ["medicine", "allergy"], rule: "Every medicine with dose and frequency, saying which were started, stopped or changed, and every allergy (or no known drug allergies)." },
  { key: "plan", title: "Plan", kinds: ["plan"], rule: "The rest of the plan as written." },
];

export const SECTION_ORDER: SectionKey[] = SECTIONS.map((s) => s.key);

export function sectionTitle(key: SectionKey): string {
  return SECTIONS.find((s) => s.key === key)?.title ?? key;
}

export const PRIORITY_LABELS: Record<Priority, string> = { standard: "Standard", expedited: "Expedited (urgent)" };

export const CRITERION_LABELS: Record<CriterionStatus, string> = { met: "Met", not_met: "Not met", not_documented: "Not documented" };

export function criteriaSummary(results: CriterionResult[]): { met: number; notMet: number; notDocumented: number } {
  return {
    met: results.filter((c) => c.status === "met").length,
    notMet: results.filter((c) => c.status === "not_met").length,
    notDocumented: results.filter((c) => c.status === "not_documented").length,
  };
}

/** One line for the packet header: "All 4 criteria met" or "2 of 4 met, 1 not met, 1 not documented". */
export function criteriaLine(results: CriterionResult[]): string {
  const s = criteriaSummary(results);
  if (!results.length) return "No criteria for this service";
  if (s.met === results.length) return `All ${results.length} criteria met`;
  return [`${s.met} of ${results.length} met`, s.notMet ? `${s.notMet} not met` : null, s.notDocumented ? `${s.notDocumented} not documented` : null].filter(Boolean).join(", ");
}

export function formatCode(c: Code): string {
  return `${c.system} ${c.code}${c.display ? ` (${c.display})` : ""}`;
}

/** Age in whole years on the visit date, from YYYY-MM-DD strings. */
export function ageOn(dob: string | undefined, day: string): number | null {
  const a = dob?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const b = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!a || !b) return null;
  let age = +b[1] - +a[1];
  if (+b[2] < +a[2] || (+b[2] === +a[2] && +b[3] < +a[3])) age--;
  return age >= 0 && age < 130 ? age : null;
}

/** "2026-11-02" -> "November 2, 2026" (no time zone shift). */
export function longDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function servicePeriod(r: AuthRequest): string {
  return r.end ? `${longDay(r.start)} to ${longDay(r.end)}` : `From ${longDay(r.start)}`;
}

/** The opening line of the letter (app text). */
export function opening(visit: Pick<Visit, "patient" | "request">, serviceLabel: string): string {
  const what = visit.request.services.length ? `${serviceLabel} (${visit.request.services.map((c) => `${c.system} ${c.code}`).join(", ")})` : serviceLabel;
  return `I am requesting prior authorization of ${what} for my patient ${visit.patient.name}. The clinical facts below are taken from my note of the visit.`;
}

export function closing(clinic: Clinic): string {
  return `The payer criteria table that follows shows each criterion and where the note documents it. Please call ${clinic.phone ?? "my office"}${clinic.fax ? ` or fax ${clinic.fax}` : ""} if you need more records or a peer-to-peer review.`;
}

export function signature(visit: Pick<Visit, "provider">): string[] {
  const p = visit.provider;
  return [`${p.name}${p.credentials ? `, ${p.credentials}` : ""}`, p.specialty, p.npi ? `NPI ${p.npi}` : ""].filter(Boolean);
}

/** The request block as lines (app text, typed by staff). */
export function requestLines(visit: Visit, serviceLabel: string): Array<[string, string]> {
  const r = visit.request;
  return [
    ["Health plan", visit.payer.name || "Not entered"],
    ["Member ID", visit.payer.memberId || "Not entered"],
    ...(visit.payer.groupId ? ([["Group", visit.payer.groupId]] as Array<[string, string]>) : []),
    ["Patient", `${visit.patient.name}${visit.patient.dob ? `, DOB ${longDay(visit.patient.dob)}` : ""}`],
    ["Requested", serviceLabel],
    ["Service codes", r.services.length ? r.services.map(formatCode).join("; ") : "Not entered"],
    ["Diagnosis codes", r.diagnoses.length ? r.diagnoses.map(formatCode).join("; ") : "Not entered"],
    ["Quantity", r.quantity || "Not entered"],
    ["Dates of service", r.start ? servicePeriod(r) : "Not entered"],
    ...(r.siteOfService ? ([["Site of service", r.siteOfService]] as Array<[string, string]>) : []),
    ["Review type", PRIORITY_LABELS[r.priority]],
    ["Ordering clinician", `${visit.provider.name}${visit.provider.credentials ? `, ${visit.provider.credentials}` : ""}${visit.provider.npi ? `, NPI ${visit.provider.npi}` : ""}`],
  ];
}

function criteriaRows(results: CriterionResult[], depth = 0): string[] {
  return results.flatMap((c) => [`${"  ".repeat(depth)}- ${c.text}: ${CRITERION_LABELS[c.status]}. ${c.detail}`, ...criteriaRows(c.children ?? [], depth + 1)]);
}

/** The whole packet as plain text: for copying, and for the FHIR DocumentReference. */
export function packetPlainText(visit: Visit, letter: Letter, clinic: Clinic, serviceLabel: string): string {
  const head = [clinic.name, clinic.address, [clinic.phone && `Phone ${clinic.phone}`, clinic.fax && `Fax ${clinic.fax}`].filter(Boolean).join(" · ")].filter(Boolean);
  return [
    ...head,
    "",
    `Prior authorization request · ${longDay(visit.visitDate)}`,
    ...requestLines(visit, serviceLabel).map(([k, v]) => `${k}: ${v}`),
    "",
    "LETTER OF MEDICAL NECESSITY",
    "",
    `To the utilization review team at ${visit.payer.name || "the health plan"},`,
    "",
    opening(visit, serviceLabel),
    ...letter.sections.filter((s) => s.sentences.length).flatMap((s) => ["", sectionTitle(s.key), s.sentences.map((x) => x.text).join(" ")]),
    "",
    closing(clinic),
    "",
    "Sincerely,",
    ...signature(visit),
    "",
    `PAYER CRITERIA: ${criteriaLine(letter.criteria)}`,
    ...criteriaRows(letter.criteria),
  ].join("\n");
}
