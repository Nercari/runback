'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAddonVM, onlyFiles } = require('../toc_load');

function vm() {
  return createAddonVM({
    strictLoad: true,
    only: onlyFiles(['Codec.lua', 'Inbox.lua', 'Runback.lua', 'Forever.lua', 'Forever_UI.lua', 'Forever_Lockout.lua', 'Forever_Context.lua']),
    beforeLoad: `unpack = table.unpack
      XP, XPMAX, LVL = 900, 1000, 23
      UnitXP = function() return XP end
      UnitXPMax = function() return XPMAX end
      UnitLevel = function() return LVL end`,
    afterLoad: 'STUB.FireEvent("ADDON_LOADED", "Runback"); STUB.FireEvent("PLAYER_LOGIN"); STUB.RunTimers()',
  });
}

test('XP gained across a level-up counts the old bar remainder in either event order', () => {
  for (const order of ['xp-first', 'level-first']) {
    const v = vm();
    v.run('STUB.now = 1100; LVL = 24; XP = 50; XPMAX = 2000');
    if (order === 'xp-first') {
      v.run('STUB.FireEvent("PLAYER_XP_UPDATE", "player"); STUB.FireEvent("PLAYER_LEVEL_UP", 24)');
    } else {
      v.run('STUB.FireEvent("PLAYER_LEVEL_UP", 24); STUB.FireEvent("PLAYER_XP_UPDATE", "player")');
    }
    const ctx = v.get('Runback.GameContext("level")');
    assert.match(ctx, /xph=5400(\n|$)/, `${order}: 150 XP in 100 s -> 5400 XP/h\n${ctx}`);
  }
});
