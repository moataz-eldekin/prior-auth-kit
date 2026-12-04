# Prior Auth Packets app

The Next.js app for the [Prior Auth Packet Kit](../README.md).

## Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Without a Sully key the app runs in **demo mode**: the 8 sample requests replay a recorded live run, and no Sully request is sent.

| Variable | What it does |
|---|---|
| `SULLY_ACCOUNT_ID`, `SULLY_API_KEY` | Your Sully API credentials from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). Leave the key empty for demo mode. |
| `SULLY_API_BASE_URL` | `https://api.sully.ai` |
| `SESSION_SECRET` | Signs the staff session cookie. Use `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created on first run. |
| `FHIR_TEST_SERVER` | Optional. The public FHIR R4 server signed sample packets are sent to. Default `https://hapi.fhir.org/baseR4`. |

The practice letterhead (name, address, phone and fax) is in [`config/clinic.json`](config/clinic.json). The sample payer criteria are in [`config/payer-criteria.json`](config/payer-criteria.json). They are written for this kit and are not any real plan's policy.

## Logins

| Role | Default login | Can do |
|---|---|---|
| Admin | `admin@example.com` / `change-me` | Manage provider accounts, view every request (read only) |
| Provider | `dr.rivera@example.com` / `change-me` | Add requests, build, edit and sign packets, print them, send samples to the test server |

Change both passwords before anyone else can reach the app.

## Where things are

| Path | What it is |
|---|---|
| `lib/extract.ts` | Step 2: the Text to JSON schema and the numbered, checked facts (with weeks computed for each treatment tried) |
| `lib/criteria.ts`, `config/payer-criteria.json` | The payer criteria engine: met, not met or not documented, in plain code |
| `lib/letter.ts` | Step 3: the M1 system prompt, the request and the sentence validation |
| `lib/checks.ts` | Step 4: the plain-code checks (coverage, numbers, sides, medicines, negatives, added conclusions, codes, criteria claims, the request form) |
| `lib/request.ts` | The request form: code formats (CPT, HCPCS, NDC, ICD-10-CM) and the NPI check digit |
| `lib/sections.ts` | Letter sections, the opening, the request block, the signature and the plain-text packet |
| `lib/pipeline.ts` | The run: facts, criteria, write, check, one rewrite, save |
| `lib/fhir.ts`, `lib/send.ts` | Step 6: the PAS-style request bundle and the send to the test server |
| `lib/demo.ts`, `lib/samples.ts` | Demo mode and the sample requests |
| `app/(staff)/visits/[id]` | Review screen; `app/(letter)/packet/[id]` is the printable packet |
| `test-data/visits/` | 8 synthetic visit notes with the expected criteria and what each letter must and must not say |
| `scripts/eval.py` | The live eval (needs keys and a running app) |
| `docs-sully/` | The Sully docs pages this app was built from |

## Eval

```bash
npm run dev                      # in one terminal, with your keys in .env.local
python3 scripts/eval.py          # all 8 requests; --only 01,05 for some; --record-demo to save demo runs
```

It needs Python 3 with `certifi` (`pip install certifi`). Results go to `eval/RESULTS.md`.
