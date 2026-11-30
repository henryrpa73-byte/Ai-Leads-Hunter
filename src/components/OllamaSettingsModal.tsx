import { Bot, Play, RefreshCw, Terminal, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { OllamaSettings } from '../types/lead.ts';

interface OllamaEnvironmentInfo {
  runtime: 'windows' | 'docker' | 'linux' | 'macos';
  isDocker: boolean;
  recommendedBaseUrl: string;
  cloudPreviewNotice: string;
}

interface OllamaStatusResponse {
  provider?: 'Ollama';
  enabled?: boolean;
  reachable: boolean;
  baseUrl: string;
  apiEndpoint?: string;
  configuredModel?: string;
  configuredModelInstalled?: boolean;
  selectedModel?: string;
  models: string[];
  apiStatus?: number | 'unreachable' | 'invalid';
  environment?: OllamaEnvironmentInfo;
  error?: string;
  settings: OllamaSettings;
}

interface OllamaTestResponse extends OllamaStatusResponse {
  ok: boolean;
  promptTested?: boolean;
  reply?: string;
  latencyMs?: number;
}

interface OllamaSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSettingsSaved?: (settings: OllamaSettings, reachable: boolean) => void;
}

export function OllamaSettingsModal({
  isOpen,
  onClose,
  onSettingsSaved,
}: OllamaSettingsModalProps) {
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<OllamaStatusResponse | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [baseUrl, setBaseUrl] = useState('http://localhost:11434');
  const [model, setModel] = useState('llama3.2:1b');
  const [testReply, setTestReply] = useState('');
  const [testLatency, setTestLatency] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    setTestReply('');
    setTestLatency(null);
    try {
      const resp = await fetch('/api/ai/ollama/status');
      const data = (await resp.json()) as OllamaStatusResponse;
      setStatus(data);
      if (data.settings) {
        setEnabled(Boolean(data.settings.enabled));
        setBaseUrl(data.settings.baseUrl || 'http://localhost:11434');
        setModel(data.settings.model || data.configuredModel || data.models?.[0] || 'llama3.2:1b');
      }
    } catch {
      setFeedback({ type: 'error', text: 'Could not reach local server AI status endpoint.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadStatus();
    }
  }, [isOpen, loadStatus]);

  if (!isOpen) return null;

  const handleTestConnection = async () => {
    setTesting(true);
    setFeedback(null);
    setTestReply('');
    setTestLatency(null);
    try {
      const resp = await fetch('/api/ai/ollama/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: baseUrl.trim() || 'http://localhost:11434',
          model: model.trim() || 'llama3.2:1b',
          runPrompt: true,
        }),
      });
      const data = (await resp.json()) as OllamaTestResponse;
      setStatus(data);
      if (data.ok) {
        setTestReply(data.reply || 'Model responded successfully.');
        setTestLatency(typeof data.latencyMs === 'number' ? data.latencyMs : null);
        setFeedback({
          type: 'info',
          text: `Connected to Ollama (${data.configuredModel || model}) — HTTP ${data.apiStatus}${
            typeof data.latencyMs === 'number' ? ` · ${data.latencyMs}ms` : ''
          }.`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: data.error || 'Ollama connection test failed.',
        });
      }
    } catch {
      setFeedback({ type: 'error', text: 'Network error while testing Ollama connection.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/ai/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled,
          baseUrl: baseUrl.trim() || 'http://localhost:11434',
          model: model.trim() || 'llama3.2:1b',
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setFeedback({ type: 'error', text: data.error || 'Could not save Ollama settings.' });
        return;
      }
      setStatus({ ...data.status, settings: data.settings });
      setFeedback({
        type: data.settings.enabled && !data.status.reachable ? 'error' : 'info',
        text: data.settings.enabled
          ? data.status.reachable
            ? `Saved. Ollama connected (${data.status.models.length} local model(s) ready).`
            : data.status.error || 'Settings saved, but Ollama is currently disconnected. Deterministic rules remain active.'
          : 'Local AI disabled. Application is running 100% on deterministic rules.',
      });
      onSettingsSaved?.(data.settings, Boolean(data.status?.reachable));
    } catch {
      setFeedback({ type: 'error', text: 'Network error while saving AI settings.' });
    } finally {
      setSaving(false);
    }
  };

  const configuredModel = model.trim() || status?.configuredModel || 'llama3.2:1b';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ollama-settings-title"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Bot className="w-5 h-5 text-slate-800 shrink-0 mt-0.5" />
            <div>
              <h2 id="ollama-settings-title" className="text-base font-semibold text-slate-900">
                AI Provider Configuration (Local Ollama)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Provider: Ollama · Local REST API · API Key: Not required · Zero paid dependencies
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Ollama settings"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Connection Status Card */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div>
                  <span className="font-semibold text-slate-900">Connection Status: </span>
                  <span
                    className={
                      status?.reachable ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'
                    }
                  >
                    {loading
                      ? 'Checking...'
                      : status?.reachable
                        ? 'Connected'
                        : 'Disconnected (Fallback rules active)'}
                  </span>
                  {status?.apiStatus !== undefined && (
                    <span className="ml-2 font-mono-tabular text-[11px] text-slate-500">
                      API: {String(status.apiStatus)}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-600 font-mono-tabular">
                  Configured Model: <strong className="text-slate-900">{configuredModel}</strong>
                  {' · '}
                  Installed:{' '}
                  <strong className={status?.configuredModelInstalled ? 'text-emerald-700' : 'text-red-700'}>
                    {status?.reachable
                      ? status?.configuredModelInstalled
                        ? 'Yes'
                        : 'No'
                      : 'Unknown (Offline)'}
                  </strong>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={loadStatus}
                  disabled={loading || testing}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing || loading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-50"
                >
                  <Play className="w-3 h-3" />
                  {testing ? 'Testing...' : 'Test Connection'}
                </button>
              </div>
            </div>

            {status?.models && status.models.length > 0 && (
              <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-200">
                Installed Models:{' '}
                <span className="font-mono-tabular text-slate-900">{status.models.join(', ')}</span>
              </div>
            )}

            {status?.error && (
              <div className="text-[11px] text-red-700 pt-1 border-t border-slate-200">
                {status.error}
              </div>
            )}
          </div>

          {testReply && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md space-y-1">
              <div className="font-semibold text-emerald-900">
                Live Test Response ({configuredModel}
                {testLatency !== null ? ` · ${testLatency}ms` : ''}):
              </div>
              <p className="text-[11px] text-emerald-900 leading-relaxed">{testReply}</p>
            </div>
          )}

          {/* Enable/Disable Switch */}
          <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-md cursor-pointer select-none">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <div>
              <div className="font-semibold text-slate-900">Enable Local Ollama AI Enrichment</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Analyzes construction trades, project scope, Cost Bidding estimating/takeoff opportunities, and duplicate detection locally. Non-AI discovery, scoring, and CRM exports keep working even when disconnected.
              </div>
            </div>
          </label>

          {/* Endpoint & Model Configuration */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ollama-url" className="block font-medium text-slate-700 mb-1">
                Ollama Base URL (No API Key Needed)
              </label>
              <input
                id="ollama-url"
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://localhost:11434"
                className="w-full h-9 px-3 text-xs font-mono-tabular bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="ollama-model" className="block font-medium text-slate-700 mb-1">
                Local Model Name
              </label>
              <input
                id="ollama-model"
                list="ollama-installed-models"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="llama3.2:1b"
                className="w-full h-9 px-3 text-xs font-mono-tabular bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              {status?.models && status.models.length > 0 && (
                <datalist id="ollama-installed-models">
                  {status.models.map((mName) => (
                    <option key={mName} value={mName} />
                  ))}
                </datalist>
              )}
            </div>
          </div>

          {status?.environment?.cloudPreviewNotice && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-[11px] text-amber-900 leading-relaxed">
              <strong>Cloud Preview Network Note:</strong> {status.environment.cloudPreviewNotice}
            </div>
          )}

          {/* Windows / Docker Troubleshooting & Restart Instructions */}
          {!status?.reachable && (
            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/80 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <Terminal className="w-3.5 h-3.5" />
                Windows &amp; Docker Ollama Connection Guide
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600 leading-relaxed">
                <li>
                  Start Ollama on Windows: <code className="bg-white border border-slate-200 px-1.5 py-0.5 rounded font-mono-tabular text-slate-900">ollama serve</code>
                </li>
                <li>
                  Verify <code className="bg-white border border-slate-200 px-1.5 py-0.5 rounded font-mono-tabular text-slate-900">llama3.2:1b</code> is installed: <code className="bg-white border border-slate-200 px-1.5 py-0.5 rounded font-mono-tabular text-slate-900">ollama list</code>
                </li>
                <li>
                  Windows backend uses <code className="bg-white border border-slate-200 px-1 py-0.5 rounded font-mono-tabular text-slate-900">http://localhost:11434</code>; Docker Desktop backend uses <code className="bg-white border border-slate-200 px-1 py-0.5 rounded font-mono-tabular text-slate-900">http://host.docker.internal:11434</code>.
                </li>
              </ol>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`px-3 py-2 rounded-md border text-xs ${
                feedback.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save AI Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
