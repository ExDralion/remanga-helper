const test = require('node:test');
const assert = require('node:assert/strict');

const skills = require('../../murim-skills.js');

function card(id, power, code, star = 1, extra = {}) {
  return { id, power, is_awakened: true, is_broken: false, skill_star: star, skill: { code }, ...extra };
}

test('catalog contains every skill currently returned by the live API', () => {
  assert.equal(skills.SKILL_TABLE.length, 12);
  assert.equal(new Set(skills.SKILL_TABLE.map(item => item.code)).size, 12);
  for (const item of skills.SKILL_TABLE) {
    assert.equal(item.scores.length, 5);
    assert.ok(item.scores.every((score, index) => index === 0 || score >= item.scores[index - 1]));
  }
});

test('tank score reads the effective field names used by the live API', () => {
  assert.equal(skills.cardTankScore({ health_effective: 1200, defense_effective: 200, power: 99 }), 2200);
  assert.equal(skills.cardTankScore({ hp_effective: 1000, def_effective: 100, power: 99 }), 1500);
});

test('high-priority skill may win a close comparison without breaking the power floor', () => {
  const cards = [
    card(1, 1000, 'unknown'), card(2, 990, 'unknown'), card(3, 980, 'unknown'),
    card(4, 970, 'unknown'), card(5, 960, 'unknown'), card(6, 940, 'heavenly_tiger_grip', 5)
  ];
  const selected = skills.selectSquad(cards);
  assert.ok(selected.some(item => item.id === 6));
  assert.ok(selected.reduce((sum, item) => sum + item.power, 0) >= 4900 * 0.95);
});

test('skill priority never buys a severely underpowered card', () => {
  const cards = [
    card(1, 1000, 'unknown'), card(2, 990, 'unknown'), card(3, 980, 'unknown'),
    card(4, 970, 'unknown'), card(5, 960, 'unknown'), card(6, 500, 'heavenly_tiger_grip', 5)
  ];
  assert.deepEqual(skills.selectSquad(cards).map(item => item.id), [1, 2, 3, 4, 5]);
});

test('planner uses real durability for the front and skill activation timing for the rear', () => {
  const cards = [
    card(1, 1000, 'thousand_needles', 2, { health_effective: 1500, defense_effective: 200 }),
    card(2, 990, 'thousand_needles', 1, { health_effective: 1400, defense_effective: 200 }),
    card(3, 980, 'weakening_seal', 4, { health_effective: 1000, defense_effective: 100 }),
    card(4, 970, 'crimson_beast_fury', 4, { health_effective: 900, defense_effective: 100 }),
    card(5, 960, 'meridian_strike', 3, { health_effective: 800, defense_effective: 100 })
  ];
  assert.deepEqual(skills.arrangeSquad(cards).map(item => item.id), [1, 2, 5, 4, 3]);
});
