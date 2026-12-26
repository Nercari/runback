'use strict';
const fs = require('fs');
const path = require('path');
const lua = require('../lua-table');
module.exports = {
  init(ctx) { this.ctx = ctx; this.tries = 0; this.pendingJournal = null; },
  onSavedVariables(src, ctx) {
    let root;
    try { root = lua.parseGlobal(src, 'Runback_Bulk'); this.tries = 0; }
    catch (err) {
      if (this.tries++ < 2) setTimeout(() => { try { this.onSavedVariables(fs.readFileSync(ctx.SAVED_VARS, 'utf8'), ctx); } catch {} }, 2000);
      return;
    }
    if (!root) return;
    const mentorDir = ctx.cfg.forever.mentorDir;
    for (const name of ['ah', 'quests', 'journal', 'gear']) {
      const table = root[name];
      if (!table || !Number.isFinite(Number(table.version)) || !Number.isFinite(Number(table.at))) continue;
      const prev = ctx.state.forever.bulk[name];
      if (prev && (Number(table.version) < prev.version || (Number(table.version) === prev.version && Number(table.at) <= prev.at))) continue;
      const dir = path.join(mentorDir, 'bulk');
      fs.mkdirSync(dir, { recursive: true });
      ctx.atomicWrite(path.join(dir, `${name}.json`), JSON.stringify(table, null, 2) + '\n');
      if (name === 'journal' && table.logout && ctx.cfg.forever.journal.enabled !== false) {
        // The newest logout waits here until the agent writes it and returns done.
        this.pendingJournal = table;
        this.startJournal(ctx, mentorDir);
        continue;
      }
      ctx.state.forever.bulk[name] = { version: Number(table.version), at: Number(table.at) };
      ctx.saveState();
    }
  },
  startJournal(ctx, mentorDir) {
    if (this.journalRun || !this.pendingJournal) return;
    const table = this.pendingJournal;
    this.pendingJournal = null;
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const outputFile = path.join(ctx.cfg.forever.journal.dir, `${day}.md`);
    const prompt = `[runback cmd=journal]\nWrite today's session story per AGENTS.md (Journal) ` +
      `from bulk/journal.json into ${outputFile}. Screenshots folder: ` +
      `${ctx.cfg.forever.clientDir}\\Screenshots.`;
    // One journal run at a time, however often the file changes.
    this.journalRun = Promise.resolve(ctx.runAgentOnce({ agentId: ctx.cfg.forever.journal.agent || ctx.cfg.agent, cwd: mentorDir, chat: 'journal', prompt }))
      .then(result => Boolean(result && result.status === 'done'), () => false)
      .then(done => {
        if (done) {
          ctx.state.forever.bulk.journal = { version: Number(table.version), at: Number(table.at) };
          ctx.saveState();
        } else if (!this.pendingJournal) this.pendingJournal = table;
        const retry = Boolean(this.pendingJournal) && (done || this.pendingJournal !== table);
        this.journalRun = null;
        if (retry) this.startJournal(ctx, mentorDir);
      });
  },
};
