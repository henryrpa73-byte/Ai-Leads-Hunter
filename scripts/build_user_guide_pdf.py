"""Generate /public/Leads-Hunter-Ai-CB-User-Guide.pdf directly as a standards-compliant PDF 1.4 document.

Uses PDF Standard 14 fonts (Helvetica, Helvetica-Bold, Courier) with exact
byte-offset xref tables, generous wrapping margins, and zero external dependencies.
"""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PDF = ROOT / "public" / "Leads-Hunter-Ai-CB-User-Guide.pdf"


def est_text_width(text: str, size: float, bold: bool = False) -> float:
    """Conservative width estimate so text never overflows the right margin in any viewer/font."""
    scale = 1.08 if bold else 1.0
    total = 0.0
    for ch in text:
        if ch in "ijlIft.,:;!'| ":
            total += 0.36
        elif ch in "mwMWGOQD@%#&":
            total += 0.86
        elif ch.isupper():
            total += 0.74
        elif ch.isdigit():
            total += 0.62
        else:
            total += 0.58
    return total * size * scale


def pdf_escape(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
        .replace("\u2014", "-")
        .replace("\u2013", "-")
        .replace("\u2022", "*")
        .replace("\u00b7", "|")
    )


class PurePdfBuilder:
    PAGE_W = 612
    PAGE_H = 792
    MARGIN_L = 46
    MARGIN_R = 46
    CONTENT_W = 612 - 92  # 520 pt
    TOP_Y = 744
    BOTTOM_Y = 60

    def __init__(self) -> None:
        self.pages: list[list[str]] = []
        self.cur: list[str] = []
        self.y = self.TOP_Y

    def new_page(self) -> None:
        if self.cur:
            self.pages.append(self.cur)
        self.cur = []
        self.y = self.TOP_Y

    def ensure_space(self, needed: float) -> None:
        if self.y - needed < self.BOTTOM_Y:
            self.new_page()

    def rect_fill(self, x: float, y_bottom: float, w: float, h: float, rgb: tuple[float, float, float]) -> None:
        r, g, b = rgb
        self.cur.append(f"q {r:.3f} {g:.3f} {b:.3f} rg {x:.1f} {y_bottom:.1f} {w:.1f} {h:.1f} re f Q")

    def rect_stroke(self, x: float, y_bottom: float, w: float, h: float, rgb: tuple[float, float, float], lw: float = 0.8) -> None:
        r, g, b = rgb
        self.cur.append(f"q {r:.3f} {g:.3f} {b:.3f} RG {lw:.2f} w {x:.1f} {y_bottom:.1f} {w:.1f} {h:.1f} re S Q")

    def line(self, x1: float, y1: float, x2: float, y2: float, rgb: tuple[float, float, float], lw: float = 0.8) -> None:
        r, g, b = rgb
        self.cur.append(f"q {r:.3f} {g:.3f} {b:.3f} RG {lw:.2f} w {x1:.1f} {y1:.1f} m {x2:.1f} {y2:.1f} l S Q")

    def draw_text(
        self,
        x: float,
        y: float,
        text: str,
        font: str = "F1",  # F1=Helvetica, F2=Helvetica-Bold, F3=Courier
        size: float = 9.5,
        rgb: tuple[float, float, float] = (0.12, 0.15, 0.21),
    ) -> None:
        r, g, b = rgb
        self.cur.append(f"BT /{font} {size:.1f} Tf {r:.3f} {g:.3f} {b:.3f} rg 1 0 0 1 {x:.1f} {y:.1f} Tm ({pdf_escape(text)}) Tj ET")

    def wrap_by_width(self, text: str, max_width: float, size: float, bold: bool = False) -> list[str]:
        words = text.split(" ")
        lines: list[str] = []
        buf = ""
        for w in words:
            candidate = w if not buf else f"{buf} {w}"
            if est_text_width(candidate, size, bold=bold) <= max_width:
                buf = candidate
            else:
                if buf:
                    lines.append(buf)
                buf = w
        if buf:
            lines.append(buf)
        return lines or [""]

    def cover_banner(self, title: str, subtitle: str, badge: str) -> None:
        h = 84
        yb = self.y - h
        self.rect_fill(self.MARGIN_L, yb, self.CONTENT_W, h, (0.06, 0.09, 0.16))
        self.rect_fill(self.MARGIN_L, yb, 6, h, (0.85, 0.47, 0.02))
        self.draw_text(self.MARGIN_L + 18, self.y - 24, badge, "F2", 8.5, (0.96, 0.62, 0.04))
        self.draw_text(self.MARGIN_L + 18, self.y - 46, title, "F2", 18.0, (1.0, 1.0, 1.0))
        self.draw_text(self.MARGIN_L + 18, self.y - 66, subtitle, "F1", 9.4, (0.82, 0.86, 0.92))
        self.y = yb - 16

    def section(self, number: str, title: str) -> None:
        self.ensure_space(40)
        self.y -= 5
        self.draw_text(self.MARGIN_L, self.y, f"{number} {title}", "F2", 12.2, (0.06, 0.09, 0.16))
        self.line(self.MARGIN_L, self.y - 6, self.MARGIN_L + self.CONTENT_W, self.y - 6, (0.85, 0.47, 0.02), 1.4)
        self.y -= 20

    def subheading(self, title: str) -> None:
        self.ensure_space(24)
        self.y -= 4
        self.draw_text(self.MARGIN_L, self.y, title, "F2", 10.0, (0.12, 0.16, 0.23))
        self.y -= 14

    def paragraph(self, text: str, size: float = 9.2, indent: float = 0) -> None:
        lines = self.wrap_by_width(text, self.CONTENT_W - indent - 6, size)
        self.ensure_space(len(lines) * 13 + 6)
        for ln in lines:
            self.draw_text(self.MARGIN_L + indent, self.y, ln, "F1", size, (0.20, 0.25, 0.33))
            self.y -= 12.8
        self.y -= 4

    def bullet(self, label: str, desc: str) -> None:
        """Render bold bullet heading on its own line, followed by clean indented body text."""
        title_size = 9.2
        body_size = 8.9
        bullet_x = self.MARGIN_L + 6
        text_x = self.MARGIN_L + 16
        wrapped = self.wrap_by_width(desc, self.CONTENT_W - 22, body_size)
        needed = (13.0 if label else 0.0) + len(wrapped) * 12.2 + 5.0
        self.ensure_space(needed)

        self.draw_text(bullet_x, self.y, "*", "F2", title_size, (0.85, 0.47, 0.02))
        if label:
            self.draw_text(text_x, self.y, label, "F2", title_size, (0.06, 0.09, 0.16))
            self.y -= 12.5
        for ln in wrapped:
            self.draw_text(text_x, self.y, ln, "F1", body_size, (0.22, 0.27, 0.35))
            self.y -= 12.0
        self.y -= 4

    def code_box(self, title: str, lines: list[str]) -> None:
        box_h = 26 + len(lines) * 13.0
        self.ensure_space(box_h + 10)
        yb = self.y - box_h
        self.rect_fill(self.MARGIN_L, yb, self.CONTENT_W, box_h, (0.95, 0.96, 0.98))
        self.rect_stroke(self.MARGIN_L, yb, self.CONTENT_W, box_h, (0.82, 0.85, 0.90), 0.8)
        self.draw_text(self.MARGIN_L + 10, self.y - 14, title, "F2", 8.4, (0.28, 0.33, 0.41))
        cy = self.y - 30
        for ln in lines:
            self.draw_text(self.MARGIN_L + 10, cy, ln, "F3", 8.2, (0.06, 0.09, 0.16))
            cy -= 13.0
        self.y = yb - 12

    def callout(self, title: str, body: str, warm: bool = False) -> None:
        size = 8.8
        lines = self.wrap_by_width(body, self.CONTENT_W - 28, size)
        box_h = 26 + len(lines) * 12.5
        self.ensure_space(box_h + 10)
        yb = self.y - box_h
        bg = (1.0, 0.97, 0.92) if warm else (0.93, 0.97, 0.95)
        border = (0.92, 0.72, 0.42) if warm else (0.65, 0.84, 0.75)
        accent = (0.71, 0.33, 0.04) if warm else (0.04, 0.46, 0.31)
        self.rect_fill(self.MARGIN_L, yb, self.CONTENT_W, box_h, bg)
        self.rect_stroke(self.MARGIN_L, yb, self.CONTENT_W, box_h, border, 0.8)
        self.draw_text(self.MARGIN_L + 12, self.y - 14, title, "F2", 8.9, accent)
        cy = self.y - 28
        for ln in lines:
            self.draw_text(self.MARGIN_L + 12, cy, ln, "F1", size, (0.18, 0.22, 0.28))
            cy -= 12.5
        self.y = yb - 12

    def to_pdf_bytes(self) -> bytes:
        if self.cur:
            self.pages.append(self.cur)
            self.cur = []

        total_pages = len(self.pages)
        objects: list[bytes] = []
        page_refs = " ".join(f"{6 + i * 2} 0 R" for i in range(total_pages))

        objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        objects.append(f"<< /Type /Pages /Kids [{page_refs}] /Count {total_pages} >>".encode("ascii"))
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")

        for idx, cmds in enumerate(self.pages, start=1):
            page_cmds = list(cmds)
            page_cmds.append("q 0.82 0.85 0.90 RG 0.6 w 46 40 m 566 40 l S Q")
            page_cmds.append("BT /F1 8.0 Tf 0.42 0.46 0.53 rg 1 0 0 1 46 26 Tm (Leads Hunter Ai CB | Cost Bidding LLC - 100% Free US Construction Lead Platform) Tj ET")
            page_cmds.append(f"BT /F1 8.0 Tf 0.42 0.46 0.53 rg 1 0 0 1 516 26 Tm (Page {idx} of {total_pages}) Tj ET")
            stream = ("\n".join(page_cmds) + "\n").encode("latin-1", errors="replace")
            page_obj_id = 6 + (idx - 1) * 2
            content_obj_id = page_obj_id + 1
            page_dict = (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {self.PAGE_W} {self.PAGE_H}] "
                f"/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> "
                f"/Contents {content_obj_id} 0 R >>"
            ).encode("ascii")
            content_obj = f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"endstream"
            objects.append(page_dict)
            objects.append(content_obj)

        chunks: list[bytes] = [b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"]
        offsets: list[int] = [0]
        pos = len(chunks[0])
        for obj_num, body in enumerate(objects, start=1):
            offsets.append(pos)
            entry = f"{obj_num} 0 obj\n".encode("ascii") + body + b"\nendobj\n"
            chunks.append(entry)
            pos += len(entry)

        xref_start = pos
        xref_lines = [f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii")]
        for off in offsets[1:]:
            xref_lines.append(f"{off:010d} 00000 n \n".encode("ascii"))
        trailer = (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_start}\n%%EOF\n"
        ).encode("ascii")
        chunks.extend(xref_lines)
        chunks.append(trailer)
        return b"".join(chunks)


def build_guide() -> None:
    pdf = PurePdfBuilder()
    pdf.new_page()

    # PAGE 1: OVERVIEW & WINDOWS QUICK START
    pdf.cover_banner(
        "Leads Hunter Ai CB - Step-by-Step User Guide",
        "100% Free US Construction Lead Discovery, Local Ollama AI, Zoom SMS & CRM Sync",
        "COST BIDDING LLC  |  COMPLETE OPERATION MANUAL",
    )

    pdf.section("1.", "What This Application Does (Zero Paid APIs)")
    pdf.paragraph(
        "Leads Hunter Ai CB is your 100% free US construction lead intelligence platform built for Cost Bidding LLC "
        "(construction estimation, quantity & material takeoffs, architectural 2D/3D drawings, permit sets, CD sets, "
        "and millwork shop drawings). Every feature runs using free public government data, a local SQLite database, "
        "and optional local Ollama AI with zero paid subscriptions or API keys."
    )
    pdf.bullet("Public Data Coverage (All 50 US States)", "Combines USASpending.gov construction/architecture awards + 10 municipal building permit portals (Austin, NYC, Dallas, Chicago, Orlando, Seattle, Cincinnati, New Orleans, San Francisco) + public website contact extraction.")
    pdf.bullet("Never-Repeat Protection", "Every delivered phone number and email is permanently hashed in SQLite (data/db/leads_hunter.db) so future daily runs never give you duplicate leads - even after clearing your table.")
    pdf.bullet("Zoom Dialer & CRM Sync", "Formats +1 US numbers for Zoom Phone bulk SMS (auto-skipping STOP/Opted Out contacts) and exports directly to HubSpot, Salesforce, Pipedrive, Zoho, Webhooks, CSV, or Excel (.xlsx).")
    pdf.bullet("Local Ollama AI (Optional, Free)", "Connects to your Windows Ollama model (llama3.2:1b) at http://localhost:11434 to classify trades, summarize public scopes, and spot estimating opportunities. If Ollama is offline, deterministic rules keep the app running.")

    pdf.section("2.", "Quick Start on Your Windows PC (PowerShell)")
    pdf.paragraph(
        "Important: Google AI Studio cloud preview runs on a remote server and cannot reach your Windows PC localhost:11434. "
        "To connect your local Ollama AI (llama3.2:1b) and store SQLite data on your own computer, run locally in PowerShell:"
    )
    pdf.code_box(
        "Step 1: Start Local Ollama & Verify llama3.2:1b (PowerShell)",
        [
            "ollama serve",
            "ollama list",
            "# If llama3.2:1b is missing:  ollama pull llama3.2:1b",
        ],
    )
    pdf.code_box(
        "Step 2: Launch Leads Hunter Ai CB on http://localhost:3000 (PowerShell)",
        [
            "cd C:\\path\\to\\Ai-Leads-Hunter",
            "copy .env.example .env",
            "npm install",
            "npm run dev",
        ],
    )
    pdf.callout(
        "Docker Desktop Networking Rule",
        "If you run the backend inside a Docker Desktop container instead of Windows PowerShell, set OLLAMA_BASE_URL=http://host.docker.internal:11434 so the container can reach Ollama running on your Windows host.",
        warm=True,
    )

    # PAGE 2: DAILY LEAD DISCOVERY
    pdf.new_page()
    pdf.section("3.", "Step-by-Step: Finding Fresh Daily Leads (SMS Scale)")
    pdf.paragraph(
        "Use the Discovery Bar at the top of the dashboard whenever you want to pull new general contractors, specialty trades, and architecture firms across the USA."
    )
    pdf.subheading("A. Configure the Discovery Bar")
    pdf.bullet("1. Public Data Source", "Keep 'All 50 States (Awards + 10 Permit Portals)' for maximum daily volume, or choose 'USASpending.gov' or 'City Permits + State Awards' individually.")
    pdf.bullet("2. US State (50 States + DC)", "Select 'All 50 States (USA)' to hunt nationwide, or pick any single state (CA, TX, FL, NY, etc.) to target a specific state.")
    pdf.bullet("3. Batch Size", "Choose Standard (~35 leads), Medium (~150 leads), Bulk SMS (~500 leads), or SMS Scale (1,000+ leads) based on your daily SMS target.")
    pdf.bullet("4. SMS Phone-Ready Only", "Check this when building a Zoom Dialer SMS list; it prioritizes permit portals and records that carry direct contractor phone numbers.")
    pdf.bullet("5. Auto-find phones & emails", "Keep checked to automatically visit public contractor websites (respecting robots.txt) and extract listed emails, phones, and estimators.")
    pdf.bullet("6. Never Repeat Phones", "Keep checked! Displays how many phone numbers are permanently blocked so today's CA/TX run never repeats yesterday's contacts.")

    pdf.subheading("B. Run Instant Hunt vs. Background Discovery Jobs")
    pdf.bullet("Hunt Projects + Contacts (Orange Button)", "Runs an immediate discovery pass, filters out previously seen phones/companies, enriches missing contacts, scores leads 0-100, and saves them into SQLite.")
    pdf.bullet("Discovery Jobs Panel (Large Batch Runs)", "Click 'Start Background Job' for large SMS batches. You can Pause, Resume, Stop, or Retry jobs while tracking live progress.")
    pdf.bullet("Find Missing Contacts", "Click 'Find Missing Contacts' to look up public websites, emails, and phones for leads that do not have direct contact info yet.")
    pdf.bullet("Clear vs. Reset Seen History", "'Clear' empties the active table while keeping blocked phone hashes safe so future leads stay fresh. Click 'Reset Seen History' only if you want old numbers eligible again.")

    pdf.callout(
        "Daily Quota Tracker",
        "The Daily Quota bar tracks how many leads and contacts you pulled today and automatically advances discovery pages so repeated clicks pull new unseen contractors.",
        warm=False,
    )

    # PAGE 3: SCORING, FILTERS, DETAIL DRAWER & OLLAMA AI
    pdf.new_page()
    pdf.section("4.", "Qualifying Leads, 0-100 Scoring & Local Ollama AI")
    pdf.paragraph(
        "Use the left sidebar views, filters, and automated scoring engine to prioritize contractors actively bidding or pulling building permits."
    )
    pdf.subheading("A. Sidebar Navigation Tabs")
    pdf.bullet("Lead Pipeline", "Searchable table of all stored companies with pagination (25 / 50 / 100 rows per page).")
    pdf.bullet("Hot & Warm", "High-intent queue showing leads scored 60-100 ready for immediate Zoom SMS outreach or estimator calling.")
    pdf.bullet("Duplicates", "Review potential duplicate companies matched by normalized name, phone, or domain and mark them Merged or Keep Separate.")
    pdf.bullet("Daily Report", "Shows lead breakdown by tier, construction trade, state, service opportunity, verified contacts, and quick CSV / Excel exports.")

    pdf.subheading("B. 0-100 Automated Scoring Engine")
    pdf.paragraph(
        "Each lead is scored 0-100 across 6 transparent evidence factors (missing fields earn 0 points): Live Construction Project (25), Contact Completeness (20), Website Verification (15), Service Alignment for Cost Bidding (15), Recent Activity/Permit Date (15), and Location Match (10)."
    )
    pdf.bullet("Priority Tiers", "Hot (80-100) | Warm (60-79) | Potential (40-59) | Low Priority (<40). Customize weights anytime and click 'Apply & Rescore'.")

    pdf.subheading("C. Lead Detail Drawer & One-Click Ollama Analysis")
    pdf.paragraph("Click any company row to open the right-hand Lead Detail Drawer:")
    pdf.bullet("Verify Evidence URLs", "Click the original USASpending, Building Permit, or Company Website links to verify the public project before calling or texting.")
    pdf.bullet("Analyze with Local Ollama AI", "Click 'Analyze with Local Ollama AI'. When Ollama (llama3.2:1b) is running locally, it classifies trade, company category, project type, estimating/takeoff opportunities, and writes a 2-sentence factual summary without inventing contacts.")
    pdf.bullet("Update Outreach Status", "Track outreach using 16 statuses (New, Ready for Calling, Zoom SMS Sent, Replied YES, Proposal Sent, Won, STOP / Opted Out, etc.) and save estimator notes.")

    # PAGE 4: ZOOM SMS, CRM SYNC & EXPORTS
    pdf.new_page()
    pdf.section("5.", "Zoom Dialer Bulk SMS, CRM Sync & File Exports")

    pdf.subheading("A. Sending Bulk SMS via Zoom Dialer")
    pdf.paragraph(
        "The Zoom Dialer SMS Outreach strip prepares +1 US phone CSV files tailored to your winter architecture, 2D/3D drawings, permit set, CD set, and estimating offer:"
    )
    pdf.bullet("Step 1 - Edit SMS Template", "Review or customize the SMS text box (default includes floor plans, site plans, elevations, permit sets, CD sets, 3D renderings, and Reply YES / Reply STOP).")
    pdf.bullet("Step 2 - Copy SMS", "Click 'Copy SMS' to copy the exact message to your clipboard.")
    pdf.bullet("Step 3 - Export Zoom SMS CSV", "Click 'Zoom SMS CSV'. It automatically formats numbers to +1XXXXXXXXXX, removes blanks/invalid phones, and excludes any lead marked STOP / Opted Out, Not Interested, or Lost.")
    pdf.bullet("Step 4 - Upload to Zoom Dialer", "Import the CSV into Zoom Phone / Zoom Dialer, paste your message, and mark texted leads as 'Zoom SMS Sent' (or 'STOP / Opted Out' on opt-outs).")

    pdf.subheading("B. Sync to CRM (HubSpot, Salesforce, Pipedrive, Zoho, Webhook)")
    pdf.bullet("Step 1 - Select Leads", "Check individual leads (or click 'Select All Warm/Hot'), then click 'Sync to CRM' in the top bar.")
    pdf.bullet("Step 2 - Export or Push", "Download a CRM-ready CSV or JSON file with zero API keys, OR push directly via server-side API/Webhook tokens configured in your local .env file.")
    pdf.bullet("Auto-Status Option", "Keep 'Mark synced leads as Ready for Calling' checked so your team knows which leads are queued.")

    pdf.subheading("C. Import & Export Spreadsheets")
    pdf.bullet("Import CSV / Excel", "Click 'Import CSV / Excel' (.csv, .xlsx, .xlsm) to load existing contractor sheets. Rows are automatically normalized, scored, and deduplicated.")
    pdf.bullet("Export CSV / Excel (.xlsx)", "Export your filtered table anytime for Excel review or estimator assignment.")

    # PAGE 5: OLLAMA SETTINGS, PYTHON CLI & TROUBLESHOOTING
    pdf.new_page()
    pdf.section("6.", "Managing Local Ollama AI Settings & Models")
    pdf.paragraph(
        "Click 'Settings' inside the Local AI Engine card on the bottom-left sidebar to manage local AI without editing code:"
    )
    pdf.bullet("Connection & Model Check", "Shows Provider (Ollama), Connection Status (Connected / Disconnected), API HTTP status, Configured Model (default: llama3.2:1b), and whether the model is installed.")
    pdf.bullet("Test Connection", "Click 'Test Connection' to inspect /api/tags, send a live test prompt to llama3.2:1b, and view response latency in ms.")
    pdf.bullet("Switch Models Without Code Edits", "Run 'ollama pull qwen2.5:3b' in PowerShell, click Refresh in AI Settings, pick or type the model name in 'Local Model Name', click 'Save AI Settings', and test.")
    pdf.bullet("Start / Stop Ollama on Windows", "Start via Windows Start Menu or 'ollama serve'. Stop anytime via System Tray -> Quit Ollama (non-AI discovery and CRM sync continue working).")

    pdf.code_box(
        "Optional Python CLI Commands (PowerShell inside /lead_hunter)",
        [
            "cd C:\\path\\to\\Ai-Leads-Hunter\\lead_hunter",
            "$env:PYTHONPATH = \"$PWD\"",
            "python -m src.cli test-ollama          # Verify local Ollama + llama3.2:1b",
            "python -m src.cli analyze-leads --limit 25",
            "python -m src.cli discover --state TX --limit 50",
        ],
    )

    pdf.section("7.", "Quick Troubleshooting Reference")
    pdf.bullet("Ollama shows Disconnected in Cloud Preview", "Expected when viewing the remote Google AI Studio preview. Run 'npm run dev' locally on your Windows PC so the backend connects directly to localhost:11434.")
    pdf.bullet("Connection Refused on Windows PC", "Run 'ollama serve' (or launch the Ollama Windows app) and check http://localhost:11434/api/tags in PowerShell or your browser.")
    pdf.bullet("Model Not Installed Error", "Run 'ollama list' to see exact installed model tags, then run 'ollama pull llama3.2:1b'.")
    pdf.bullet("Few Fresh Leads in One State", "Check the blocked count next to 'Never Repeat Phones' - you may have already collected the top pages for that state. Switch to 'All 50 States (USA)' or pick Bulk/SMS Scale.")
    pdf.bullet("Run Automated Tests Locally", "Run 'npx tsx --test tests/backend.test.ts' in the root folder and 'python -m unittest discover -s tests -v' inside lead_hunter.")

    OUT_PDF.parent.mkdir(parents=True, exist_ok=True)
    OUT_PDF.write_bytes(pdf.to_pdf_bytes())
    print(f"Generated {OUT_PDF} ({OUT_PDF.stat().st_size} bytes, {len(pdf.pages)} pages)")


if __name__ == "__main__":
    build_guide()
