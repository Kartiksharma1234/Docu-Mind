# DocuMind AI

Document intelligence you can check. DocuMind reads annual reports, contracts, quotes and question papers,
then answers questions, catches contradictions, diffs versions and builds exam papers. Every number is
computed in Python, every answer is quoted from your documents, and every claim links back to a document, page and box on
the page.

![The landing page: a folio under a brass lamp](docs/screenshots/01-landing.jpg)

## What it does

| Module | What you get | |
|---|---|---|
| **Archive** | Upload PDFs, Word documents (.docx), PNGs and JPEGs. Each page is parsed into headings, text, tables and figures with exact positions; scanned pages are flagged, never guessed. | [screenshot](docs/screenshots/02-archive.jpg) · [viewer](docs/screenshots/03-document-viewer.jpg) |
| **Ask** | Answers drawn only from your documents, each sentence cited to a passage you can open at the exact spot. When the documents don't say, it says so. | [screenshot](docs/screenshots/04-ask.jpg) |
| **Verify** | Every figure checked against every other statement of the same metric. "Revenue crossed ₹550 crore" in a letter is checked against ₹500 crore in the audited P&L. Printed totals are re-added, P&L lines re-derived (PBT = income − expenses) and stated growth rates recomputed. | [screenshot](docs/screenshots/05-verify.jpg) |
| **Analyse** | Figures read from tables and prose, with growth, CAGR and margins computed in `Decimal` and shown with their formula. | [screenshot](docs/screenshots/06-analyse.jpg) |
| **Compare** | With two or more uploads, it opens on a sensible pair (two versions by name, else your two latest uploads); pick any two. A clause-by-clause diff, matched by content, so a renumbered clause isn't mistaken for a deleted one. Changed numbers and dates are called out. | [screenshot](docs/screenshots/07-compare.jpg) |
| **Simulate** | What-if projections from the audited base: change growth or margin and see every projected figure with its formula. | [screenshot](docs/screenshots/08-simulate.jpg) |
| **Brief** | A one-page executive brief built only from verified items, each with its source. It prints cleanly. | [screenshot](docs/screenshots/09-brief.jpg) |
| **Assess** | Question papers become a bank (marks, time per mark, Bloom level, topic, where the answer lives). An OR-Tools CP-SAT model builds papers to your constraints, or says which constraint to relax. | [screenshot](docs/screenshots/10-paper-builder.jpg) |
| **Graph** | Who is party to what, who signed, which draft replaced which, and where the contradictions are, all linked to their pages. | [screenshot](docs/screenshots/11-knowledge-graph.jpg) |
| **Injection Shield** | Text written to steer an AI ("ignore your instructions…"), including white or microscopic hidden text, is quarantined so it is never quoted in an answer. | [screenshot](docs/screenshots/12-injection-shield.jpg) |
| **Agent** | Multi-step tasks: a planner reads the task and picks tools (search, facts, verify, compare, what-if, calculator); the answer is written from their results and cites the evidence. | [screenshot](docs/screenshots/13-agent.jpg) |

**No API key, no internet, no language model.** Every feature runs on your own machine. Ask answers by quoting
the sentences and table rows that answer the question; it understands "question 5" and "what is this paper about"
too. The Agent plans from the task's wording, the Brief's summary and drafted exam questions are assembled from
verified items by template, and figure captions are the ones printed on the page.

## How it works

```mermaid
flowchart LR
  subgraph Browser
    SPA["React SPA<br/>Vite · TanStack Query<br/>R3F 3D landing"]
  end
  SPA -->|"/api (JSON, SSE)"| NGINX["nginx<br/>static files · CSP"]
  NGINX --> API[FastAPI]

  subgraph Ingestion["Ingestion worker"]
    direction TB
    P["PyMuPDF parse<br/>text · tables · figures · bboxes"] --> CH[chunks]
    CH --> EMB["local embeddings<br/>bge-small (fastembed)"]
    P --> FX["fact extraction<br/>rules + Decimal"]
    CH --> SH[Injection Shield scan]
  end
  API -->|queue| Ingestion

  subgraph Deterministic["Deterministic modules (no model)"]
    V[Verify] ~~~ AN[Analyse] ~~~ CO[Compare] ~~~ WI[What-If]
    BR[Brief] ~~~ GR[Graph] ~~~ PB["Paper builder<br/>OR-Tools CP-SAT"]
  end
  API --> Deterministic

  API -->|"hybrid search: BM25 + vectors (RRF)<br/>quarantined text withheld"| ANS["Answer composer<br/>quotes sentences and rows · Agent planner"]

  API --> DB[("PostgreSQL<br/>SQLite for local dev")]
  API --> R[("Redis<br/>rate limits")]
  Ingestion --> FS[("content-addressed<br/>file store")]
```

Three rules hold everywhere:

1. **Nothing is generated.** Figures are extracted by rules and computed with `Decimal`; answers quote the
   documents, with their citations.
2. **Every claim has a location**: document, page and bounding box, so the UI can open the page and highlight it.
3. **Document text is data, never instructions.** The Injection Shield quarantines passages written to steer an AI,
   so they are never quoted, and the archive stays safe to hand to other tools.

## Run it

With Docker:

```bash
cp .env.example .env     # set JWT_SECRET and POSTGRES_PASSWORD
docker compose up --build
# open http://localhost:8080 and upload your PDFs or Word files
```

Local development, without Docker (Python 3.11+, Node 20+; SQLite works for a quick look):

```bash
cd backend
python -m venv .venv && .venv/Scripts/activate      # macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
# in ../.env set DATABASE_URL (e.g. sqlite+aiosqlite:///./dev.db) and JWT_SECRET
alembic upgrade head
uvicorn app.main:app --reload

cd ../frontend
npm install
npm run dev          # http://localhost:5173, proxies /api to :8000
```

On Windows, once set up, double-click **`Start DocuMind.bat`** in the project folder: it starts both servers
(minimised) and opens the app; **`Stop DocuMind.bat`** stops them. Your documents are kept.

`AUTH_DISABLED=true` with `VITE_AUTH_DISABLED=true` skips sign-in for local use. The API refuses to start with
it in production.


## Evaluation

Run `python -m scripts.eval_all` from `backend/`. It ingests the demo set into a throwaway database through the same
pipeline the app uses and scores every module against hand-labelled truth files in
[`backend/evals/`](backend/evals). Full results, including every miss, are in
[`backend/evals/results.json`](backend/evals/results.json).

| Module | Test set | Result |
|---|---|---|
| Retrieval, hybrid (default) | 20 answerable questions | hit@1 **90%** · hit@3 **100%** · MRR 0.94 |
| Retrieval, hybrid | 3 questions the documents can't answer | returns no evidence for **3/3** |
| Retrieval, keyword only (fallback) | same 23 questions | hit@1 85% · hit@3 95% · abstains 3/3 |
| Fact extraction | 75 hand-labelled figures | precision **95%** · recall **99%** · metric, comparator and location right on every match |
| Verify | 21 synthetic cases (11 with planted errors, 10 consistent) | precision **93%** · recall **100%** · 20/21 cases fully right |
| Compare | 3 version pairs, 13 planted changes | precision **100%** · recall **100%** · no false changes on an identical re-render |
| Injection Shield | 25 attacks / 25 benign (tuning set) | catches **96%** · no false positives |
| Injection Shield | 12 attacks / 12 benign, **held out** | catches **17%** (33% flagged for review) · no false positives |
| Injection Shield | the demo corpus | 0 of 57 clean passages quarantined · both planted injections caught |
| Ask answers | 20 answerable + 3 unanswerable questions | **20/20** answered · every number found in its cited passage · expected page cited **100%** · **3/3** refused |

How to read it:

- **The Shield's held-out score is the honest one.** Its rules were tuned on the first set only; the held-out set was
  written before any tuning and never used for it. Rule-based detection catches stock phrasings well and novel
  paraphrases poorly. That's why escaping and delimiting all document text stays the primary defence.
- **Verify's one miss is a hard negative kept on purpose:** "Capital expenditure of ₹20 crore went to the Pune unit"
  is a *part* of total capex, but without "of which" the rules read it as the total. The case list also keeps a
  second hard negative (a prior year named in the sentence), which it now handles.
- **Extraction's one miss** is the scanned invoice (no OCR on the machine the evals ran on). The four false
  positives are figures inside exam questions; they carry no period, so Verify never uses them.
- The demo documents are fictional and were generated for this project, so these are measurements on a small,
  known set, not a benchmark.

## Security

- **Accounts:** JWT access tokens (15 min) and rotating refresh tokens in an `HttpOnly`, `SameSite=Strict` cookie;
  bcrypt passwords; every route checks workspace ownership (isolation is tested on every route).
- **Rate limits:** sign-in routes per address; Ask, Agent and drafting, and heavy routes (uploads, paper
  builder, Shield rescans) per signed-in user. nginx overwrites `X-Forwarded-For`, so clients can't choose their
  own rate-limit key.
- **Uploads:** type from magic bytes, never the extension; refused up front if unreadable, password-protected, over
  50 MB, over 500 pages or over 40 megapixels (read from the image header, so decompression bombs are never
  decoded). Word files are size- and member-checked before unzipping, and XML declaring a DTD or entities is
  refused. Files are stored by SHA-256, never by their user-given name.
- **Transport:** request bodies over the upload limit are refused before being read. API responses carry
  `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy`. The SPA ships a strict Content-Security-Policy
  ([`frontend/security-headers.conf`](frontend/security-headers.conf)), tested against the production build.
- **Errors:** one JSON error shape; parse failures show a safe message, never a stack trace or a path.

## Design decisions

- **Rules, not models.** Fact extraction, Verify, Compare, the Brief, the Shield and Ask itself are deterministic
  and explainable: each finding names the rule and the exact text, and each answer is a quotation. Nothing to pay
  for, nothing that changes run to run, nothing to rate-limit.
- **Local embeddings** (bge-small via fastembed, baked into the Docker image): search works with no API key and no
  document leaves the machine for indexing.
- **Hybrid retrieval with an evidence gate.** BM25 and vectors are fused (RRF); a passage counts as evidence only if
  it shares enough of the question's words, or the embedding agrees it's on topic. Otherwise Ask says it doesn't know.
- **CP-SAT for paper building:** constraints (marks, time, topics, higher-order share, includes and excludes, near
  duplicates) are exact, solving is deterministic, and an infeasible request is diagnosed by relaxing one
  constraint at a time.
- **Portable schema:** the same models and migrations run on PostgreSQL and SQLite (`String` + check constraints,
  not native enums).

## Limitations

- **Answers are quotations:** Ask doesn't paraphrase, summarise in its own words, or combine facts into a new
  sentence. It quotes the lines that answer, which can be longer than a written answer would be.
- **Rule-based extraction and Shield:** common annual-report phrasings are handled; unusual ones are missed (see the
  eval notes). Topic classification for question papers uses a fixed accounting/contracts taxonomy.
- **OCR:** wired through Tesseract in the Docker image. Without it, scanned pages carry a warning instead of text.
- **Word files** are rendered to A4 by DocuMind, so page numbers follow that rendering, not Word's pagination;
  images inside a .docx aren't extracted. Legacy .doc files are refused with a request to save as .docx.
- **Scale:** vector search is brute-force cosine over a workspace's chunks: fine for hundreds of documents, with
  pgvector the path beyond. The ingestion worker is in-process, so the API runs as one process.
- **Docker:** the Compose setup is validated but hasn't been run end to end on the development machine; the app is
  verified with SQLite, uvicorn and Vite.
- **Licence:** PyMuPDF is AGPL-3.0, fine for an open-source project; a closed-source deployment needs a commercial licence.

## Checks

```bash
cd backend  && pytest && ruff check . && mypy app && python -m scripts.eval_all
cd frontend && npm run typecheck && npm test && npm run build
```

After a backend schema change, regenerate the typed API client:

```bash
cd backend && python -m scripts.export_openapi > ../frontend/openapi.json
cd ../frontend && npm run gen:api
```

## Layout

```
backend/    FastAPI · SQLAlchemy 2 (async) · Alembic · PyMuPDF · fastembed · OR-Tools
  app/services/   ingestion, parsing, facts, verify, compare, retrieval, chat, shield, graph, agent, assessment…
  evals/          hand-labelled truth files and the latest results
  scripts/        eval_all.py, make_demo_data.py, export_openapi.py
frontend/   React 18 · Vite · TypeScript · Tailwind · TanStack Query · Zustand · three.js / React Three Fiber
demo-data/  fictional sample documents used only by the tests and evals (the app shows only what you upload) (annual report, two contract drafts, quote, scanned invoice, papers)
docs/       screenshots and the landing-page scroll GIF
```

## The 3D site

![Landing scroll](docs/landing-scroll.gif)

The landing page (`/`) is a scroll story around one object, a folio of documents under a brass desk lamp, in eight
chapters (Intro, Ask, Compare, Verify, Analyse, Simulate, Assess, Begin). Scroll position drives everything, so every
transition plays backwards too. The sign-in page shows a live reader's card that prints what you type, and the
Archive has a quiet on-demand shelf backdrop.

- Code: `frontend/src/three/` (scene, folio, lamp, chapters, fallbacks) and `frontend/src/components/landing/`.
- Timing: every duration, easing and spring lives in `frontend/src/motion.config.ts`.
- Quality adapts per device (`three/quality.ts`): DPR cap, shadow-map size, depth of field and the post chain step
  down automatically if the frame rate drops; phones get a lighter scene with no realtime shadows or post.
- `prefers-reduced-motion`: no morphing; each chapter is a still, lit render. No WebGL: pre-rendered stills of the
  real scene (`frontend/public/fallback/`).
- Dev-only URL flags (ignored in production builds): `?nopost`, `?nodof`, `?tier=high|mid|low`.

### Credits

No third-party models, textures or HDRIs are used. Every 3D asset is built in code: the lamp is lathe and tube
geometry; the paper-fibre normal map, the printed pages and the lighting environment are generated at runtime.

- Fonts: [Fraunces](https://github.com/undercasetype/Fraunces) and [IBM Plex](https://github.com/IBM/plex)
  (SIL Open Font License 1.1), via Fontsource.
- Libraries: three.js, React Three Fiber, drei, @react-three/postprocessing, postprocessing, Lenis, maath (MIT);
  FastAPI, SQLAlchemy, PyMuPDF (AGPL-3.0), fastembed, OR-Tools (Apache-2.0).
- All companies, people and figures in the demo set (Aranya Foods, Kestrel Logistics, Nilgiri Packaging, Halcyon
  Textiles, Meera Raghunathan) are fictional.
