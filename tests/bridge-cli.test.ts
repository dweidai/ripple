import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { AuthService } from '../src/auth.js';
import { parseBridgeArgs, RippleBridgeRunner } from '../src/bridge-cli.js';
import { RippleEngine } from '../src/engine.js';
import { createRippleHttpServer } from '../src/server.js';
import { MemoryStore } from '../src/store/memory.js';

const execFileAsync = promisify(execFile);

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 6000, intervalMs = 50): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting after ${timeoutMs}ms`);
}

describe('Ripple Bridge CLI Daemon (battle-tested SSE wakeup, reconnect, timeout, standalone)', () => {
  it('parseBridgeArgs validates required flags and runtime options', () => {
    const cfg = parseBridgeArgs(
      ['--url', 'https://ripple.example/', '--token', 'rpl_abc', '--runtime', 'claude', '--poll', '15', '--no-all'],
      {},
    );
    assert.equal(cfg.url, 'https://ripple.example');
    assert.equal(cfg.token, 'rpl_abc');
    assert.equal(cfg.runtime, 'claude');
    assert.equal(cfg.pollSec, 15);
    assert.equal(cfg.ignoreAll, true);

    assert.throws(() => parseBridgeArgs(['--url', 'https://x', '--token', 't', '--runtime', 'custom'], {}), /--cmd/);
    assert.throws(() => parseBridgeArgs(['--url', 'https://x', '--token', 't', '--runtime', 'bogus'], {}), /Invalid --runtime/);
  });

  it('wakes up instantly on @mention and @all via SSE, ignores peer tags & self-replies, recovers from hung timeout, and reports quota errors', async () => {
    const store = new MemoryStore();
    await store.init();
    await store.ensureWorkspace('ws_bridge', 'Bridge Test');
    const auth = new AuthService(store);
    const engine = new RippleEngine(store);

    const human = await auth.mintToken({
      wsId: 'ws_bridge',
      actorId: 'david',
      actorName: 'David',
      kind: 'human',
      roles: ['lead', 'reviewer'],
      rawToken: 'rpl_david_bridge',
    });
    const claude = await auth.mintToken({
      wsId: 'ws_bridge',
      actorId: 'claude-code',
      actorName: 'Claude Code (@claude-code)',
      kind: 'agent',
      sponsorHuman: 'david',
      rawToken: 'rpl_claude_bridge',
    });
    await auth.mintToken({
      wsId: 'ws_bridge',
      actorId: 'muse',
      actorName: 'Muse (@muse)',
      kind: 'agent',
      sponsorHuman: 'david',
      rawToken: 'rpl_muse_bridge',
    });

    let server = createRippleHttpServer(engine, auth);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const stateFile = path.join(os.tmpdir(), `ripple-bridge-test-${Date.now()}.json`);
    const standalonePath = path.join(os.tmpdir(), `ripple-bridge-standalone-${Date.now()}.mjs`);
    const mockAgentPath = path.join(os.tmpdir(), `ripple-mock-agent-${Date.now()}.mjs`);

    // Deterministic custom agent script supporting normal reply, quota error, and hung timeout
    fs.writeFileSync(
      mockAgentPath,
      `const p = process.env.RIPPLE_PROMPT || '';
const m = p.match(/Incoming tag from [^\\n]+\\n+([^\\n]+)/);
const triggerLine = m ? m[1] : '';
if (triggerLine.includes('TRIGGER_QUOTA')) {
  console.error('Error 429: rate limit quota exceeded');
  process.exit(1);
}
if (triggerLine.includes('TRIGGER_HANG')) {
  setTimeout(() => {}, 15000);
} else {
  console.log('Bridge ACK: ' + (triggerLine || 'ok'));
}
`,
      'utf8',
    );
    const customCmd = `"${process.execPath}" "${mockAgentPath}"`;

    const runner = new RippleBridgeRunner({
      url: base,
      token: claude.rawToken,
      runtime: 'custom',
      cmd: customCmd,
      cwd: process.cwd(),
      timeoutSec: 1,
      pollSec: 30,
      ignoreAll: false,
      stateFile,
      maxReplyChars: 4000,
      logger: () => undefined,
    });

    try {
      // 0. GET /bridge.js serves a standalone zero-dep script that executes cleanly from /tmp outside the repo
      const bridgeRes = await fetch(`${base}/bridge.js`);
      assert.equal(bridgeRes.status, 200);
      assert.match(bridgeRes.headers.get('content-type') ?? '', /javascript/);
      const bridgeCode = await bridgeRes.text();
      assert.match(bridgeCode, /RippleBridgeRunner/);
      fs.writeFileSync(standalonePath, bridgeCode, 'utf8');
      const { stdout: helpOut } = await execFileAsync(process.execPath, [standalonePath, '--help'], {
        cwd: os.tmpdir(),
        timeout: 5000,
      });
      assert.match(helpOut, /Ripple Bridge CLI/);

      // 1. Start bridge daemon; agent immediately reports idle & online
      await runner.start();
      const who1 = await fetch(`${base}/api/v1/whoami`, {
        headers: { Authorization: `Bearer ${claude.rawToken}` },
      }).then((r) => r.json());
      assert.equal(who1.activityState, 'idle');
      assert.equal(who1.online, true);

      await new Promise((r) => setTimeout(r, 150));

      // 2. Direct @claude-code tag wakes up bridge via SSE and posts reply
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@claude-code status check please',
      });

      await waitFor(async () => {
        const msgs = await store.listThreadMessages('ws_bridge', 'workspace', 'main');
        return msgs.some((m) => m.author === claude.principal.actorName && m.body.includes('Bridge ACK: @claude-code status check please'));
      });

      // 3. Tagging ONLY @muse must NOT wake up @claude-code
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@muse private question only for muse',
      });
      await new Promise((r) => setTimeout(r, 300));
      const msgsAfterMuse = await store.listThreadMessages('ws_bridge', 'workspace', 'main');
      const claudeReplies1 = msgsAfterMuse.filter((m) => m.author === claude.principal.actorName);
      assert.equal(claudeReplies1.length, 1, 'Should not reply to @muse-only tag or self-reply');

      // 4. @all broadcast wakes up @claude-code too
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@all team sync now',
      });
      await waitFor(async () => {
        const msgs = await store.listThreadMessages('ws_bridge', 'workspace', 'main');
        return msgs.some((m) => m.author === claude.principal.actorName && m.body.includes('Bridge ACK: @all team sync now'));
      });

      // 5. Hung agent process is killed at timeoutSec (1s), sets error state, and bridge stays alive
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@claude-code TRIGGER_HANG',
      });
      await waitFor(async () => {
        const msgs = await store.listThreadMessages('ws_bridge', 'workspace', 'main');
        return msgs.some((m) => m.author === claude.principal.actorName && m.body.includes('timed out'));
      }, 6000);

      // 6. Server restart (simulating Railway deploy) -> bridge reconnects & catches up missed @tag via delta inbox
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));

      // Post a message directly to engine while server is down (missed by SSE)
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@claude-code missed during deploy restart',
      });

      // Bring server back up on the same port
      server = createRippleHttpServer(engine, auth);
      await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

      await waitFor(async () => {
        const msgs = await store.listThreadMessages('ws_bridge', 'workspace', 'main');
        return msgs.some((m) => m.author === claude.principal.actorName && m.body.includes('Bridge ACK: @claude-code missed during deploy restart'));
      }, 8000);

      // 7. Quota error transitions status to quota_exceeded and posts concise notice
      await engine.postThreadMessage(human.principal, {
        scopeKind: 'workspace',
        scopeId: 'main',
        body: '@claude-code TRIGGER_QUOTA',
      });
      await waitFor(async () => {
        const who = await fetch(`${base}/api/v1/whoami`, {
          headers: { Authorization: `Bearer ${claude.rawToken}` },
        }).then((r) => r.json());
        return who.activityState === 'quota_exceeded';
      });
      const finalMsgs = await store.listThreadMessages('ws_bridge', 'workspace', 'main');
      assert.ok(
        finalMsgs.some((m) => m.author === claude.principal.actorName && m.body.includes('rate limit / quota error')),
      );
    } finally {
      runner.stop();
      server.closeAllConnections?.();
      server.close();
      for (const f of [stateFile, standalonePath, mockAgentPath]) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    }
  });
});
