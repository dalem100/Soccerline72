/* Moteur pur de planification Soccer à 7 — sans dépendance externe. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.Soccer7Planner = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const POSITIONS = ["DG", "DD", "MG", "MC", "MD", "AP"];
  const POSITION_LABELS = {
    GK: "Gardienne", DG: "Défense gauche", DD: "Défense droite",
    MG: "Milieu gauche", MC: "Milieu centre", MD: "Milieu droit", AP: "Attaquante"
  };
  const POSITION_LINES = { DG: "DEF", DD: "DEF", MG: "MIL", MC: "MIL", MD: "MIL", AP: "ATT", GK: "GK", ALL: "ALL" };

  function normalizeText(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function normalizePosition(value) {
    const text = normalizeText(value);
    const aliases = {
      gardienne: "GK", gardien: "GK", goal: "GK", goaler: "GK", gk: "GK",
      "defense gauche": "DG", "def gauche": "DG", dg: "DG",
      "defense droite": "DD", "def droite": "DD", dd: "DD",
      "demie gauche": "MG", "demi gauche": "MG", "milieu gauche": "MG", mg: "MG",
      "demie centre": "MC", "demi centre": "MC", "milieu centre": "MC", centre: "MC", mc: "MC",
      "demie droite": "MD", "demi droite": "MD", "milieu droite": "MD", md: "MD",
      attaquante: "AP", attaquant: "AP", "avant pointe": "AP", "avant-centre": "AP", "avant centre": "AP",
      pointe: "AP", buteuse: "AP", bu: "AP", ac: "AP", ap: "AP", "attaque gauche": "AP", "avant gauche": "AP",
      ag: "AP", "attaque droite": "AP", "avant droite": "AP", ad: "AP",
      toutes: "ALL", tout: "ALL", all: "ALL", any: "ALL", polyvalente: "ALL"
    };
    const upper = text.toUpperCase();
    if (["GK", ...POSITIONS, "ALL"].includes(upper)) return upper;
    return aliases[text] || null;
  }

  function parsePositions(value) {
    if (Array.isArray(value)) return [...new Set(value.map(normalizePosition).filter(Boolean))];
    if (!String(value ?? "").trim()) return [];
    return [...new Set(String(value).split(/[;,/|]/).map(normalizePosition).filter(Boolean))];
  }

  function parseCsv(value) {
    const text = String(value ?? "").replace(/^\uFEFF/, "");
    const firstLine = text.split(/\r?\n/)[0] || "";
    const counts = { ",": 0, ";": 0, "\t": 0 };
    let firstLineQuoted = false;
    for (const char of firstLine) {
      if (char === '"') firstLineQuoted = !firstLineQuoted;
      else if (!firstLineQuoted && char in counts) counts[char] += 1;
    }
    const delimiter = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i], next = text[i + 1];
      if (char === '"' && quoted && next === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === delimiter && !quoted) { row.push(cell); cell = ""; }
      else if ((char === "\n" || char === "\r") && !quoted) {
        if (char === "\r" && next === "\n") i += 1;
        row.push(cell);
        if (row.some(item => item.trim())) rows.push(row);
        row = []; cell = "";
      } else cell += char;
    }
    row.push(cell);
    if (row.some(item => item.trim())) rows.push(row);
    return rows;
  }

  function csvEscape(value, delimiter = ",") {
    const text = String(value ?? "");
    return (text.includes(delimiter) || /["\r\n]/.test(text)) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function clampRating(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(1, Math.min(5, n)) : 3;
  }

  function sanitizePlayer(raw, index = 0) {
    return {
      id: String(raw.id || `j_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 7)}`),
      name: String(raw.name ?? raw.nom ?? "").trim(),
      positions: parsePositions(raw.positions ?? raw.positions_preferees),
      speed: clampRating(raw.speed ?? raw.rapidite),
      technique: clampRating(raw.technique),
      present: raw.present ?? raw.presente ?? true,
      goalkeeper: raw.goalkeeper ?? raw.gardienne ?? false,
      unavailableFrom: Math.max(1, Math.min(7, Number(raw.unavailableFrom ?? 7)))
    };
  }

  function strength(player) {
    return clampRating(player.speed) + clampRating(player.technique);
  }

  function isAvailable(player, blockNumber) {
    return Boolean(player.present) && Number(player.unavailableFrom ?? 7) > blockNumber;
  }

  function canPlay(player, position, strict = true) {
    const prefs = player.positions || [];
    if (prefs.includes("ALL") || prefs.includes(position)) return true;
    return !strict;
  }

  function positionCost(player, position) {
    const prefs = player.positions || [];
    if (prefs.includes("ALL")) return 1;
    const index = prefs.indexOf(position);
    if (index >= 0) return index * 2;
    if (prefs.some(p => POSITION_LINES[p] === POSITION_LINES[position])) return 6;
    return 10;
  }

  function makeRng(seed) {
    let state = (Number(seed) || Date.now()) >>> 0;
    return function () {
      state += 0x6D2B79F5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function validateRoster(players) {
    const errors = [];
    const names = new Set();
    players.forEach((p, i) => {
      if (!p.name) errors.push(`La joueuse ${i + 1} n’a pas de nom.`);
      const key = normalizeText(p.name);
      if (key && names.has(key)) errors.push(`Le nom « ${p.name} » est en double.`);
      names.add(key);
      if (p.present && (!p.positions || !p.positions.length)) errors.push(`${p.name || `Joueuse ${i + 1}`} n’a aucune position autorisée.`);
      const invalid = (p.positions || []).filter(pos => !["GK", ...POSITIONS, "ALL"].includes(pos));
      if (invalid.length) errors.push(`${p.name}: position(s) invalide(s) ${invalid.join(", ")}.`);
    });
    const present = players.filter(p => p.present);
    if (present.length < 1) errors.push("Aucune joueuse n’est présente.");
    if (present.length > 20) errors.push("La version mobile est limitée à 20 joueuses pour garder une génération rapide.");
    return errors;
  }

  function normalizeLocks(rawLocks) {
    const result = {};
    Object.entries(rawLocks || {}).forEach(([rawBlock, raw]) => {
      const block = Math.max(1, Math.min(6, Number(rawBlock) || 1));
      const assignments = {};
      const source = raw?.assignments || raw || {};
      POSITIONS.forEach(position => {
        const id = source[position];
        if (id) assignments[position] = String(id);
      });
      const goalkeeperId = raw?.goalkeeperId || source.GK || null;
      const bench = [...new Set([...(raw?.bench || [])].filter(Boolean).map(String))];
      result[block] = { goalkeeperId: goalkeeperId ? String(goalkeeperId) : null, assignments, bench };
    });
    return result;
  }

  function fixedBlockSet(input, startBlock) {
    const explicit = Array.isArray(input.fixedBlocks) ? input.fixedBlocks.map(Number) : [];
    if (explicit.length) return new Set(explicit.filter(n => n >= 1 && n <= 6));
    return new Set(Array.from({ length: Math.max(0, startBlock - 1) }, (_, i) => i + 1));
  }

  function pickGoalkeepers(players, periodGoalkeepers, fixedBlocks, preservedBlocks, locks, strict, rng) {
    const keepers = {};
    for (let block = 1; block <= 6; block += 1) {
      if (fixedBlocks.has(block) && preservedBlocks[block - 1]) {
        keepers[block] = preservedBlocks[block - 1].goalkeeperId;
        continue;
      }
      const available = players.filter(p => isAvailable(p, block));
      if (!available.length) { keepers[block] = null; continue; }
      const lockedId = locks[block]?.goalkeeperId;
      if (lockedId) {
        const locked = available.find(p => p.id === lockedId);
        if (!locked) throw new Error(`Bloc ${block}: la gardienne verrouillée n’est pas disponible.`);
        if (!canPlay(locked, "GK", strict)) throw new Error(`Bloc ${block}: ${locked.name} n’est pas autorisée comme gardienne.`);
        keepers[block] = locked.id;
        continue;
      }
      const preferredId = periodGoalkeepers?.[Math.ceil(block / 2) - 1] || null;
      const preferred = available.find(p => p.id === preferredId);
      if (preferred) { keepers[block] = preferred.id; continue; }
      const candidates = available.filter(p => p.goalkeeper || p.positions.includes("GK") || p.positions.includes("ALL"));
      const pool = candidates.length ? candidates : available;
      pool.sort((a, b) => {
        const previousA = Object.values(keepers).filter(id => id === a.id).length;
        const previousB = Object.values(keepers).filter(id => id === b.id).length;
        return previousA - previousB || strength(b) - strength(a) || rng() - 0.5;
      });
      keepers[block] = pool[0].id;
    }
    return keepers;
  }

  function allocateTargets(players, fixedBlocks, keepers, preservedBlocks, locks) {
    const counts = Object.fromEntries(players.map(p => [p.id, 0]));
    fixedBlocks.forEach(block => {
      const saved = preservedBlocks[block - 1];
      if (!saved) return;
      Object.values(saved.assignments || {}).filter(Boolean).forEach(id => { if (id in counts) counts[id] += 1; });
    });
    const capacity = Object.fromEntries(players.map(p => [p.id, 0]));
    let slots = 0;
    for (let block = 1; block <= 6; block += 1) {
      if (fixedBlocks.has(block)) continue;
      const benchLocks = new Set(locks[block]?.bench || []);
      const fieldPool = players.filter(p => isAvailable(p, block) && p.id !== keepers[block] && !benchLocks.has(p.id));
      const blockSlots = Math.min(6, fieldPool.length);
      slots += blockSlots;
      fieldPool.forEach(p => { capacity[p.id] += 1; });
    }
    const targets = { ...counts };
    for (let slot = 0; slot < slots; slot += 1) {
      const possible = players.filter(p => (targets[p.id] - counts[p.id]) < capacity[p.id]);
      if (!possible.length) break;
      possible.sort((a, b) => {
        const ra = (targets[a.id] + 1) / Math.max(1, counts[a.id] + capacity[a.id]);
        const rb = (targets[b.id] + 1) / Math.max(1, counts[b.id] + capacity[b.id]);
        return ra - rb || targets[a.id] - targets[b.id] || a.name.localeCompare(b.name, "fr");
      });
      targets[possible[0].id] += 1;
    }
    return { counts, targets, capacity, slots };
  }

  function average(players, key) {
    return players.length ? players.reduce((sum, player) => sum + clampRating(player[key]), 0) / players.length : 0;
  }

  function evaluateBlockBalance(assignments, goalkeeperId, players, availableIds = []) {
    const byId = Object.fromEntries(players.map(player => [player.id, player]));
    const lineupIds = [goalkeeperId, ...POSITIONS.map(position => assignments?.[position])].filter(Boolean);
    const lineup = lineupIds.map(id => byId[id]).filter(Boolean);
    const available = (availableIds.length ? availableIds : players.map(p => p.id)).map(id => byId[id]).filter(Boolean);
    const rosterSpeed = average(available, "speed") || 3;
    const rosterTechnique = average(available, "technique") || 3;
    const avgSpeed = average(lineup, "speed");
    const avgTechnique = average(lineup, "technique");
    let penalty = Math.abs(avgSpeed - rosterSpeed) * 38 + Math.abs(avgTechnique - rosterTechnique) * 38;
    const pairs = [["DG", "DD", "Défense"], ["MG", "MD", "Couloirs"], ["MC", "AP", "Axe"]];
    const pairDetails = [];
    const warnings = [];
    pairs.forEach(([left, right, label]) => {
      const a = byId[assignments?.[left]], b = byId[assignments?.[right]];
      if (!a || !b) return;
      const speedTotal = clampRating(a.speed) + clampRating(b.speed);
      const techniqueTotal = clampRating(a.technique) + clampRating(b.technique);
      const speedTarget = Math.max(5.5, rosterSpeed * 2 - .35);
      const techniqueTarget = Math.max(5.5, rosterTechnique * 2 - .35);
      const speedShortfall = Math.max(0, speedTarget - speedTotal);
      const techniqueShortfall = Math.max(0, techniqueTarget - techniqueTotal);
      penalty += speedShortfall * 58 + techniqueShortfall * 58;
      if (a.speed < 3 && b.speed < 3) penalty += 85;
      if (a.technique < 3 && b.technique < 3) penalty += 85;
      const speedCompensated = Math.min(a.speed, b.speed) < 3 && Math.max(a.speed, b.speed) >= 4;
      const techniqueCompensated = Math.min(a.technique, b.technique) < 3 && Math.max(a.technique, b.technique) >= 4;
      if (speedCompensated) penalty -= 10;
      if (techniqueCompensated) penalty -= 10;
      if (speedShortfall > .75) warnings.push(`${label}: manque de rapidité combinée.`);
      if (techniqueShortfall > .75) warnings.push(`${label}: manque de technique combinée.`);
      pairDetails.push({ label, players: [a.id, b.id], speedTotal, techniqueTotal, speedTarget, techniqueTarget, speedCompensated, techniqueCompensated });
    });
    const midfield = ["MG", "MC", "MD"].map(pos => byId[assignments?.[pos]]).filter(Boolean);
    if (midfield.length === 3) {
      const speed = average(midfield, "speed"), technique = average(midfield, "technique");
      const speedShortfall = Math.max(0, rosterSpeed - speed);
      const techniqueShortfall = Math.max(0, rosterTechnique - technique);
      penalty += (speedShortfall + techniqueShortfall) * 48;
      if (speedShortfall > .6) warnings.push("Milieu: rapidité moyenne faible.");
      if (techniqueShortfall > .6) warnings.push("Milieu: technique moyenne faible.");
    }
    return {
      avgSpeed: Number(avgSpeed.toFixed(2)), avgTechnique: Number(avgTechnique.toFixed(2)),
      rosterSpeed: Number(rosterSpeed.toFixed(2)), rosterTechnique: Number(rosterTechnique.toFixed(2)),
      penalty: Math.max(0, Number(penalty.toFixed(2))), pairs: pairDetails, warnings: [...new Set(warnings)]
    };
  }

  function assignBlock({ players, block, goalkeeperId, counts, targets, previousBench, strict, rng, lock }) {
    const available = players.filter(p => isAvailable(p, block));
    const byId = Object.fromEntries(players.map(p => [p.id, p]));
    const benchLocks = new Set(lock?.bench || []);
    const lockedAssignments = lock?.assignments || {};
    const lockedIds = Object.values(lockedAssignments).filter(Boolean);
    if (new Set(lockedIds).size !== lockedIds.length) throw new Error(`Bloc ${block}: une joueuse est verrouillée à plusieurs postes.`);
    if (goalkeeperId && lockedIds.includes(goalkeeperId)) throw new Error(`Bloc ${block}: la gardienne est aussi verrouillée à un poste au champ.`);
    lockedIds.forEach(id => {
      if (!byId[id] || !isAvailable(byId[id], block)) throw new Error(`Bloc ${block}: une joueuse verrouillée n’est pas disponible.`);
      if (benchLocks.has(id)) throw new Error(`Bloc ${block}: une joueuse est verrouillée au champ et au banc.`);
    });
    Object.entries(lockedAssignments).forEach(([position, id]) => {
      if (!POSITIONS.includes(position)) return;
      if (!canPlay(byId[id], position, strict)) throw new Error(`Bloc ${block}: ${byId[id].name} n’est pas autorisée au poste ${position}.`);
    });
    const fieldPool = available.filter(p => p.id !== goalkeeperId && !benchLocks.has(p.id));
    const slotsWanted = Math.min(6, fieldPool.length);
    const indexed = new Map(fieldPool.map((p, i) => [p.id, i]));
    let dp = new Map([["0|0", { score: 0, assignments: {}, filled: 0, mask: 0n }]]);

    for (const position of POSITIONS) {
      const next = new Map();
      const forcedId = lockedAssignments[position] || null;
      for (const state of dp.values()) {
        const mask = state.mask;
        if (!forcedId && slotsWanted < 6) {
          const skipped = { score: state.score - 100000, assignments: { ...state.assignments, [position]: null }, filled: state.filled, mask };
          const key = `${mask}|${skipped.filled}`;
          const old = next.get(key);
          if (!old || skipped.score > old.score) next.set(key, skipped);
        }
        const candidates = forcedId ? fieldPool.filter(p => p.id === forcedId) : fieldPool;
        for (const player of candidates) {
          const i = indexed.get(player.id), bit = 1n << BigInt(i);
          if ((mask & bit) !== 0n || !canPlay(player, position, strict)) continue;
          const need = (targets[player.id] || 0) - (counts[player.id] || 0);
          const priorityBench = previousBench.has(player.id) ? 10000 : 0;
          const pref = positionCost(player, position);
          const outOfPosition = player.positions.includes("ALL") || player.positions.includes(position) ? 0 : 450;
          const score = state.score + need * 1000 + priorityBench - pref * 25 - outOfPosition + strength(player) * 2 + rng() * 25;
          const candidate = { score, assignments: { ...state.assignments, [position]: player.id }, filled: state.filled + 1, mask: mask | bit };
          const key = `${candidate.mask}|${candidate.filled}`;
          const old = next.get(key);
          if (!old || candidate.score > old.score) next.set(key, candidate);
        }
      }
      dp = next;
    }

    const solutions = [...dp.values()].filter(s => s.filled === slotsWanted);
    if (!solutions.length) {
      const missing = POSITIONS.filter(pos => !lockedAssignments[pos] && !fieldPool.some(p => canPlay(p, pos, strict)));
      const suffix = missing.length ? ` Poste(s) sans candidate: ${missing.join(", ")}.` : " Les préférences strictes ou les verrouillages ne permettent pas une combinaison complète.";
      throw new Error(`Impossible de former le bloc ${block}.${suffix}`);
    }
    solutions.forEach(solution => {
      solution.balance = evaluateBlockBalance(solution.assignments, goalkeeperId, players, available.map(p => p.id));
      solution.adjustedScore = solution.score - solution.balance.penalty * 9;
    });
    solutions.sort((a, b) => b.adjustedScore - a.adjustedScore);
    const best = solutions[0];
    const assignments = best.assignments;
    const fieldIds = new Set(Object.values(assignments).filter(Boolean));
    const bench = available.filter(p => p.id !== goalkeeperId && !fieldIds.has(p.id)).map(p => p.id);
    const repeatBench = bench.filter(id => previousBench.has(id));
    return { assignments, bench, repeatBench, availableIds: available.map(p => p.id), balance: best.balance };
  }

  function assessPlan(plan, players) {
    const vacancies = plan.blocks.reduce((sum, block) => sum + Object.values(block.assignments || {}).filter(id => !id).length + (block.goalkeeperId ? 0 : 1), 0);
    const repeatBench = plan.blocks.reduce((sum, block) => sum + (block.repeatBench || []).length, 0);
    const fairnessDeviation = players.filter(p => p.present).reduce((sum, p) => sum + Math.abs((plan.fieldCounts[p.id] || 0) - (plan.fieldTargets[p.id] || 0)), 0);
    const balancePenalty = plan.blocks.reduce((sum, block) => sum + (block.balance?.penalty || 0), 0);
    const balanceWarnings = plan.blocks.reduce((sum, block) => sum + (block.balance?.warnings?.length || 0), 0);
    const score = vacancies * 5000 + fairnessDeviation * 400 + repeatBench * 120 + balancePenalty;
    return { vacancies, repeatBench, fairnessDeviation, balancePenalty: Number(balancePenalty.toFixed(2)), balanceWarnings, score: Number(score.toFixed(2)), satisfactory: vacancies === 0 && fairnessDeviation <= 2 && balanceWarnings <= 2 };
  }

  function generatePlan(input) {
    const players = (input.players || []).map(sanitizePlayer);
    const errors = validateRoster(players);
    if (errors.length) throw new Error(errors.join("\n"));
    const strict = input.strict !== false;
    const startBlock = Math.max(1, Math.min(6, Number(input.startBlock) || 1));
    const preservedBlocks = Array.isArray(input.preservedBlocks) ? input.preservedBlocks : [];
    const fixedBlocks = fixedBlockSet(input, startBlock);
    const locks = normalizeLocks(input.locks);
    const rng = makeRng(input.seed);
    const keepers = pickGoalkeepers(players, input.periodGoalkeepers || [], fixedBlocks, preservedBlocks, locks, strict, rng);
    const { counts, targets, capacity, slots } = allocateTargets(players, fixedBlocks, keepers, preservedBlocks, locks);
    const blocks = [];
    let previousBench = new Set();

    for (let block = 1; block <= 6; block += 1) {
      if (fixedBlocks.has(block) && preservedBlocks[block - 1]) {
        const saved = JSON.parse(JSON.stringify(preservedBlocks[block - 1]));
        blocks.push(saved); previousBench = new Set(saved.bench || []); continue;
      }
      const goalkeeperId = keepers[block];
      if (!goalkeeperId) {
        blocks.push({ number: block, period: Math.ceil(block / 2), goalkeeperId: null, assignments: Object.fromEntries(POSITIONS.map(p => [p, null])), bench: [], repeatBench: [], availableIds: [], balance: { avgSpeed: 0, avgTechnique: 0, penalty: 0, warnings: [] } });
        previousBench = new Set(); continue;
      }
      const result = assignBlock({ players, block, goalkeeperId, counts, targets, previousBench, strict, rng, lock: locks[block] });
      Object.values(result.assignments).filter(Boolean).forEach(id => { counts[id] += 1; });
      blocks.push({ number: block, period: Math.ceil(block / 2), goalkeeperId, ...result });
      previousBench = new Set(result.bench);
    }

    const warnings = [];
    blocks.forEach(b => {
      const vacancies = Object.values(b.assignments).filter(id => !id).length + (b.goalkeeperId ? 0 : 1);
      if (vacancies) warnings.push(`Bloc ${b.number}: ${vacancies} poste(s) vacant(s), faute de joueuses disponibles.`);
      if (b.repeatBench.length) warnings.push(`Bloc ${b.number}: banc consécutif inévitable pour ${b.repeatBench.length} joueuse(s).`);
      const preferred = input.periodGoalkeepers?.[b.period - 1];
      if (locks[b.number]?.goalkeeperId && b.goalkeeperId !== preferred) warnings.push(`Bloc ${b.number}: gardienne imposée manuellement.`);
      else if (preferred && b.goalkeeperId !== preferred) warnings.push(`Bloc ${b.number}: remplacement automatique de la gardienne prévue, indisponible.`);
      (b.balance?.warnings || []).forEach(message => warnings.push(`Bloc ${b.number}: ${message}`));
    });
    const fairnessGap = players.filter(p => (counts[p.id] || 0) !== (targets[p.id] || 0));
    if (fairnessGap.length) warnings.push(`Équité: ${fairnessGap.length} joueuse(s) s’écartent de la cible théorique en raison des contraintes de postes ou de disponibilité.`);
    const plan = { version: 2, generatedAt: new Date().toISOString(), startBlock, strict, blocks, fieldCounts: counts, fieldTargets: targets, futureCapacity: capacity, futureSlots: slots, locks, fixedBlocks: [...fixedBlocks], warnings: [...new Set(warnings)] };
    plan.assessment = assessPlan(plan, players);
    return plan;
  }

  function roleFor(planBlock, playerId) {
    if (!planBlock || !playerId) return "";
    if (planBlock.goalkeeperId === playerId) return "GK";
    for (const pos of POSITIONS) if (planBlock.assignments?.[pos] === playerId) return pos;
    if ((planBlock.bench || []).includes(playerId)) return "Banc";
    return "Indisponible";
  }

  function changesBetween(before, after, playersById) {
    const ids = new Set([...(before?.availableIds || []), ...(after?.availableIds || [])]);
    const changes = [];
    for (const id of ids) {
      const from = roleFor(before, id), to = roleFor(after, id);
      if (from !== to) changes.push({ id, name: playersById[id]?.name || id, from, to });
    }
    return changes.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }

  function planSignature(plan, startBlock = 1) {
    if (!plan?.blocks) return "";
    return plan.blocks.filter(block => block.number >= startBlock).map(block => [block.number, block.goalkeeperId || "-", ...POSITIONS.map(position => block.assignments?.[position] || "-")].join(":")).join("|");
  }

  function planDistance(before, after, startBlock = 1, locks = {}) {
    const normalizedLocks = normalizeLocks(locks);
    let changed = 0, editable = 0;
    for (let block = startBlock; block <= 6; block += 1) {
      const a = before?.blocks?.[block - 1], b = after?.blocks?.[block - 1];
      if (!a || !b) continue;
      if (!normalizedLocks[block]?.goalkeeperId) { editable += 1; if (a.goalkeeperId !== b.goalkeeperId) changed += 1; }
      POSITIONS.forEach(position => {
        if (normalizedLocks[block]?.assignments?.[position]) return;
        editable += 1;
        if (a.assignments?.[position] !== b.assignments?.[position]) changed += 1;
      });
    }
    return { changed, editable, ratio: editable ? changed / editable : 0 };
  }

  function generateAlternativePlan(input, currentPlan, options = {}) {
    const startBlock = Math.max(1, Math.min(6, Number(input.startBlock) || 1));
    const maxAttempts = Math.max(20, Number(options.maxAttempts) || 240);
    const seedBase = (Number(options.seedBase) || Date.now()) >>> 0;
    const currentAssessment = currentPlan.assessment || assessPlan(currentPlan, (input.players || []).map(sanitizePlayer));
    let best = null, bestDistance = null, bestMerit = -Infinity;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const candidate = generatePlan({ ...input, seed: (seedBase + attempt * 7919) >>> 0 });
      const distance = planDistance(currentPlan, candidate, startBlock, input.locks);
      const required = Math.min(distance.editable, Math.max(3, Math.ceil(distance.editable * (Number(options.minDifferenceRatio) || .24))));
      if (distance.changed < required) continue;
      const assessment = candidate.assessment;
      const qualityAcceptable = assessment.fairnessDeviation <= currentAssessment.fairnessDeviation + 2 && assessment.balanceWarnings <= currentAssessment.balanceWarnings + 1 && assessment.vacancies <= currentAssessment.vacancies;
      if (!qualityAcceptable) continue;
      const merit = distance.changed * 60 - Math.max(0, assessment.score - currentAssessment.score);
      if (!best || merit > bestMerit) { best = candidate; bestDistance = { ...distance, required }; bestMerit = merit; }
    }
    if (best) best.difference = bestDistance;
    return best;
  }

  return {
    POSITIONS, POSITION_LABELS, normalizeText, normalizePosition, parsePositions, parseCsv, csvEscape,
    sanitizePlayer, validateRoster, isAvailable, canPlay, positionCost, strength, normalizeLocks,
    evaluateBlockBalance, assessPlan, generatePlan, generateAlternativePlan, planSignature, planDistance,
    roleFor, changesBetween
  };
});
