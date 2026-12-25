"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
test("hidden VBScript launchers use hidden window style and no cmd /k", () => {
  for (const f of [
    "../../bridge/start-hidden.vbs",
    "../../bridge/runback-kill.vbs",
    "../../tools/policy-watch.vbs",
  ]) {
    const s = fs.readFileSync(path.resolve(__dirname, f), "utf8");
    assert.match(s, /,\s*0\s*,/i, f);
    assert.doesNotMatch(s, /cmd\s+\/k/i, f);
  }
});

test("ptt.vbs walks up to the repository root, not the tools folder", () => {
  const file = path.resolve(__dirname, "../../tools/ptt/ptt.vbs");
  const s = fs.readFileSync(file, "utf8");
  const depth = path.relative(path.resolve(__dirname, "../.."), path.dirname(file)).split(path.sep).length;
  const line = s.match(/^\s*repo\s*=\s*(.*)$/m)?.[1] ?? "";
  const parents = line.match(/GetParentFolderName\(/g)?.length ?? 0;
  assert.equal(parents, depth + 1, "one GetParentFolderName per folder above the repo plus the file");
  assert.match(s, /tools\\ptt\\ptt\.ps1/);
});
