/**
 * Step 6: build what goes to the health plan, in plain code. No model is involved.
 *
 * A FHIR R4 Bundle in the shape of the HL7 Da Vinci Prior Authorization Support
 * (PAS) request: the Claim comes first, then everything it points to.
 *
 *   Claim             use "preauthorization", the service codes, quantity and dates,
 *                     the ICD-10-CM diagnoses, priority (normal or stat for expedited)
 *   Patient, Coverage the member, the plan and the member ID
 *   Organization      the health plan (insurer) and the practice
 *   Practitioner      the ordering clinician, with NPI
 *   DocumentReference the signed packet (letter + criteria table) as text, attached
 *                     to the Claim as supporting information
 *
 * CMS-0057-F requires Medicare Advantage, Medicaid, CHIP and federal Marketplace plans
 * to offer a prior authorization FHIR API from January 1, 2027. A real PAS request is POSTed to [payer base]/Claim/$submit (or
 * through an X12 278 intermediary). This kit keeps the bundle small and readable; it
 * does not declare or claim conformance to the PAS profiles. The public HAPI test server does
 * not run $submit, so "Send" posts the same resources as a transaction instead.
 */
import { createHash } from "node:crypto";
import { getClinic } from "./clinic";
import { serviceLabel } from "./criteria";
import { packetPlainText } from "./sections";
import type { Code, Visit } from "./types";

export type FhirResource = { resourceType: string; [key: string]: unknown };
export type BundleEntry = { fullUrl: string; resource: FhirResource; request?: { method: "POST"; url: string; ifNoneExist?: string } };
export type FhirBundle = { resourceType: "Bundle"; type: "collection" | "transaction"; timestamp?: string; identifier?: { system: string; value: string }; entry: BundleEntry[] };

const SYSTEM = "urn:sully-build-kit:prior-auth";
const CODE_SYSTEMS: Record<Code["system"], string> = {
  CPT: "http://www.ama-assn.org/go/cpt",
  HCPCS: "https://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets",
  NDC: "http://hl7.org/fhir/sid/ndc",
  "ICD-10-CM": "http://hl7.org/fhir/sid/icd-10-cm",
};

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const uuid = (s: string) => {
  const h = createHash("sha256").update(s).digest("hex");
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

function humanName(full: string) {
  const clean = full.replace(/^(dr\.?|doctor)\s+/i, "").replace(/,.*$/, "").trim();
  const parts = clean.split(/\s+/);
  return [{ text: full.trim(), family: parts.length > 1 ? parts[parts.length - 1] : clean, given: parts.length > 1 ? parts.slice(0, -1) : undefined }];
}

const coding = (c: Code) => ({ coding: [{ system: CODE_SYSTEMS[c.system], code: c.code, ...(c.display ? { display: c.display } : {}) }], ...(c.display ? { text: c.display } : {}) });

/** The PAS-style request bundle (type "collection", Claim first). Throws if there is no packet. */
export function buildBundle(visit: Visit): FhirBundle {
  const letter = visit.draft.result;
  if (!letter) throw new Error("Build the packet first.");
  const clinic = getClinic();
  const label = serviceLabel(visit.service);
  const text = packetPlainText(visit, letter, clinic, label);
  const key = visit.id;
  const r = visit.request;

  const claimUrl = uuid(`claim:${key}`);
  const patientUrl = uuid(`patient:${key}`);
  const coverageUrl = uuid(`coverage:${key}`);
  const insurerUrl = uuid(`insurer:${visit.payer.name}`);
  const practiceUrl = uuid(`practice:${clinic.name}`);
  const practitionerUrl = uuid(`practitioner:${visit.provider.id}`);
  const docUrl = uuid(`doc:${key}:${hash(text)}`);

  const patient: FhirResource = {
    resourceType: "Patient",
    identifier: [{ system: `${SYSTEM}:patient`, value: hash(`${visit.id}:${visit.patient.name}`) }, ...(visit.payer.memberId ? [{ type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0203", code: "MB" }] }, system: `${SYSTEM}:member-id`, value: visit.payer.memberId }] : [])],
    name: humanName(visit.patient.name),
    ...(visit.patient.sex && ["female", "male", "other"].includes(visit.patient.sex) ? { gender: visit.patient.sex } : {}),
    ...(visit.patient.dob ? { birthDate: visit.patient.dob } : {}),
  };
  const insurer: FhirResource = {
    resourceType: "Organization",
    identifier: [{ system: `${SYSTEM}:payer`, value: hash(`payer:${visit.payer.name}`) }],
    active: true,
    type: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/organization-type", code: "ins", display: "Insurance Company" }] }],
    name: visit.payer.name || "Health plan",
    ...(visit.payer.phone || visit.payer.fax ? { telecom: [...(visit.payer.phone ? [{ system: "phone", value: visit.payer.phone }] : []), ...(visit.payer.fax ? [{ system: "fax", value: visit.payer.fax }] : [])] } : {}),
  };
  const practice: FhirResource = {
    resourceType: "Organization",
    identifier: [{ system: `${SYSTEM}:practice`, value: hash(`practice:${clinic.name}`) }],
    active: true,
    type: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/organization-type", code: "prov", display: "Healthcare Provider" }] }],
    name: clinic.name,
    ...(clinic.phone || clinic.fax ? { telecom: [...(clinic.phone ? [{ system: "phone", value: clinic.phone }] : []), ...(clinic.fax ? [{ system: "fax", value: clinic.fax }] : [])] } : {}),
  };
  const practitioner: FhirResource = {
    resourceType: "Practitioner",
    // The kit's own identifier comes first: the send matches on it. A shared test NPI can exist many times on a public server.
    identifier: [{ system: `${SYSTEM}:practitioner`, value: hash(visit.provider.id) }, ...(visit.provider.npi ? [{ system: "http://hl7.org/fhir/sid/us-npi", value: visit.provider.npi }] : [])],
    name: humanName(visit.provider.name),
  };
  const coverage: FhirResource = {
    resourceType: "Coverage",
    identifier: [{ system: `${SYSTEM}:coverage`, value: hash(`${visit.id}:${visit.payer.memberId}`) }],
    status: "active",
    subscriberId: visit.payer.memberId || undefined,
    beneficiary: { reference: patientUrl },
    payor: [{ reference: insurerUrl }],
    ...(visit.payer.groupId ? { class: [{ type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/coverage-class", code: "group" }] }, value: visit.payer.groupId }] } : {}),
  };
  const document: FhirResource = {
    resourceType: "DocumentReference",
    identifier: [{ system: `${SYSTEM}:document`, value: hash(`${visit.id}:${text}`) }],
    status: "current",
    docStatus: "final",
    type: { coding: [{ system: "http://loinc.org", code: "34109-9", display: "Note" }], text: "Letter of medical necessity" },
    subject: { reference: patientUrl },
    date: visit.approved?.at ?? new Date().toISOString(),
    author: [{ reference: practitionerUrl }],
    authenticator: visit.approved ? { reference: practitionerUrl } : undefined,
    description: `Letter of medical necessity and payer criteria: ${label}`,
    content: [{ attachment: { contentType: "text/plain; charset=utf-8", language: "en-US", data: Buffer.from(text, "utf8").toString("base64"), title: `Prior authorization packet: ${visit.patient.name}` } }],
  };
  const claim: FhirResource = {
    resourceType: "Claim",
    identifier: [{ system: `${SYSTEM}:claim`, value: hash(`${visit.id}:claim`) }],
    status: "active",
    type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/claim-type", code: "professional" }] },
    use: "preauthorization",
    patient: { reference: patientUrl },
    created: visit.approved?.at ?? new Date().toISOString(),
    insurer: { reference: insurerUrl },
    provider: { reference: practiceUrl },
    priority: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/processpriority", code: r.priority === "expedited" ? "stat" : "normal" }] },
    careTeam: [{ sequence: 1, provider: { reference: practitionerUrl }, role: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/claimcareteamrole", code: "primary" }] } }],
    supportingInfo: [{ sequence: 1, category: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/claiminformationcategory", code: "attachment" }] }, valueReference: { reference: docUrl } }],
    diagnosis: r.diagnoses.map((c, i) => ({ sequence: i + 1, diagnosisCodeableConcept: coding(c) })),
    insurance: [{ sequence: 1, focal: true, coverage: { reference: coverageUrl } }],
    item: r.services.map((c, i) => ({
      sequence: i + 1,
      careTeamSequence: [1],
      diagnosisSequence: r.diagnoses.map((_d, j) => j + 1),
      informationSequence: [1],
      productOrService: coding(c),
      ...(r.end ? { servicedPeriod: { start: r.start, end: r.end } } : r.start ? { servicedDate: r.start } : {}),
      quantity: { value: Number(r.quantity.match(/\d+(\.\d+)?/)?.[0] ?? 1), unit: r.quantity.replace(/^\s*\d+(\.\d+)?\s*/, "") || "unit" },
    })),
  };

  return {
    resourceType: "Bundle",
    type: "collection",
    identifier: { system: `${SYSTEM}:bundle`, value: hash(`${visit.id}:${text}`) },
    timestamp: visit.approved?.at ?? new Date().toISOString(),
    entry: [
      { fullUrl: claimUrl, resource: claim },
      { fullUrl: patientUrl, resource: patient },
      { fullUrl: coverageUrl, resource: coverage },
      { fullUrl: insurerUrl, resource: insurer },
      { fullUrl: practiceUrl, resource: practice },
      { fullUrl: practitionerUrl, resource: practitioner },
      { fullUrl: docUrl, resource: document },
    ],
  };
}

/** The same resources as a transaction, for a plain FHIR server (the public test server has no $submit). */
export function asTransaction(bundle: FhirBundle): FhirBundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: bundle.entry.map((e) => ({ fullUrl: e.fullUrl, resource: e.resource, request: { method: "POST", url: e.resource.resourceType } })),
  };
}
