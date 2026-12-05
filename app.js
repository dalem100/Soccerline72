(() => {
  "use strict";

  const P = window.SoccerPlanner;
  const STORAGE_KEY = "soccer7-alignements-v2";
  const APP_VERSION = "2.0.0";
  const positionNames = { G: "Gardienne", DG: "Défense gauche", DC: "Défense centre", DD: "Défense droite", MG: "Milieu gauche", MC: "Milieu centre", MD: "Milieu droite" };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const cloneJson = (value) => JSON.parse(JSON.stringify(value));

  function uid() {
    return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function initialState() {
    return {
      version: APP_VERSION,
      players: [],
      strict: true,
      keeperChoices: [null, null, null],
      plan: null,
      locks: {},
      playedBlocks: [],
      proposals: [],
      proposalIndex: -1,
      lastEvaluation: null,
      lastDistance: null,
      activeTab: "effectif",
    };
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved || !Array.isArray(saved.players)) return initialState();
      return {
        ...initialState(),
        ...saved,
        players: saved.players.map((player) => ({ present: true, goalkeeper: false, positions: [], ...player })),
        locks: saved.locks || {},
        playedBlocks: saved.playedBlocks || [],
        proposals: saved.proposals || [],
      };
    } catch (_) {
      return initialState();
    }
  }

  let state = loadState();
  let deferredInstallPrompt = null;
  let selectedMove = null;
  let pendingConflict = null;
  let drag = null;

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, version: APP_VERSION }));
  }

  function announce(message, type = "success") {
    const el = $("#status");
    el.textContent = message || "";
    el.className = `status ${message ? type : ""}`;
    if (message) window.setTimeout(() => {
      if (el.textContent === message) announce("");
    }, type === "error" ? 7000 : 4500);
  }

  function presentPlayers() {
    return state.players.filter((player) => player.present !== false);
  }

  function getPlayer(id) {
    return state.players.find((player) => player.id === id) || null;
  }

  function invalidatePlan(message = "L’effectif a changé : générez un nouvel alignement.") {
    state.plan = null;
    state.proposals = [];
    state.proposalIndex = -1;
    state.playedBlocks = [];
    state.lastEvaluation = null;
    state.lastDistance = null;
    state.locks = {};
    saveState();
    announce(message, "warning");
  }

  function switchTab(name) {
    state.activeTab = name;
    $$(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === name));
    $$(".tab-panel").forEach((panel) => panel.classList.toggle("active", panel.id === `tab-${name}`));
    saveState();
    if (name === "match") renderMatch();
    if (name === "bilan") renderSummary();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function playerToken(player, context = {}) {
    const token = document.createElement("div");
    token.className = `player-token${context.locked ? " locked" : ""}${selectedMove && selectedMove.playerId === player.id && selectedMove.blockIndex === context.blockIndex ? " selected" : ""}`;
    token.dataset.playerId = player.id;
    token.dataset.sourceKind = context.sourceKind || "pool";
    if (context.blockIndex != null) token.dataset.blockIndex = String(context.blockIndex);
    if (context.position) token.dataset.position = context.position;
    token.setAttribute("role", "button");
    token.setAttribute("tabindex", "0");
    token.setAttribute("aria-label", `${player.name}${context.position ? `, ${positionNames[context.position] || context.position}` : ""}${context.locked ? ", verrouillée" : ""}`);
    const jersey = document.createElement("span");
    jersey.className = "jersey";
    jersey.textContent = player.number === "" || player.number == null ? "–" : player.number;
    const name = document.createElement("span");
    name.textContent = player.name;
    token.append(jersey, name);
    return token;
  }

  function renderRoster() {
    const list = $("#rosterList");
    list.innerHTML = "";
    $("#rosterEmpty").classList.toggle("hidden", state.players.length > 0);
    state.players.forEach((player) => {
      const row = document.createElement("div");
      row.className = `player-row${player.present ? "" : " absent"}`;
      const number = document.createElement("span");
      number.className = "player-number";
      number.textContent = player.number === "" || player.number == null ? "–" : player.number;
      const meta = document.createElement("div");
      meta.className = "player-meta";
      const strong = document.createElement("strong");
      strong.textContent = player.name;
      const small = document.createElement("small");
      small.textContent = `${player.present ? "Présente" : "Absente"} · ${player.positions.join(", ") || "Aucune position"}${player.goalkeeper ? " · Gardienne" : ""}`;
      meta.append(strong, small);
      const actions = document.createElement("div");
      actions.className = "player-actions";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.textContent = player.present ? "Absente" : "Présente";
      toggle.addEventListener("click", () => {
        player.present = !player.present;
        invalidatePlan();
        renderAll();
      });
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Modifier";
      edit.addEventListener("click", () => openPlayerDialog(player));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Supprimer";
      remove.className = "danger-outline";
      remove.addEventListener("click", () => {
        if (!confirm(`Supprimer ${player.name} ?`)) return;
        state.players = state.players.filter((item) => item.id !== player.id);
        invalidatePlan();
        renderAll();
      });
      actions.append(toggle, edit, remove);
      row.append(number, meta, actions);
      list.append(row);
    });
    const count = presentPlayers().length;
    $("#presentCount").textContent = `${count} présente${count > 1 ? "s" : ""}`;
    renderKeeperOptions();
  }

  function renderKeeperOptions() {
    const keepers = presentPlayers().filter((player) => player.goalkeeper || player.positions.includes("G"));
    [1, 2, 3].forEach((period) => {
      const select = $(`#keeper${period}`);
      const current = state.keeperChoices[period - 1];
      select.innerHTML = '<option value="">Choix automatique</option>';
      keepers.forEach((player) => {
        const option = document.createElement("option");
        option.value = player.id;
        option.textContent = player.name;
        option.selected = player.id === current;
        select.append(option);
      });
      if (current && !keepers.some((player) => player.id === current)) state.keeperChoices[period - 1] = null;
    });
  }

  function openPlayerDialog(player = null) {
    $("#playerDialogTitle").textContent = player ? "Modifier une joueuse" : "Ajouter une joueuse";
    $("#playerId").value = player ? player.id : "";
    $("#playerName").value = player ? player.name : "";
    $("#playerNumber").value = player && player.number != null ? player.number : "";
    $("#playerPresent").checked = player ? player.present !== false : true;
    $("#playerGoalkeeper").checked = player ? Boolean(player.goalkeeper) : false;
    $$("#positionChoices input").forEach((input) => { input.checked = player ? player.positions.includes(input.value) : false; });
    $("#playerDialog").showModal();
    $("#playerName").focus();
  }

  function savePlayerFromForm(event) {
    event.preventDefault();
    const id = $("#playerId").value;
    const name = $("#playerName").value.trim();
    const positions = $$("#positionChoices input:checked").map((input) => input.value);
    if (!name) return;
    if (!positions.length) {
      announce("Choisissez au moins une position.", "error");
      return;
    }
    const data = {
      id: id || uid(),
      name,
      number: $("#playerNumber").value,
      present: $("#playerPresent").checked,
      goalkeeper: $("#playerGoalkeeper").checked,
      positions,
    };
    const index = state.players.findIndex((player) => player.id === id);
    if (index >= 0) state.players[index] = data;
    else state.players.push(data);
    $("#playerDialog").close();
    invalidatePlan("Joueuse enregistrée. Générez un nouvel alignement.");
    renderAll();
  }

  function examplePlayers() {
    return [
      ["Alice", 1, ["G"], true], ["Béatrice", 2, ["DG", "MG"], false], ["Chloé", 3, ["DC", "DD"], false],
      ["Daphné", 4, ["DD", "MD"], false], ["Emma", 5, ["MG", "MC"], false], ["Florence", 6, ["MC", "DC"], false],
      ["Gabrielle", 7, ["MD", "DD"], false], ["Hélène", 8, ["DG", "DC"], false], ["Inès", 9, ["MG", "MD", "MC"], false],
      ["Jade", 10, ["DC", "MC"], false], ["Karine", 11, ["MD", "MG"], false], ["Lina", 12, ["G", "DC"], true],
    ].map(([name, number, positions, goalkeeper]) => ({ id: uid(), name, number, positions, goalkeeper, present: true }));
  }

  function lockMap(blockIndex) {
    if (!state.locks[blockIndex]) state.locks[blockIndex] = {};
    return state.locks[blockIndex];
  }

  function benchLockKey(playerId) {
    return `${P.BENCH}:${playerId}`;
  }

  function isBenchLocked(blockIndex, playerId) {
    const locks = state.locks[blockIndex] || {};
    return locks[P.BENCH] === playerId || locks[benchLockKey(playerId)] === playerId;
  }

  function removePlayerLocks(blockIndex, playerId) {
    const locks = lockMap(blockIndex);
    Object.keys(locks).forEach((key) => { if (locks[key] === playerId) delete locks[key]; });
  }

  function lockPosition(blockIndex, position, playerId) {
    removePlayerLocks(blockIndex, playerId);
    const locks = lockMap(blockIndex);
    if (position === P.BENCH) locks[benchLockKey(playerId)] = playerId;
    else locks[position] = playerId;
  }

  function assignmentForBuilder(position) {
    return (state.locks[0] || {})[position] || null;
  }

  function fieldElement(blockIndex, block, builder = false) {
    const field = document.createElement("div");
    field.className = `soccer-field${builder ? " builder-field" : ""}`;
    field.dataset.blockIndex = String(blockIndex);
    P.POSITIONS.forEach((position) => {
      const spot = document.createElement("div");
      spot.className = `field-spot drop-target ${position}`;
      spot.dataset.position = position;
      spot.dataset.blockIndex = String(blockIndex);
      spot.dataset.dropKind = "position";
      spot.tabIndex = 0;
      const id = block && block[position];
      if (id) {
        const player = getPlayer(id);
        const locked = Boolean((state.locks[blockIndex] || {})[position] === id) || state.playedBlocks.includes(blockIndex);
        if (player) spot.append(playerToken(player, { sourceKind: builder ? "builder" : "plan", blockIndex, position, locked }));
      }
      field.append(spot);
    });
    return field;
  }

  function renderBuilder() {
    const block = P.emptyBlock();
    P.POSITIONS.forEach((position) => { block[position] = assignmentForBuilder(position); });
    const field = fieldElement(0, block, true);
    const existing = $("#builderField");
    existing.replaceWith(field);
    field.id = "builderField";
    const assigned = new Set(Object.values(block).filter(Boolean));
    const pool = $("#builderPool");
    pool.innerHTML = "";
    presentPlayers().filter((player) => !assigned.has(player.id)).forEach((player) => {
      const locked = isBenchLocked(0, player.id);
      const token = playerToken(player, { sourceKind: "builder-pool", blockIndex: 0, position: P.BENCH, locked });
      if (locked) token.title = "Verrouillée sur le banc";
      pool.append(token);
    });
    if (!pool.children.length) pool.textContent = "Toutes les joueuses présentes sont placées.";
  }

  function blockBenchIds(block) {
    const onField = new Set(Object.values(block || {}).filter(Boolean));
    return presentPlayers().filter((player) => !onField.has(player.id)).map((player) => player.id);
  }

  function renderMatch() {
    renderBuilder();
    const hasPlan = Array.isArray(state.plan) && state.plan.length === 6;
    $("#noPlan").classList.toggle("hidden", hasPlan);
    $("#planControls").classList.toggle("hidden", !hasPlan);
    const grid = $("#blocksGrid");
    grid.innerHTML = "";
    if (!hasPlan) return;

    state.plan.forEach((block, blockIndex) => {
      const card = document.createElement("article");
      card.className = `card block-card${state.playedBlocks.includes(blockIndex) ? " played" : ""}`;
      const header = document.createElement("header");
      const title = document.createElement("h3");
      title.textContent = `Bloc ${blockIndex + 1}`;
      const label = document.createElement("span");
      label.className = "block-status";
      label.textContent = state.playedBlocks.includes(blockIndex) ? "JOUÉ · CONSERVÉ" : Object.keys(state.locks[blockIndex] || {}).length ? "AJUSTÉ · VERROUILLÉ" : "PRÉVU";
      header.append(title, label);
      const field = fieldElement(blockIndex, block, false);
      const bench = document.createElement("div");
      bench.className = "bench drop-target";
      bench.dataset.dropKind = "bench";
      bench.dataset.blockIndex = String(blockIndex);
      bench.tabIndex = 0;
      blockBenchIds(block).forEach((id) => {
        const player = getPlayer(id);
        if (player) bench.append(playerToken(player, { sourceKind: "plan", blockIndex, position: P.BENCH, locked: isBenchLocked(blockIndex, id) || state.playedBlocks.includes(blockIndex) }));
      });
      const actions = document.createElement("div");
      actions.className = "block-actions";
      const reoptimize = document.createElement("button");
      reoptimize.type = "button";
      reoptimize.textContent = "Réoptimiser";
      reoptimize.disabled = state.playedBlocks.includes(blockIndex);
      reoptimize.addEventListener("click", () => openReoptimize(blockIndex));
      const played = document.createElement("button");
      played.type = "button";
      played.textContent = state.playedBlocks.includes(blockIndex) ? "Rouvrir le bloc" : "Marquer joué";
      played.addEventListener("click", () => togglePlayed(blockIndex));
      const unlock = document.createElement("button");
      unlock.type = "button";
      unlock.textContent = "Déverrouiller";
      unlock.disabled = state.playedBlocks.includes(blockIndex) || !Object.keys(state.locks[blockIndex] || {}).length;
      unlock.addEventListener("click", () => {
        delete state.locks[blockIndex];
        saveState();
        renderMatch();
        announce(`Bloc ${blockIndex + 1} déverrouillé.`);
      });
      actions.append(reoptimize, played, unlock);
      card.append(header, field, bench, actions);
      grid.append(card);
    });
    renderQuality();
  }

  function renderQuality() {
    const panel = $("#qualityPanel");
    const evaluation = state.lastEvaluation || P.evaluatePlan(state.plan, presentPlayers(), { strict: state.strict, keeperChoices: state.keeperChoices });
    state.lastEvaluation = evaluation;
    const counts = Object.values(evaluation.counts || {});
    const changeText = state.lastDistance ? ` · ${state.lastDistance.changed} affectations changées (${Math.round(state.lastDistance.ratio * 100)} %)` : "";
    panel.className = `quality-panel ${evaluation.satisfactory ? "good" : "warning"}`;
    panel.innerHTML = `<strong>${evaluation.satisfactory ? "Solution équilibrée" : "Solution à vérifier"}</strong><br>Écart de temps de jeu : ${evaluation.spread} bloc${evaluation.spread > 1 ? "s" : ""} · minimum ${Math.min(...counts)} / maximum ${Math.max(...counts)}${changeText}`;
    if (!evaluation.satisfactory && Object.keys(state.locks[0] || {}).length) {
      const actions = document.createElement("div");
      actions.className = "quality-actions";
      const keep = document.createElement("button");
      keep.type = "button";
      keep.textContent = "Conserver mon bloc 1";
      keep.addEventListener("click", () => announce("Le bloc 1 demeure fixé. Le résultat actuel est conservé.", "warning"));
      const allow = document.createElement("button");
      allow.type = "button";
      allow.className = "primary";
      allow.textContent = "Autoriser la modification du bloc 1";
      allow.addEventListener("click", () => {
        if (!confirm("Autoriser l’application à modifier les placements manuels du bloc 1 pour chercher une meilleure solution ?")) return;
        delete state.locks[0];
        generate(false, true);
      });
      actions.append(keep, allow);
      panel.append(actions);
    }
  }

  function generate(alternative = false, allowFirstBlockChange = false) {
    const players = presentPlayers();
    if (players.length < 7) {
      announce("Il faut au moins 7 joueuses présentes.", "error");
      switchTab("effectif");
      return;
    }
    const previousPlan = alternative ? state.plan : null;
    const locks = cloneJson(state.locks || {});
    if (allowFirstBlockChange) delete locks[0];
    const result = P.generatePlan({
      players,
      strict: state.strict,
      keeperChoices: state.keeperChoices,
      locks,
      fixedBlocks: state.playedBlocks,
      basePlan: state.plan || [],
      previousPlan,
      attempts: alternative ? 1600 : 1000,
      minDifferenceRatio: 0.25,
      minChangedAssignments: 7,
      seed: `${Date.now()}-${state.proposals.length}-${Math.random()}`,
    });
    if (!result.ok) {
      announce(result.message, result.noAlternative ? "warning" : "error");
      if (result.noAlternative && result.bestPlan) {
        state.lastEvaluation = result.evaluation;
        state.lastDistance = result.distance;
      }
      return;
    }
    state.plan = result.plan;
    state.lastEvaluation = result.evaluation;
    state.lastDistance = result.distance;
    if (state.proposalIndex < state.proposals.length - 1) state.proposals = state.proposals.slice(0, state.proposalIndex + 1);
    state.proposals.push({ plan: P.clonePlan(result.plan), evaluation: result.evaluation, distance: result.distance, createdAt: new Date().toISOString() });
    state.proposalIndex = state.proposals.length - 1;
    saveState();
    renderAll();
    switchTab("match");
    announce(alternative && result.distance ? `Nouvelle proposition : ${result.distance.changed} affectations ont changé.` : result.message, result.evaluation.satisfactory ? "success" : "warning");
  }

  function browseProposal(direction) {
    const next = state.proposalIndex + direction;
    if (next < 0 || next >= state.proposals.length) {
      announce("Aucune autre proposition enregistrée.", "warning");
      return;
    }
    state.proposalIndex = next;
    const proposal = state.proposals[next];
    state.plan = P.clonePlan(proposal.plan);
    state.lastEvaluation = proposal.evaluation;
    state.lastDistance = proposal.distance;
    saveState();
    renderMatch();
    announce(`Proposition ${next + 1} sur ${state.proposals.length}.`);
  }

  function togglePlayed(blockIndex) {
    if (state.playedBlocks.includes(blockIndex)) {
      state.playedBlocks = state.playedBlocks.filter((value) => value !== blockIndex);
      announce(`Bloc ${blockIndex + 1} rouvert.`);
    } else {
      state.playedBlocks = [...state.playedBlocks, blockIndex].sort((a, b) => a - b);
      announce(`Bloc ${blockIndex + 1} conservé comme joué.`);
    }
    saveState();
    renderAll();
  }

  function openReoptimize(blockIndex) {
    if (state.playedBlocks.includes(blockIndex)) return;
    const dialog = $("#reoptimizeDialog");
    dialog.showModal();
    dialog.addEventListener("close", () => {
      if (["block", "following", "rest"].includes(dialog.returnValue)) runReoptimize(blockIndex, dialog.returnValue);
    }, { once: true });
  }

  function runReoptimize(blockIndex, mode) {
    const result = P.reoptimize({
      players: presentPlayers(), strict: state.strict, keeperChoices: state.keeperChoices,
      locks: state.locks, plan: state.plan, playedBlocks: state.playedBlocks,
      currentBlock: blockIndex, mode, attempts: 1200, seed: `${Date.now()}-${mode}`,
    });
    if (!result.ok) {
      announce(result.message, "error");
      return;
    }
    state.plan = result.plan;
    state.lastEvaluation = result.evaluation;
    state.lastDistance = P.planDistance(result.plan, state.proposals[state.proposalIndex]?.plan || result.plan, { locks: state.locks, fixedBlocks: state.playedBlocks });
    state.proposals.push({ plan: P.clonePlan(result.plan), evaluation: result.evaluation, distance: state.lastDistance, createdAt: new Date().toISOString() });
    state.proposalIndex = state.proposals.length - 1;
    saveState();
    renderAll();
    announce("Réoptimisation terminée. Les joueuses verrouillées et les blocs joués ont été conservés.", result.evaluation.satisfactory ? "success" : "warning");
  }

  function resolveMoveTarget(source, target) {
    if (!source || !target) return;
    const blockIndex = Number(target.blockIndex);
    if (state.playedBlocks.includes(blockIndex)) {
      announce("Ce bloc est marqué comme joué et ne peut pas être modifié.", "warning");
      return;
    }
    if (source.sourceKind.startsWith("builder")) return moveInBuilder(source, target);
    if (source.sourceKind === "plan") return moveInPlan(source, target);
  }

  function moveInBuilder(source, target) {
    const playerId = source.playerId;
    const locks = lockMap(0);
    if (target.kind === "pool" || target.kind === "bench") {
      removePlayerLocks(0, playerId);
      lockPosition(0, P.BENCH, playerId);
      saveState();
      renderBuilder();
      announce(`${getPlayer(playerId).name} est verrouillée sur le banc du bloc 1.`);
      return;
    }
    const occupant = locks[target.position];
    if (occupant && occupant !== playerId) {
      chooseConflict(getPlayer(playerId).name, getPlayer(occupant).name).then((choice) => {
        if (choice === "cancel") return;
        const oldPosition = Object.keys(locks).find((key) => locks[key] === playerId && P.POSITIONS.includes(key));
        removePlayerLocks(0, playerId);
        removePlayerLocks(0, occupant);
        locks[target.position] = playerId;
        if (choice === "swap" && oldPosition) locks[oldPosition] = occupant;
        else lockPosition(0, P.BENCH, occupant);
        saveState();
        renderBuilder();
      });
      return;
    }
    removePlayerLocks(0, playerId);
    locks[target.position] = playerId;
    saveState();
    renderBuilder();
    announce(`${getPlayer(playerId).name} est verrouillée à la position ${target.position}.`);
  }

  function moveInPlan(source, target) {
    const blockIndex = Number(source.blockIndex);
    if (Number(target.blockIndex) !== blockIndex) {
      announce("Déplacez une joueuse à l’intérieur du même bloc.", "warning");
      return;
    }
    const block = state.plan[blockIndex];
    const playerId = source.playerId;
    const sourcePosition = source.position;
    if (target.kind === "bench" || target.kind === "pool") {
      if (P.POSITIONS.includes(sourcePosition)) block[sourcePosition] = null;
      lockPosition(blockIndex, P.BENCH, playerId);
      state.lastEvaluation = P.evaluatePlan(state.plan, presentPlayers(), { strict: state.strict, keeperChoices: state.keeperChoices });
      saveState();
      renderAll();
      announce("Joueuse envoyée au banc. Utilisez Réoptimiser pour compléter la position libre.", "warning");
      return;
    }
    const occupant = block[target.position];
    if (!occupant || occupant === playerId) {
      if (P.POSITIONS.includes(sourcePosition)) block[sourcePosition] = null;
      block[target.position] = playerId;
      lockPosition(blockIndex, target.position, playerId);
      state.lastEvaluation = P.evaluatePlan(state.plan, presentPlayers(), { strict: state.strict, keeperChoices: state.keeperChoices });
      saveState();
      renderAll();
      return;
    }
    chooseConflict(getPlayer(playerId).name, getPlayer(occupant).name).then((choice) => {
      if (choice === "cancel") return;
      if (P.POSITIONS.includes(sourcePosition)) block[sourcePosition] = null;
      removePlayerLocks(blockIndex, playerId);
      removePlayerLocks(blockIndex, occupant);
      block[target.position] = playerId;
      lockPosition(blockIndex, target.position, playerId);
      if (choice === "swap") {
        if (P.POSITIONS.includes(sourcePosition)) {
          block[sourcePosition] = occupant;
          lockPosition(blockIndex, sourcePosition, occupant);
        } else lockPosition(blockIndex, P.BENCH, occupant);
      } else {
        lockPosition(blockIndex, P.BENCH, occupant);
      }
      state.lastEvaluation = P.evaluatePlan(state.plan, presentPlayers(), { strict: state.strict, keeperChoices: state.keeperChoices });
      saveState();
      renderAll();
      if (choice === "bench" && P.POSITIONS.includes(sourcePosition)) announce("La position libérée peut être complétée avec Réoptimiser.", "warning");
    });
  }

  function chooseConflict(movingName, occupantName) {
    const dialog = $("#conflictDialog");
    $("#conflictText").textContent = `${movingName} est déplacée sur la position de ${occupantName}. Que voulez-vous faire ?`;
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue || "cancel"), { once: true }));
  }

  function sourceFromToken(token) {
    return {
      playerId: token.dataset.playerId,
      sourceKind: token.dataset.sourceKind,
      blockIndex: token.dataset.blockIndex == null ? 0 : Number(token.dataset.blockIndex),
      position: token.dataset.position || P.BENCH,
    };
  }

  function targetFromElement(element) {
    const target = element && element.closest("[data-drop-kind]");
    if (!target) return null;
    return {
      kind: target.dataset.dropKind,
      blockIndex: target.dataset.blockIndex == null ? 0 : Number(target.dataset.blockIndex),
      position: target.dataset.position || P.BENCH,
    };
  }

  function onPointerDown(event) {
    const token = event.target.closest(".player-token");
    if (!token || event.button > 0) return;
    const source = sourceFromToken(token);
    if (state.playedBlocks.includes(source.blockIndex) && source.sourceKind === "plan") return;
    drag = { source, token, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false };
    token.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 7) {
      drag.moved = true;
      const ghost = $("#dragGhost");
      ghost.textContent = getPlayer(drag.source.playerId)?.name || "Joueuse";
      ghost.classList.add("active");
    }
    if (!drag.moved) return;
    event.preventDefault();
    const ghost = $("#dragGhost");
    ghost.style.left = `${event.clientX}px`;
    ghost.style.top = `${event.clientY}px`;
    $$(".drop-active").forEach((el) => el.classList.remove("drop-active"));
    const beneath = document.elementFromPoint(event.clientX, event.clientY);
    beneath?.closest("[data-drop-kind]")?.classList.add("drop-active");
  }

  function onPointerUp(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = drag;
    drag = null;
    $("#dragGhost").classList.remove("active");
    $$(".drop-active").forEach((el) => el.classList.remove("drop-active"));
    if (current.moved) {
      const beneath = document.elementFromPoint(event.clientX, event.clientY);
      const target = targetFromElement(beneath);
      if (target) resolveMoveTarget(current.source, target);
      return;
    }
    if (selectedMove && selectedMove.playerId === current.source.playerId && selectedMove.blockIndex === current.source.blockIndex) selectedMove = null;
    else selectedMove = current.source;
    renderMatch();
  }

  function onDropTargetClick(event) {
    if (!selectedMove || event.target.closest(".player-token")) return;
    const target = targetFromElement(event.target);
    if (!target) return;
    const source = selectedMove;
    selectedMove = null;
    resolveMoveTarget(source, target);
  }

  function renderSummary() {
    const empty = $("#summaryEmpty");
    const content = $("#summaryContent");
    const hasPlan = Array.isArray(state.plan) && state.plan.length === 6;
    empty.classList.toggle("hidden", hasPlan);
    content.innerHTML = "";
    if (!hasPlan) return;
    const planToCount = state.playedBlocks.length ? state.plan.filter((_, index) => state.playedBlocks.includes(index)) : state.plan;
    const counts = P.playingCounts(planToCount, presentPlayers());
    const values = Object.values(counts);
    const metrics = document.createElement("div");
    metrics.className = "summary-cards";
    metrics.innerHTML = `<div class="metric"><strong>${state.playedBlocks.length}</strong>blocs joués</div><div class="metric"><strong>${Math.min(...values)}–${Math.max(...values)}</strong>blocs par joueuse</div><div class="metric"><strong>${Math.max(...values) - Math.min(...values)}</strong>écart maximal</div>`;
    const table = document.createElement("table");
    table.className = "summary-table";
    table.innerHTML = "<thead><tr><th>Joueuse</th><th>Blocs</th><th>Banc</th><th>Positions</th></tr></thead>";
    const tbody = document.createElement("tbody");
    presentPlayers().forEach((player) => {
      const positions = {};
      planToCount.forEach((block) => P.POSITIONS.forEach((position) => {
        if (block[position] === player.id) positions[position] = (positions[position] || 0) + 1;
      }));
      const row = document.createElement("tr");
      row.innerHTML = `<td></td><td>${counts[player.id] || 0}</td><td>${planToCount.length - (counts[player.id] || 0)}</td><td>${Object.entries(positions).map(([position, count]) => `${position}×${count}`).join(", ") || "—"}</td>`;
      row.firstElementChild.textContent = player.name;
      tbody.append(row);
    });
    table.append(tbody);
    content.append(metrics, table);
  }

  function exportCsv() {
    const lines = ["nom,numero,presente,gardienne,positions", ...state.players.map((player) => [player.name, player.number, player.present ? "oui" : "non", player.goalkeeper ? "oui" : "non", player.positions.join("|")].map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","))];
    downloadBlob(lines.join("\r\n"), "effectif_soccer7.csv", "text/csv;charset=utf-8");
  }

  function parseCsv(text) {
    const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const values = []; let value = ""; let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        if (char === '"' && quoted && line[i + 1] === '"') { value += '"'; i += 1; }
        else if (char === '"') quoted = !quoted;
        else if ((char === "," || char === ";") && !quoted) { values.push(value.trim()); value = ""; }
        else value += char;
      }
      values.push(value.trim()); return values;
    });
    if (rows.length < 2) throw new Error("Le fichier CSV est vide.");
    const headers = rows[0].map((value) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
    const col = (names) => names.map((name) => headers.indexOf(name)).find((index) => index >= 0);
    const nameCol = col(["nom", "name"]); const numberCol = col(["numero", "number", "no"]); const presentCol = col(["presente", "present"]); const keeperCol = col(["gardienne", "goalkeeper"]); const positionsCol = col(["positions", "position"]);
    if (nameCol == null || nameCol < 0) throw new Error("La colonne nom est absente.");
    return rows.slice(1).map((row) => ({ id: uid(), name: row[nameCol] || "Sans nom", number: numberCol >= 0 ? row[numberCol] : "", present: presentCol < 0 || !/^(non|false|0)$/i.test(row[presentCol]), goalkeeper: keeperCol >= 0 && /^(oui|true|1)$/i.test(row[keeperCol]), positions: positionsCol >= 0 ? row[positionsCol].split(/[|/ ]+/).map((p) => p.toUpperCase()).filter((p) => P.POSITIONS.includes(p)) : [] })).filter((player) => player.positions.length);
  }

  function downloadBlob(content, name, type = "application/json") {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([content], { type }));
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function renderAll() {
    $("#strictPositions").checked = state.strict;
    renderRoster();
    renderMatch();
    renderSummary();
  }

  function initPositionChoices() {
    const container = $("#positionChoices");
    P.POSITIONS.forEach((position) => {
      const label = document.createElement("label");
      label.className = "position-choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = position;
      label.append(input, document.createTextNode(`${position} · ${positionNames[position]}`));
      container.append(label);
    });
  }

  function bindEvents() {
    $$(".tab").forEach((tab) => tab.addEventListener("click", () => switchTab(tab.dataset.tab)));
    $$('[data-go-tab]').forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.goTab)));
    $("#addPlayer").addEventListener("click", () => openPlayerDialog());
    $("#playerForm").addEventListener("submit", savePlayerFromForm);
    $$('[data-close-dialog]').forEach((button) => button.addEventListener("click", () => $(`#${button.dataset.closeDialog}`).close()));
    $("#loadExample").addEventListener("click", () => {
      if (state.players.length && !confirm("Remplacer l’effectif actuel par l’exemple ?")) return;
      state.players = examplePlayers();
      state.keeperChoices = [state.players[0].id, state.players[11].id, state.players[0].id];
      invalidatePlan("Effectif d’exemple chargé.");
      renderAll();
    });
    $("#clearRoster").addEventListener("click", () => {
      if (!state.players.length || !confirm("Effacer l’effectif et tous les alignements ?")) return;
      state = initialState(); saveState(); renderAll(); announce("Effectif effacé.");
    });
    $("#strictPositions").addEventListener("change", (event) => { state.strict = event.target.checked; invalidatePlan("Réglage modifié. Générez un nouvel alignement."); renderAll(); });
    [1, 2, 3].forEach((period) => $(`#keeper${period}`).addEventListener("change", (event) => { state.keeperChoices[period - 1] = event.target.value || null; invalidatePlan("Gardienne modifiée. Générez un nouvel alignement."); renderAll(); }));
    $("#generateAll").addEventListener("click", () => generate(false));
    $("#prepareBlockOne").addEventListener("click", () => switchTab("match"));
    $("#calculateRemaining").addEventListener("click", () => generate(false));
    $("#completeBlockOne").addEventListener("click", () => generate(false));
    $("#resetBlockOne").addEventListener("click", () => { delete state.locks[0]; saveState(); renderBuilder(); announce("Préparation du bloc 1 réinitialisée."); });
    $("#newProposal").addEventListener("click", () => generate(true));
    $("#previousProposal").addEventListener("click", () => browseProposal(-1));
    $("#nextProposal").addEventListener("click", () => browseProposal(1));
    $("#unlockFuture").addEventListener("click", () => {
      Object.keys(state.locks).forEach((key) => { if (!state.playedBlocks.includes(Number(key))) delete state.locks[key]; });
      saveState(); renderMatch(); announce("Les blocs futurs sont déverrouillés.");
    });
    $("#printPlan").addEventListener("click", () => window.print());
    $("#saveSnapshot").addEventListener("click", () => downloadBlob(JSON.stringify({ exportedAt: new Date().toISOString(), players: state.players, plan: state.plan, playedBlocks: state.playedBlocks }, null, 2), "alignements_soccer7.json"));
    $("#exportCsv").addEventListener("click", exportCsv);
    $("#csvInput").addEventListener("change", async (event) => {
      const file = event.target.files[0]; if (!file) return;
      try { state.players = parseCsv(await file.text()); invalidatePlan(`${state.players.length} joueuses importées.`); renderAll(); }
      catch (error) { announce(error.message, "error"); }
      event.target.value = "";
    });
    $("#installHelp").addEventListener("click", async () => {
      if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; }
      else $("#installDialog").showModal();
    });
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointermove", onPointerMove, { passive: false });
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", () => { drag = null; $("#dragGhost").classList.remove("active"); });
    document.addEventListener("click", onDropTargetClick);
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const token = event.target.closest(".player-token");
      if (token) { event.preventDefault(); selectedMove = sourceFromToken(token); renderMatch(); }
      else if (event.target.matches("[data-drop-kind]") && selectedMove) { event.preventDefault(); const source = selectedMove; selectedMove = null; resolveMoveTarget(source, targetFromElement(event.target)); }
    });
    window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); deferredInstallPrompt = event; });
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }

  initPositionChoices();
  bindEvents();
  renderAll();
  switchTab(state.activeTab || "effectif");
  registerServiceWorker();
})();
