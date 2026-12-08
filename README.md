# Leads Hunter Ai CB — Cost Bidding LLC Construction Lead Intelligence Platform

100% free, open-source US construction lead discovery, qualification, deduplication, and outreach pipeline built for **Cost Bidding LLC** (construction estimating, quantity takeoffs, material takeoffs, residential/commercial/industrial estimating, architectural estimating support, and bid preparation).

## Zero-Cost Local Ollama AI Architecture

- **Zero Paid APIs & Zero Cloud AI Keys**: Connects directly to your local Ollama instance (`http://localhost:11434`) with default model **`llama3.2:1b`**. Never requires Gemini, OpenAI, or Anthropic API keys.
- **Persistent SQLite Database (`data/db/leads_hunter.db`)**: Stores companies, contacts, projects, source evidence URLs, cross-session seen phone/email hashes, duplicate review relations, discovery jobs, verification history, scoring history, export logs, and settings using Node's built-in `node:sqlite`.
- **Automatic Deterministic Fallback**: If Ollama is stopped or disconnected, non-AI lead discovery, scoring, deduplication, CRM sync, and CSV/Excel exports keep running seamlessly on deterministic rules without switching to any paid provider.
- **All 50 US States + 10 Municipal Open-Data Portals**:
  - **USASpending.gov Public API** (12 construction, architectural, engineering, and specialty trade NAICS codes across all 50 states + DC).
  - **10 Municipal Socrata Building Permit Portals** (Austin TX, NYC DOB, Dallas TX, NYC DOB NOW, Chicago IL, Orlando FL, Seattle WA, Cincinnati OH, New Orleans LA, San Francisco CA).
  - **Public Company Website Contact Extractor**: Respects `robots.txt` and extracts publicly listed emails, phones, and estimators with honest verification statuses (`Verified`, `Publicly Listed`, `Inferred`, `Unknown`).
- **Explainable 0–100 Scoring & 16 Cost Bidding Outreach Statuses**:
  - `Hot (80–100)`, `Warm (60–79)`, `Potential (40–59)`, `Low Priority (<40)` + automatic Zoom SMS suppression for `STOP / Opted Out`, `Lost`, and `Not Interested`.

## Windows 11 Quick Start (PowerShell)

1. Start Ollama and verify `llama3.2:1b` is installed:
```powershell
ollama serve
ollama list
# If llama3.2:1b is not listed:
ollama pull llama3.2:1b
```

2. Run the full-stack Leads Hunter Ai CB web app on Windows:
```powershell
copy .env.example .env
npm install
npm run dev
# Open http://localhost:3000
```

3. Optional Python CLI (`lead_hunter`):
```powershell
cd lead_hunter
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
python -m src.cli test-ollama
```

## Docker Desktop vs Windows Networking Rule

- **Backend running directly on Windows**: `OLLAMA_BASE_URL=http://localhost:11434`
- **Backend running inside Docker Desktop container**: `OLLAMA_BASE_URL=http://host.docker.internal:11434` (requires Docker Desktop host access and Ollama listening locally).
- **Google AI Studio Cloud Preview**: Remote cloud preview containers cannot directly reach your private Windows `localhost:11434`. Run the app locally on your Windows PC to use your local Ollama instance.

## Automated Tests

```powershell
# Node backend, SQLite, security & Ollama integration tests
npx tsx --test tests/backend.test.ts

# Python pipeline & Ollama tests
PYTHONPATH=lead_hunter python -m unittest discover -s lead_hunter/tests -t lead_hunter -v
```
