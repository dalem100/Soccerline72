(() => {
  "use strict";
  const P = window.Soccer7Planner;
  const STORAGE_KEY = "soccer7-mobile-v1";
  const ALL_POSITIONS = ["GK", ...P.POSITIONS, "ALL"];
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const clone = value => JSON.parse(JSON.stringify(value));
  const state = loadState();
  let selectedMove = null;
  let drag = null;
  let pendingTap = null;
  let suppressNextClick = false;
  let reoptimizeBlockNumber = null;

  function defaultState() {
    return {
      players: [], periodGoalkeepers: [null, null, null], strict: true, plan: null, proposalNumber: 0,
      locks: {}, playedBlocks: [], proposalHistory: [], proposalIndex: -1
    };
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved || !Array.isArray(saved.players)) return defaultState();
      return {
        ...defaultState(), ...saved,
        players: saved.players.map(P.sanitizePlayer),
        locks: P.normalizeLocks(saved.locks),
        playedBlocks: Array.isArray(saved.playedBlocks) ? saved.playedBlocks.map(Number) : [],
        proposalHistory: Array.isArray(saved.proposalHistory) ? saved.proposalHistory : []
      };
    } catch (_) { return defaultState(); }
  }

  function saveState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  function uid() { return `j_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }
  function playerById(id) { return state.players.find(p => p.id === id); }
  function nameOf(id) { return playerById(id)?.name || "Poste vacant"; }
  function presentPlayers() { return state.players.filter(p => p.present); }

  function showStatus(message, error = false) {
    const box = $("#status");
    box.textContent = message;
    box.className = `status show${error ? " error" : ""}`;
    clearTimeout(showStatus.timer);
    showStatus.timer = setTimeout(() => box.classList.remove("show"), error ? 8000 : 4200);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function switchTab(id) {
    $$(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === id));
    $$(".panel").forEach(p => p.classList.toggle("active", p.id === id));
    if (id === "match") renderFirstBlockBuilder();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderAll() {
    renderRoster();
    renderKeeperSelects();
    renderFirstBlockBuilder();
    renderPlan();
    renderSummary();
    saveState();
  }

  function clearPlanning({ keepFirstBlock = false } = {}) {
    state.plan = null;
    state.proposalNumber = 0;
    state.playedBlocks = [];
    state.proposalHistory = [];
    state.proposalIndex = -1;
    if (keepFirstBlock) {
      const first = state.locks[1];
      state.locks = first ? { 1: first } : {};
    } else state.locks = {};
  }

  function renderRoster() {
    const list = $("#rosterList");
    list.textContent = "";
    const template = $("#playerCardTemplate");
    state.players.forEach(player => {
      const card = template.content.firstElementChild.cloneNode(true);
      card.dataset.id = player.id;
      card.classList.toggle("absent", !player.present);
      card.querySelector(".player-card-name").textContent = player.name || "Sans nom";
      const positions = player.positions.map(p => p === "ALL" ? "Toutes" : p).join(" · ") || "Aucune position";
      const flags = [player.present ? "Présente" : "Absente", player.goalkeeper ? "Gardienne" : null].filter(Boolean).join(" · ");
      card.querySelector(".player-card-meta").textContent = `${positions} — ${flags} — Rap. ${player.speed} / Tech. ${player.technique}`;
      card.querySelector(".edit-player").addEventListener("click", () => openPlayerDialog(player.id));
      card.querySelector(".remove-player").addEventListener("click", () => removePlayer(player.id));
      list.appendChild(card);
    });
    if (!state.players.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = "<h3>Effectif vide</h3><p>Ajoutez les joueuses une à une ou importez un CSV.</p>";
      list.appendChild(empty);
    }
    const count = presentPlayers().length;
    $("#rosterCount").textContent = `${count} présente${count > 1 ? "s" : ""}`;
    $("#strictPositions").checked = state.strict;
  }

  function renderKeeperSelects() {
    const eligible = state.players.filter(p => p.present && (p.goalkeeper || p.positions.includes("GK") || p.positions.includes("ALL")));
    for (let i = 0; i < 3; i += 1) {
      const select = $(`#keeper${i + 1}`), current = state.periodGoalkeepers[i];
      select.textContent = "";
      select.add(new Option("Choix automatique", ""));
      eligible.forEach(p => select.add(new Option(`${p.name} — Rap. ${p.speed} / Tech. ${p.technique}`, p.id)));
      select.value = eligible.some(p => p.id === current) ? current : "";
    }
  }

  function openPlayerDialog(id = null) {
    const player = id ? playerById(id) : P.sanitizePlayer({ id: uid(), name: "", positions: [], speed: 3, technique: 3, present: true, goalkeeper: false });
    $("#playerDialogTitle").textContent = id ? "Modifier la joueuse" : "Ajouter une joueuse";
    $("#playerId").value = id || "";
    $("#playerName").value = player.name;
    $("#playerSpeed").value = player.speed;
    $("#playerTechnique").value = player.technique;
    $("#playerPresent").checked = player.present;
    $("#playerGoalkeeper").checked = player.goalkeeper;
    const checks = $("#positionChecks");
    checks.textContent = "";
    ALL_POSITIONS.forEach(pos => {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox"; input.value = pos; input.checked = player.positions.includes(pos);
      input.addEventListener("change", () => {
        if (pos === "ALL" && input.checked) checks.querySelectorAll("input:not([value='ALL'])").forEach(c => { c.checked = false; });
        if (pos !== "ALL" && input.checked) checks.querySelector("input[value='ALL']").checked = false;
      });
      label.append(input, document.createTextNode(pos === "ALL" ? "Toutes" : `${pos} — ${P.POSITION_LABELS[pos]}`));
      checks.appendChild(label);
    });
    $("#playerDialog").showModal();
    setTimeout(() => $("#playerName").focus(), 50);
  }

  function savePlayerFromDialog(event) {
    event.preventDefault();
    const existingId = $("#playerId").value;
    const player = P.sanitizePlayer({
      id: existingId || uid(), name: $("#playerName").value,
      positions: $$("#positionChecks input:checked").map(i => i.value),
      speed: $("#playerSpeed").value, technique: $("#playerTechnique").value,
      present: $("#playerPresent").checked, goalkeeper: $("#playerGoalkeeper").checked,
      unavailableFrom: existingId ? playerById(existingId)?.unavailableFrom : 7
    });
    if (!player.name) return showStatus("Le nom est obligatoire.", true);
    if (player.present && !player.positions.length) return showStatus("Choisissez au moins une position.", true);
    if (state.players.some(p => p.id !== existingId && P.normalizeText(p.name) === P.normalizeText(player.name))) return showStatus("Ce nom existe déjà dans l’effectif.", true);
    const index = state.players.findIndex(p => p.id === existingId);
    if (index >= 0) state.players[index] = player; else state.players.push(player);
    clearPlanning();
    $("#playerDialog").close();
    renderAll();
  }

  function removePlayer(id) {
    const player = playerById(id);
    if (!player || !confirm(`Retirer ${player.name} de l’effectif?`)) return;
    state.players = state.players.filter(p => p.id !== id);
    state.periodGoalkeepers = state.periodGoalkeepers.map(g => g === id ? null : g);
    clearPlanning();
    renderAll();
  }

  function loadExample() {
    if (state.players.length && !confirm("Remplacer l’effectif actuel par l’exemple?")) return;
    const rows = [
      ["Ana", ["GK", "DG"], 4, 3.5, true], ["Béa", ["GK", "DD"], 3.5, 4, true],
      ["Chloé", ["GK", "MC"], 3, 4, true], ["Dalia", ["DG", "MG"], 4, 3, false],
      ["Emma", ["DD", "MD"], 4, 3.5, false], ["Fatou", ["MG", "MC"], 3.5, 4, false],
      ["Gabrielle", ["MC", "MD"], 3, 4.5, false], ["Hana", ["AP", "MG"], 4.5, 3.5, false],
      ["Inès", ["AP", "MD"], 4, 4, false], ["Jade", ["ALL"], 3.5, 3.5, false]
    ];
    state.players = rows.map((r, i) => P.sanitizePlayer({ id: `ex_${i + 1}`, name: r[0], positions: r[1], speed: r[2], technique: r[3], goalkeeper: r[4], present: true }));
    state.periodGoalkeepers = ["ex_1", "ex_2", "ex_3"];
    clearPlanning(); renderAll(); showStatus("Effectif d’exemple chargé.");
  }

  function getLock(blockNumber) {
    if (!state.locks[blockNumber]) state.locks[blockNumber] = { goalkeeperId: null, assignments: {}, bench: [] };
    return state.locks[blockNumber];
  }

  function removePlayerFromLock(blockNumber, id) {
    const lock = getLock(blockNumber);
    if (lock.goalkeeperId === id) lock.goalkeeperId = null;
    Object.keys(lock.assignments).forEach(pos => { if (lock.assignments[pos] === id) delete lock.assignments[pos]; });
    lock.bench = lock.bench.filter(playerId => playerId !== id);
  }

  function lockPlayer(blockNumber, role, id) {
    removePlayerFromLock(blockNumber, id);
    const lock = getLock(blockNumber);
    if (role === "GK") lock.goalkeeperId = id;
    else if (role === "Banc") lock.bench = [...new Set([...lock.bench, id])];
    else lock.assignments[role] = id;
  }

  function isLocked(blockNumber, role, id) {
    const lock = state.locks[blockNumber];
    if (!lock) return false;
    if (role === "GK") return lock.goalkeeperId === id;
    if (role === "Banc") return lock.bench?.includes(id);
    return lock.assignments?.[role] === id;
  }

  function tokenFor(id, sourceKind, blockNumber, role, locked = false) {
    const player = playerById(id);
    if (!player) return document.createTextNode("");
    const token = document.createElement("div");
    token.className = `player-token${locked ? " locked" : ""}${selectedMove?.playerId === id && selectedMove?.blockNumber === blockNumber ? " selected" : ""}`;
    token.dataset.playerId = id; token.dataset.sourceKind = sourceKind; token.dataset.block = String(blockNumber); token.dataset.role = role;
    token.tabIndex = 0; token.setAttribute("role", "button");
    token.setAttribute("aria-label", `${player.name}, ${role}${locked ? ", verrouillée" : ""}`);
    const name = document.createElement("span"); name.textContent = player.name;
    token.appendChild(name); return token;
  }

  function createPosition(role, id, blockNumber, sourceKind) {
    const box = document.createElement("div");
    box.className = `position pos-${role}${id ? "" : " vacant"} drop-target`;
    box.dataset.dropKind = "position"; box.dataset.block = String(blockNumber); box.dataset.role = role; box.tabIndex = 0;
    const label = document.createElement("strong"); label.textContent = role;
    box.appendChild(label);
    if (id) box.appendChild(tokenFor(id, sourceKind, blockNumber, role, isLocked(blockNumber, role, id) || state.playedBlocks.includes(blockNumber)));
    else { const name = document.createElement("span"); name.textContent = "Poste vacant"; box.appendChild(name); }
    return box;
  }

  function renderFirstBlockBuilder() {
    const field = $("#firstBlockField"), pool = $("#firstBlockPool");
    if (!field || !pool) return;
    field.textContent = ""; pool.textContent = "";
    const lock = getLock(1);
    const assigned = new Set([lock.goalkeeperId, ...Object.values(lock.assignments || {})].filter(Boolean));
    [...P.POSITIONS, "GK"].forEach(role => {
      const id = role === "GK" ? lock.goalkeeperId : lock.assignments?.[role];
      field.appendChild(createPosition(role, id, 1, "builder"));
    });
    presentPlayers().filter(player => player.unavailableFrom > 1 && !assigned.has(player.id)).forEach(player => {
      pool.appendChild(tokenFor(player.id, "builder", 1, "Banc", lock.bench?.includes(player.id)));
    });
    if (!pool.children.length) pool.textContent = presentPlayers().length ? "Toutes les joueuses sont placées." : "Ajoutez d’abord des joueuses à l’effectif.";
  }

  function planInput({ startBlock = 1, preservedBlocks = [], fixedBlocks = [] } = {}) {
    state.strict = $("#strictPositions").checked;
    state.periodGoalkeepers = [1, 2, 3].map(i => $(`#keeper${i}`).value || null);
    return { players: state.players, periodGoalkeepers: state.periodGoalkeepers, strict: state.strict, startBlock, preservedBlocks, fixedBlocks, locks: state.locks };
  }

  function rememberProposal(plan) {
    if (state.proposalIndex < state.proposalHistory.length - 1) state.proposalHistory = state.proposalHistory.slice(0, state.proposalIndex + 1);
    state.proposalHistory.push(clone(plan));
    if (state.proposalHistory.length > 12) state.proposalHistory.shift();
    state.proposalIndex = state.proposalHistory.length - 1;
  }

  function generate(startBlock = 1, preservedBlocks = [], fixedBlocks = []) {
    try {
      state.plan = P.generatePlan({ ...planInput({ startBlock, preservedBlocks, fixedBlocks }), seed: Date.now() });
      state.proposalNumber = (state.proposalNumber || 0) + 1;
      rememberProposal(state.plan);
      renderAll(); switchTab("match");
      const assessment = state.plan.assessment;
      showStatus(assessment.satisfactory ? `Proposition ${state.proposalNumber} générée et équilibrée.` : `Proposition ${state.proposalNumber} générée. Certaines contraintes réduisent l’équilibre; consultez les avertissements.`, !assessment.satisfactory);
      return true;
    } catch (error) {
      showStatus(`${error.message}\nConseil : vérifiez la couverture de chaque poste, les verrouillages ou désactivez « Positions strictes ».`, true);
      return false;
    }
  }

  function regenerateAlternative() {
    if (!state.plan) return;
    const startBlock = Number($("#regenerateFromBlock").value) || 1;
    const fixedBlocks = [...new Set([...state.playedBlocks, ...Array.from({ length: startBlock - 1 }, (_, i) => i + 1)])];
    try {
      const candidate = P.generateAlternativePlan({ ...planInput({ startBlock, preservedBlocks: state.plan.blocks, fixedBlocks }), fixedBlocks }, state.plan, { maxAttempts: 300, seedBase: Date.now(), minDifferenceRatio: .24 });
      if (!candidate) {
        showStatus("Aucune proposition suffisamment différente et aussi équilibrée n’a été trouvée avec les disponibilités, positions et verrouillages actuels.", true);
        return;
      }
      state.plan = candidate; state.proposalNumber = (state.proposalNumber || 1) + 1; rememberProposal(candidate);
      renderAll(); switchTab("match");
      showStatus(`Proposition ${state.proposalNumber}: ${candidate.difference.changed} affectations modifiées sur ${candidate.difference.editable}, sans dégrader sensiblement l’équilibre.`);
    } catch (error) { showStatus(`${error.message}\nImpossible de produire une autre proposition avec les contraintes actuelles.`, true); }
  }

  function refreshPlanMetrics() {
    if (!state.plan) return;
    const counts = Object.fromEntries(state.players.map(p => [p.id, 0]));
    state.plan.blocks.forEach((block, index) => {
      Object.values(block.assignments || {}).filter(Boolean).forEach(id => { if (id in counts) counts[id] += 1; });
      block.balance = P.evaluateBlockBalance(block.assignments, block.goalkeeperId, state.players, block.availableIds || []);
      block.repeatBench = index ? (block.bench || []).filter(id => state.plan.blocks[index - 1].bench?.includes(id)) : [];
    });
    state.plan.fieldCounts = counts;
    state.plan.assessment = P.assessPlan(state.plan, state.players);
  }

  function renderPlan() {
    const hasPlan = Boolean(state.plan?.blocks?.length);
    $("#noPlan").hidden = hasPlan;
    $("#planArea").hidden = !hasPlan;
    if (!hasPlan) return;
    $("#proposalNumber").textContent = `Proposition ${state.proposalNumber || 1}`;
    const blocks = $("#blocks"), jumps = $("#blockJump");
    blocks.textContent = ""; jumps.textContent = "";
    state.plan.blocks.forEach(block => {
      const jump = document.createElement("button"); jump.textContent = `Bloc ${block.number}`;
      jump.addEventListener("click", () => document.querySelector(`#block-${block.number}`).scrollIntoView({ behavior: "smooth" }));
      jumps.appendChild(jump);
      const card = document.createElement("article");
      card.className = `block-card${state.playedBlocks.includes(block.number) ? " played" : ""}`; card.id = `block-${block.number}`;
      const head = document.createElement("div"); head.className = "block-head";
      const title = document.createElement("div"); title.innerHTML = `<p>Période ${block.period}</p><h3>Bloc ${block.number}</h3>`;
      const stateLabel = document.createElement("span"); stateLabel.className = "block-state";
      stateLabel.textContent = state.playedBlocks.includes(block.number) ? "JOUÉ · CONSERVÉ" : Object.keys(state.locks[block.number]?.assignments || {}).length || state.locks[block.number]?.goalkeeperId ? "AJUSTÉ · VERROUILLÉ" : `${block.availableIds.length} DISPO.`;
      head.append(title, stateLabel);
      const field = document.createElement("div"); field.className = "field interactive-field"; field.dataset.block = String(block.number);
      [...P.POSITIONS, "GK"].forEach(role => field.appendChild(createPosition(role, role === "GK" ? block.goalkeeperId : block.assignments[role], block.number, "plan")));
      const balance = document.createElement("div"); balance.className = "balance-row";
      balance.innerHTML = `<span class="balance-pill">Rapidité ${block.balance?.avgSpeed ?? "—"}</span><span class="balance-pill">Technique ${block.balance?.avgTechnique ?? "—"}</span>`;
      (block.balance?.warnings || []).forEach(text => { const pill = document.createElement("span"); pill.className = "balance-pill warning"; pill.textContent = text; balance.appendChild(pill); });
      const bench = document.createElement("div"); bench.className = "bench drop-target"; bench.dataset.dropKind = "bench"; bench.dataset.block = String(block.number); bench.tabIndex = 0;
      const h4 = document.createElement("h4"); h4.textContent = "Banc"; const benchList = document.createElement("div"); benchList.className = "bench-list";
      if (!block.bench.length) benchList.textContent = "Aucune remplaçante";
      block.bench.forEach(id => benchList.appendChild(tokenFor(id, "plan", block.number, "Banc", isLocked(block.number, "Banc", id) || state.playedBlocks.includes(block.number))));
      bench.append(h4, benchList);
      const actions = document.createElement("div"); actions.className = "block-actions no-print";
      const reoptimize = document.createElement("button"); reoptimize.textContent = "Réoptimiser"; reoptimize.disabled = state.playedBlocks.includes(block.number); reoptimize.addEventListener("click", () => openReoptimize(block.number));
      const played = document.createElement("button"); played.textContent = state.playedBlocks.includes(block.number) ? "Rouvrir le bloc" : "Marquer joué"; played.addEventListener("click", () => togglePlayed(block.number));
      const unlock = document.createElement("button"); unlock.textContent = "Déverrouiller"; unlock.disabled = state.playedBlocks.includes(block.number) || !state.locks[block.number]; unlock.addEventListener("click", () => { delete state.locks[block.number]; renderAll(); showStatus(`Bloc ${block.number} déverrouillé.`); });
      actions.append(reoptimize, played, unlock);
      card.append(head, field, balance, bench, actions); blocks.appendChild(card);
    });
    renderWarningsAndQuality(); renderInjuryControls(); renderRegenerationControls(); renderPrintLayout();
  }

  function printPosition(block, role) {
    const position = document.createElement("div");
    position.className = `print-position print-${role.toLowerCase()}`;
    const label = document.createElement("strong"); label.textContent = role;
    const name = document.createElement("span"); name.textContent = nameOf(role === "GK" ? block.goalkeeperId : block.assignments?.[role]);
    position.append(label, name);
    return position;
  }

  function printBlock(block) {
    const card = document.createElement("section"); card.className = "print-block";
    const title = document.createElement("h3"); title.textContent = `Bloc ${block.number}`;
    const lineup = document.createElement("div"); lineup.className = "print-lineup";
    [...P.POSITIONS, "GK"].forEach(role => lineup.appendChild(printPosition(block, role)));
    const bench = document.createElement("p"); bench.className = "print-bench";
    const benchNames = (block.bench || []).map(nameOf);
    const benchLabel = document.createElement("strong"); benchLabel.textContent = "Banc : ";
    bench.append(benchLabel, document.createTextNode(benchNames.length ? benchNames.join(" · ") : "Aucune remplaçante"));
    card.append(title, lineup, bench);
    return card;
  }

  function printChanges(before, after) {
    const group = document.createElement("section"); group.className = "print-change-group";
    const title = document.createElement("h4"); title.textContent = `Bloc ${before.number} → Bloc ${after.number}`;
    const list = document.createElement("ul");
    ["GK", ...P.POSITIONS].forEach(role => {
      const oldId = role === "GK" ? before.goalkeeperId : before.assignments?.[role];
      const newId = role === "GK" ? after.goalkeeperId : after.assignments?.[role];
      if (oldId === newId) return;
      const item = document.createElement("li");
      item.textContent = `${role} : ${nameOf(newId)} remplace ${nameOf(oldId)}`;
      list.appendChild(item);
    });
    if (!list.children.length) {
      const item = document.createElement("li"); item.textContent = "Aucun changement"; list.appendChild(item);
    }
    group.append(title, list);
    return group;
  }

  function renderPrintLayout() {
    const layout = $("#printLayout");
    if (!layout || !state.plan?.blocks?.length) return;
    layout.textContent = "";
    const heading = document.createElement("header"); heading.className = "print-title";
    const title = document.createElement("h1"); title.textContent = "Alignements Soccer 7 - 3 périodes";
    const subtitle = document.createElement("p"); subtitle.textContent = `Proposition ${state.proposalNumber || 1}`;
    heading.append(title, subtitle); layout.appendChild(heading);
    for (let period = 1; period <= 3; period += 1) {
      const firstIndex = (period - 1) * 2;
      const first = state.plan.blocks[firstIndex], second = state.plan.blocks[firstIndex + 1];
      if (!first || !second) continue;
      const periodSection = document.createElement("section"); periodSection.className = "print-period";
      const periodTitle = document.createElement("h2"); periodTitle.textContent = `Période ${period}`;
      const grid = document.createElement("div"); grid.className = "print-period-grid";
      const changes = document.createElement("div"); changes.className = "print-changes";
      changes.appendChild(printChanges(first, second));
      if (state.plan.blocks[firstIndex + 2]) changes.appendChild(printChanges(second, state.plan.blocks[firstIndex + 2]));
      grid.append(printBlock(first), printBlock(second), changes);
      periodSection.append(periodTitle, grid); layout.appendChild(periodSection);
    }
  }

  function renderWarningsAndQuality() {
    const warningBox = $("#warnings"); warningBox.textContent = "";
    const assessment = state.plan.assessment || P.assessPlan(state.plan, state.players);
    const quality = document.createElement("div"); quality.className = `quality-card${assessment.satisfactory ? "" : " warning"}`;
    quality.innerHTML = `<strong>${assessment.satisfactory ? "Équilibre satisfaisant" : "Équilibre à vérifier"}</strong><br>Écart aux cibles de temps au champ : ${assessment.fairnessDeviation} · alertes rapidité/technique : ${assessment.balanceWarnings}`;
    if (!assessment.satisfactory && state.locks[1] && (state.locks[1].goalkeeperId || Object.keys(state.locks[1].assignments || {}).length || state.locks[1].bench?.length)) {
      const actions = document.createElement("div"); actions.className = "quality-actions";
      const keep = document.createElement("button"); keep.textContent = "Conserver mon bloc 1"; keep.addEventListener("click", () => showStatus("Le premier bloc reste fixé. La proposition actuelle est conservée."));
      const allow = document.createElement("button"); allow.className = "primary"; allow.textContent = "Autoriser la modification du bloc 1";
      allow.addEventListener("click", () => {
        if (!confirm("Autoriser la modification des placements manuels du bloc 1 pour rechercher un meilleur équilibre?")) return;
        delete state.locks[1]; generate(1, state.plan.blocks, state.playedBlocks);
      });
      actions.append(keep, allow); quality.appendChild(actions);
    }
    warningBox.appendChild(quality);
    const currentWarnings = [...(state.plan.warnings || [])];
    state.plan.blocks.forEach(block => (block.balance?.warnings || []).forEach(text => currentWarnings.push(`Bloc ${block.number}: ${text}`)));
    [...new Set(currentWarnings)].forEach(text => { const item = document.createElement("div"); item.className = "warning"; item.textContent = text; warningBox.appendChild(item); });
  }

  function fillBlockSelect(select, fallback = 1) {
    const current = Number(select.value) || fallback; select.textContent = "";
    for (let i = 1; i <= 6; i += 1) select.add(new Option(`Bloc ${i}`, String(i)));
    select.value = String(Math.max(1, Math.min(6, current)));
  }
  function renderRegenerationControls() { fillBlockSelect($("#regenerateFromBlock"), 1); }

  function renderInjuryControls() {
    const select = $("#injuredPlayer"), previous = select.value; select.textContent = "";
    state.players.filter(p => p.present && p.unavailableFrom > 1).forEach(p => select.add(new Option(p.name, p.id)));
    if ([...select.options].some(o => o.value === previous)) select.value = previous;
    fillBlockSelect($("#injuryBlock"), 1);
    const list = $("#unavailableList"); list.textContent = "";
    state.players.filter(p => p.present && p.unavailableFrom <= 6).forEach(p => {
      const chip = document.createElement("span"); chip.className = "unavailable-chip"; chip.append(document.createTextNode(`${p.name} — dès B${p.unavailableFrom}`));
      const restore = document.createElement("button"); restore.textContent = "Réintégrer"; restore.addEventListener("click", () => restorePlayer(p.id));
      chip.appendChild(restore); list.appendChild(chip);
    });
  }

  function applyInjury() {
    if (!state.plan) return;
    const id = $("#injuredPlayer").value, block = Number($("#injuryBlock").value), player = playerById(id);
    if (!player) return showStatus("Sélectionnez une joueuse.", true);
    const oldUnavailable = player.unavailableFrom, oldPlan = state.plan, oldLocks = clone(state.locks);
    player.unavailableFrom = Math.min(oldUnavailable, block);
    for (let b = block; b <= 6; b += 1) removePlayerFromLock(b, id);
    const fixed = [...new Set([...state.playedBlocks.filter(n => n < block), ...Array.from({ length: block - 1 }, (_, i) => i + 1)])];
    if (!generate(block, oldPlan.blocks, fixed)) { player.unavailableFrom = oldUnavailable; state.plan = oldPlan; state.locks = oldLocks; saveState(); }
  }

  function restorePlayer(id) {
    const player = playerById(id); if (!player || !state.plan) return;
    const startBlock = Number($("#injuryBlock").value) || 1, old = player.unavailableFrom, oldPlan = state.plan;
    player.unavailableFrom = 7;
    const fixed = [...new Set([...state.playedBlocks.filter(n => n < startBlock), ...Array.from({ length: startBlock - 1 }, (_, i) => i + 1)])];
    if (!generate(startBlock, oldPlan.blocks, fixed)) { player.unavailableFrom = old; state.plan = oldPlan; saveState(); }
  }

  function togglePlayed(blockNumber) {
    if (state.playedBlocks.includes(blockNumber)) { state.playedBlocks = state.playedBlocks.filter(n => n !== blockNumber); showStatus(`Bloc ${blockNumber} rouvert.`); }
    else { state.playedBlocks = [...state.playedBlocks, blockNumber].sort((a, b) => a - b); showStatus(`Bloc ${blockNumber} marqué joué; il sera conservé.`); }
    renderAll();
  }

  function openReoptimize(blockNumber) { reoptimizeBlockNumber = blockNumber; $("#reoptimizeDialog").showModal(); }

  function runReoptimization(mode) {
    $("#reoptimizeDialog").close();
    if (!state.plan || !reoptimizeBlockNumber) return;
    const current = reoptimizeBlockNumber;
    let fixed;
    if (mode === "block") fixed = [1,2,3,4,5,6].filter(n => n !== current);
    else if (mode === "following") fixed = [1,2,3,4,5,6].filter(n => n <= current);
    else fixed = [1,2,3,4,5,6].filter(n => n < current);
    fixed = [...new Set([...fixed, ...state.playedBlocks])];
    const oldPlan = state.plan;
    try {
      const candidate = P.generatePlan({ ...planInput({ startBlock: 1, preservedBlocks: oldPlan.blocks, fixedBlocks: fixed }), seed: Date.now() });
      state.plan = candidate; state.proposalNumber += 1; rememberProposal(candidate); renderAll();
      showStatus("Réoptimisation terminée. Les joueuses verrouillées et les blocs joués ont été conservés.");
    } catch (error) { state.plan = oldPlan; showStatus(error.message, true); }
  }

  function rolePlayer(block, role) { return role === "GK" ? block.goalkeeperId : role === "Banc" ? null : block.assignments[role]; }
  function removeFromBlock(block, id) {
    if (block.goalkeeperId === id) block.goalkeeperId = null;
    P.POSITIONS.forEach(pos => { if (block.assignments[pos] === id) block.assignments[pos] = null; });
    block.bench = block.bench.filter(playerId => playerId !== id);
  }
  function assignInBlock(block, role, id) {
    removeFromBlock(block, id);
    if (role === "GK") block.goalkeeperId = id;
    else if (role === "Banc") block.bench = [...new Set([...block.bench, id])];
    else block.assignments[role] = id;
  }

  function allowedAtRole(id, role) {
    const player = playerById(id);
    return role === "Banc" || !state.strict || P.canPlay(player, role, true);
  }

  function askOccupied(movingId, occupantId) {
    $("#occupiedText").textContent = `${nameOf(movingId)} est déplacée sur la position de ${nameOf(occupantId)}. Que voulez-vous faire?`;
    $("#occupiedDialog").showModal();
    return new Promise(resolve => {
      const finish = choice => { $("#occupiedDialog").close(); resolve(choice); };
      $("#occupiedSwap").onclick = () => finish("swap");
      $("#occupiedBench").onclick = () => finish("bench");
      $("#occupiedCancel").onclick = () => finish("cancel");
    });
  }

  async function moveBuilder(source, target) {
    const id = source.playerId, lock = getLock(1);
    if (target.kind === "pool" || target.role === "Banc") { removePlayerFromLock(1, id); renderAll(); return; }
    if (!allowedAtRole(id, target.role)) return showStatus(`${nameOf(id)} n’est pas autorisée au poste ${target.role} en mode strict.`, true);
    const occupant = target.role === "GK" ? lock.goalkeeperId : lock.assignments[target.role];
    if (occupant && occupant !== id) {
      const choice = await askOccupied(id, occupant); if (choice === "cancel") return;
      const oldRole = source.role;
      removePlayerFromLock(1, id); removePlayerFromLock(1, occupant); lockPlayer(1, target.role, id);
      if (choice === "swap" && oldRole && oldRole !== "Banc") {
        if (!allowedAtRole(occupant, oldRole)) {
          lockPlayer(1, target.role, occupant);
          lockPlayer(1, oldRole, id);
          return showStatus(`${nameOf(occupant)} ne peut pas être échangée vers le poste ${oldRole} en mode strict.`, true);
        }
        lockPlayer(1, oldRole, occupant);
      } else if (choice === "bench") lockPlayer(1, "Banc", occupant);
    } else lockPlayer(1, target.role, id);
    renderAll();
  }

  async function movePlan(source, target) {
    const blockNumber = source.blockNumber;
    if (target.blockNumber !== blockNumber) return showStatus("Déplacez la joueuse à l’intérieur du même bloc.", true);
    if (state.playedBlocks.includes(blockNumber)) return showStatus("Ce bloc est marqué joué et ne peut pas être modifié.", true);
    const block = state.plan.blocks[blockNumber - 1], id = source.playerId;
    if (target.kind === "bench" || target.role === "Banc") {
      assignInBlock(block, "Banc", id); lockPlayer(blockNumber, "Banc", id); refreshPlanMetrics(); renderAll();
      return showStatus("Joueuse placée sur le banc. Utilisez Réoptimiser pour remplir le poste libéré.");
    }
    if (!allowedAtRole(id, target.role)) return showStatus(`${nameOf(id)} n’est pas autorisée au poste ${target.role} en mode strict.`, true);
    const occupant = rolePlayer(block, target.role);
    if (occupant && occupant !== id) {
      const choice = await askOccupied(id, occupant); if (choice === "cancel") return;
      const oldRole = source.role;
      removeFromBlock(block, id); removeFromBlock(block, occupant); removePlayerFromLock(blockNumber, id); removePlayerFromLock(blockNumber, occupant);
      assignInBlock(block, target.role, id); lockPlayer(blockNumber, target.role, id);
      if (choice === "swap" && oldRole !== "Banc") {
        if (!allowedAtRole(occupant, oldRole)) {
          assignInBlock(block, target.role, occupant); lockPlayer(blockNumber, target.role, occupant);
          assignInBlock(block, oldRole, id); lockPlayer(blockNumber, oldRole, id);
          refreshPlanMetrics(); renderAll();
          return showStatus(`${nameOf(occupant)} ne peut pas être échangée vers le poste ${oldRole} en mode strict.`, true);
        }
        assignInBlock(block, oldRole, occupant); lockPlayer(blockNumber, oldRole, occupant);
      } else { assignInBlock(block, "Banc", occupant); lockPlayer(blockNumber, "Banc", occupant); }
    } else { removeFromBlock(block, id); assignInBlock(block, target.role, id); lockPlayer(blockNumber, target.role, id); }
    refreshPlanMetrics(); renderAll();
  }

  function sourceFromToken(token) { return { playerId: token.dataset.playerId, sourceKind: token.dataset.sourceKind, blockNumber: Number(token.dataset.block), role: token.dataset.role }; }
  function targetFromElement(element) {
    const target = element?.closest?.("[data-drop-kind]");
    if (!target) return null;
    return { kind: target.dataset.dropKind, blockNumber: Number(target.dataset.block), role: target.dataset.role || "Banc" };
  }
  function resolveMove(source, target) { if (!source || !target) return; return source.sourceKind === "builder" ? moveBuilder(source, target) : movePlan(source, target); }

  function pointerDown(event) {
    const token = event.target.closest(".player-token");
    if (!token || event.button > 0) return;
    const source = sourceFromToken(token);
    if (selectedMove && (selectedMove.playerId !== source.playerId || selectedMove.blockNumber !== source.blockNumber)) {
      const target = targetFromElement(token);
      if (target) { event.preventDefault(); pendingTap = { source: selectedMove, target, pointerId: event.pointerId }; return; }
    }
    if (source.sourceKind === "plan" && state.playedBlocks.includes(source.blockNumber)) return;
    drag = { source, token, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
    token.classList.add("drag-source");
    token.setPointerCapture?.(event.pointerId);
  }
  function pointerMove(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > (event.pointerType === "touch" ? 5 : 7)) {
      drag.moved = true;
      document.body.classList.add("dragging-player");
      navigator.vibrate?.(18);
    }
    if (!drag.moved) return;
    event.preventDefault();
    const ghost = $("#dragGhost"); ghost.textContent = nameOf(drag.source.playerId); ghost.classList.add("active"); ghost.style.left = `${event.clientX}px`; ghost.style.top = `${Math.max(28, event.clientY - 54)}px`;
    $$(".drop-active").forEach(el => el.classList.remove("drop-active"));
    document.elementFromPoint(event.clientX, event.clientY)?.closest?.("[data-drop-kind]")?.classList.add("drop-active");
  }
  function pointerUp(event) {
    if (pendingTap && pendingTap.pointerId === event.pointerId) {
      const move = pendingTap; pendingTap = null; selectedMove = null; suppressNextClick = true; resolveMove(move.source, move.target); return;
    }
    if (!drag) {
      if (selectedMove && !event.target.closest?.(".player-token")) {
        const target = targetFromElement(event.target);
        if (target) { const source = selectedMove; selectedMove = null; resolveMove(source, target); }
      }
      return;
    }
    if (drag.pointerId !== event.pointerId) return;
    const current = drag; drag = null; current.token?.classList.remove("drag-source"); document.body.classList.remove("dragging-player"); $("#dragGhost").classList.remove("active"); $$(".drop-active").forEach(el => el.classList.remove("drop-active"));
    if (current.moved) {
      suppressNextClick = true;
      const target = targetFromElement(document.elementFromPoint(event.clientX, event.clientY));
      if (target) { navigator.vibrate?.(12); resolveMove(current.source, target); }
      else { selectedMove = current.source; renderFirstBlockBuilder(); renderPlan(); showStatus("Joueuse sélectionnée. Touchez maintenant une position ou le banc."); }
      return;
    }
    selectedMove = selectedMove?.playerId === current.source.playerId && selectedMove?.blockNumber === current.source.blockNumber ? null : current.source;
    renderFirstBlockBuilder(); renderPlan();
  }
  function targetClick(event) {
    if (!selectedMove) return;
    const clickedToken = event.target.closest(".player-token");
    if (clickedToken) {
      const clickedSource = sourceFromToken(clickedToken);
      if (clickedSource.playerId === selectedMove.playerId && clickedSource.blockNumber === selectedMove.blockNumber) return;
    }
    const target = targetFromElement(event.target); if (!target) return;
    const source = selectedMove; selectedMove = null; resolveMove(source, target);
  }

  function renderSummary() {
    const hasPlan = Boolean(state.plan?.blocks?.length);
    $("#summaryEmpty").hidden = hasPlan; $("#summaryArea").hidden = !hasPlan;
    if (!hasPlan) return;
    const table = $("#summaryTable"); table.textContent = "";
    const thead = document.createElement("thead"), hr = document.createElement("tr");
    ["Joueuse", "Rap.", "Tech.", "Champ", "Cible", "Écart", "B1", "B2", "B3", "B4", "B5", "B6"].forEach(h => { const th = document.createElement("th"); th.textContent = h; hr.appendChild(th); });
    thead.appendChild(hr); const tbody = document.createElement("tbody");
    state.players.filter(p => p.present).forEach(player => {
      const tr = document.createElement("tr"), values = [player.name, player.speed, player.technique, state.plan.fieldCounts[player.id] || 0, state.plan.fieldTargets[player.id] || 0, (state.plan.fieldCounts[player.id] || 0) - (state.plan.fieldTargets[player.id] || 0), ...state.plan.blocks.map(b => P.roleFor(b, player.id))];
      values.forEach(value => { const td = document.createElement("td"); td.textContent = value; tr.appendChild(td); }); tbody.appendChild(tr);
    });
    table.append(thead, tbody);
    const changes = $("#changesList"); changes.textContent = ""; const byId = Object.fromEntries(state.players.map(p => [p.id, p]));
    for (let i = 0; i < state.plan.blocks.length - 1; i += 1) {
      const rows = P.changesBetween(state.plan.blocks[i], state.plan.blocks[i + 1], byId), card = document.createElement("article"); card.className = "change-card";
      const title = document.createElement("h4"); title.textContent = `Bloc ${i + 1} → Bloc ${i + 2}`; const ul = document.createElement("ul");
      if (!rows.length) { const li = document.createElement("li"); li.textContent = "Aucun changement"; ul.appendChild(li); }
      rows.forEach(row => { const li = document.createElement("li"); li.textContent = `${row.name}: ${row.from || "hors feuille"} → ${row.to || "hors feuille"}`; ul.appendChild(li); });
      card.append(title, ul); changes.appendChild(card);
    }
  }

  function parseCsv(text) { return P.parseCsv(text); }
  function truthy(value, defaultValue = false) { const s = P.normalizeText(value); if (!s) return defaultValue; return ["oui", "o", "yes", "y", "true", "vrai", "1", "x"].includes(s); }
  async function importCsv(file) {
    try {
      const text = typeof file.text === "function" ? await file.text() : await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error("Impossible de lire ce fichier sur l’iPhone.")); reader.readAsText(file); });
      const rows = parseCsv(text); if (rows.length < 2) throw new Error("Le CSV ne contient aucune joueuse.");
      const headers = rows[0].map(h => P.normalizeText(String(h).replace(/^\uFEFF/, "")).replace(/\s+/g, "_"));
      const find = (...names) => names.map(n => headers.indexOf(n)).find(i => i >= 0) ?? -1;
      const columns = { name: find("nom", "name"), positions: find("positions", "positions_preferees", "position"), speed: find("rapidite", "speed"), technique: find("technique"), present: find("presente", "present"), goalkeeper: find("gardienne", "goalkeeper", "gk") };
      if (columns.name < 0 || columns.positions < 0) throw new Error("Colonnes obligatoires manquantes : Nom et Positions.");
      const players = rows.slice(1).map((r, i) => P.sanitizePlayer({ id: uid() + i, name: r[columns.name], positions: r[columns.positions], speed: columns.speed >= 0 ? r[columns.speed] : 3, technique: columns.technique >= 0 ? r[columns.technique] : 3, present: columns.present >= 0 ? truthy(r[columns.present], true) : true, goalkeeper: columns.goalkeeper >= 0 ? truthy(r[columns.goalkeeper]) : false })).filter(p => p.name);
      const errors = P.validateRoster(players); if (errors.length) throw new Error(errors.join("\n"));
      if (state.players.length && !confirm("Remplacer l’effectif actuel par le CSV?")) return;
      state.players = players; state.periodGoalkeepers = [null, null, null]; clearPlanning(); renderAll(); showStatus(`${players.length} joueuse(s) importée(s).`);
    } catch (error) { showStatus(error.message, true); }
  }
  function csvEscape(value) { return P.csvEscape(value); }
  function downloadFallback(filename, content, type) { const blob = new Blob([content], { type }), url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  async function shareOrDownload(filename, content, type) {
    try { const file = new File([content], filename, { type, lastModified: Date.now() }); if (navigator.share && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: filename }); showStatus(`${filename} prêt dans la feuille de partage de l’iPhone.`); return; } }
    catch (error) { if (error?.name === "AbortError") return; }
    downloadFallback(filename, content, type); showStatus(`${filename} a été téléchargé. Ouvrez Téléchargements ou l’app Fichiers.`);
  }
  async function exportCsv() { const lines = [["Nom", "Positions", "Rapidite", "Technique", "Presente", "Gardienne"]]; state.players.forEach(p => lines.push([p.name, p.positions.join(";"), p.speed, p.technique, p.present ? "Oui" : "Non", p.goalkeeper ? "Oui" : "Non"])); await shareOrDownload("effectif_soccer7.csv", "\ufeff" + lines.map(r => r.map(csvEscape).join(",")).join("\r\n"), "text/csv;charset=utf-8"); }
  async function exportLineupCsv() {
    if (!state.plan) return showStatus("Générez d’abord un alignement.", true);
    const lines = [["Nom", "Rapidite", "Technique", "Champ", "Cible", "Ecart", "Bloc 1", "Bloc 2", "Bloc 3", "Bloc 4", "Bloc 5", "Bloc 6"]];
    state.players.filter(p => p.present).forEach(player => { const field = state.plan.fieldCounts[player.id] || 0, target = state.plan.fieldTargets[player.id] || 0; lines.push([player.name, player.speed, player.technique, field, target, field - target, ...state.plan.blocks.map(block => P.roleFor(block, player.id))]); });
    await shareOrDownload(`alignement_soccer7_${new Date().toISOString().slice(0, 10)}.csv`, "\ufeff" + lines.map(r => r.map(csvEscape).join(",")).join("\r\n"), "text/csv;charset=utf-8");
  }
  async function exportJson() { await shareOrDownload(`sauvegarde_soccer7_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 2), "application/json"); }

  function bindEvents() {
    document.addEventListener("click", event => { if (suppressNextClick) { suppressNextClick = false; event.preventDefault(); event.stopImmediatePropagation(); } }, true);
    $$(".tab").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    $$(".go-roster").forEach(b => b.addEventListener("click", () => switchTab("effectif")));
    $("#addPlayer").addEventListener("click", () => openPlayerDialog());
    $("#playerForm").addEventListener("submit", savePlayerFromDialog);
    $("#closePlayer").addEventListener("click", () => $("#playerDialog").close());
    $("#cancelPlayer").addEventListener("click", () => $("#playerDialog").close());
    $("#loadExample").addEventListener("click", loadExample);
    $("#clearRoster").addEventListener("click", () => { if (!state.players.length || confirm("Effacer tout l’effectif et l’alignement?")) { Object.assign(state, defaultState()); renderAll(); } });
    $("#strictPositions").addEventListener("change", e => { state.strict = e.target.checked; clearPlanning(); renderAll(); });
    [1,2,3].forEach(i => $(`#keeper${i}`).addEventListener("change", e => { state.periodGoalkeepers[i - 1] = e.target.value || null; clearPlanning({ keepFirstBlock: true }); renderAll(); }));
    $("#generatePlan").addEventListener("click", () => generate());
    $("#prepareFirstBlock").addEventListener("click", () => switchTab("match"));
    $("#calculateFromFirstBlock").addEventListener("click", () => generate());
    $("#resetFirstBlock").addEventListener("click", () => { delete state.locks[1]; renderAll(); showStatus("Préparation manuelle du bloc 1 réinitialisée."); });
    $("#regeneratePlan").addEventListener("click", regenerateAlternative);
    $("#applyInjury").addEventListener("click", applyInjury);
    $("#printPlan").addEventListener("click", () => { renderPrintLayout(); requestAnimationFrame(() => window.print()); });
    $("#exportCsv").addEventListener("click", exportCsv); $("#exportLineupCsv").addEventListener("click", exportLineupCsv); $("#exportJson").addEventListener("click", exportJson);
    $("#csvInput").addEventListener("change", e => { if (e.target.files[0]) importCsv(e.target.files[0]); e.target.value = ""; });
    $("#installHelp").addEventListener("click", () => $("#installDialog").showModal()); $("#closeInstall").addEventListener("click", () => $("#installDialog").close());
    $("#reoptimizeBlock").addEventListener("click", () => runReoptimization("block"));
    $("#reoptimizeFollowing").addEventListener("click", () => runReoptimization("following"));
    $("#reoptimizeRest").addEventListener("click", () => runReoptimization("rest"));
    $("#reoptimizeCancel").addEventListener("click", () => $("#reoptimizeDialog").close());
    document.addEventListener("pointerdown", pointerDown); document.addEventListener("pointermove", pointerMove, { passive: false }); document.addEventListener("pointerup", pointerUp); document.addEventListener("pointercancel", () => { drag?.token?.classList.remove("drag-source"); drag = null; pendingTap = null; document.body.classList.remove("dragging-player"); $("#dragGhost").classList.remove("active"); $$(".drop-active").forEach(el => el.classList.remove("drop-active")); });
    document.addEventListener("click", targetClick);
    document.addEventListener("keydown", event => {
      if (!["Enter", " "].includes(event.key)) return;
      const token = event.target.closest(".player-token");
      if (token) { event.preventDefault(); selectedMove = sourceFromToken(token); renderFirstBlockBuilder(); renderPlan(); return; }
      if (selectedMove && event.target.matches("[data-drop-kind]")) { event.preventDefault(); const source = selectedMove; selectedMove = null; resolveMove(source, targetFromElement(event.target)); }
    });
  }

  function registerServiceWorker() { if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {}); }
  bindEvents(); renderAll(); registerServiceWorker();
})();
