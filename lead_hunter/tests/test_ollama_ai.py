from __future__ import annotations

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from src.agents.ollama_ai import (
    analyze_lead_with_ollama,
    assert_safe_ollama_url,
    get_ollama_status,
    test_ollama_connection,
)


class _MockOllamaHandler(BaseHTTPRequestHandler):
    models = [{"name": "llama3.2:1b"}, {"name": "qwen2.5:3b"}]
    chat_reply = json.dumps(
        {
            "construction_trade": "Concrete Contractors",
            "service_opportunity": "Construction Estimation",
            "summary": "Commercial concrete contractor ideal for Cost Bidding LLC foundation takeoffs.",
        }
    )

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/api/tags":
            body = json.dumps({"models": self.models}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self) -> None:  # noqa: N802
        if self.path == "/api/chat":
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            req_json = json.loads(raw or "{}")
            model = req_json.get("model", "")
            if model == "missing-model:99b":
                self.send_response(404)
                self.end_headers()
                self.wfile.write(json.dumps({"error": f"model '{model}' not found"}).encode("utf-8"))
                return
            body = json.dumps({"message": {"role": "assistant", "content": self.chat_reply}}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()


class TestPythonOllamaIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = HTTPServer(("127.0.0.1", 0), _MockOllamaHandler)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def test_url_allowlist_and_docker_host(self) -> None:
        self.assertEqual(assert_safe_ollama_url("http://localhost:11434"), "http://localhost:11434")
        self.assertEqual(
            assert_safe_ollama_url("http://host.docker.internal:11434"),
            "http://host.docker.internal:11434",
        )
        with self.assertRaises(ValueError):
            assert_safe_ollama_url("https://api.openai.com")

    def test_status_detects_llama32_1b(self) -> None:
        health = get_ollama_status(self.base_url, "llama3.2:1b")
        self.assertTrue(health.reachable)
        self.assertTrue(health.configured_model_installed)
        self.assertIn("llama3.2:1b", health.models)
        self.assertEqual(health.api_status, 200)

    def test_missing_model_and_live_chat_analysis(self) -> None:
        missing = test_ollama_connection(self.base_url, "missing-model:99b", run_prompt=True)
        self.assertFalse(missing["ok"])
        self.assertFalse(missing["configured_model_installed"])
        self.assertIn("not installed", missing["error"])

        live_ok = test_ollama_connection(self.base_url, "llama3.2:1b", run_prompt=True)
        self.assertTrue(live_ok["ok"])
        self.assertTrue(live_ok["reply"])

        analysis = analyze_lead_with_ollama(
            {
                "company_name": "Lone Star Concrete LLC",
                "city": "Austin",
                "state": "TX",
                "project_name": "Foundation Pour",
            },
            base_url=self.base_url,
            configured_model="llama3.2:1b",
        )
        self.assertTrue(analysis["used_ollama"])
        self.assertEqual(analysis["construction_trade"], "Concrete Contractors")
        self.assertEqual(analysis["model"], "llama3.2:1b")

    def test_offline_fallback_never_crashes(self) -> None:
        offline = test_ollama_connection("http://127.0.0.1:59999", "llama3.2:1b", timeout_seconds=2)
        self.assertFalse(offline["ok"])
        self.assertFalse(offline["reachable"])
        self.assertEqual(offline["api_status"], "unreachable")

        fallback = analyze_lead_with_ollama(
            {"company_name": "Apex Roofing Co", "city": "Denver", "state": "CO"},
            base_url="http://127.0.0.1:59999",
            configured_model="llama3.2:1b",
        )
        self.assertFalse(fallback["used_ollama"])
        self.assertEqual(fallback["construction_trade"], "Roofing Contractors")


if __name__ == "__main__":
    unittest.main()
