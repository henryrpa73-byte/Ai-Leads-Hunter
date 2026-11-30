"""Local Ollama AI integration for Construction Lead Hunter AI.

Connects exclusively to local Ollama (http://localhost:11434 on Windows or
http://host.docker.internal:11434 inside Docker Desktop) with zero API keys
and deterministic rule-based fallback whenever Ollama is offline.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

ALLOWED_OLLAMA_HOSTS = {"localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"}

CONSTRUCTION_TRADES = [
    "General Contractors",
    "Subcontractors",
    "Roofing Contractors",
    "Electrical Contractors",
    "Plumbing Contractors",
    "HVAC Contractors",
    "Concrete Contractors",
    "Framing Contractors",
    "Drywall Contractors",
    "Flooring Contractors",
    "Painting Contractors",
    "Masonry Contractors",
    "Excavation Contractors",
    "Civil Contractors",
    "Steel Contractors",
    "Glass Contractors",
    "Landscaping Contractors",
    "Architecture Firms",
    "Engineering Firms",
    "Design-Build Companies",
    "Construction Management Companies",
]


def assert_safe_ollama_url(raw_url: str) -> str:
    candidate = (raw_url or "http://localhost:11434").strip().rstrip("/")
    parsed = urlparse(candidate)
    if parsed.scheme != "http":
        raise ValueError("Local Ollama endpoint must use http://.")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_OLLAMA_HOSTS:
        raise ValueError(
            "Ollama endpoint must target localhost, 127.0.0.1, or host.docker.internal."
        )
    return f"{parsed.scheme}://{parsed.netloc}"


def is_model_installed(configured_model: str, installed_models: list[str]) -> bool:
    target = (configured_model or "").strip().lower()
    if not target:
        return False
    for m in installed_models:
        low = m.strip().lower()
        if low == target:
            return True
        if ":" not in target and low == f"{target}:latest":
            return True
        if target.endswith(":latest") and low == target[:-7]:
            return True
    return False


def deterministic_classify_trade(text: str) -> str:
    low = (text or "").lower()
    rules = [
        ("Architecture Firms", r"\b(architect|architecture|architectural|drafting|cad|541310)\b"),
        ("Engineering Firms", r"\b(engineering|engineer|structural engineer|geotechnical|541330)\b"),
        ("Design-Build Companies", r"\b(design[\s-]*build|turnkey)\b"),
        ("Construction Management Companies", r"\b(construction management|program management|cm/gc)\b"),
        ("Roofing Contractors", r"\b(roofing|roofer|roof replacement|waterproofing)\b"),
        ("Electrical Contractors", r"\b(electrical|electrician|lighting|low voltage|238210)\b"),
        ("Plumbing Contractors", r"\b(plumbing|plumber|piping|pipefitter)\b"),
        ("HVAC Contractors", r"\b(hvac|mechanical|heating|air conditioning|ventilation|ductwork|238220)\b"),
        ("Concrete Contractors", r"\b(concrete|foundation|slab|paving|238110)\b"),
        ("Framing Contractors", r"\b(framing|carpentry|millwork|cabinet|casework|238130|337110)\b"),
        ("Steel Contractors", r"\b(steel|structural steel|ironwork|rebar|238120)\b"),
    ]
    for trade, pat in rules:
        if re.search(pat, low):
            return trade
    return "General Contractors"


def deterministic_service_opportunity(text: str, trade: str) -> str:
    low = f"{text} {trade}".lower()
    if re.search(r"\b(millwork|cabinet|casework|finish carpentry|337110)\b", low):
        return "Millwork Services"
    if re.search(r"\b(architect|architecture|drafting|cad|permit set|cd set|541310)\b", low):
        return "Architectural Services"
    return "Construction Estimation"


@dataclass
class OllamaHealth:
    provider: str = "Ollama"
    reachable: bool = False
    base_url: str = "http://localhost:11434"
    configured_model: str = "llama3.2:1b"
    configured_model_installed: bool = False
    models: list[str] = field(default_factory=list)
    api_status: int | str = "unreachable"
    error: str = ""


def get_ollama_status(
    base_url: str = "http://localhost:11434",
    configured_model: str = "llama3.2:1b",
    timeout_seconds: int = 5,
) -> OllamaHealth:
    try:
        safe_base = assert_safe_ollama_url(base_url)
    except ValueError as exc:
        return OllamaHealth(
            reachable=False,
            base_url=base_url,
            configured_model=configured_model,
            api_status="invalid",
            error=str(exc),
        )

    req = Request(f"{safe_base}/api/tags", headers={"Accept": "application/json"}, method="GET")
    try:
        with urlopen(req, timeout=max(2, min(15, timeout_seconds))) as resp:
            raw = resp.read(512 * 1024).decode("utf-8", errors="replace")
            payload = json.loads(raw)
            models = [
                str(m.get("name", "")).strip()
                for m in (payload.get("models") or [])
                if str(m.get("name", "")).strip()
            ]
            installed = is_model_installed(configured_model, models)
            err = (
                ""
                if installed
                else f"Configured model '{configured_model}' not installed. Run: ollama pull {configured_model}"
            )
            return OllamaHealth(
                reachable=True,
                base_url=safe_base,
                configured_model=configured_model,
                configured_model_installed=installed,
                models=models,
                api_status=resp.status,
                error=err,
            )
    except HTTPError as exc:
        return OllamaHealth(
            reachable=False,
            base_url=safe_base,
            configured_model=configured_model,
            api_status=exc.code,
            error=f"Ollama HTTP {exc.code} at {safe_base}/api/tags",
        )
    except (URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        return OllamaHealth(
            reachable=False,
            base_url=safe_base,
            configured_model=configured_model,
            api_status="unreachable",
            error=f"Cannot reach local Ollama at {safe_base}: {exc}",
        )


def test_ollama_connection(
    base_url: str = "http://localhost:11434",
    configured_model: str = "llama3.2:1b",
    timeout_seconds: int = 30,
    run_prompt: bool = True,
) -> dict[str, Any]:
    health = get_ollama_status(base_url, configured_model, timeout_seconds)
    out: dict[str, Any] = {
        "ok": False,
        "provider": health.provider,
        "reachable": health.reachable,
        "base_url": health.base_url,
        "configured_model": health.configured_model,
        "configured_model_installed": health.configured_model_installed,
        "models": health.models,
        "api_status": health.api_status,
        "error": health.error,
        "reply": "",
    }
    if not health.reachable or not health.configured_model_installed or not run_prompt:
        out["ok"] = bool(health.reachable and health.configured_model_installed and not run_prompt)
        return out

    body = json.dumps(
        {
            "model": configured_model,
            "messages": [
                {
                    "role": "user",
                    "content": "Reply in one short sentence confirming local Ollama is ready for US construction lead intelligence.",
                }
            ],
            "stream": False,
            "options": {"temperature": 0.1, "num_predict": 60},
        }
    ).encode("utf-8")

    req = Request(
        f"{health.base_url}/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=max(5, timeout_seconds)) as resp:
            raw = resp.read(512 * 1024).decode("utf-8", errors="replace")
            parsed = json.loads(raw)
            reply = str(((parsed.get("message") or {}).get("content")) or parsed.get("response") or "").strip()
            out["ok"] = bool(reply)
            out["api_status"] = resp.status
            out["reply"] = reply
            if not reply:
                out["error"] = "Empty response from Ollama /api/chat."
            return out
    except HTTPError as exc:
        out["api_status"] = exc.code
        out["error"] = f"Ollama /api/chat HTTP {exc.code}"
        return out
    except (URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        out["api_status"] = "error"
        out["error"] = f"Ollama prompt failed: {exc}"
        return out


def analyze_lead_with_ollama(
    lead: dict[str, Any],
    base_url: str = "http://localhost:11434",
    configured_model: str = "llama3.2:1b",
    timeout_seconds: int = 30,
) -> dict[str, Any]:
    combined = " ".join(
        str(lead.get(k, "") or "")
        for k in (
            "company_name",
            "company_category",
            "services_offered",
            "project_name",
            "project_description",
            "buying_intent_evidence",
        )
    )
    fallback_trade = deterministic_classify_trade(combined)
    fallback_svc = deterministic_service_opportunity(combined, fallback_trade)
    fallback_summary = (
        f"{lead.get('company_name', 'Contractor')} classified as {fallback_trade} "
        f"({lead.get('city', 'US')}, {lead.get('state', '')}). "
        f"Recommended Cost Bidding service: {fallback_svc}."
    )

    health = get_ollama_status(base_url, configured_model, timeout_seconds=5)
    if not health.reachable or not health.configured_model_installed:
        return {
            "used_ollama": False,
            "model": "deterministic-rules",
            "construction_trade": fallback_trade,
            "service_opportunity": fallback_svc,
            "summary": fallback_summary,
            "warning": health.error,
        }

    prompt = (
        "Classify this US construction lead for Cost Bidding LLC (estimating, quantity takeoffs, "
        "architectural CAD/permit sets, millwork shop drawings). Never invent contacts or URLs. "
        f"construction_trade must be one of: {', '.join(CONSTRUCTION_TRADES)}. "
        "service_opportunity must be one of: Construction Estimation, Architectural Services, Millwork Services. "
        'Reply ONLY JSON: {"construction_trade":"...","service_opportunity":"...","summary":"2 short factual sentences"}\n'
        f"Company: {lead.get('company_name', '')}\n"
        f"Location: {lead.get('city', '')}, {lead.get('state', '')}\n"
        f"Project: {lead.get('project_name', '')}\n"
        f"Description: {str(lead.get('project_description', '') or '')[:500]}"
    )

    body = json.dumps(
        {
            "model": configured_model,
            "messages": [
                {"role": "system", "content": "Output valid JSON only. Never fabricate facts."},
                {"role": "user", "content": prompt},
            ],
            "stream": False,
            "format": "json",
            "options": {"temperature": 0.1, "num_predict": 220},
        }
    ).encode("utf-8")

    req = Request(
        f"{health.base_url}/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=max(5, timeout_seconds)) as resp:
            raw = resp.read(512 * 1024).decode("utf-8", errors="replace")
            outer = json.loads(raw)
            content = str(((outer.get("message") or {}).get("content")) or outer.get("response") or "")
            parsed = json.loads(content)
            trade = parsed.get("construction_trade")
            svc = parsed.get("service_opportunity")
            summary = str(parsed.get("summary") or fallback_summary).strip()
            return {
                "used_ollama": True,
                "model": configured_model,
                "construction_trade": trade if trade in CONSTRUCTION_TRADES else fallback_trade,
                "service_opportunity": svc
                if svc in ("Construction Estimation", "Architectural Services", "Millwork Services")
                else fallback_svc,
                "summary": summary[:500],
                "warning": "",
            }
    except Exception as exc:
        return {
            "used_ollama": False,
            "model": "deterministic-rules",
            "construction_trade": fallback_trade,
            "service_opportunity": fallback_svc,
            "summary": fallback_summary,
            "warning": f"Ollama fallback triggered: {exc}",
        }
