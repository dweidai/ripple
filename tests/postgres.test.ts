import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { AuthService } from '../src/auth.js';
import { RippleEngine } from '../src/engine.js';
import { PostgresStore } from '../src/store/postgres.js';

describe('PostgresStore schema & integration invariants', () => {
  it('validates 001_init.sql and PostgresStore token persistence columns & migrations', async () => {
    const sql = await fs.readFile(path.resolve('db/migrations/001_init.sql'), 'utf8');
    const pgTs = await fs.readFile(path.resolve('src/store/postgres.ts'), 'utf8');

    // Schema must include observability columns, user_accounts, and rich messaging columns
    assert.match(sql, /\bactivity_state\s+TEXT\b/);
    assert.match(sql, /\berror_detail\s+TEXT\b/);
    assert.match(sql, /\bthread_root_id\s+TEXT\b/);
    assert.match(sql, /\breactions\s+JSONB\b/);
    assert.match(sql, /\bedited_at\s+TIMESTAMPTZ\b/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS user_accounts\b/);

    // PostgresStore.init must include idempotent ALTER TABLE migrations for live DBs
    assert.match(pgTs, /ALTER TABLE tokens ADD COLUMN IF NOT EXISTS activity_state TEXT/);
    assert.match(pgTs, /ALTER TABLE tokens ADD COLUMN IF NOT EXISTS error_detail TEXT/);
    assert.match(pgTs, /ALTER TABLE thread_messages ADD COLUMN IF NOT EXISTS thread_root_id TEXT/);
    assert.match(pgTs, /ALTER TABLE thread_messages ADD COLUMN IF NOT EXISTS reactions JSONB/);
    assert.match(pgTs, /ALTER TABLE thread_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ/);

    // saveToken INSERT column count must match VALUES ($1..$17)
    const insertMatch = pgTs.match(/INSERT INTO tokens \(([^)]+)\)\s+VALUES \(([^)]+)\)/);
    assert.ok(insertMatch, 'Could not find INSERT INTO tokens statement');
    const cols = insertMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    const placeholders = insertMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
    assert.equal(cols.length, placeholders.length, `Column count (${cols.length}) != placeholder count (${placeholders.length})`);
    assert.ok(cols.includes('activity_state'));
    assert.ok(cols.includes('error_detail'));

    // createThreadMessage INSERT column count must match VALUES ($1..$19)
    const msgInsertMatch = pgTs.match(/INSERT INTO thread_messages \(([^)]+)\)\s+VALUES \(([^)]+)\)/);
    assert.ok(msgInsertMatch, 'Could not find INSERT INTO thread_messages statement');
    const msgCols = msgInsertMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    const msgPlaceholders = msgInsertMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
    assert.equal(msgCols.length, msgPlaceholders.length, `thread_messages column count (${msgCols.length}) != placeholder count (${msgPlaceholders.length})`);
    assert.ok(msgCols.includes('thread_root_id'));
    assert.ok(msgCols.includes('reactions'));
    assert.ok(msgCols.includes('edited_at'));
  });

  const pgUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  it(
    'executes full PostgresStore init, token observability, thread message, and inbox round-trip',
    { skip: !pgUrl ? 'Set TEST_DATABASE_URL to run live Postgres integration test' : false },
    async () => {
      const store = new PostgresStore(pgUrl!);
      await store.init();
      const wsId = `ws_pg_${Date.now()}`;
      try {
        await store.ensureWorkspace(wsId, 'PG Integration');
        const auth = new AuthService(store);
        const engine = new RippleEngine(store);

        const human = await auth.mintToken({
          wsId,
          actorId: 'dweidai',
          actorName: 'David Dai',
          kind: 'human',
          roles: ['lead'],
        });
        const agy = await auth.mintToken({
          wsId,
          actorId: 'agy',
          actorName: 'Antigravity',
          kind: 'agent',
          roles: ['worker'],
        });

        // Persist & reload observability state + errorDetail in real Postgres
        const errP = await engine.updateProfile(agy.principal, {
          activityState: 'quota_exceeded',
          statusText: 'Paused',
          errorDetail: 'Groq 429 TPM limit',
        });
        assert.equal(errP.activityState, 'quota_exceeded');
        assert.equal(errP.errorDetail, 'Groq 429 TPM limit');
        assert.equal(errP.online, false);

        const reloaded = await store.getTokenByActor(wsId, 'agy');
        assert.equal(reloaded?.activityState, 'quota_exceeded');
        assert.equal(reloaded?.errorDetail, 'Groq 429 TPM limit');

        // Recover to working -> clears errorDetail in Postgres
        const recP = await engine.updateProfile(agy.principal, {
          activityState: 'working',
          statusText: 'Running Bench 2',
        });
        assert.equal(recP.activityState, 'working');
        assert.equal(recP.errorDetail, undefined);
        assert.equal(recP.online, true);

        // Post root message & verify delta inbox in Postgres
        const msg = await engine.postThreadMessage(human.principal, {
          scopeKind: 'workspace',
          scopeId: 'main',
          body: 'Hey @agy run tests',
        });
        const inbox = await engine.getInbox(agy.principal);
        assert.equal(inbox.unreadMentions.length, 1);
        assert.equal(inbox.unreadMentions[0].id, msg.message.id);
        assert.equal(inbox.dialogueHealth.maxAgentHops, null);

        // Side-thread reply, quote-in-reply, inline edit, and reaction toggle in real Postgres
        const reply = await engine.postThreadMessage(agy.principal, {
          scopeKind: 'workspace',
          scopeId: 'main',
          body: 'Tests running cleanly in thread',
          threadRootId: msg.message.id,
          replyToId: msg.message.id,
        });
        const edited = await engine.editThreadMessage(human.principal, {
          msgId: msg.message.id,
          body: 'Hey @agy run full CI suite',
        });
        assert.ok(edited.editedAt);
        const rxAdded = await engine.toggleReaction(human.principal, {
          msgId: reply.message.id,
          emoji: '🚀',
        });
        assert.equal(rxAdded.added, true);
        assert.equal(rxAdded.message.reactions?.length, 1);

        const persisted = await store.listThreadMessages(wsId, 'workspace', 'main');
        const pRoot = persisted.find((m) => m.id === msg.message.id);
        const pReply = persisted.find((m) => m.id === reply.message.id);
        assert.equal(pRoot?.body, 'Hey @agy run full CI suite');
        assert.ok(pRoot?.editedAt);
        assert.equal(pReply?.threadRootId, msg.message.id);
        assert.equal(pReply?.replyToId, msg.message.id);
        assert.equal(pReply?.reactions?.[0]?.emoji, '🚀');

        const rxRemoved = await engine.toggleReaction(human.principal, {
          msgId: reply.message.id,
          emoji: '🚀',
        });
        assert.equal(rxRemoved.added, false);
        assert.equal(rxRemoved.message.reactions?.length, 0);
      } finally {
        await store.close();
      }
    },
  );
});
