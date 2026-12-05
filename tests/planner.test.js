const assert = require('assert');
const P = require('../planner.js');

function players() {
  const raw = [
    ['p1','Alice',['G']], ['p2','Lina',['G','DC']], ['p3','Béatrice',['DG','MG']], ['p4','Hélène',['DG','DC']],
    ['p5','Chloé',['DC','DD']], ['p6','Jade',['DC','MC']], ['p7','Daphné',['DD','MD']], ['p8','Gabrielle',['MD','DD']],
    ['p9','Emma',['MG','MC']], ['p10','Inès',['MG','MD','MC']], ['p11','Florence',['MC','DC']], ['p12','Karine',['MD','MG']],
  ];
  return raw.map(([id,name,positions], i) => ({id,name,positions,number:i+1,present:true,goalkeeper:positions.includes('G')}));
}

const roster = players();
const first = P.generatePlan({ players: roster, strict: true, keeperChoices: ['p1','p2','p1'], attempts: 1800, seed: 101 });
assert(first.ok, first.message);
assert.strictEqual(first.plan.length, 6);
first.plan.forEach((block, index) => {
  assert.strictEqual(new Set(Object.values(block)).size, 7, `duplicate in block ${index + 1}`);
  assert.strictEqual(Object.values(block).filter(Boolean).length, 7);
});
assert(first.evaluation.spread <= 1, `fairness spread ${first.evaluation.spread}`);

const locks = { 0: { G: 'p1', DG: 'p3', MC: 'p11', 'BANC:p8': 'p8' } };
const locked = P.generatePlan({ players: roster, strict: true, keeperChoices: ['p1','p2','p1'], locks, attempts: 1800, seed: 202 });
assert(locked.ok, locked.message);
assert.strictEqual(locked.plan[0].G, 'p1');
assert.strictEqual(locked.plan[0].DG, 'p3');
assert.strictEqual(locked.plan[0].MC, 'p11');
assert(!Object.values(locked.plan[0]).includes('p8'), 'bench lock was not preserved');

const alternative = P.generatePlan({
  players: roster, strict: true, keeperChoices: ['p1','p2','p1'], previousPlan: first.plan,
  attempts: 3500, minDifferenceRatio: 0.18, minChangedAssignments: 6, seed: 303,
});
assert(alternative.ok, alternative.message);
assert(alternative.distance.changed >= 6, `alternative only changed ${alternative.distance.changed}`);
assert.notStrictEqual(P.planSignature(alternative.plan), P.planSignature(first.plan));
assert(alternative.evaluation.spread <= 1);

const adjustedLocks = { 2: { MG: alternative.plan[2].MG } };
const reoptimized = P.reoptimize({
  players: roster, strict: true, keeperChoices: ['p1','p2','p1'], plan: alternative.plan,
  playedBlocks: [0,1], locks: adjustedLocks, currentBlock: 2, mode: 'rest', attempts: 2000, seed: 404,
});
assert(reoptimized.ok, reoptimized.message);
assert.deepStrictEqual(reoptimized.plan[0], alternative.plan[0], 'played block 1 changed');
assert.deepStrictEqual(reoptimized.plan[1], alternative.plan[1], 'played block 2 changed');
assert.strictEqual(reoptimized.plan[2].MG, alternative.plan[2].MG, 'manual lock changed');

const distance = P.planDistance(first.plan, alternative.plan, {});
assert(distance.changed > 0 && distance.editable === 42);
console.log('planner tests: OK');
