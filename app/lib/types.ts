// Shared types used by the server and the browser.

export type Credential = "MD" | "DO" | "NP" | "PA";

export type Role = "admin" | "provider";

export type ProviderProfile = {
  credentials: Credential;
  specialty: string;
  npi?: string;
};

/** A logged-in account as the app sees it (never includes the password hash). */
export type User = {
  id: string;
  role: Role;
  email: string;
  name: string;
  createdAt: string;
} & Partial<ProviderProfile>;

/** A provider account: a user with a clinical profile. */
export type Provider = User & ProviderProfile & { role: "provider" };

/** What is saved in data/accounts.json. */
export type StoredAccount = User & { passwordHash: string };

/** A friendly error that is safe to show in the UI. */
export type AppError = {
  title: string;
  message: string;
  status?: number | null;
  code?: string;
  requestId?: string;
};

/** One request made to Sully, recorded for the developer panel. */
export type ApiCall = {
  id: string;
  label: string;
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody?: string; // truncated for display
  status: number | null;
  ok: boolean;
  latencyMs: number;
  requestId?: string;
  responsePreview?: string;
  error?: string;
  curl: string;
  demo: boolean;
  note?: string;
  /** "fhir" for the public FHIR test server; Sully calls leave it empty. */
  service?: "fhir";
  usage?: { promptTokens: number; completionTokens: number };
  at: string;
};

// ---------- What Text to JSON pulls out of the visit note ----------

/** Fact kinds and the id prefix the letter cites them by ("T2" = second treatment tried). */
export type FactKind = "request" | "diagnosis" | "history" | "exam" | "result" | "negative" | "tried" | "medicine" | "allergy" | "plan";
export const FACT_PREFIX: Record<FactKind, string> = {
  request: "R",
  diagnosis: "D",
  history: "H",
  exam: "E",
  result: "L",
  negative: "N",
  tried: "T",
  medicine: "M",
  allergy: "Y",
  plan: "P",
};

export type MedAction = "current" | "start" | "stop" | "change";
/** Why a treatment that was tried ended. side_effects and contraindicated count as tried in most payer policies. */
export type StopReason = "ineffective" | "side_effects" | "contraindicated" | "completed" | "ongoing" | "other";

/** One fact from the note. `quote` is copied from the note and checked by the server. */
export type Fact = {
  id: string; // R1, D1, T2, ...
  kind: FactKind;
  /** Short label shown in chips and checks, e.g. "Physical therapy, 3 weeks, no improvement". */
  label: string;
  quote: string | null;
  /** True when the quote was found word for word in the note. */
  found: boolean;
  name?: string;
  // medicine
  dose?: string | null;
  frequency?: string | null;
  action?: MedAction;
  previousDose?: string | null;
  // result
  value?: string | null;
  date?: string | null; // YYYY-MM-DD when the note gives a full date
  when?: string | null; // as written
  // tried
  duration?: string | null; // as written, e.g. "3 weeks"
  start?: string | null; // YYYY-MM-DD
  end?: string | null; // YYYY-MM-DD
  /** Weeks worked out by the app from the duration or the dates. Never by the model. */
  weeks?: number | null;
  outcome?: string | null;
  stopReason?: StopReason | null;
  // allergy
  reaction?: string | null;
};

export type VisitFacts = { facts: Fact[]; requestId?: string; textHash: string; at: string };

// ---------- The request staff fill in (never written by the model) ----------

export type CodeSystem = "CPT" | "HCPCS" | "NDC" | "ICD-10-CM";
export type Code = { system: CodeSystem; code: string; display?: string };
export type Payer = { name: string; memberId: string; groupId?: string; phone?: string; fax?: string };
export type Priority = "standard" | "expedited";

/** The administrative block. Typed by staff, checked by plain code. */
export type AuthRequest = {
  /** CPT, HCPCS or NDC for what is requested. */
  services: Code[];
  /** ICD-10-CM codes. */
  diagnoses: Code[];
  quantity: string; // "1 study", "4 pens (28 days)"
  start: string; // YYYY-MM-DD
  end?: string; // YYYY-MM-DD
  siteOfService?: string;
  priority: Priority;
};

// ---------- Payer criteria (config/payer-criteria.json, judged by plain code) ----------

export type CriterionStatus = "met" | "not_met" | "not_documented";
export type CriterionResult = {
  id: string;
  text: string;
  status: CriterionStatus;
  /** What plain code found, in words, e.g. "3 weeks documented (T1). The policy asks for at least 6." */
  detail: string;
  factIds: string[];
  /** For "any of" and "all of" groups. */
  logic?: "anyOf" | "allOf";
  children?: CriterionResult[];
};

// ---------- The letter of medical necessity M1 writes ----------

export type SectionKey = "request" | "history" | "findings" | "tried" | "medicines" | "plan";

export type Sentence = {
  id: string; // s1, s2, ...
  text: string;
  facts: string[]; // fact ids it states
  edited?: boolean; // changed by the clinician
};
export type Section = { key: SectionKey; sentences: Sentence[] };

export type CheckId = "cited" | "coverage" | "numbers" | "sides" | "medicines" | "negatives" | "added" | "codes" | "criteria" | "request";
export type Issue = {
  check: CheckId;
  text: string; // what is wrong, in plain words
  sentenceId?: string;
  factId?: string;
  /** True when a rewrite cannot fix it (the note or the request form lacks something). The clinician still has to read it. */
  noRewrite?: boolean;
};
export type CheckResult = {
  id: CheckId;
  label: string;
  pass: boolean;
  detail: string;
};

export type Letter = {
  service: string;
  sections: Section[];
  /** Sentences M1 wrote that cite no fact from the note. Not shown in the letter. */
  dropped: Array<{ text: string; why: string }>;
  checks: CheckResult[];
  issues: Issue[];
  /** Each payer criterion judged by plain code from the facts. */
  criteria: CriterionResult[];
  /** 1 = first try passed, 2 = passed after the one rewrite, or still has issues after it. */
  attempts: number;
};

export type Step<T> = {
  status: "idle" | "running" | "done" | "error";
  startedAt?: string;
  finishedAt?: string;
  progress?: string;
  result?: T;
  error?: AppError;
};

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

/** What came back from the FHIR test server. */
export type SendResult = {
  server: string;
  at: string;
  ok: boolean;
  created: Array<{ resourceType: string; id: string; url: string; status: string }>;
  error?: string;
};

// ---------- Visits (one prior auth request each) ----------

export type Visit = {
  id: string;
  createdAt: string;
  updatedAt: string;
  demo: boolean;
  provider: Pick<Provider, "id" | "name" | "credentials" | "specialty" | "npi">;
  patient: { name: string; dob?: string; sex?: string };
  visitDate: string; // YYYY-MM-DD
  setting: string; // "Clinic visit", "Telehealth visit", ...
  /** Which payer policy the request is checked against (config/payer-criteria.json). */
  service: string;
  payer: Payer;
  request: AuthRequest;
  note: string;
  sample?: string;
  facts?: VisitFacts;
  draft: Step<Letter>;
  approved?: { by: string; at: string; acknowledgedIssues: number };
  sent?: SendResult;
  calls: ApiCall[];
};
