#!/usr/bin/env node
'use strict';
// Turns that carry other players' chat run with no tools and in a session of their
// own (bridge.js runJob, protocol.js sessKey). Runs the real bridge with a fake
// Claude CLI, no Lua VM: works without `npm ci`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('../bridge/protocol');

// One chat, turn by turn: each run's session id says whether the turn had tools.
const LANES_FAKE = `
const argv = process.argv.slice(2);
require('fs').writeFileSync(process.env.FAKE_ARGV, JSON.stringify(argv));
process.stdin.resume(); process.stdin.on('data', () => {});
const toolsOff = argv.includes('--tools') && argv[argv.indexOf('--tools') + 1] === '';
console.log(JSON.stringify({ type: 'result', session_id: toolsOff ? 'tool-free' : 'with-tools', is_error: false, result: 'ok' }));
`;

function sandbox() {
  const S = fs.mkdtempSync(path.join(os.tmpdir(), 'runback-sessions-'));
  const repo = path.join(S, 'repo');
  for (const d of ['bridge', 'mentor', 'tools']) fs.cpSync(path.join(__dirname, '..', d), path.join(repo, d), { recursive: true, filter: f => !/[\\/]bridge[\\/](tmp|config\.json|state\.json|transcripts\.json)/.test(f) });
  for (const d of [path.join('addons', 'Runback'), 'mentor-workspace']) fs.mkdirSync(path.join(S, d), { recursive: true });
  fs.writeFileSync(path.join(S, 'addons', 'Runback', 'Runback.toc'), '## Interface: 16001\n');
  fs.writeFileSync(path.join(S, 'fake-claude.js'), LANES_FAKE);
  const cfg = JSON.parse(fs.readFileSync(path.join(repo, 'bridge', 'config.example.json'), 'utf8'));
  Object.assign(cfg, { addonDir: path.join(S, 'addons'), inboxFile: path.join(S, 'addons', 'Runback', 'Inbox.lua'), savedVariablesFile: path.join(S, 'nope.lua'), defaultCwd: '', slots: 5, progressWriteMs: 1 });
  cfg.agents.claude.path = path.join(S, 'fake-claude.js');
  cfg.forever.mentorDir = path.join(S, 'mentor-workspace');
  fs.writeFileSync(path.join(repo, 'bridge', 'config.json'), JSON.stringify(cfg, null, 2));
  const inst = spawnSync(process.execPath, ['install-slots.js'], { cwd: path.join(repo, 'bridge'), encoding: 'utf8', timeout: 60000 });
  assert.equal(inst.status, 0, inst.stderr);
  const run = (args, argvFile) => spawnSync(process.execPath, args, {
    cwd: path.join(repo, 'bridge'), encoding: 'utf8', timeout: 60000, env: { ...process.env, CLAUDECODE: '', FAKE_ARGV: argvFile },
  });
  return { S, run, state: path.join(repo, 'bridge', 'state.json') };
}

test('turns with other players\' chat and turns with tools never share a session', () => {
  const { S, run, state } = sandbox();
  try {
    const turn = (text, more = []) => {
      const file = path.join(S, 'argv.json');
      const r = run(['bridge.js', '--project', path.join(S, 'mentor-workspace'), '--inject', text, '--agent', 'claude', ...more], file);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const argv = JSON.parse(fs.readFileSync(file, 'utf8'));
      const value = flag => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;
      return { resume: value('--resume'), toolFree: value('--tools') === '' && !argv.includes('--allowedTools') };
    };
    const translate = ['--cmd', 'translate'];
    assert.deepEqual(turn('hello'), { resume: undefined, toolFree: false });
    assert.deepEqual(turn('[translate] to pt:\nAlice: hi', translate), { resume: undefined, toolFree: true }, 'a new session, not the coach\'s');
    assert.deepEqual(turn('and now?'), { resume: 'with-tools', toolFree: false }, 'the coach goes on where it was');
    assert.deepEqual(turn('[translate] to pt:\nBob: hey', translate), { resume: 'tool-free', toolFree: true }, 'translations keep their own thread');
    assert.deepEqual(turn('[translate] to pt:\nBob: hey'), { resume: 'tool-free', toolFree: true }, 'the marker alone is enough');
    // The other order: a chat whose first turn is a translation.
    fs.rmSync(state);
    assert.deepEqual(turn('[translate] to pt:\nAlice: hi', translate), { resume: undefined, toolFree: true });
    assert.deepEqual(turn('hello'), { resume: undefined, toolFree: false }, 'the coach starts its own session');
  } finally { fs.rmSync(S, { recursive: true, force: true }); }
});

test('tool-free turns: which jobs carry other players\' chat, and their session key', () => {
  const job = { session: 's', chat: 'c' };
  assert.equal(P.sessKey(job, true), 'toolfree:chat:c');
  assert.notEqual(P.sessKey({ session: 's', chat: '' }, true), P.sessKey({ session: 's', chat: '' }));
  assert.ok(P.carriesPlayerChat({ cmd: 'translate', text: 'x' }));
  assert.ok(P.carriesPlayerChat({ text: '[translate] to pt:\nAlice: hi' }));
  assert.ok(P.carriesPlayerChat({ text: '[runback cmd=translate]\n[translate] to pt:\nAlice: hi' }));
  assert.ok(!P.carriesPlayerChat({ cmd: 'review', text: 'what does [translate] do?' }));
  // A plain message in the chat named "translate" follows up on a translation; a command there does not.
  assert.ok(P.followsPlayerChat({ name: 'Translate', text: 'answer Hansi: yes' }));
  assert.ok(!P.followsPlayerChat({ name: 'Translate', cmd: 'review', text: '' }));
  assert.ok(!P.followsPlayerChat({ name: 'mentor', text: 'hi' }));
});

test('saved sessions from before the split are kept only when their whole transcript holds no translation', () => {
  const user = text => ({ role: 'user', text });
  const transcripts = { chats: {
    plain: { messages: [user('hi'), { role: 'assistant', text: '[translate] is a command' }] },
    mixed: { messages: [user('hi'), user('[runback cmd=translate]\n[translate] to pt:\nAlice: hi')] },
    long: { messages: Array.from({ length: P.TRANSCRIPT_MAX }, () => user('hi')) },
  } };
  const state = { sessions: { 'chat:plain': 'a', 'chat:mixed': 'b', 's:mixed': 'c', 'chat:long': 'd', ':default': 'e' } };
  assert.equal(P.splitOldSessions(state, transcripts), true);
  assert.deepEqual(state.sessions, { 'chat:plain': 'a' });
  state.sessions['chat:mixed'] = 'new';
  assert.equal(P.splitOldSessions(state, transcripts), false, 'once per state file');
  assert.equal(state.sessions['chat:mixed'], 'new');
});
