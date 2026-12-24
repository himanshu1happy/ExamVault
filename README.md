# ExamVault – Competitive Exam PYQ & RAG AI Study Platform

**ExamVault** is a full-stack web application for competitive exam preparation (**JEE Main, JEE Advanced, NEET, GATE, UPSC, SSC, CAT, CUET**). Students can sign up via email OTP, browse and bookmark previous-year question papers, read official solutions, participate in discussions, and ask an AI Study Assistant grounded in each paper's official solution PDFs via **Retrieval-Augmented Generation (RAG)**.

Administrators manage the entire platform from a no-code **Admin Studio** (upload papers & solution PDFs to Cloudinary, trigger RAG re-indexing, inspect stats, moderate comments/messages, and manage user roles).

---

## Key Features

- **Previous-Year Question Papers & Solutions:** Filter by exam type, year, and keyword search; track views, downloads, likes/dislikes, and personal bookmarks.
- **Paper-Isolated Dual-PDF RAG Assistant:** Searches *only* the currently open paper's Question and Solution PDF chunks. Uses Gemini exclusively to explain retrieved official solutions step-by-step (**"From official solution"** green badge with question/page citations) or clearly marks general-knowledge responses (**"AI-generated"** amber badge).
- **Direct Cloudinary Storage (10 MB Limit):** Question PDFs, Solution PDFs, Paper Thumbnails, and User Profile Photos are stored on Cloudinary (with signed direct browser uploads for large files > 3.5 MB to bypass Vercel's 4.5 MB serverless limit). MongoDB stores URLs and metadata only.
- **Hardened Authentication & Security:** Email OTP signup (`crypto.randomInt` + SHA-256 hashing, 5 max attempts, 60s resend cooldown), JWT sessions, bcrypt password hashing, Helmet CSP, per-route rate limiting, and XSS-escaped UI rendering.
- **Admin Studio (`admin.html`):** Tabbed management interface for **Stats**, **Papers** (edit details, replace solution PDF, re-index RAG, delete), **Users** (email search, role promotion/demotion with last-admin and self-demotion protection), **Messages** (mark as read, delete, email reply), and **Comments**.
- **Vercel Serverless & Local Ready:** Runs both as a traditional Node/Express server (`npm start`) and as a Vercel Serverless Function (`api/index.js` + `vercel.json`) using `@vercel/functions` `waitUntil` for background RAG indexing.

---

## System Architecture & End-to-End Workflow

```mermaid
flowchart TD
    User["Student / Admin Browser (public/*.html, script.js, ai-assistant.js)"]

    subgraph Delivery["Hosting & Routing (Vercel / Express 5)"]
        CDN["Static Assets (HTML, CSS, JS in /public)"]
        API["Express App (server.js / api/index.js)"]
    end

    subgraph CloudServices["External Services"]
        Mongo["MongoDB Atlas (Users, Papers, Messages, Chunks)"]
        Cloudinary["Cloudinary (Question PDFs, Solution PDFs, Images)"]
        Gemini["Google Gemini API (Embeddings + Chat)"]
        Brevo["Brevo SMTP API (OTP & Password Reset Emails)"]
    end

    User -->|"Page Load"| CDN
    User -->|"API Requests (/api/*)"| API
    User -->|"Signed Direct Upload (> 3.5 MB)"| Cloudinary

    API -->|"Auth / Data / Vector Chunks"| Mongo
    API -->|"Upload & Delete PDFs / Photos"| Cloudinary
    API -->|"Embed Chunks & Generate Explanations"| Gemini
    API -->|"Transactional Emails"| Brevo
```

---

## RAG Implementation (How It Works)

ExamVault splits RAG into two decoupled pipelines: **Background PDF Indexing** and **Hybrid Paper-Isolated Retrieval + Generation**.

### 1. Indexing Workflow Flowchart (Admin Upload → MongoDB Chunks)

```mermaid
flowchart TD
    A["Admin submits Upload Form (paperFile, solutionFile, thumbnail)"] --> B{"Total File Size > 3.5 MB?"}
    B -->|"Yes"| C["Request signed token (/api/papers/upload-signature) & upload directly to Cloudinary"]
    B -->|"No"| D["Send multipart/form-data to Express & upload buffers to Cloudinary"]
    C --> E["Save Paper document in MongoDB (ragStatus: 'pending') & return HTTP 201"]
    D --> E

    E --> F["Background Task: indexPaper(paperId) via Vercel waitUntil()"]
    F --> G["Concurrency Guard: activeIndexingJobs Set prevents duplicate jobs per paper"]
    G --> H["pdfText.js: Extract per-page text with pdf-parse v2 + inline worker"]
    H --> I{"Total text >= 200 chars?"}
    I -->|"No"| J["Mark Paper ragStatus: 'failed' ('PDF has no selectable text (scanned)')"]
    I -->|"Yes"| K["chunker.js: Detect section headings & split by Question Markers"]
    K --> L{"Found >= 3 Questions?"}
    L -->|"Yes"| M["Keep question-level chunks (skip option lines, cap at 900 words)"]
    L -->|"No"| N["Fallback: 350-word sliding window with 60-word overlap"]
    M --> O["embeddings.js: Gemini gemini-embedding-001 (768-dim, batch=20, 1s pause)"]
    N --> O
    O --> P["L2 Normalize vectors to unit length"]
    P --> Q["Insert new Chunk docs first, then delete old chunks for paperId"]
    Q --> R["Update Paper ragStatus: 'ready' & ragChunkCount"]
```

### 2. Retrieval & Answering Workflow Flowchart (Student Question → AI Response)

```mermaid
flowchart TD
    Q1["Student opens solution.html or exam.html (?id=paperId)"] --> Q2["Asks question in AI Study Assistant widget"]
    Q2 --> Q3["POST /api/ai/study-assistant (20 req / 10 min user rate limit)"]
    Q3 --> Q4["detectQuestionNumber(): Parse 'Q17', 'question 5', '17th question'"]
    Q3 --> Q5["embedQuery(): Embed student prompt with RETRIEVAL_QUERY"]

    Q4 --> Q6["Load exact matching Question & Solution chunks for paperId"]
    Q5 --> Q7["Dot-product similarity against all Chunk embeddings in paperId"]
    Q7 --> Q8["Keep top 3 chunks scoring >= RAG_MIN_SCORE (default 0.55)"]

    Q8 --> Q9{"Vector match is a 'question' chunk?"}
    Q9 -->|"Yes"| Q10["Fetch companion 'solution' chunks with same paperId + questionNo"]
    Q9 -->|"No"| Q11["Merge & deduplicate chunks (<= 2500 words total)"]
    Q10 --> Q11

    Q11 --> Q12{"Any 'solution' chunk retrieved?"}
    Q12 -->|"Yes (Official Mode)"| Q13["Prompt Gemini (GEMINI_CHAT_MODEL) to explain ONLY official extract step-by-step"]
    Q13 --> Q14["Return source: 'solution' + citations -> Green badge ('From official solution')"]
    Q12 -->|"No (Fallback Mode)"| Q15["Prompt Gemini as general competitive exam tutor"]
    Q15 --> Q16["Prepend disclaimer -> Return source: 'ai' -> Amber badge ('AI-generated')"]
```

---

### Deep Dive into RAG Modules

| Component | File | Implementation Details |
|---|---|---|
| **Chunk Schema** | [`server/models/Chunk.js`](server/models/Chunk.js) | Stores `paperId` (indexed), `kind` (`'question'` \| `'solution'`), `questionNo` (Number, indexed), `section` (String), `text`, `embedding` (`[Number]`), `pageNumber`, and `createdAt`, with a compound index on `{ paperId: 1, kind: 1, questionNo: 1 }`. |
| **PDF Extractor** | [`server/services/pdfText.js`](server/services/pdfText.js) | Uses `pdf-parse` v2 (`new PDFParse({ data: buffer })` and `getText()`) and registers the inline base64 worker via `PDFParse.setWorker(getData())` for serverless compatibility. Throws `"PDF has no selectable text (scanned)"` if under 200 characters. |
| **Question & Section Chunker** | [`server/services/chunker.js`](server/services/chunker.js) | Tracks subject/section headings (`Physics`, `Chemistry`, `Mathematics`, `Maths`, `Biology`, `Botany`, `Zoology`, `Section A/B`) across JEE/NEET papers where numbers restart per subject. Splits on question patterns (`Q1.`, `Q.1`, `1.`, `1)`, `Question 1`, `Sol. 1`, `Ans 1`) while ignoring multi-option lines (`(1) 5 (2) 10`). Falls back to a `350`-word sliding window (`60`-word overlap) when fewer than 3 markers match, and splits any chunk exceeding `900` words. |
| **Gemini Embeddings** | [`server/services/embeddings.js`](server/services/embeddings.js) | Uses `@google/genai` with `GEMINI_EMBEDDING_MODEL` (default `gemini-embedding-001`) at `outputDimensionality: 768`. Embeds document chunks using `RETRIEVAL_DOCUMENT` in **batches of 20** with a **1-second pause** between batches and up to **3 exponential-backoff retries**. L2-normalizes vectors so cosine similarity simplifies to dot product. |
| **Indexing Service** | [`server/services/indexPaper.js`](server/services/indexPaper.js) | Prevents concurrent indexing per paper via `activeIndexingJobs`, extracts & embeds both Question and Solution PDFs, **inserts new chunks before deleting old chunks** for zero-downtime re-indexing, and updates `ragStatus` (`ready` / `failed`). |
| **Serverless Background Wrapper** | [`server/utils/backgroundTask.js`](server/utils/backgroundTask.js) | Wraps `indexPaper(...)` calls using `@vercel/functions` `waitUntil()` on Vercel so background indexing completes after HTTP responses return. |
| **AI Retrieval & Prompting** | [`server/controllers/aiController.js`](server/controllers/aiController.js) | Isolates queries strictly to the requested `paperId`, executes hybrid question-number lookup + companion solution lookup + dot-product vector search (`>= RAG_MIN_SCORE`, default `0.55`), caps merged context to `~2500` words, isolates untrusted client `history`/`pageContext` inside delimited blocks to mitigate prompt injection, and enforces step-by-step official solution vs. disclaimed AI fallback output. |
| **Chat Widget** | [`public/js/ai-assistant.js`](public/js/ai-assistant.js) | Sends `paperId` (`?id=`) and recent conversation `history`, enforces paper-page guidance on non-paper pages, safely renders answers with `textContent` (preventing XSS), and displays source badges and `[Q17, page 4]` citations. |

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Vanilla HTML5, CSS3, ES6+ JavaScript (`/public`) |
| **Backend** | Node.js (24.x), Express 5, Multer 2.x (memoryStorage), Helmet, CORS, `express-rate-limit` |
| **Database** | MongoDB Atlas + Mongoose 9 |
| **AI & RAG** | `@google/genai` (`gemini-embedding-001` 768-dim + `gemini-2.5-flash`), `pdf-parse` 2.x |
| **Storage & Media** | Cloudinary (`raw` PDFs + `image` thumbnails/avatars) |
| **Email** | Brevo HTTP API (`sendEmail.js`) |
| **Hosting** | Vercel Serverless (`vercel.json` + `api/index.js` + `@vercel/functions`) / Render / Local Node |

---

## Project Structure

```text
ExamVault/
├── api/
│   └── index.js                   # Vercel serverless handler (path restoration + DB connect)
├── public/                        # Static frontend served via CDN / express.static
│   ├── css/style.css
│   ├── js/
│   │   ├── admin-guard.js         # CSP-compliant admin route guard
│   │   ├── ai-assistant.js        # RAG AI chat widget with source badges & citations
│   │   └── script.js              # App logic, direct Cloudinary uploads, Admin Studio tabs
│   ├── index.html, papers.html, exam.html, solution.html
│   ├── admin.html, dashboard.html, login.html, signup.html
│   └── forgot-password.html, reset-password.html, about.html, contact.html
├── server/
│   ├── config/                    # db.js (cached Mongoose connection), cloudinary.js
│   ├── controllers/               # authController, paperController, aiController, adminController, messageController
│   ├── middleware/                # authMiddleware (protect/admin), upload (10MB PDF / 3MB img), errorHandler
│   ├── models/                    # User, Paper, Chunk, Message
│   ├── routes/                    # authRoutes, paperRoutes, aiRoutes, adminRoutes, messageRoutes
│   ├── services/                  # pdfText.js, chunker.js, embeddings.js, indexPaper.js
│   └── utils/                     # cloudinaryUpload.js, backgroundTask.js, sendEmail.js, userRole.js
├── scripts/                       # verify-all.js, verify-vercel.js, migrateCloudinaryMedia.js
├── migrate-files.js               # Inspects papers with non-Cloudinary URLs
├── reembed-rag.js                 # Re-runs indexPaper() across all stored papers
├── seed.js                        # Development-only sample data seeder
├── server.js                      # Express 5 app configuration & local startup
├── vercel.json                    # Vercel rewrites & function maxDuration (60s)
├── package.json
└── .env.example
```

---

## Local Setup & Running

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/himanshu1happy/ExamVault.git
cd ExamVault
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your credentials (never commit real secrets):

```env
PORT=5001
NODE_ENV=development
APP_URL=http://localhost:5001
CORS_ORIGINS=http://localhost:5001
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=replace_with_a_long_random_secret_at_least_64_bytes
CLOUDINARY_CLOUD_NAME=your_cloudinary_cloud_name
CLOUDINARY_API_KEY=your_cloudinary_api_key
CLOUDINARY_API_SECRET=your_cloudinary_api_secret
GEMINI_API_KEY=your_gemini_api_key
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
GEMINI_CHAT_MODEL=gemini-2.5-flash
RAG_MIN_SCORE=0.55
BREVO_API_KEY=your_brevo_api_key
BREVO_SENDER_EMAIL=your_verified_sender_email
BREVO_SENDER_NAME=ExamVault Support
```

### 3. Start the Server

```bash
# Production start
npm start

# Development auto-reload
npm run dev
```

Verify health endpoint at `http://localhost:5001/api/health` (`{"ok":true}`).

### Useful CLI Scripts

| Command | Purpose |
|---|---|
| `npm run reembed` (`node reembed-rag.js`) | Loops through all papers and runs full RAG indexing into the `Chunk` collection. |
| `node migrate-files.js` | Scans existing papers and lists any legacy non-Cloudinary URLs needing re-upload. |
| `node seed.js --confirm` | Localhost-only development seeder (refuses to run in production or remote DBs). |
| `node scripts/verify-all.js` | Runs end-to-end backend, auth, upload-limit, and chunker tests. |
| `node scripts/verify-vercel.js` | Tests Vercel handler path restoration, CORS, CSP, and signed uploads. |

---

## Deploying to Vercel

1. **Push to GitHub**:
   ```bash
   git add .
   git commit -m "Ready for Vercel deployment"
   git push origin main
   ```
2. **Import into Vercel**:
   - Connect the repository on [vercel.com](https://vercel.com). Leave **Build Command** empty and set **Output Directory** to `public`.
3. **Add Environment Variables** in **Project Settings → Environment Variables** (`NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET`, `APP_URL`, `CORS_ORIGINS`, Cloudinary, Gemini, and Brevo keys).
4. **Whitelist Vercel IPs in MongoDB Atlas**:
   - Under **Network Access** in MongoDB Atlas, allow `0.0.0.0/0` so Vercel's dynamic serverless IPs can connect.
5. **Deploy & Verify**:
   - Open `https://<your-app>.vercel.app/api/health` to confirm `{"ok":true}`.

---

## Developer

**Himanshu** – [@himanshu1happy](https://github.com/himanshu1happy)
