import fs from 'node:fs';
import {
  COMPANY_CATEGORIES,
  CONSTRUCTION_TRADES,
  classifyCompanyCategory,
  classifyConstructionTrade,
  classifyProjectType,
  inferCostBiddingRelevance,
} from '../src/lib/trades.ts';
import type { Lead, OllamaSettings } from '../src/types/lead.ts';
import { assertSafeOllamaUrl, readResponseTextWithCap } from './security.ts';

export interface OllamaEnvironmentInfo {
  runtime: 'windows' | 'docker' | 'linux' | 'macos';
  isDocker: boolean;
  recommendedBaseUrl: string;
  cloudPreviewNotice: string;
}

export function detectExecutionEnvironment(): OllamaEnvironmentInfo {
  let isDocker = fs.existsSync('/.dockerenv');
  if (!isDocker && process.platform === 'linux') {
    try {
      const cgroup = fs.readFileSync('/proc/1/cgroup', 'utf8');
      isDocker = /(docker|containerd|kubepods|cloudrun)/i.test(cgroup);
    } catch {
      // Ignore if unreadable
    }
  }

  const runtime: OllamaEnvironmentInfo['runtime'] = isDocker
    ? 'docker'
    : process.platform === 'win32'
      ? 'windows'
      : process.platform === 'darwin'
        ? 'macos'
        : 'linux';

  const recommendedBaseUrl = isDocker
    ? 'http://host.docker.internal:11434'
    : 'http://localhost:11434';

  const isCloudRun = Boolean(process.env.K_SERVICE || process.env.CLOUD_RUN_JOB);
  const cloudPreviewNotice = isCloudRun
    ? 'Google AI Studio cloud preview runs in a remote container and cannot directly reach your Windows PC localhost:11434. Run the app locally on your Windows PC (http://localhost:11434) or Docker Desktop (http://host.docker.internal:11434) to connect to your local Ollama.'
    : isDocker
      ? 'Docker runtime detected. To reach Ollama on your Windows host, configure OLLAMA_BASE_URL=http://host.docker.internal:11434 and ensure Ollama listens for Docker Desktop host traffic.'
      : '';

  return {
    runtime,
    isDocker,
    recommendedBaseUrl,
    cloudPreviewNotice,
  };
}

export function isModelInstalled(configuredModel: string, installedModels: string[]): boolean {
  const target = (configuredModel || '').trim().toLowerCase();
  if (!target || installedModels.length === 0) return false;
  return installedModels.some((m) => {
    const low = m.trim().toLowerCase();
    if (low === target) return true;
    if (!target.includes(':') && low === `${target}:latest`) return true;
    if (target.endsWith(':latest') && low === target.replace(/:latest$/, '')) return true;
    return false;
  });
}

export interface OllamaStatusResponse {
  provider: 'Ollama';
  enabled: boolean;
  reachable: boolean;
  baseUrl: string;
  apiEndpoint: string;
  configuredModel: string;
  configuredModelInstalled: boolean;
  selectedModel: string;
  models: string[];
  apiStatus: number | 'unreachable' | 'invalid';
  environment: OllamaEnvironmentInfo;
  error?: string;
}

export async function getOllamaStatus(settings: OllamaSettings): Promise<OllamaStatusResponse> {
  const environment = detectExecutionEnvironment();
  const configuredModel = (settings.model || process.env.OLLAMA_MODEL || 'llama3.2:1b').trim();

  let safeBase: URL;
  try {
    safeBase = assertSafeOllamaUrl(settings.baseUrl);
  } catch (err) {
    return {
      provider: 'Ollama',
      enabled: settings.enabled,
      reachable: false,
      baseUrl: settings.baseUrl,
      apiEndpoint: `${settings.baseUrl}/api`,
      configuredModel,
      configuredModelInstalled: false,
      selectedModel: configuredModel,
      models: [],
      apiStatus: 'invalid',
      environment,
      error: err instanceof Error ? err.message : 'Invalid local Ollama URL.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const resp = await fetch(`${safeBase.origin}/api/tags`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        return {
          provider: 'Ollama',
          enabled: settings.enabled,
          reachable: false,
          baseUrl: safeBase.origin,
          apiEndpoint: `${safeBase.origin}/api`,
          configuredModel,
          configuredModelInstalled: false,
          selectedModel: configuredModel,
          models: [],
          apiStatus: resp.status,
          environment,
          error: `Ollama returned HTTP ${resp.status} at ${safeBase.origin}/api/tags`,
        };
      }

      const text = await readResponseTextWithCap(resp, 512 * 1024);
      let parsed: { models?: Array<{ name?: string }> };
      try {
        parsed = JSON.parse(text) as { models?: Array<{ name?: string }> };
      } catch {
        return {
          provider: 'Ollama',
          enabled: settings.enabled,
          reachable: false,
          baseUrl: safeBase.origin,
          apiEndpoint: `${safeBase.origin}/api`,
          configuredModel,
          configuredModelInstalled: false,
          selectedModel: configuredModel,
          models: [],
          apiStatus: 'invalid',
          environment,
          error: `Invalid JSON returned from ${safeBase.origin}/api/tags.`,
        };
      }

      const models = (parsed.models || [])
        .map((m) => String(m.name || '').trim())
        .filter(Boolean);
      const modelPresent = isModelInstalled(configuredModel, models);
      const selectedModel = modelPresent ? configuredModel : models[0] || configuredModel;

      return {
        provider: 'Ollama',
        enabled: settings.enabled,
        reachable: true,
        baseUrl: safeBase.origin,
        apiEndpoint: `${safeBase.origin}/api`,
        configuredModel,
        configuredModelInstalled: modelPresent,
        selectedModel,
        models,
        apiStatus: resp.status,
        environment,
        error:
          configuredModel && !modelPresent
            ? `Configured model "${configuredModel}" is not installed on ${safeBase.origin}. Run: ollama pull ${configuredModel}`
            : undefined,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return {
      provider: 'Ollama',
      enabled: settings.enabled,
      reachable: false,
      baseUrl: safeBase.origin,
      apiEndpoint: `${safeBase.origin}/api`,
      configuredModel,
      configuredModelInstalled: false,
      selectedModel: configuredModel,
      models: [],
      apiStatus: 'unreachable',
      environment,
      error: environment.cloudPreviewNotice
        ? `Cannot reach ${safeBase.origin}. ${environment.cloudPreviewNotice}`
        : `Ollama is unreachable at ${safeBase.origin}. Start Ollama on your machine (ollama serve) and retry.`,
    };
  }
}

async function callOllamaChat(
  baseOrigin: string,
  model: string,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  options: { timeoutMs?: number; jsonFormat?: boolean; numPredict?: number } = {},
): Promise<{ ok: boolean; status: number | 'unreachable' | 'invalid'; content: string; error?: string }> {
  const timeoutMs = Math.min(60000, Math.max(4000, options.timeoutMs || 30000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(`${baseOrigin}/api/chat`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        ...(options.jsonFormat ? { format: 'json' } : {}),
        options: {
          temperature: 0.1,
          num_predict: options.numPredict ?? 300,
        },
      }),
    });

    const rawText = await readResponseTextWithCap(resp, 512 * 1024);
    if (!resp.ok) {
      let msg = `Ollama /api/chat returned HTTP ${resp.status}`;
      try {
        const errJson = JSON.parse(rawText) as { error?: string };
        if (errJson.error) msg = errJson.error;
      } catch {
        // Keep status message
      }
      return { ok: false, status: resp.status, content: '', error: msg };
    }

    let parsed: { message?: { content?: string }; response?: string; error?: string };
    try {
      parsed = JSON.parse(rawText) as { message?: { content?: string }; response?: string; error?: string };
    } catch {
      return { ok: false, status: 'invalid', content: '', error: 'Invalid JSON response from Ollama /api/chat.' };
    }

    if (parsed.error) {
      return { ok: false, status: 'invalid', content: '', error: parsed.error };
    }

    const content = String(parsed.message?.content ?? parsed.response ?? '').trim();
    if (!content) {
      return { ok: false, status: 'invalid', content: '', error: 'Empty response from local Ollama model.' };
    }

    return { ok: true, status: resp.status, content };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 'unreachable',
      content: '',
      error: isAbort
        ? `Ollama timed out after ${Math.round(timeoutMs / 1000)}s.`
        : `Failed to connect to Ollama at ${baseOrigin}.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface OllamaConnectionTestResult extends OllamaStatusResponse {
  ok: boolean;
  promptTested: boolean;
  reply?: string;
  latencyMs?: number;
}

export async function testOllamaConnection(
  settings: OllamaSettings,
  options: { runPrompt?: boolean; prompt?: string } = {},
): Promise<OllamaConnectionTestResult> {
  const status = await getOllamaStatus(settings);
  if (!status.reachable) {
    return {
      ...status,
      ok: false,
      promptTested: false,
    };
  }

  if (!status.configuredModelInstalled) {
    return {
      ...status,
      ok: false,
      promptTested: false,
      error:
        status.error ||
        `Model "${status.configuredModel}" is not installed. Installed models: ${status.models.join(', ') || 'none'}.`,
    };
  }

  if (options.runPrompt === false) {
    return {
      ...status,
      ok: true,
      promptTested: false,
    };
  }

  const startedAt = Date.now();
  const testPrompt =
    options.prompt ||
    'Respond with one short sentence confirming you are ready to classify US construction leads for Cost Bidding LLC.';
  const chat = await callOllamaChat(
    status.baseUrl,
    status.configuredModel,
    [
      { role: 'system', content: 'You are a concise construction lead analysis assistant.' },
      { role: 'user', content: testPrompt },
    ],
    { timeoutMs: settings.timeoutMs, jsonFormat: false, numPredict: 80 },
  );

  const latencyMs = Date.now() - startedAt;
  if (!chat.ok) {
    return {
      ...status,
      ok: false,
      promptTested: true,
      apiStatus: chat.status,
      latencyMs,
      error: chat.error || 'Model test prompt failed.',
    };
  }

  return {
    ...status,
    ok: true,
    promptTested: true,
    apiStatus: chat.status,
    latencyMs,
    reply: chat.content.slice(0, 300),
    error: undefined,
  };
}

export interface LeadAiAnalysisResult {
  usedOllama: boolean;
  model: string;
  construction_trade: string;
  company_category: string;
  project_type: string;
  service_opportunity: string;
  qualification_assessment: string;
  estimating_opportunities: string[];
  ai_score_notes: string;
  extracted_contacts: { emails: string[]; phones: string[] };
  ai_summary: string;
  warning?: string;
}

function sanitizeJsonObject<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function analyzeLeadWithLocalAi(
  lead: Partial<Lead>,
  settings: OllamaSettings,
  publicWebsiteText = '',
): Promise<LeadAiAnalysisResult> {
  const combinedText = `${lead.company_name || ''} ${lead.company_category || ''} ${lead.services_offered || ''} ${lead.project_name || ''} ${lead.project_description || ''} ${lead.buying_intent_evidence || ''} ${publicWebsiteText}`.trim();
  const fallbackTrade = classifyConstructionTrade(combinedText);
  const fallbackCategory = classifyCompanyCategory(combinedText, fallbackTrade);
  const fallbackType = classifyProjectType(combinedText);
  const fallbackRelevance = inferCostBiddingRelevance(combinedText, fallbackTrade);
  const fallbackOpps = [
    fallbackRelevance.supportLabel,
    fallbackTrade === 'Architecture Firms' ? 'Architectural Permit & CD Set Support' : 'Quantity & Material Takeoffs',
  ];
  const fallbackSummary = [
    `${lead.company_name || 'Contractor'} operates as ${fallbackTrade} (${lead.city || 'US'}${lead.state ? `, ${lead.state}` : ''}).`,
    lead.project_name
      ? `Active scope "${lead.project_name}" aligns with Cost Bidding LLC ${fallbackRelevance.supportLabel}.`
      : `Recommended Cost Bidding LLC outreach angle: ${fallbackRelevance.supportLabel}.`,
  ].join(' ');

  const deterministicResult = (warning?: string): LeadAiAnalysisResult => ({
    usedOllama: false,
    model: 'deterministic-rules',
    construction_trade: fallbackTrade,
    company_category: fallbackCategory,
    project_type: fallbackType,
    service_opportunity: fallbackRelevance.serviceOpportunity,
    qualification_assessment: lead.project_name
      ? 'Qualified on active public project evidence'
      : 'Needs active project confirmation',
    estimating_opportunities: fallbackOpps,
    ai_score_notes: `Deterministic rule match for ${fallbackTrade} (${fallbackType}).`,
    extracted_contacts: { emails: [], phones: [] },
    ai_summary: fallbackSummary,
    ...(warning ? { warning } : {}),
  });

  if (!settings.enabled) {
    return deterministicResult('Local Ollama AI is disabled in Settings.');
  }

  const status = await getOllamaStatus(settings);
  if (!status.reachable) {
    return deterministicResult(status.error || 'Local Ollama server is unavailable.');
  }

  const targetModel = status.configuredModelInstalled ? status.configuredModel : status.selectedModel;
  if (!targetModel) {
    return deterministicResult(status.error || 'No local Ollama model installed.');
  }

  const userPrompt = [
    'Analyze this public US construction company/project record for Cost Bidding LLC (construction estimating, quantity takeoffs, material takeoffs, architectural permit/CD sets, millwork shop drawings).',
    'STRICT RULES:',
    '- NEVER invent contacts, phone numbers, emails, people, or URLs.',
    '- Only list an email/phone in extracted_contacts if it appears verbatim in the supplied Public Website Text.',
    `- construction_trade MUST be one of: ${CONSTRUCTION_TRADES.join(', ')}`,
    `- company_category MUST be one of: ${COMPANY_CATEGORIES.join(', ')}`,
    '- service_opportunity MUST be one of: Construction Estimation, Architectural Services, Millwork Services',
    'Return ONLY JSON matching:',
    '{"construction_trade":"...","company_category":"...","project_type":"...","service_opportunity":"...","qualification_assessment":"...","estimating_opportunities":["..."],"ai_score_notes":"...","extracted_contacts":{"emails":[],"phones":[]},"ai_summary":"2 factual sentences"}',
    '',
    `Company: ${lead.company_name || ''}`,
    `Location: ${lead.city || ''}, ${lead.state || ''}`,
    `Current Category: ${lead.company_category || ''}`,
    `Services: ${lead.services_offered || ''}`,
    `Project Name: ${lead.project_name || ''}`,
    `Project Status: ${lead.project_status || ''}`,
    `Project Description: ${(lead.project_description || '').slice(0, 600)}`,
    `Buying Intent Evidence: ${(lead.buying_intent_evidence || '').slice(0, 400)}`,
    publicWebsiteText ? `Public Website Text: ${publicWebsiteText.slice(0, 900)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const chat = await callOllamaChat(
    status.baseUrl,
    targetModel,
    [
      {
        role: 'system',
        content:
          'You are a factual construction lead intelligence assistant. Output valid JSON only and never fabricate missing data.',
      },
      { role: 'user', content: userPrompt },
    ],
    { timeoutMs: settings.timeoutMs, jsonFormat: true, numPredict: 360 },
  );

  if (!chat.ok) {
    return deterministicResult(chat.error);
  }

  const parsed = sanitizeJsonObject<{
    construction_trade?: string;
    company_category?: string;
    project_type?: string;
    service_opportunity?: string;
    qualification_assessment?: string;
    estimating_opportunities?: string[];
    ai_score_notes?: string;
    extracted_contacts?: { emails?: string[]; phones?: string[] };
    ai_summary?: string;
  }>(chat.content);

  if (!parsed) {
    return deterministicResult('Ollama returned non-JSON output; applied deterministic classification.');
  }

  const validTrade = (CONSTRUCTION_TRADES as readonly string[]).includes(parsed.construction_trade || '')
    ? parsed.construction_trade!
    : fallbackTrade;
  const validCat = (COMPANY_CATEGORIES as readonly string[]).includes(parsed.company_category || '')
    ? parsed.company_category!
    : fallbackCategory;
  const validSvc = [
    'Construction Estimation',
    'Architectural Services',
    'Millwork Services',
  ].includes(parsed.service_opportunity || '')
    ? parsed.service_opportunity!
    : fallbackRelevance.serviceOpportunity;

  // Anti-hallucination guard: only retain AI-extracted contacts that verbatim exist in publicWebsiteText
  const lowerWeb = publicWebsiteText.toLowerCase();
  const webDigits = publicWebsiteText.replace(/\D/g, '');
  const safeEmails = Array.isArray(parsed.extracted_contacts?.emails)
    ? parsed.extracted_contacts.emails
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => e.includes('@') && lowerWeb.includes(e))
    : [];
  const safePhones = Array.isArray(parsed.extracted_contacts?.phones)
    ? parsed.extracted_contacts.phones
        .map((p) => String(p || '').trim())
        .filter((p) => {
          const digits = p.replace(/\D/g, '').slice(-10);
          return digits.length === 10 && webDigits.includes(digits);
        })
    : [];

  return {
    usedOllama: true,
    model: targetModel,
    construction_trade: validTrade,
    company_category: validCat,
    project_type: String(parsed.project_type || fallbackType).slice(0, 60),
    service_opportunity: validSvc,
    qualification_assessment: String(
      parsed.qualification_assessment || 'Analyzed from public company and project records',
    ).slice(0, 180),
    estimating_opportunities: Array.isArray(parsed.estimating_opportunities) && parsed.estimating_opportunities.length > 0
      ? parsed.estimating_opportunities.slice(0, 4).map((s) => String(s).slice(0, 100))
      : fallbackOpps,
    ai_score_notes: String(parsed.ai_score_notes || '').slice(0, 220),
    extracted_contacts: { emails: safeEmails, phones: safePhones },
    ai_summary: String(parsed.ai_summary || fallbackSummary).slice(0, 500),
  };
}

export async function assistDuplicateCheckWithLocalAi(
  leadA: Partial<Lead>,
  leadB: Partial<Lead>,
  settings: OllamaSettings,
): Promise<{
  usedOllama: boolean;
  model: string;
  likelyDuplicate: boolean;
  confidence: 'High' | 'Medium' | 'Low';
  reason: string;
}> {
  const normA = (leadA.normalized_name || leadA.company_name || '').toLowerCase().trim();
  const normB = (leadB.normalized_name || leadB.company_name || '').toLowerCase().trim();
  const sameState =
    !leadA.state || !leadB.state || leadA.state.toUpperCase() === leadB.state.toUpperCase();
  const sameDomain = Boolean(leadA.domain && leadB.domain && leadA.domain === leadB.domain);
  const samePhone = Boolean(
    leadA.phone_digits && leadB.phone_digits && leadA.phone_digits === leadB.phone_digits,
  );

  if (samePhone || sameDomain || (normA && normA === normB && sameState)) {
    return {
      usedOllama: false,
      model: 'deterministic-rules',
      likelyDuplicate: true,
      confidence: 'High',
      reason: samePhone
        ? 'Exact 10-digit phone number match.'
        : sameDomain
          ? 'Exact official website domain match.'
          : 'Normalized company name and state match.',
    };
  }

  if (!settings.enabled) {
    return {
      usedOllama: false,
      model: 'deterministic-rules',
      likelyDuplicate: false,
      confidence: 'Low',
      reason: 'Deterministic identifiers do not match and local Ollama AI is disabled.',
    };
  }

  const status = await getOllamaStatus(settings);
  const targetModel = status.configuredModelInstalled ? status.configuredModel : status.selectedModel;
  if (!status.reachable || !targetModel) {
    return {
      usedOllama: false,
      model: 'deterministic-rules',
      likelyDuplicate: false,
      confidence: 'Low',
      reason: status.error || 'Deterministic identifiers do not match; Ollama offline.',
    };
  }

  const chat = await callOllamaChat(
    status.baseUrl,
    targetModel,
    [
      {
        role: 'system',
        content: 'Compare two US construction company records and reply ONLY with JSON.',
      },
      {
        role: 'user',
        content: `Return JSON {"likelyDuplicate":boolean,"confidence":"High"|"Medium"|"Low","reason":"short explanation"}.\nRecord A: ${leadA.company_name || ''} | ${leadA.city || ''}, ${leadA.state || ''} | ${leadA.domain || ''} | ${leadA.business_phone || ''}\nRecord B: ${leadB.company_name || ''} | ${leadB.city || ''}, ${leadB.state || ''} | ${leadB.domain || ''} | ${leadB.business_phone || ''}`,
      },
    ],
    { timeoutMs: settings.timeoutMs, jsonFormat: true, numPredict: 140 },
  );

  if (!chat.ok) {
    return {
      usedOllama: false,
      model: 'deterministic-rules',
      likelyDuplicate: false,
      confidence: 'Low',
      reason: chat.error || 'Could not run Ollama duplicate check.',
    };
  }

  const parsed = sanitizeJsonObject<{
    likelyDuplicate?: boolean;
    confidence?: 'High' | 'Medium' | 'Low';
    reason?: string;
  }>(chat.content);

  if (!parsed) {
    return {
      usedOllama: true,
      model: targetModel,
      likelyDuplicate: false,
      confidence: 'Low',
      reason: 'Inconclusive comparison output.',
    };
  }

  return {
    usedOllama: true,
    model: targetModel,
    likelyDuplicate: Boolean(parsed.likelyDuplicate),
    confidence: ['High', 'Medium', 'Low'].includes(parsed.confidence || '')
      ? parsed.confidence!
      : 'Medium',
    reason: String(parsed.reason || 'Evaluated by local Ollama model.').slice(0, 220),
  };
}
