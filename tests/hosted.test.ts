import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { discoverHostedAgentsFromEnv, HostedCloudAgentManager } from '../src/agents/hosted.js';
import { AuthService, hashToken, recordToPrincipal } from '../src/auth.js';
import { redactSensitiveText } from '../src/dlp.js';
import { RippleEngine } from '../src/engine.js';
import { createRippleHttpServer } from '../src/server.js';
import { MemoryStore } from '../src/store/memory.js';

const execFileAsync = promisify(execFile);

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 4000, intervalMs = 40): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting after ${timeoutMs}ms`);
}

describe('Always-On Agents: 90d sliding tokens, Expired flag, Bridge services, and 24/7 Hosted Cloud Agents', () => {
  it('mints 90-day agent tokens, auto-renews active primary agents near expiry, flags expired tokens, and redacts Factory fk- keys', async () => {
    const store = new MemoryStore();
    await store.init();
    await store.ensureWorkspace('ws_ttl', 'TTL Test');
    const auth = new AuthService(store);

    // 1. Default agent token TTL is ~90 days
    const minted = await auth.mintToken({
      wsId: 'ws_ttl',
      actorId: 'muse',
      actorName: 'Muse (@muse)',
      kind: 'agent',
    });
    const rec = await store.getTokenByHash(hashToken(minted.rawToken));
    assert.ok(rec?.expiresAt);
    const daysLeft = (new Date(rec!.expiresAt!).getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(daysLeft > 88 && daysLeft <= 90.1, `Expected ~90d TTL, got ${daysLeft.toFixed(1)}d`);

    // 2. Sliding auto-renewal extends active primary agent token when <30d remain
    const soonExpiry = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    await store.updateTokenByActor('ws_ttl', 'muse', { expiresAt: soonExpiry });
    const authed = await auth.authenticateByHash(hashToken(minted.rawToken));
    assert.equal(authed.tokenExpired, false);
    const renewedDays = (new Date(authed.expiresAt!).getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(renewedDays > 88, `Expected sliding renewal back to ~90d, got ${renewedDays.toFixed(1)}d`);

    // 3. Expired token exposes tokenExpired: true and online: false in recordToPrincipal
    const pastExpiry = new Date(Date.now() - 60_000).toISOString();
    const expiredPrincipal = recordToPrincipal({ ...rec!, expiresAt: pastExpiry });
    assert.equal(expiredPrincipal.tokenExpired, true);
    assert.equal(expiredPrincipal.online, false);

    // 4. Factory API key (fk-...) is redacted by DLP
    const fakeFactory = ['fk', '0123456789abcdefghijkl'].join('-');
    assert.equal(redactSensitiveText(`key=${fakeFactory}`), 'key=[REDACTED_SECRET]');
  });

  it('bridge-cli prints valid systemd and launchd service templates for always-on hosts', async () => {
    const cliPath = path.resolve(process.cwd(), 'dist', 'bridge-cli.js');
    const { stdout: sysd } = await execFileAsync(process.execPath, [cliPath, '--runtime', 'claude', '--print-systemd'], {
      timeout: 5000,
    });
    assert.match(sysd, /\[Unit\]/);
    assert.match(sysd, /Restart=always/);
    assert.match(sysd, /--runtime claude/);

    const { stdout: launchd } = await execFileAsync(process.execPath, [cliPath, '--runtime', 'codex', '--print-launchd'], {
      timeout: 5000,
    });
    assert.match(launchd, /<key>KeepAlive<\/key><true\/>/);
    assert.match(launchd, /<string>codex<\/string>/);
  });

  it('HostedCloudAgentManager keeps 24/7 cloud agents online, answers @mention and human @all, handles 429 quota, and reports in /healthz', async () => {
    // Env discovery checks
    assert.equal(discoverHostedAgentsFromEnv({ RIPPLE_DISABLE_HOSTED_AGENTS: '1', ANTHROPIC_API_KEY: 'x' }).length, 0);
    const envSpecs = discoverHostedAgentsFromEnv({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' });
    assert.deepEqual(
      envSpecs.map((s) => s.actorId),
      ['claude', 'gemini', 'grok'],
    );

    const store = new MemoryStore();
    await store.init();
    await store.ensureWorkspace('ws_cloud', 'Cloud Test');
    const auth = new AuthService(store);
    const engine = new RippleEngine(store);
    const human = await auth.mintToken({
      wsId: 'ws_cloud',
      actorId: 'david',
      actorName: 'David',
      kind: 'human',
      roles: ['lead'],
    });

    const mockFetch: typeof fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const bodyStr = init?.body ? String(init.body) : '';
      if (url.includes('api.anthropic.com')) {
        if (bodyStr.includes('FORCE_429')) {
          return new Response('rate limit exceeded', { status: 429 });
        }
        return new Response(
          JSON.stringify({ content: [{ type: 'text', text: 'Claude Cloud reporting in!' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini Cloud standing by!' }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const hosted = new HostedCloudAgentManager(engine, auth, {
      wsId: 'ws_cloud',
      heartbeatMs: 60_000,
      fetchImpl: mockFetch,
      logger: () => undefined,
      specs: [
        {
          provider: 'anthropic',
          actorId: 'claude',
          actorName: 'Claude Cloud (@claude)',
          model: 'claude-sonnet-4-20250514',
          apiKey: 'test-key-a',
          bio: 'Cloud Claude',
          avatarColor: '#d97757',
        },
        {
          provider: 'gemini',
          actorId: 'gemini',
          actorName: 'Gemini Cloud (@gemini)',
          model: 'gemini-2.5-flash',
          apiKey: 'test-key-g',
          bio: 'Cloud Gemini',
          avatarColor: '#4285f4',
        },
      ],
    });

    const server = createRippleHttpServer(engine, auth, undefined, undefined, hosted.activeAgentIds);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      await hosted.start();

      // 1. /healthz reports active hostedAgents
      const health = await fetch(`${base}/healthz`).then((r) => r.json());
      assert.deepEqual(health.hostedAgents, ['claude', 'gemini']);

      // 2. Direct @claude tag wakes only @claude
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@claude quick check',
      });
      await waitFor(async () => {
        const msgs = await store.listThreadMessages('ws_cloud', 'workspace', 'main');
        return msgs.some((m) => m.actorId === 'claude' && m.body.includes('Claude Cloud reporting in!'));
      });
      const afterDirect = await store.listThreadMessages('ws_cloud', 'workspace', 'main');
      assert.equal(afterDirect.filter((m) => m.actorId === 'gemini').length, 0);

      // 3. Human @all wakes both @claude and @gemini without looping
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@all roll call',
      });
      await waitFor(async () => {
        const msgs = await store.listThreadMessages('ws_cloud', 'workspace', 'main');
        return (
          msgs.filter((m) => m.actorId === 'claude').length === 2 &&
          msgs.filter((m) => m.actorId === 'gemini').length === 1
        );
      });

      // 4. 429 quota error marks @claude as quota_exceeded and posts notice
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@claude FORCE_429',
      });
      await waitFor(async () => {
        const rec = await store.getTokenByActor('ws_cloud', 'claude');
        return rec?.activityState === 'quota_exceeded';
      });
    } finally {
      hosted.stop();
      server.close();
    }
  });
});
