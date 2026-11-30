import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LeadDatabase } from '../server/db.ts';
import {
  analyzeLeadWithLocalAi,
  assistDuplicateCheckWithLocalAi,
  getOllamaStatus,
  testOllamaConnection,
} from '../server/ollama.ts';
import { assertSafeOllamaUrl, assertSafePublicUrl, isPrivateIp } from '../server/security.ts';
import {
  buildNormalizedLead,
  DEFAULT_SCORING_CONFIG,
  getSmsReadyLeads,
  leadsToCsv,
  leadsToExcelBuffer,
  leadsToZoomSmsCsv,
  mergeLeadsDeduplicated,
  parseCsvToLeads,
  parseExcelToLeads,
  scoreLead,
} from '../src/lib/leadEngine.ts';
import type { Lead } from '../src/types/lead.ts';

function makeTempDb(): { db: LeadDatabase; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-leads-hunter-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new LeadDatabase(dbPath);
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('Security: private IPs, metadata endpoints, and non-loopback Ollama URLs are blocked', async () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('8.8.8.8'), false);

  await assert.rejects(() => assertSafePublicUrl('http://127.0.0.1:8080/admin'));
  await assert.rejects(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data/'));
  await assert.rejects(() => assertSafePublicUrl('ftp://example.com/file'));

  const validOllama = assertSafeOllamaUrl('http://localhost:11434');
  assert.equal(validOllama.origin, 'http://localhost:11434');
  const dockerOllama = assertSafeOllamaUrl('http://host.docker.internal:11434');
  assert.equal(dockerOllama.origin, 'http://host.docker.internal:11434');
  assert.throws(() => assertSafeOllamaUrl('https://evil.example.com:11434'));
});

test('Scoring: 6-factor 0-100 rubric awards zero points for missing fields and classifies 4 tiers honestly', () => {
  const minimal = buildNormalizedLead({
    company_name: 'Mystery Co',
    source_name: 'Manual Import',
  });
  assert.equal(minimal.lead_tier, 'Low Priority');
  assert.ok(minimal.lead_score < 40, `Expected <40, got ${minimal.lead_score}`);
  assert.equal(minimal.website_status, 'Unknown');
  assert.equal(minimal.phone_status, 'Unknown');
  assert.equal(minimal.email_status, 'Unknown');
  assert.equal(minimal.contact_status, 'Unknown');

  const hotCandidate = buildNormalizedLead({
    company_name: 'Apex Commercial General Contractors LLC',
    construction_trade: 'General Contractors',
    company_category: 'Commercial Builder',
    city: 'Austin',
    state: 'TX',
    zip_code: '78701',
    business_phone: '5125550199',
    business_email: 'bids@apexgc.example',
    website: 'https://apexgc.example',
    website_status: 'Verified',
    email_status: 'Publicly Listed',
    phone_status: 'Publicly Listed',
    contact_person: 'Jordan Lee',
    job_title: 'Chief Estimator',
    contact_status: 'Publicly Listed',
    project_name: 'Municipal Hospital Annex Expansion',
    project_description: 'Commercial takeoff and $2.4M building addition.',
    project_value: '$2.4M',
    project_status: 'Active',
    project_source_url: 'https://www.usaspending.gov/award/CONT_AWD_TEST_1',
    buying_intent_evidence: 'Won $2.4M federal commercial hospital addition contract',
    source_name: 'USASpending.gov',
  });

  const scored = scoreLead(hotCandidate, DEFAULT_SCORING_CONFIG);
  assert.equal(scored.tier, 'Hot');
  assert.ok(scored.score >= 80, `Expected >=80, got ${scored.score}`);
  assert.equal(scored.breakdown.length, 6);
  const sum = scored.breakdown.reduce((acc, f) => acc + f.points, 0);
  assert.equal(sum, scored.score);
});

test('Deduplication & SMS Suppression: preserves all source URLs, blocks repeat phones/emails, and skips STOP leads', () => {
  const leadA = buildNormalizedLead({
    id: 'lead-a',
    company_name: 'Summit Millwork & Builders Inc',
    city: 'Dallas',
    state: 'TX',
    business_phone: '(214) 555-0111',
    business_email: 'estimating@summitmillwork.example',
    project_source_url: 'https://www.usaspending.gov/award/A',
    source_name: 'USASpending.gov',
  });

  const duplicateByPhone = buildNormalizedLead({
    id: 'lead-b',
    company_name: 'Summit Millwork LLC',
    city: 'Dallas',
    state: 'TX',
    business_phone: '214-555-0111',
    project_source_url: 'https://www.dallasopendata.com/resource/permit-123',
    source_name: 'Dallas Building Permits',
    outreach_status: 'STOP / Opted Out',
  });

  const { merged, duplicateCount } = mergeLeadsDeduplicated([leadA], [duplicateByPhone], {
    checkCrossSession: false,
  });
  assert.equal(merged.length, 1);
  assert.equal(duplicateCount, 1);
  assert.ok(merged[0].all_sources.includes('USASpending.gov'));
  assert.ok(merged[0].all_sources.includes('Dallas Building Permits'));
  assert.ok((merged[0].all_source_urls || []).length >= 2);

  // Suppressed status must block Zoom SMS export
  const optedOutLead: Lead = { ...merged[0], outreach_status: 'STOP / Opted Out' };
  const ready = getSmsReadyLeads([optedOutLead]);
  assert.equal(ready.length, 0);
  const smsCsv = leadsToZoomSmsCsv([optedOutLead]);
  assert.equal(smsCsv.trim().split('\n').length, 1); // Header only
});

test('SQLite Persistence: stores leads, logs duplicate relations with preserved URLs, and blocks cleared phones', () => {
  const { db, cleanup } = makeTempDb();
  try {
    const first = buildNormalizedLead({
      company_name: 'Redwood Roofing Contractors LLC',
      state: 'CA',
      city: 'Sacramento',
      business_phone: '(916) 555-0144',
      business_email: 'bids@redwoodroofing.example',
      project_name: 'School Roof Replacement',
      project_value: '$450K',
      project_source_url: 'https://www.usaspending.gov/award/ROOF1',
      source_name: 'USASpending.gov',
    });

    const dup = buildNormalizedLead({
      company_name: 'Redwood Roofing Co',
      state: 'CA',
      city: 'Sacramento',
      business_phone: '9165550144',
      project_source_url: 'https://data.sfgov.org/resource/permit-99',
      source_name: 'SF Building Permits',
    });

    const r1 = db.upsertLeads([first], { checkCrossSession: true });
    assert.equal(r1.added, 1);

    // Importing duplicate updates evidence + records duplicate_relations without creating 2nd row
    const r2 = db.upsertLeads([dup], { checkCrossSession: true });
    assert.equal(r2.added, 0);
    assert.equal(r2.duplicates, 1);

    const stored = db.getLeads();
    assert.equal(stored.length, 1);
    assert.ok(stored[0].all_sources.includes('SF Building Permits'));

    const dups = db.getDuplicateRelations();
    assert.equal(dups.length, 1);
    assert.equal(dups[0].source_url, 'https://data.sfgov.org/resource/permit-99');

    // Clear active table, verify seen_contacts keeps the phone blocked cross-session
    db.clearAllLeadsKeepSeen();
    assert.equal(db.getLeads().length, 0);
    const r3 = db.upsertLeads([first], { checkCrossSession: true });
    assert.equal(r3.added, 0);
    assert.equal(r3.crossSessionBlocked, 1);
  } finally {
    cleanup();
  }
});

test('Ollama Offline Fallback: deterministic rules classify trades, project types, and opportunities with AI disabled', async () => {
  const lead = buildNormalizedLead({
    company_name: 'Precision HVAC & Mechanical Corp',
    project_name: 'Industrial Warehouse Ductwork & Chiller Retrofit',
    project_description: 'Commercial mechanical HVAC installation and sheet metal takeoff.',
  });

  const disabledResult = await analyzeLeadWithLocalAi(lead, {
    enabled: false,
    baseUrl: 'http://localhost:11434',
    model: 'qwen2.5:3b',
    timeoutMs: 2000,
  });

  assert.equal(disabledResult.usedOllama, false);
  assert.equal(disabledResult.model, 'deterministic-rules');
  assert.equal(disabledResult.construction_trade, 'HVAC Contractors');
  assert.equal(disabledResult.project_type, 'Industrial');
  assert.ok(disabledResult.ai_summary.includes('Precision HVAC & Mechanical Corp'));
});

test('CSV and Excel (.xlsx) Export/Import Roundtrip preserves lead fields', async () => {
  const sample = buildNormalizedLead({
    company_name: 'Sierra Concrete & Framing LLC',
    construction_trade: 'Concrete Contractors',
    city: 'Denver',
    state: 'CO',
    zip_code: '80202',
    business_phone: '(303) 555-0188',
    business_email: 'estimates@sierraconcrete.example',
    website: 'https://sierraconcrete.example',
    project_name: 'Civic Center Foundation Package',
    project_value: '$600K',
    source_name: 'USASpending.gov',
  });

  const csvText = leadsToCsv([sample]);
  const parsedCsv = parseCsvToLeads(csvText, 'roundtrip.csv');
  assert.equal(parsedCsv.length, 1);
  assert.equal(parsedCsv[0].company_name, 'Sierra Concrete & Framing LLC');
  assert.equal(parsedCsv[0].phone_digits, '3035550188');

  const xlsxBuf = await leadsToExcelBuffer([sample]);
  const parsedXlsx = await parseExcelToLeads(xlsxBuf, 'roundtrip.xlsx');
  assert.equal(parsedXlsx.length, 1);
  assert.equal(parsedXlsx[0].company_name, 'Sierra Concrete & Framing LLC');
  assert.equal(parsedXlsx[0].state, 'CO');
});

test('Ollama Local Integration: status, llama3.2:1b prompt, structured JSON, invalid model, anti-hallucination, and offline fallback', async () => {
  // 1. Offline / unreachable check never falsely reports success
  const offlineStatus = await getOllamaStatus({
    enabled: true,
    baseUrl: 'http://127.0.0.1:59998',
    model: 'llama3.2:1b',
    timeoutMs: 3000,
  });
  assert.equal(offlineStatus.reachable, false);
  assert.equal(offlineStatus.configuredModelInstalled, false);
  assert.equal(offlineStatus.apiStatus, 'unreachable');

  // 2. Local test server simulating Ollama /api/tags and /api/chat
  let returnInvalidJson = false;
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'llama3.2:1b' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (returnInvalidJson) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: { role: 'assistant', content: 'NOT_VALID_JSON' } }));
          return;
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          model?: string;
          format?: string;
          messages?: Array<{ content: string }>;
        };
        if (body.model !== 'llama3.2:1b') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `model '${body.model}' not found` }));
          return;
        }
        const promptText = body.messages?.map((m) => m.content).join('\n') || '';
        if (promptText.includes('likelyDuplicate')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  likelyDuplicate: true,
                  confidence: 'High',
                  reason: 'Same Austin builder name variation.',
                }),
              },
            }),
          );
          return;
        }
        if (body.format === 'json') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  construction_trade: 'Roofing Contractors',
                  company_category: 'Specialty Subcontractor',
                  project_type: 'Commercial',
                  service_opportunity: 'Construction Estimation',
                  qualification_assessment: 'Strong commercial reroof bid target',
                  estimating_opportunities: ['Commercial roof takeoff'],
                  ai_score_notes: 'Active commercial roof scope',
                  extracted_contacts: {
                    emails: ['bids@verifiedroof.example', 'hallucinated@fake.example'],
                    phones: ['5125550190', '9998887777'],
                  },
                  ai_summary: 'Verified Austin commercial roofing contractor suitable for takeoff support.',
                }),
              },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            message: { role: 'assistant', content: 'Ready to classify US construction leads.' },
          }),
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Verify /api/tags + llama3.2:1b detection + live chat test prompt
    const testOk = await testOllamaConnection({
      enabled: true,
      baseUrl,
      model: 'llama3.2:1b',
      timeoutMs: 5000,
    });
    assert.equal(testOk.ok, true);
    assert.equal(testOk.reachable, true);
    assert.equal(testOk.configuredModelInstalled, true);
    assert.deepEqual(testOk.models, ['llama3.2:1b']);
    assert.equal(testOk.reply, 'Ready to classify US construction leads.');

    // Verify invalid / missing model handling
    const missingModelTest = await testOllamaConnection({
      enabled: true,
      baseUrl,
      model: 'nonexistent-model:99b',
      timeoutMs: 5000,
    });
    assert.equal(missingModelTest.ok, false);
    assert.equal(missingModelTest.reachable, true);
    assert.equal(missingModelTest.configuredModelInstalled, false);
    assert.ok((missingModelTest.error || '').includes('not installed'));

    // Verify structured JSON lead analysis + anti-hallucination filter on extracted_contacts
    const leadAnalysis = await analyzeLeadWithLocalAi(
      buildNormalizedLead({
        company_name: 'Hill Country Roofing LLC',
        city: 'Austin',
        state: 'TX',
        project_name: 'School Roof Replacement',
      }),
      { enabled: true, baseUrl, model: 'llama3.2:1b', timeoutMs: 5000 },
      'Contact us at bids@verifiedroof.example or call (512) 555-0190 for bid invites.',
    );
    assert.equal(leadAnalysis.usedOllama, true);
    assert.equal(leadAnalysis.model, 'llama3.2:1b');
    assert.equal(leadAnalysis.construction_trade, 'Roofing Contractors');
    assert.deepEqual(leadAnalysis.extracted_contacts.emails, ['bids@verifiedroof.example']);
    assert.deepEqual(leadAnalysis.extracted_contacts.phones, ['5125550190']);

    // Verify duplicate assistance
    const dupCheck = await assistDuplicateCheckWithLocalAi(
      buildNormalizedLead({ company_name: 'Hill Country Roofing LLC', state: 'TX' }),
      buildNormalizedLead({ company_name: 'Hill Country Roofers Inc', state: 'TX' }),
      { enabled: true, baseUrl, model: 'llama3.2:1b', timeoutMs: 5000 },
    );
    assert.equal(dupCheck.usedOllama, true);
    assert.equal(dupCheck.likelyDuplicate, true);

    // Verify invalid JSON from Ollama falls back gracefully without crashing
    returnInvalidJson = true;
    const malformedFallback = await analyzeLeadWithLocalAi(
      buildNormalizedLead({ company_name: 'Hill Country Roofing LLC', state: 'TX' }),
      { enabled: true, baseUrl, model: 'llama3.2:1b', timeoutMs: 5000 },
    );
    assert.equal(malformedFallback.usedOllama, false);
    assert.equal(malformedFallback.model, 'deterministic-rules');
    assert.equal(malformedFallback.construction_trade, 'Roofing Contractors');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
