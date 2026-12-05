const assert = require('node:assert/strict');
const P = require('../planner.js');

function exampleRoster() {
  const rows = [
    ['1','Ana',['GK','DG'],4,3.5,true], ['2','Béa',['GK','DD'],3.5,4,true], ['3','Chloé',['GK','MC'],3,4,true],
    ['4','Dalia',['DG','MG'],4,3,false], ['5','Emma',['DD','MD'],4,3.5,false], ['6','Fatou',['MG','MC'],3.5,4,false],
    ['7','Gabrielle',['MC','MD'],3,4.5,false], ['8','Hana',['AP','MG'],4.5,3.5,false], ['9','Inès',['AP','MD'],4,4,false],
    ['10','Jade',['ALL'],3.5,3.5,false]
  ];
  return rows.map(([id,name,positions,speed,technique,goalkeeper]) => P.sanitizePlayer({id,name,positions,speed,technique,goalkeeper,present:true}));
}

function blockIds(block) { return [block.goalkeeperId, ...Object.values(block.assignments).filter(Boolean)]; }

(function manualFirstBlockAndSoccerSeven() {
  const players = exampleRoster();
  const locks = { 1: { goalkeeperId:'1', assignments:{DG:'4',DD:'5',MG:'6',MC:'7',MD:'9',AP:'8'}, bench:['10'] } };
  const plan = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,locks,seed:11});
  const first = plan.blocks[0];
  assert.equal(first.goalkeeperId,'1');
  assert.deepEqual(first.assignments,locks[1].assignments);
  assert.ok(first.bench.includes('10'));
  plan.blocks.forEach(block => {
    assert.equal(blockIds(block).length,7,'soccer à 7 requires seven players');
    assert.equal(new Set(blockIds(block)).size,7,'no duplicate player in a block');
  });
})();

(function partialLocksRemainFixed() {
  const players = exampleRoster();
  const locks = { 1:{assignments:{DG:'4',AP:'8'}}, 3:{goalkeeperId:'3',assignments:{MD:'9'}} };
  const plan = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,locks,seed:23});
  assert.equal(plan.blocks[0].assignments.DG,'4');
  assert.equal(plan.blocks[0].assignments.AP,'8');
  assert.equal(plan.blocks[2].goalkeeperId,'3');
  assert.equal(plan.blocks[2].assignments.MD,'9');
})();

(function speedAndTechniqueCompensation() {
  const raw = [
    ['g','Gardienne',['GK'],3,3,true], ['dgSlow','DG lente',['DG'],2,4], ['dgFast','DG rapide',['DG'],5,3],
    ['ddSlow','DD lente',['DD'],2,4], ['ddFast','DD rapide',['DD'],5,3], ['mg','MG',['MG'],3,3],
    ['mc','MC',['MC'],3,3], ['md','MD',['MD'],3,3], ['ap','AP',['AP'],3,3],
    ['poly1','Poly technique',['ALL'],4,5], ['poly2','Poly rapide',['ALL'],5,3]
  ];
  const players = raw.map(([id,name,positions,speed,technique,goalkeeper=false]) => P.sanitizePlayer({id,name,positions,speed,technique,goalkeeper,present:true}));
  const byId = Object.fromEntries(players.map(p => [p.id,p]));
  for (let seed=1; seed<=20; seed++) {
    const plan = P.generatePlan({players,periodGoalkeepers:['g','g','g'],strict:true,seed});
    plan.blocks.forEach(block => {
      const defenders = [byId[block.assignments.DG],byId[block.assignments.DD]];
      assert.ok(defenders[0].speed + defenders[1].speed >= 6,`defensive speed not compensated in seed ${seed}`);
      assert.ok(block.balance.avgSpeed >= 3 && block.balance.avgTechnique >= 3,'whole seven-player unit should remain balanced');
    });
  }
})();

(function significantAlternativeAndQuality() {
  const players = exampleRoster();
  const original = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,seed:42});
  const alternative = P.generateAlternativePlan({players,periodGoalkeepers:['1','2','3'],strict:true,startBlock:1,preservedBlocks:original.blocks,locks:{},fixedBlocks:[]},original,{maxAttempts:300,seedBase:1000,minDifferenceRatio:.24});
  assert.ok(alternative,'a significantly different alternative should exist');
  assert.ok(alternative.difference.changed >= alternative.difference.required);
  assert.ok(alternative.difference.changed >= 10,'whole-match alternative should change many assignments');
  assert.ok(alternative.assessment.fairnessDeviation <= original.assessment.fairnessDeviation + 2);
  assert.ok(alternative.assessment.balanceWarnings <= original.assessment.balanceWarnings + 1);
})();

(function playedBlocksAndManualLocksSurviveReoptimization() {
  const players = exampleRoster();
  const original = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,seed:42});
  const lockedId = original.blocks[2].assignments.MD;
  const locks = {3:{assignments:{MD:lockedId}}};
  const updated = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,preservedBlocks:original.blocks,fixedBlocks:[1,2],locks,seed:99});
  assert.deepEqual(updated.blocks[0],original.blocks[0]);
  assert.deepEqual(updated.blocks[1],original.blocks[1]);
  assert.equal(updated.blocks[2].assignments.MD,lockedId);
})();

(function onlySelectedBlockCanBeReoptimized() {
  const players = exampleRoster();
  const original = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,seed:42});
  const updated = P.generatePlan({players,periodGoalkeepers:['1','2','3'],strict:true,preservedBlocks:original.blocks,fixedBlocks:[1,2,4,5,6],locks:{3:{assignments:{DG:original.blocks[2].assignments.DG}}},seed:502});
  [0,1,3,4,5].forEach(index => assert.deepEqual(updated.blocks[index],original.blocks[index]));
  assert.equal(updated.blocks[2].assignments.DG,original.blocks[2].assignments.DG);
})();

console.log('OK — fonctionnalités v2.1 complètes et équilibre Soccer à 7 vérifiés.');
