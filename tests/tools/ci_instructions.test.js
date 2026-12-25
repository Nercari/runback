"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

test("CI instructions match the workflow_dispatch-only workflow", () => {
  const workflow = read(".github/workflows/test.yml");
  assert.match(workflow, /^\s{2}workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  const agents = read("AGENTS.md");
  const contributing = read("CONTRIBUTING.md");
  assert.doesNotMatch(agents, /Once CI is green/);
  assert.match(agents, /CI is local only/);
  assert.match(agents, /workflow_dispatch/);
  assert.match(agents, /tools\/upgrade-proof\.js/);
  assert.doesNotMatch(contributing, /CI runs the full command/);
  assert.match(contributing, /workflow_dispatch/);
});
