'use strict';
const fs = require('fs');
const path = require('path');
const CoachFiles = require('../coach-files');
function inside(cwd, root) {
  // Resolve junctions and symlinks (the agent runs in the real folder); Windows paths are case-insensitive.
  const real = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const norm = p => process.platform === 'win32' ? real(p).toLowerCase() : real(p);
  const rel = path.relative(norm(root), norm(cwd));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function setOption(args, names, values) {
  for (let i = args.length - 1; i >= 0; i--) {
    if (names.includes(args[i])) args.splice(i, 2);
  }
  args.push(...values);
}
// A Claude Edit rule for one absolute path or pattern (it covers every edit tool):
// `//` starts at the drive or file system root, and drive C is written `/c/`.
function editRule(file) {
  const posix = file.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/${d.toLowerCase()}/`).split(path.sep).join('/');
  return `Edit(/${posix})`;
}
// Flags that lift the sandbox or approvals; a mentor chat never keeps them.
const BYPASS = /^(--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|--always-approve|--full-auto|--auto|-y|--yolo)(=.*)?$/;
// noTools: a translate job already runs with --tools "", so the mentor allowlist
// must not add rules back (other players' text must never reach a tool).
// root is the coach's whole folder (a chat may sit in a subfolder of it); files are
// the run's own map and guide files, which live outside it; so may journalDir.
function rewrite(agent, args, cwd, repo, noTools, { root = cwd, files = [], journalDir = '' } = {}) {
  args = args.filter(arg => !BYPASS.test(String(arg)));
  if (agent === 'claude') {
    setOption(args, ['--permission-mode'], ['--permission-mode', 'acceptEdits']);
    for (let i = 0; i < args.length;) {
      if (args[i] === '--allowedTools') {
        args.splice(i, 1);
        while (i < args.length && !args[i].startsWith('-')) args.splice(i, 1);
      } else i++;
    }
    if (!noTools) {
      // Two layers. Claude's own rules: no other built-in tool or MCP server is
      // loaded, edits are allowed in the coach's folder, commands are the coach's
      // tools. Then coach-files.js checks each call's real path and command, and
      // refuses what it does not know, whatever a settings file allows.
      setOption(args, ['--tools'], ['--tools', CoachFiles.TOOLS.join(',')]);
      setOption(args, ['--settings'], ['--settings', CoachFiles.hookSettings(root, journalDir)]);
      if (!args.includes('--strict-mcp-config')) args.push('--strict-mcp-config');
      args.push('--allowedTools', ...CoachFiles.READ_TOOLS, editRule(path.join(root, '**')), ...[...files, journalDir && path.join(journalDir, '*.md')].filter(Boolean).map(editRule),
        ...CoachFiles.COACH_SCRIPTS.map(name => `Bash(node ${path.join(repo, 'tools', name)}:*)`));
    }
  } else if (agent === 'codex') {
    // codex exec ends with its prompt positional `[resume <id>] -`; options go before it.
    const dash = args.lastIndexOf('-');
    const tail = dash < 0 ? [] : args.splice(args[dash - 2] === 'resume' ? dash - 2 : dash);
    setOption(args, ['-s', '--sandbox'], ['-s', 'workspace-write']);
    setOption(args, ['-C'], ['-C', cwd]);
    args.push(...tail);
  } else if (agent === 'agy') {
    setOption(args, ['--mode'], ['--mode', 'accept-edits']);
    setOption(args, ['--add-dir'], ['--add-dir', cwd]);
  } else if (agent === 'grok') {
    setOption(args, ['--permission-mode'], ['--permission-mode', 'dontAsk']);
    for (let i = args.length - 2; i >= 0; i--) if (args[i] === '--allow') args.splice(i, 2);
    // Grok runs ordinary edits and commands with no rule at all and cannot be held to
    // one folder; only a deny rule stops it (docs/AGENTS.md). So a grok mentor chat
    // reads and answers. ponytail: it writes no notebook until Grok has a folder limit.
    if (!noTools) {
      for (const rule of ['Read', 'Grep']) args.push('--allow', rule);
      for (const rule of ['Edit', 'Write', 'Bash']) args.push('--deny', rule);
    }
  } else if (agent === 'hermes') {
    setOption(args, ['--in'], ['--in', cwd]);
  }
  return args;
}
// The workspace is a one-time copy of mentor/, so a later fix to the coach's
// instructions would never reach it. Each bridge start brings AGENTS.md up to
// date; the player's own files (LOCAL.md, notebooks, reviews) are not touched,
// and the replaced copy is kept as AGENTS.md.bak.
function syncPrompt(templateDir, workspace) {
  const src = path.join(templateDir, 'AGENTS.md');
  const dst = path.join(workspace, 'AGENTS.md');
  try {
    const next = fs.readFileSync(src);
    if (!fs.existsSync(workspace)) return false;
    if (fs.existsSync(dst)) {
      if (fs.readFileSync(dst).equals(next)) return false;
      fs.copyFileSync(dst, dst + '.bak');
    }
    fs.writeFileSync(dst, next);
    return true;
  } catch { return false; }
}
// Hermes and OpenCode have no tool limit the bridge can set in the mentor
// folder, so a mentor job on them is refused until they have one: other
// players' chat and game text would reach their tools. Returns the line to
// show the player, or ''.
const NO_MENTOR_TOOL_LIMIT = { hermes: 'Hermes', opencode: 'OpenCode' };
function refusal(agentId, cwd, mentorDir) {
  const name = NO_MENTOR_TOOL_LIMIT[agentId];
  if (!name || !mentorDir) return '';
  if (!inside(String(cwd || ''), mentorDir)) return '';
  return `${name} has no tool limit in the mentor folder, so Runback will not run a mentor job on it: other players' chat and game text could reach its tools. Pick Claude, Codex, Grok or Antigravity with /runback agent, or move this chat to another folder.`;
}
module.exports = {
  inside,
  rewrite,
  refusal,
  syncPrompt,
  augment(job, info, ctx) {
    const root = ctx.cfg.forever && ctx.cfg.forever.mentorDir || path.join(ctx.REPO, '..', 'wow-mentor');
    const cwd = job.cwd || '';
    if (!inside(cwd, root)) return;
    const journal = ctx.cfg.forever && ctx.cfg.forever.journal || {};
    const journalDir = journal.dir && !inside(journal.dir, root) ? path.resolve(journal.dir) : '';
    info.args = rewrite(info.agentId || job.agent, info.args || [], cwd, ctx.REPO, !!job.noTools || job.cmd === 'translate',
      { root, files: [info.env && info.env.WOW_AI_MAP_FILE, info.env && info.env.WOW_AI_GUIDE_FILE], journalDir });
  },
};
