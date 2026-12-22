#!/usr/bin/env node
'use strict';
// What the coach may do in its workspace, decided per tool call. The mentor
// guard (modules/05-mentor-guard.js) registers this file as Claude's PreToolUse
// hook: Claude asks it before every tool call and a "deny" here wins over any
// allow rule, whoever wrote that rule. A call it does not deny still goes
// through Claude's own rules, so this file never widens anything.
//
//   Read, Grep, Glob, WebSearch, WebFetch   pass
//   Edit, Write   only data files inside the coach's folder, after links, "..",
//                 "~", relative and absolute forms are resolved to the real
//                 place; never the instruction files or a dot folder
//   Bash          only one plain `node <repo>/tools/<coach tool>.js ...` line,
//                 with the tool outside the coach's folder and its output inside
//   anything else refused
//
// Zero dependencies. Tests: tests/forever/mentor_prompt_file_tools.test.js.

const fs = require('fs');
const os = require('os');
const path = require('path');

const READ_TOOLS = ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'];
const WRITE_TOOLS = ['Edit', 'Write'];
const TOOLS = [...READ_TOOLS, ...WRITE_TOOLS, 'Bash'];
const COACH_SCRIPTS = ['slice-fight.js', 'check-citations.js', 'theorycraft.js', 'practice-compare.js', 'session-recap.js'];
// What the coach writes: notebooks, facts, reviews, reports, bulk and scenario
// data, addon staging. Everything else (scripts, programs) is refused.
const DATA_EXT = new Set(['.md', '.txt', '.log', '.json', '.jsonl', '.csv', '.html', '.svg', '.lua', '.toc']);
// Files an agent reads as its instructions; syncPrompt keeps AGENTS.md current.
const INSTRUCTIONS = /^(agents|claude|gemini)(\..*)?\.md$/i;
const WIN = process.platform === 'win32';

const fold = p => WIN ? p.toLowerCase() : p;
function within(file, root) {
  const rel = path.relative(fold(root), fold(file));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// The real place of an absolute path, walked one part at a time so a link is
// followed before a ".." after it. The part that does not exist yet is kept as
// written. Null when a link leads nowhere: a write there would create its target.
function walk(file) {
  const { root } = path.parse(file);
  let cur = root;
  for (const part of file.slice(root.length).split(WIN ? /[\\/]+/ : /\/+/)) {
    if (!part || part === '.') continue;
    if (part === '..') { cur = path.dirname(cur); continue; }
    const next = path.join(cur, part);
    let there = true;
    try { fs.lstatSync(next); } catch (e) { if (e.code !== 'ENOENT') return null; there = false; }
    if (!there) { cur = next; continue; }
    try { cur = fs.realpathSync.native(next); } catch { return null; }
  }
  return cur;
}

// The one real path a tool's path argument means, or null when it is unclear:
// the text form and the on-disk form must agree.
function realPath(raw, cwd) {
  let p = String(raw ?? '');
  if (!p || /[\0\r\n]/.test(p)) return null;
  if (/^~(?=$|[\\/])/.test(p)) p = os.homedir() + p.slice(1);
  else if (p[0] === '~') return null; // another user's home
  if (WIN) {
    p = p.replace(/^\/([a-z])(?=\/|$)/i, '$1:/'); // Git Bash form: /c/Users
    if (/^[\\/]{2}/.test(p)) return null; // network and device paths
    if (/^[a-z]:(?![\\/])/i.test(p) || p.replace(/^[a-z]:/i, '').includes(':')) return null; // drive-relative, streams
    if (p.split(/[\\/]+/).some(s => s !== '.' && s !== '..' && /[. ]$/.test(s))) return null; // Windows drops these
  }
  const full = path.isAbsolute(p) ? p : cwd + path.sep + p;
  const onDisk = walk(full);
  const asText = walk(path.normalize(full));
  return onDisk && asText && fold(onDisk) === fold(asText) ? onDisk : null;
}

// Why the coach may not write this file, or ''. `extra` are the run's own map and
// guide files (docs/MAP.md, docs/GUIDE.md): exact paths the bridge chose. A
// `journalDir` set in config.json may lie elsewhere; only its dated stories count.
function writeProblem(raw, { root, cwd = root, extra = [], journalDir = '' }) {
  const file = realPath(raw, cwd);
  if (!file) return 'That path does not lead to one clear place. Use a plain path inside your workspace.';
  if (extra.some(e => e && fold(walk(path.resolve(e)) || '') === fold(file))) return '';
  if (journalDir && /^\d{4}-\d\d-\d\d\.md$/.test(path.basename(file)) && fold(walk(path.resolve(journalDir)) || '') === fold(path.dirname(file))) return '';
  const home = walk(path.resolve(root));
  if (!home || !within(file, home) || fold(file) === fold(home)) return 'You can only write inside your workspace.';
  const parts = path.relative(home, file).split(path.sep);
  if (parts.some(p => p.startsWith('.'))) return 'Settings folders and hidden files are not yours to write.';
  if (INSTRUCTIONS.test(parts[parts.length - 1])) return 'The instruction files are not yours to write.';
  if (!DATA_EXT.has(path.extname(file).toLowerCase())) return `Write notes and data only (${[...DATA_EXT].join(', ')}).`;
  return '';
}

// One plain command as its words, or null when the shell would do more than run
// it: another command, a variable, a pattern, a redirection, an unclosed quote.
function words(command) {
  const s = String(command ?? '').trim();
  const out = [];
  let cur = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/[\0\r\n]/.test(c)) return null;
    if (c === "'" || c === '"') {
      const end = s.indexOf(c, i + 1);
      if (end < 0) return null;
      const text = s.slice(i + 1, end);
      if (/[\0\r\n]/.test(text)) return null;
      // "\" before the closing quote, "$" and "`" change what the shell reads.
      if (c === '"' && (/[$`]/.test(text) || /\\$/.test(text))) return null;
      cur = (cur || '') + text;
      i = end;
    } else if (c === ' ' || c === '\t') {
      if (cur !== null) { out.push(cur); cur = null; }
    } else if (/[\p{L}\p{M}\p{N}_.,:/@%+=-]/u.test(c) || (WIN && c === '\\')) {
      cur = (cur || '') + c;
    } else return null;
  }
  if (cur !== null) out.push(cur);
  return out;
}

// Why the coach may not run this command, or ''.
function commandProblem(command, opts) {
  const only = 'You can only run the node <repo>/tools/... lines your instructions name, one plain command at a time.';
  const w = words(command);
  if (!w || w[0] !== 'node' || !w[1] || !path.isAbsolute(w[1])) return only;
  const script = realPath(w[1], opts.root);
  const known = COACH_SCRIPTS.map(name => walk(path.join(path.resolve(opts.repo), 'tools', name)));
  if (!script || !known.some(k => k && fold(k) === fold(script))) return only;
  // Nothing the coach can write is ever run, even if the folders overlap.
  const home = walk(path.resolve(opts.root));
  if (!home || within(script, home)) return only;
  // The slicer is the one tool that writes: <out> and <out>.death.txt.
  for (let i = 2; i < w.length; i++) {
    if (!w[i].startsWith('--out')) continue;
    const out = w[i] === '--out' ? w[i + 1] : '';
    const why = out ? writeProblem(out, opts) || writeProblem(out + '.death.txt', opts) : only;
    if (why) return why;
  }
  return '';
}

// Why the coach may not make this tool call, or ''. Anything not named is refused.
function problem(tool, input, opts) {
  const o = { ...opts, cwd: opts.cwd || opts.root };
  if (READ_TOOLS.includes(tool)) return '';
  if (WRITE_TOOLS.includes(tool)) return writeProblem(input && input.file_path, o);
  if (tool === 'Bash') return commandProblem(input && input.command, o);
  return `${String(tool || 'That tool').slice(0, 60)} is not one of your tools.`;
}

// The hook's answer to one PreToolUse event: '' (no objection) or a refusal.
function answer(text, opts) {
  let why;
  try {
    const ev = JSON.parse(text);
    why = problem(ev.tool_name, ev.tool_input, { ...opts, cwd: ev.cwd });
  } catch { why = 'This call could not be checked, so it was not made.'; }
  return why ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }) : '';
}

// Quoted for the shell Claude runs hooks in: sh, or on Windows Git Bash or
// PowerShell, where a leading quoted program would not run, hence plain `node`.
function hookCommand(root, journalDir) {
  const q = p => WIN ? `"${p.split('\\').join('/')}"` : `'${p.split("'").join("'\\''")}'`;
  return `${WIN ? 'node' : q(process.execPath)} ${q(__filename)} ${[root, journalDir].filter(Boolean).map(q).join(' ')}`;
}

// The --settings value that puts this file in front of every tool call.
function hookSettings(root, journalDir = '') {
  return JSON.stringify({
    disableAllHooks: false,
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCommand(root, journalDir), timeout: 30 }] }] },
  });
}

if (require.main === module) {
  const [root = '', journalDir = ''] = process.argv.slice(2);
  const extra = [process.env.WOW_AI_MAP_FILE, process.env.WOW_AI_GUIDE_FILE];
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', c => { text += c; });
  process.stdin.on('end', () => {
    // No folder given: `root` stays unusable and every write or command is refused.
    process.stdout.write(answer(root ? text : '', { root, repo: path.join(__dirname, '..', '..'), extra, journalDir }));
  });
}

module.exports = { TOOLS, READ_TOOLS, WRITE_TOOLS, COACH_SCRIPTS, realPath, writeProblem, commandProblem, problem, answer, words, hookSettings };
