/**
 * The administrative block of the request: plan, member ID, codes, quantity,
 * dates and NPI. Staff type it; plain code checks it. The model never writes
 * or suggests a code. (Studies of AI-drafted prior auth letters found missing or
 * wrong CPT and ICD-10 codes and missing authorization periods, so this block
 * stays out of the model's hands.) Shared by the server and the browser.
 */
import type { AuthRequest, Code, CodeSystem, Payer, Priority } from "./types";

export const CODE_SYSTEMS: CodeSystem[] = ["CPT", "HCPCS", "NDC", "ICD-10-CM"];

const FORMATS: Record<CodeSystem, { re: RegExp; example: string }> = {
  CPT: { re: /^\d{4}[0-9FTU]$/, example: "72148" },
  HCPCS: { re: /^[A-V]\d{4}$/, example: "E2103" },
  NDC: { re: /^(\d{4}-\d{4}-\d{2}|\d{5}-\d{3}-\d{2}|\d{5}-\d{4}-\d{1}|\d{5}-\d{4}-\d{2}|\d{11})$/, example: "0169-4181-13" },
  "ICD-10-CM": { re: /^[A-TV-Z]\d[0-9A-Z](\.[0-9A-Z]{1,4})?$/, example: "M54.16" },
};

export function codeProblem(c: Code): string | null {
  const f = FORMATS[c.system];
  return f.re.test(c.code) ? null : `${c.system} code "${c.code}" is not in the right format (for example ${f.example}).`;
}

/** NPI check digit: Luhn over "80840" + the first 9 digits. */
export function validNpi(npi: string | undefined): boolean {
  if (!npi || !/^\d{10}$/.test(npi)) return false;
  const digits = `80840${npi.slice(0, 9)}`.split("").map(Number);
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits[digits.length - 1 - i];
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(npi[9]);
}

/** Everything missing or malformed in the request block, in plain words. */
export function requestProblems(payer: Payer, request: AuthRequest, npi: string | undefined): string[] {
  const out: string[] = [];
  if (!payer.name.trim()) out.push("Add the health plan.");
  if (!payer.memberId.trim()) out.push("Add the member ID.");
  if (!request.services.length) out.push("Add the CPT, HCPCS or NDC code for what is requested.");
  if (request.services.some((c) => c.system === "ICD-10-CM")) out.push("Service codes must be CPT, HCPCS or NDC. ICD-10-CM codes go with the diagnoses.");
  if (!request.diagnoses.length) out.push("Add at least one ICD-10-CM diagnosis code.");
  if (request.diagnoses.some((c) => c.system !== "ICD-10-CM")) out.push("Diagnosis codes must be ICD-10-CM.");
  for (const c of [...request.services, ...request.diagnoses]) {
    const p = codeProblem(c);
    if (p) out.push(p);
  }
  if (!request.quantity.trim()) out.push("Add the quantity (for example 1 study, or 4 pens for 28 days).");
  if (!request.start) out.push("Add the first date of service.");
  if (request.end && request.start && request.end < request.start) out.push("The last date of service is before the first.");
  if (!npi) out.push("Add the ordering clinician's NPI to their profile.");
  else if (!validNpi(npi)) out.push(`NPI ${npi} fails the NPI check digit.`);
  return out;
}

// ---------- Parsing what staff typed ----------

/** "M54.16 Radiculopathy, lumbar region" per line -> codes. The system is given; the rest of the line is the description. */
export function parseCodes(text: string, system: CodeSystem): Code[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((line) => {
      const [code, ...rest] = line.split(/\s+/);
      return { system, code: code.toUpperCase().replace(/[,;]$/, "").slice(0, 20), ...(rest.length ? { display: rest.join(" ").replace(/^[-:,\s]+/, "").slice(0, 120) } : {}) };
    });
}

export function codesText(codes: Code[]): string {
  return codes.map((c) => `${c.code}${c.display ? ` ${c.display}` : ""}`).join("\n");
}

const day = (v: unknown) => {
  const s = String(v ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
};
const str = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Reads {payer, request} from a JSON body. Missing values stay empty: the checks flag them. */
export function parseRequestBody(body: Record<string, unknown>): { payer: Payer; request: AuthRequest } {
  const p = (body.payer ?? {}) as Record<string, unknown>;
  const r = (body.request ?? {}) as Record<string, unknown>;
  const system = CODE_SYSTEMS.includes(r.serviceSystem as CodeSystem) ? (r.serviceSystem as CodeSystem) : "CPT";
  const services = Array.isArray(r.services) ? (r.services as Code[]).filter((c) => c && CODE_SYSTEMS.includes(c.system)).map((c) => ({ system: c.system, code: str(c.code, 20).toUpperCase(), ...(c.display ? { display: str(c.display, 120) } : {}) })) : parseCodes(String(r.servicesText ?? ""), system);
  const diagnoses = Array.isArray(r.diagnoses) ? (r.diagnoses as Code[]).filter((c) => c && c.system === "ICD-10-CM").map((c) => ({ system: c.system, code: str(c.code, 20).toUpperCase(), ...(c.display ? { display: str(c.display, 120) } : {}) })) : parseCodes(String(r.diagnosesText ?? ""), "ICD-10-CM");
  return {
    payer: {
      name: str(p.name, 120),
      memberId: str(p.memberId, 40),
      ...(str(p.groupId, 40) ? { groupId: str(p.groupId, 40) } : {}),
      ...(str(p.phone, 40) ? { phone: str(p.phone, 40) } : {}),
      ...(str(p.fax, 40) ? { fax: str(p.fax, 40) } : {}),
    },
    request: {
      services: services.slice(0, 6),
      diagnoses: diagnoses.slice(0, 6),
      quantity: str(r.quantity, 80),
      start: day(r.start) ?? "",
      ...(day(r.end) ? { end: day(r.end) } : {}),
      ...(str(r.siteOfService, 120) ? { siteOfService: str(r.siteOfService, 120) } : {}),
      priority: (r.priority === "expedited" ? "expedited" : "standard") as Priority,
    },
  };
}
