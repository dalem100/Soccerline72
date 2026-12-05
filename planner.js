/* Alignements Soccer 7 — moteur de planification v2.0
 * Aucun serveur requis. Compatible navigateur et Node.js pour les tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SoccerPlanner = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const POSITIONS = ["G", "DG", "DC", "DD", "MG", "MC", "MD"];
  const FIELD_POSITIONS = POSITIONS.slice();
  const BENCH = "BANC";

  function hashString(value) {
    let h = 2166136261;
    for (let i = 0; i < String(value).length; i += 1) {
      h ^= String(value).charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function makeRng(seed) {
    let state = (Number(seed) || 1) >>> 0;
    return function random() {
      state += 0x6d2b79f5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(items, random) {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function emptyBlock() {
    return Object.fromEntries(POSITIONS.map((position) => [position, null]));
  }

  function clonePlan(plan) {
    return (plan || []).map((block) => ({ ...emptyBlock(), ...(block || {}) }));
  }

  function normalizeLocks(locks) {
    const result = {};
    Object.entries(locks || {}).forEach(([blockIndex, entries]) => {
      result[Number(blockIndex)] = { ...(entries || {}) };
    });
    return result;
  }

  function playerMap(players) {
    return new Map(players.map((player) => [player.id, player]));
  }

  function isAllowed(player, position, strict) {
    if (!player) return false;
    if (position === "G") return player.positions.includes("G") || player.goalkeeper;
    if (!strict) return true;
    return player.positions.includes(position);
  }

  function assignmentPenalty(player, position, strict) {
    if (!player) return 1000;
    if (position === "G") {
      if (player.positions.includes("G") || player.goalkeeper) return 0;
      return strict ? 1000 : 22;
    }
    const index = player.positions.indexOf(position);
    if (index === 0) return 0;
    if (index > 0) return 2 + index;
    return strict ? 1000 : 12;
  }

  function resolveKeeperId(players, keeperChoices, blockIndex) {
    const period = Math.min(2, Math.floor(blockIndex / 2));
    const requested = keeperChoices && keeperChoices[period];
    if (requested && players.some((player) => player.id === requested)) return requested;
    return null;
  }

  function validateHardConstraints(players, locks, fixedBlocks, strict) {
    const byId = playerMap(players);
    const errors = [];
    Object.entries(locks).forEach(([rawIndex, blockLocks]) => {
      const index = Number(rawIndex);
      const seen = new Set();
      Object.entries(blockLocks || {}).forEach(([position, id]) => {
        if (!id) return;
        if (!byId.has(id)) errors.push(`Bloc ${index + 1}: joueuse verrouillée introuvable.`);
        const isBenchLock = position === BENCH || position.startsWith(`${BENCH}:`);
        if (seen.has(id) && !isBenchLock) errors.push(`Bloc ${index + 1}: une joueuse est verrouillée deux fois.`);
        seen.add(id);
        if (!isBenchLock && byId.has(id) && !isAllowed(byId.get(id), position, strict)) {
          errors.push(`Bloc ${index + 1}: ${byId.get(id).name} ne peut pas jouer ${position}.`);
        }
      });
    });
    (fixedBlocks || []).forEach((blockIndex) => {
      if (!Number.isInteger(blockIndex) || blockIndex < 0 || blockIndex > 5) {
        errors.push("Indice de bloc joué invalide.");
      }
    });
    return errors;
  }

  function planSignature(plan) {
    return clonePlan(plan)
      .map((block) => POSITIONS.map((position) => block[position] || "-").join("|"))
      .join("||");
  }

  function planDistance(planA, planB, options = {}) {
    if (!planA || !planB) return 0;
    const fixedBlocks = new Set(options.fixedBlocks || []);
    const locks = normalizeLocks(options.locks);
    let changed = 0;
    let editable = 0;
    for (let b = 0; b < 6; b += 1) {
      if (fixedBlocks.has(b)) continue;
      for (const position of POSITIONS) {
        if (locks[b] && locks[b][position]) continue;
        editable += 1;
        if ((planA[b] && planA[b][position]) !== (planB[b] && planB[b][position])) changed += 1;
      }
    }
    return { changed, editable, ratio: editable ? changed / editable : 0 };
  }

  function playingCounts(plan, players) {
    const counts = Object.fromEntries(players.map((player) => [player.id, 0]));
    (plan || []).forEach((block) => {
      Object.values(block || {}).forEach((id) => {
        if (id && Object.prototype.hasOwnProperty.call(counts, id)) counts[id] += 1;
      });
    });
    return counts;
  }

  function benchRuns(plan, players) {
    const result = Object.fromEntries(players.map((player) => [player.id, 0]));
    players.forEach((player) => {
      let run = 0;
      let longest = 0;
      (plan || []).forEach((block) => {
        if (Object.values(block || {}).includes(player.id)) run = 0;
        else {
          run += 1;
          longest = Math.max(longest, run);
        }
      });
      result[player.id] = longest;
    });
    return result;
  }

  function evaluatePlan(plan, players, options = {}) {
    const strict = options.strict !== false;
    const byId = playerMap(players);
    const counts = playingCounts(plan, players);
    const values = Object.values(counts);
    const min = values.length ? Math.min(...values) : 0;
    const max = values.length ? Math.max(...values) : 0;
    let positionPenalty = 0;
    let duplicatePenalty = 0;
    let repetitionPenalty = 0;
    let keeperPenalty = 0;

    plan.forEach((block, blockIndex) => {
      const ids = POSITIONS.map((position) => block[position]).filter(Boolean);
      duplicatePenalty += (ids.length - new Set(ids).size) * 1000;
      POSITIONS.forEach((position) => {
        const id = block[position];
        if (id) positionPenalty += assignmentPenalty(byId.get(id), position, strict);
      });
      const expectedKeeper = resolveKeeperId(players, options.keeperChoices, blockIndex);
      if (expectedKeeper && block.G !== expectedKeeper) keeperPenalty += 120;
      if (blockIndex > 0) {
        POSITIONS.forEach((position) => {
          if (block[position] && block[position] === plan[blockIndex - 1][position] && position !== "G") {
            repetitionPenalty += 1.25;
          }
        });
      }
    });

    const runs = benchRuns(plan, players);
    const benchPenalty = Object.values(runs).reduce((sum, run) => sum + Math.max(0, run - 1) ** 2 * 5, 0);
    const fairnessPenalty = values.reduce((sum, value) => {
      const average = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
      return sum + (value - average) ** 2;
    }, 0) * 18;
    const score = fairnessPenalty + positionPenalty * 5 + duplicatePenalty + repetitionPenalty + keeperPenalty + benchPenalty;
    return {
      score,
      counts,
      minPlaying: min,
      maxPlaying: max,
      spread: max - min,
      positionPenalty,
      repetitionPenalty,
      keeperPenalty,
      longestBench: Math.max(0, ...Object.values(runs)),
      satisfactory: max - min <= 1 && duplicatePenalty === 0 && keeperPenalty === 0 && (strict ? positionPenalty === 0 : true),
    };
  }

  function chooseForPosition(context) {
    const {
      candidates,
      position,
      blockIndex,
      counts,
      previousBlock,
      random,
      strict,
      previousPlan,
      noveltyWeight,
      forcedKeeper,
    } = context;
    const ranked = candidates
      .map((player) => {
        let cost = assignmentPenalty(player, position, strict) * 10;
        cost += counts[player.id] * 16;
        if (previousBlock && previousBlock[position] === player.id && position !== "G") cost += 8;
        if (previousPlan && previousPlan[blockIndex] && previousPlan[blockIndex][position] === player.id) cost += noveltyWeight;
        if (forcedKeeper && position === "G" && player.id !== forcedKeeper) cost += 700;
        cost += random() * 14;
        return { player, cost };
      })
      .sort((a, b) => a.cost - b.cost);
    return ranked.length ? ranked[0].player : null;
  }

  function buildCandidate(players, options, random) {
    const strict = options.strict !== false;
    const locks = options.locks;
    const fixedBlocks = new Set(options.fixedBlocks);
    const basePlan = clonePlan(options.basePlan);
    const plan = Array.from({ length: 6 }, (_, i) => (fixedBlocks.has(i) ? { ...basePlan[i] } : emptyBlock()));
    const counts = playingCounts(plan.filter((_, i) => fixedBlocks.has(i)), players);

    for (let blockIndex = 0; blockIndex < 6; blockIndex += 1) {
      if (fixedBlocks.has(blockIndex)) continue;
      const block = emptyBlock();
      const used = new Set();
      const blockLocks = locks[blockIndex] || {};
      const benchLock = new Set();
      Object.entries(blockLocks).forEach(([position, id]) => {
        if (!id) return;
        if (position === BENCH || position.startsWith(`${BENCH}:`)) benchLock.add(id);
        else {
          block[position] = id;
          used.add(id);
        }
      });
      const forcedKeeper = blockLocks.G || resolveKeeperId(players, options.keeperChoices, blockIndex);
      const positionOrder = forcedKeeper
        ? ["G", ...shuffle(POSITIONS.filter((position) => position !== "G"), random)]
        : shuffle(POSITIONS, random);

      for (const position of positionOrder) {
        if (block[position]) continue;
        const candidates = players.filter((player) => !used.has(player.id) && !benchLock.has(player.id));
        let eligible = candidates.filter((player) => isAllowed(player, position, strict));
        if (!eligible.length && !strict) eligible = candidates;
        if (!eligible.length) return null;
        const selected = chooseForPosition({
          candidates: eligible,
          position,
          blockIndex,
          counts,
          previousBlock: blockIndex ? plan[blockIndex - 1] : null,
          random,
          strict,
          previousPlan: options.previousPlan,
          noveltyWeight: options.noveltyWeight,
          forcedKeeper,
        });
        if (!selected) return null;
        block[position] = selected.id;
        used.add(selected.id);
      }
      plan[blockIndex] = block;
      Object.values(block).forEach((id) => {
        if (id) counts[id] = (counts[id] || 0) + 1;
      });
    }
    return plan;
  }

  function generatePlan(rawOptions) {
    const options = {
      players: (rawOptions.players || []).filter((player) => player.present !== false),
      strict: rawOptions.strict !== false,
      keeperChoices: rawOptions.keeperChoices || [null, null, null],
      locks: normalizeLocks(rawOptions.locks),
      fixedBlocks: Array.from(new Set(rawOptions.fixedBlocks || [])),
      basePlan: clonePlan(rawOptions.basePlan || []),
      previousPlan: rawOptions.previousPlan ? clonePlan(rawOptions.previousPlan) : null,
      attempts: Math.max(80, rawOptions.attempts || 700),
      minDifferenceRatio: rawOptions.minDifferenceRatio == null ? 0.24 : rawOptions.minDifferenceRatio,
      minChangedAssignments: rawOptions.minChangedAssignments || 6,
      allowUnsatisfactory: rawOptions.allowUnsatisfactory !== false,
      seed: rawOptions.seed || Date.now(),
      noveltyWeight: rawOptions.previousPlan ? 18 : 0,
    };
    const players = options.players;
    if (players.length < 7) {
      return { ok: false, message: "Il faut au moins 7 joueuses présentes pour remplir le terrain." };
    }
    const errors = validateHardConstraints(players, options.locks, options.fixedBlocks, options.strict);
    if (errors.length) return { ok: false, message: errors[0], errors };

    let best = null;
    let bestEvaluation = null;
    let bestDistance = null;
    let bestAlternative = null;
    let bestAlternativeEvaluation = null;
    let bestAlternativeDistance = null;
    const signatures = new Set();
    const baseSeed = hashString(`${options.seed}|${players.map((p) => p.id).join("|")}`);

    for (let attempt = 0; attempt < options.attempts; attempt += 1) {
      const random = makeRng(baseSeed + attempt * 2654435761);
      const candidate = buildCandidate(players, options, random);
      if (!candidate) continue;
      const signature = planSignature(candidate);
      if (signatures.has(signature)) continue;
      signatures.add(signature);
      const evaluation = evaluatePlan(candidate, players, options);
      const distance = options.previousPlan ? planDistance(candidate, options.previousPlan, options) : null;
      const noveltyAdjustedScore = evaluation.score - (distance ? distance.changed * 1.8 : 0);
      if (!best || noveltyAdjustedScore < bestEvaluation.adjustedScore) {
        best = candidate;
        bestEvaluation = { ...evaluation, adjustedScore: noveltyAdjustedScore };
        bestDistance = distance;
      }
      if (distance) {
        const required = Math.min(distance.editable, Math.max(options.minChangedAssignments, Math.ceil(distance.editable * options.minDifferenceRatio)));
        if (distance.changed >= required) {
          if (!bestAlternative || noveltyAdjustedScore < bestAlternativeEvaluation.adjustedScore) {
            bestAlternative = candidate;
            bestAlternativeEvaluation = { ...evaluation, adjustedScore: noveltyAdjustedScore };
            bestAlternativeDistance = distance;
          }
        }
      }
    }

    if (options.previousPlan && bestAlternative) {
      best = bestAlternative;
      bestEvaluation = bestAlternativeEvaluation;
      bestDistance = bestAlternativeDistance;
    }
    if (!best) {
      return { ok: false, message: "Aucune solution ne respecte les contraintes et les verrouillages actuels." };
    }
    if (options.previousPlan) {
      const required = Math.min(bestDistance.editable, Math.max(options.minChangedAssignments, Math.ceil(bestDistance.editable * options.minDifferenceRatio)));
      if (bestDistance.changed < required) {
        return {
          ok: false,
          noAlternative: true,
          message: `Aucune proposition suffisamment différente n’a été trouvée avec les contraintes actuelles (${bestDistance.changed}/${required} changements possibles).`,
          bestPlan: best,
          evaluation: bestEvaluation,
          distance: bestDistance,
        };
      }
    }
    return {
      ok: true,
      plan: best,
      evaluation: bestEvaluation,
      distance: bestDistance,
      uniqueCandidates: signatures.size,
      message: bestEvaluation.satisfactory
        ? "Une solution équilibrée a été trouvée."
        : "Une solution a été trouvée, mais elle n’est pas entièrement satisfaisante.",
    };
  }

  function reoptimize(rawOptions) {
    const plan = clonePlan(rawOptions.plan);
    const currentBlock = Math.max(0, Math.min(5, Number(rawOptions.currentBlock) || 0));
    const played = new Set(rawOptions.playedBlocks || []);
    const mode = rawOptions.mode || "rest";
    const fixedBlocks = new Set(played);
    if (mode === "block") {
      for (let i = 0; i < 6; i += 1) if (i !== currentBlock) fixedBlocks.add(i);
    } else if (mode === "following") {
      for (let i = 0; i <= currentBlock; i += 1) fixedBlocks.add(i);
    } else {
      for (let i = 0; i < currentBlock; i += 1) fixedBlocks.add(i);
    }
    return generatePlan({
      ...rawOptions,
      basePlan: plan,
      fixedBlocks: Array.from(fixedBlocks),
      previousPlan: null,
    });
  }

  return {
    POSITIONS,
    FIELD_POSITIONS,
    BENCH,
    emptyBlock,
    clonePlan,
    planSignature,
    planDistance,
    playingCounts,
    benchRuns,
    evaluatePlan,
    generatePlan,
    reoptimize,
    isAllowed,
  };
});
