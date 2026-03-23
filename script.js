const RANKS = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"];
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 10;
const SUITS = [
  { value: "s", symbol: "♠" },
  { value: "h", symbol: "♥" },
  { value: "d", symbol: "♦" },
  { value: "c", symbol: "♣" }
];

const state = {
  pot: 0,
  analysis: {
    status: "",
    iterations: 0,
    mode: "equity"
  },
  inlineEdit: {
    type: null,
    playerIndex: null,
    value: ""
  },
  modal: {
    open: false,
    context: null
  },
  players: [],
  board: Array.from({ length: 5 }, () => ({
    rank: null,
    suit: null,
    faceUp: false
  }))
};

const ui = {
  playersConfig: document.getElementById("playersConfig"),
  table: document.querySelector(".table"),
  boardVisual: document.getElementById("boardVisual"),
  potVisual: document.getElementById("potVisual"),
  potText: document.getElementById("potText"),
  seatLayer: document.getElementById("seatLayer"),
  addPlayerBtn: document.getElementById("addPlayerBtn"),
  collectBetsBtn: document.getElementById("collectBetsBtn"),
  analysisIters: document.getElementById("analysisIters"),
  analyzeBtn: document.getElementById("analyzeBtn"),
  analyzeEvBtn: document.getElementById("analyzeEvBtn"),
  analysisOutput: document.getElementById("analysisOutput"),
  modalBackdrop: document.getElementById("cardModalBackdrop"),
  modalTitle: document.getElementById("modalTitle"),
  deckGrid: document.getElementById("deckGrid"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  clearSlotBtn: document.getElementById("clearSlotBtn")
};

let equityWorker = null;
let latestAnalysisRequestId = 0;

function clearInlineEdit() {
  state.inlineEdit.type = null;
  state.inlineEdit.playerIndex = null;
  state.inlineEdit.value = "";
}

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function defaultPlayerName(index) {
  const letterCode = 65 + index;
  if (letterCode >= 65 && letterCode <= 90) {
    return `Player ${String.fromCharCode(letterCode)}`;
  }
  return `Player ${index + 1}`;
}

function createDefaultPlayer(index) {
  return {
    name: defaultPlayerName(index),
    inHand: true,
    winPct: null,
    rawMultiwayPct: null,
    evPotOnly: null,
    evPotPlusBets: null,
    stack: 1000,
    bet: 0,
    cards: [
      { rank: null, suit: null, faceUp: true },
      { rank: null, suit: null, faceUp: true }
    ]
  };
}

function ensurePlayers() {
  while (state.players.length < MIN_PLAYERS) {
    state.players.push(createDefaultPlayer(state.players.length));
  }
}

function suitSymbol(suitValue) {
  const suit = SUITS.find((s) => s.value === suitValue);
  return suit ? suit.symbol : "?";
}

function suitIsRed(suitValue) {
  return suitValue === "h" || suitValue === "d";
}

function hasAssignedCard(card) {
  return Boolean(card && card.rank && card.suit);
}

function isKnownHoleCard(card) {
  return hasAssignedCard(card) && card.faceUp;
}

function readCardByContext(context) {
  const [kind, a, b] = context.split(":");
  if (kind === "board") {
    return state.board[Number(a)];
  }
  if (kind === "playercard") {
    return state.players[Number(a)].cards[Number(b)];
  }
  return null;
}

function cardCode(card) {
  return hasAssignedCard(card) ? `${card.rank}${card.suit}` : "";
}

function slotMarkup(card, context, sizeClass = "") {
  const classes = ["card", "card-slot"];
  const assigned = hasAssignedCard(card);
  if (sizeClass) {
    classes.push(sizeClass);
  }
  if (!card.faceUp && assigned) {
    classes.push("facedown");
  }
  if (!assigned) {
    classes.push("empty");
  }
  if (assigned && card.faceUp && suitIsRed(card.suit)) {
    classes.push("red");
  }

  let content = "";
  if (assigned && card.faceUp) {
    content = `${card.rank}${suitSymbol(card.suit)}`;
  } else if (!assigned) {
    content = "Empty";
  }

  return `<div class="${classes.join(" ")}" data-slot-context="${context}" title="Left click: choose card. Right click: flip.">${content}</div>`;
}

function renderPlayerControls() {
  ui.playersConfig.innerHTML = state.players
    .map((player, playerIndex) => {
      return `
        <article class="player-card">
          <h3>Seat ${playerIndex + 1}</h3>
          <div class="row">
            <div>
              <label>Player Name</label>
              <input type="text" value="${player.name}" data-context="player:${playerIndex}" data-field="name">
            </div>
            <div>
              <label>Stack (chips)</label>
              <input type="number" min="0" step="1" value="${player.stack}" data-context="player:${playerIndex}" data-field="stack">
            </div>
          </div>
          <div class="row one">
            <label class="inline-check">
              <input type="checkbox" data-context="player:${playerIndex}" data-field="inHand" ${player.inHand ? "checked" : ""}>
              Included in equity analysis
            </label>
          </div>
          <div class="row one">
            <div>
              <label>Current Bet</label>
              <input type="number" min="0" step="1" value="${player.bet}" data-context="player:${playerIndex}" data-field="bet">
            </div>
          </div>
          <label>Hole Cards</label>
          <div class="config-cards">
            ${slotMarkup(player.cards[0], `playercard:${playerIndex}:0`)}
            ${slotMarkup(player.cards[1], `playercard:${playerIndex}:1`)}
          </div>
        </article>
      `;
    })
    .join("");
}

function renderTable() {
  ui.boardVisual.innerHTML = state.board.map((card, index) => slotMarkup(card, `board:${index}`)).join("");
  if (state.inlineEdit.type === "pot") {
    ui.potText.innerHTML = `<input class="inline-value-input" data-inline-edit-input="pot" type="number" min="0" step="1" value="${state.inlineEdit.value}">`;
  } else {
    ui.potText.textContent = `Pot: ${state.pot.toLocaleString()} chips`;
  }

  const seatHtml = [];
  const total = state.players.length;
  const seatRadiusX = 41;
  const seatRadiusY = 34;

  for (let i = 0; i < total; i += 1) {
    const angle = ((360 / total) * i - 90) * (Math.PI / 180);
    const x = 50 + Math.cos(angle) * seatRadiusX;
    const y = 50 + Math.sin(angle) * seatRadiusY;
    const player = state.players[i];
    const sprText = state.pot > 0 ? (Number(player.stack) / state.pot).toFixed(2) : "-";

    seatHtml.push(`
      <div class="seat" data-seat-index="${i}" style="left:${x}%; top:${y}%;">
        <div class="seat-badge">${i + 1}</div>
        <button type="button" class="remove-player-btn" data-remove-player="${i}" title="Remove Player">×</button>
        <div class="seat-name">${player.name}</div>
        <div class="seat-stack">Stack: ${Number(player.stack).toLocaleString()}</div>
        <div class="seat-stack">SPR: ${sprText}</div>
        <div class="hole-cards">
          ${slotMarkup(player.cards[0], `playercard:${i}:0`)}
          ${slotMarkup(player.cards[1], `playercard:${i}:1`)}
        </div>
        ${
          player.inHand && typeof player.winPct === "number"
            ? `<div class="seat-bet">Win: ${player.winPct.toFixed(1)}%</div>`
            : ""
        }
        ${
          player.inHand && typeof player.rawMultiwayPct === "number"
            ? `<div class="seat-bet">Raw MW: ${player.rawMultiwayPct.toFixed(1)}%</div>`
            : ""
        }
        ${
          player.inHand && typeof player.evPotOnly === "number"
            ? `<div class="seat-bet">EV (Pot): ${formatSigned(player.evPotOnly)} chips</div>`
            : ""
        }
        ${
          player.inHand && typeof player.evPotPlusBets === "number"
            ? `<div class="seat-bet">EV (Pot+Bets): ${formatSigned(player.evPotPlusBets)} chips</div>`
            : ""
        }
      </div>
    `);
  }

  ui.seatLayer.innerHTML = seatHtml.join("");
  renderBetMarkers();
}

function renderBetMarkers() {
  const tableRect = ui.table.getBoundingClientRect();
  const centerPxX = tableRect.width / 2;
  const centerPxY = tableRect.height / 2;
  const seatBetGapPx = 12;
  const centerPaddingPx = 55;

  const seatElements = ui.seatLayer.querySelectorAll(".seat[data-seat-index]");
  seatElements.forEach((seatElement) => {
    const playerIndex = Number(seatElement.dataset.seatIndex);
    if (Number.isNaN(playerIndex) || !state.players[playerIndex]) {
      return;
    }

    const seatRect = seatElement.getBoundingClientRect();
    const seatCenterX = seatRect.left - tableRect.left + seatRect.width / 2;
    const seatCenterY = seatRect.top - tableRect.top + seatRect.height / 2;
    const toCenterX = centerPxX - seatCenterX;
    const toCenterY = centerPxY - seatCenterY;
    const toCenterLen = Math.hypot(toCenterX, toCenterY) || 1;
    const ux = toCenterX / toCenterLen;
    const uy = toCenterY / toCenterLen;

    const seatHalfWidthPx = seatRect.width / 2;
    const seatHalfHeightPx = seatRect.height / 2;
    const seatEdgeDist = Math.min(
      Math.abs(ux) > 0.0001 ? seatHalfWidthPx / Math.abs(ux) : Number.POSITIVE_INFINITY,
      Math.abs(uy) > 0.0001 ? seatHalfHeightPx / Math.abs(uy) : Number.POSITIVE_INFINITY
    );

    const betMarker = document.createElement("div");
    betMarker.className = "bet-marker";
    betMarker.dataset.betPlayer = String(playerIndex);
    if (state.inlineEdit.type === "bet" && state.inlineEdit.playerIndex === playerIndex) {
      betMarker.title = "Set player bet";
      betMarker.innerHTML = `<input class="inline-value-input bet" data-inline-edit-input="bet" data-inline-player-index="${playerIndex}" type="number" min="0" step="1" value="${state.inlineEdit.value}">`;
    } else {
      betMarker.title = "Click to set player bet";
      betMarker.textContent = `Bet: ${Number(state.players[playerIndex].bet).toLocaleString()}`;
    }
    betMarker.style.left = "50%";
    betMarker.style.top = "50%";
    betMarker.style.visibility = "hidden";
    ui.seatLayer.appendChild(betMarker);

    const betRect = betMarker.getBoundingClientRect();
    const betHalfWidthPx = betRect.width / 2;
    const betHalfHeightPx = betRect.height / 2;
    const betEdgeDist = Math.min(
      Math.abs(ux) > 0.0001 ? betHalfWidthPx / Math.abs(ux) : Number.POSITIVE_INFINITY,
      Math.abs(uy) > 0.0001 ? betHalfHeightPx / Math.abs(uy) : Number.POSITIVE_INFINITY
    );

    const betOffsetPx = seatEdgeDist + betEdgeDist + seatBetGapPx;
    const maxAllowedOffset = Math.max(0, toCenterLen - centerPaddingPx);
    const safeOffset = Math.min(betOffsetPx, maxAllowedOffset);
    const betPxX = seatCenterX + ux * safeOffset;
    const betPxY = seatCenterY + uy * safeOffset;

    betMarker.style.left = `${(betPxX / tableRect.width) * 100}%`;
    betMarker.style.top = `${(betPxY / tableRect.height) * 100}%`;
    betMarker.style.visibility = "visible";
  });
}

function renderAll() {
  ui.analysisOutput.textContent = state.analysis.status;
  renderPlayerControls();
  renderTable();
  if (state.modal.open && state.modal.context) {
    renderModalDeck();
  }
}

function updateFromContext(context, field, value, checked) {
  const [kind, first] = context.split(":");
  if (kind !== "player") {
    return;
  }
  const playerIdx = Number(first);
  if (field === "name") {
    state.players[playerIdx].name = value || defaultPlayerName(playerIdx);
    return;
  }
  if (field === "inHand") {
    state.players[playerIdx].inHand = checked;
    return;
  }
  if (field === "bet") {
    const requestedBet = clampInt(value, 0, 100000000, state.players[playerIdx].bet);
    setPlayerBet(playerIdx, requestedBet);
    return;
  }
  state.players[playerIdx][field] = clampInt(value, 0, 100000000, 0);
}

function toggleCardFace(context) {
  const card = readCardByContext(context);
  if (!card) {
    return;
  }
  if (!hasAssignedCard(card)) {
    return;
  }
  card.faceUp = !card.faceUp;
  invalidateAnalysis();
  renderAll();
}

function clearCard(context) {
  const card = readCardByContext(context);
  if (!card) {
    return;
  }
  card.rank = null;
  card.suit = null;
  invalidateAnalysis();
}

function setCardAtContext(context, code) {
  const [kind] = context.split(":");
  const card = readCardByContext(context);
  if (!card) {
    return;
  }
  card.rank = code[0];
  card.suit = code[1];
  if (kind === "board") {
    card.faceUp = true;
  }
  invalidateAnalysis();
}

function allAssignedCardCodes() {
  const codes = [];
  state.board.forEach((card) => {
    const code = cardCode(card);
    if (code) {
      codes.push(code);
    }
  });
  state.players.forEach((player) => {
    player.cards.forEach((card) => {
      const code = cardCode(card);
      if (code) {
        codes.push(code);
      }
    });
  });
  return codes;
}

function usedCodesExceptContext(context) {
  const selected = cardCode(readCardByContext(context));
  const used = new Set();
  allAssignedCardCodes().forEach((code) => {
    if (code && code !== selected) {
      used.add(code);
    }
  });
  return used;
}

function contextLabel(context) {
  const [kind, a, b] = context.split(":");
  if (kind === "board") {
    return `Board Card ${Number(a) + 1}`;
  }
  if (kind === "playercard") {
    return `Player ${Number(a) + 1} Card ${Number(b) + 1}`;
  }
  return "Card Slot";
}

function fullDeckCodes() {
  const deck = [];
  RANKS.forEach((rank) => {
    SUITS.forEach((suit) => {
      deck.push(`${rank}${suit.value}`);
    });
  });
  return deck;
}

function ascendingRanks() {
  return [...RANKS].reverse();
}

function deckButtonMarkup(code, disabled) {
  const suit = code[1];
  const classes = ["deck-item"];
  if (suitIsRed(suit)) {
    classes.push("red");
  }
  return `<button type="button" class="${classes.join(" ")}" data-deck-code="${code}" ${disabled ? "disabled" : ""}>${code[0]}${suitSymbol(suit)}</button>`;
}

function renderModalDeck() {
  const context = state.modal.context;
  if (!context) {
    return;
  }
  const used = usedCodesExceptContext(context);
  ui.modalTitle.textContent = `Select Card - ${contextLabel(context)}`;
  const ranksAsc = ascendingRanks();
  ui.deckGrid.innerHTML = SUITS.map((suit) => {
    const rowCards = ranksAsc
      .map((rank) => `${rank}${suit.value}`)
      .map((code) => deckButtonMarkup(code, used.has(code)))
      .join("");
    return `<div class="deck-row">${rowCards}</div>`;
  }).join("");
}

function openCardModal(context) {
  state.modal.context = context;
  state.modal.open = true;
  renderModalDeck();
  ui.modalBackdrop.classList.add("open");
  ui.modalBackdrop.setAttribute("aria-hidden", "false");
}

function closeCardModal() {
  state.modal.open = false;
  state.modal.context = null;
  ui.modalBackdrop.classList.remove("open");
  ui.modalBackdrop.setAttribute("aria-hidden", "true");
}

function invalidateAnalysis() {
  state.players.forEach((player) => {
    player.winPct = null;
    player.rawMultiwayPct = null;
    player.evPotOnly = null;
    player.evPotPlusBets = null;
  });
  state.analysis.status = "";
}

function formatSigned(value) {
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toLocaleString()}`;
}

function focusInlineEditor() {
  setTimeout(() => {
    const input = ui.table.querySelector("[data-inline-edit-input]");
    if (!(input instanceof HTMLInputElement)) {
      return;
    }
    input.focus();
    input.select();
  }, 0);
}

function startPotInlineEdit() {
  state.inlineEdit.type = "pot";
  state.inlineEdit.playerIndex = null;
  state.inlineEdit.value = String(state.pot);
  renderTable();
  focusInlineEditor();
}

function startBetInlineEdit(playerIndex) {
  if (!state.players[playerIndex]) {
    return;
  }
  state.inlineEdit.type = "bet";
  state.inlineEdit.playerIndex = playerIndex;
  state.inlineEdit.value = String(state.players[playerIndex].bet);
  renderTable();
  focusInlineEditor();
}

function commitInlineEdit() {
  if (!state.inlineEdit.type) {
    return;
  }

  if (state.inlineEdit.type === "pot") {
    state.pot = clampInt(state.inlineEdit.value, 0, 100000000, state.pot);
    clearInlineEdit();
    renderTable();
    return;
  }

  if (state.inlineEdit.type === "bet" && state.inlineEdit.playerIndex !== null) {
    const playerIndex = state.inlineEdit.playerIndex;
    const fallback = state.players[playerIndex] ? state.players[playerIndex].bet : 0;
    const requestedBet = clampInt(state.inlineEdit.value, 0, 100000000, fallback);
    setPlayerBet(playerIndex, requestedBet);
    clearInlineEdit();
    renderAll();
    return;
  }

  clearInlineEdit();
  renderTable();
}

function cancelInlineEdit() {
  if (!state.inlineEdit.type) {
    return;
  }
  clearInlineEdit();
  renderTable();
}

function setPlayerBet(playerIndex, requestedBet) {
  const player = state.players[playerIndex];
  if (!player) {
    return;
  }
  const previousBet = clampInt(player.bet, 0, 100000000, 0);
  const currentStack = clampInt(player.stack, 0, 100000000, 0);
  const maxAffordableBet = previousBet + currentStack;
  const nextBet = Math.min(maxAffordableBet, Math.max(0, requestedBet));
  const delta = nextBet - previousBet;
  player.bet = nextBet;
  player.stack = currentStack - delta;
}

function addPlayer() {
  if (state.players.length >= MAX_PLAYERS) {
    state.analysis.status = `Maximum of ${MAX_PLAYERS} players reached.`;
    renderAll();
    return;
  }
  state.players.push(createDefaultPlayer(state.players.length));
  invalidateAnalysis();
  renderAll();
}

function removePlayer(playerIndex) {
  if (state.players.length <= MIN_PLAYERS) {
    state.analysis.status = `At least ${MIN_PLAYERS} players are required.`;
    renderAll();
    return;
  }
  if (playerIndex < 0 || playerIndex >= state.players.length) {
    return;
  }
  state.players.splice(playerIndex, 1);
  if (state.modal.open && state.modal.context) {
    closeCardModal();
  }
  invalidateAnalysis();
  renderAll();
}

function collectBetsToPot() {
  let collected = 0;
  state.players.forEach((player) => {
    const bet = clampInt(player.bet, 0, 100000000, 0);
    collected += bet;
    player.bet = 0;
  });
  state.pot = clampInt(state.pot + collected, 0, 100000000, state.pot);
  invalidateAnalysis();
  renderAll();
}

function parseCardCode(code) {
  return {
    rank: code[0],
    suit: code[1]
  };
}

function rankValue(rank) {
  const values = {
    A: 14,
    K: 13,
    Q: 12,
    J: 11,
    T: 10,
    9: 9,
    8: 8,
    7: 7,
    6: 6,
    5: 5,
    4: 4,
    3: 3,
    2: 2
  };
  return values[rank];
}

function isStraight(values) {
  const unique = [...new Set(values)].sort((a, b) => a - b);
  if (unique.includes(14)) {
    unique.unshift(1);
  }
  for (let i = 0; i <= unique.length - 5; i += 1) {
    let run = true;
    for (let j = 0; j < 4; j += 1) {
      if (unique[i + j + 1] !== unique[i + j] + 1) {
        run = false;
        break;
      }
    }
    if (run) {
      return unique[i + 4] === 1 ? 5 : unique[i + 4];
    }
  }
  return 0;
}

function evaluate5(cards) {
  const values = cards.map((card) => rankValue(card.rank)).sort((a, b) => b - a);
  const suitCount = {};
  const valueCount = {};

  cards.forEach((card) => {
    suitCount[card.suit] = (suitCount[card.suit] || 0) + 1;
    const v = rankValue(card.rank);
    valueCount[v] = (valueCount[v] || 0) + 1;
  });

  const flush = Object.values(suitCount).some((count) => count === 5);
  const straightHigh = isStraight(values);
  const groups = Object.entries(valueCount)
    .map(([value, count]) => ({ value: Number(value), count }))
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      return b.value - a.value;
    });

  if (flush && straightHigh) {
    return { category: 8, tiebreak: [straightHigh] };
  }
  if (groups[0].count === 4) {
    return { category: 7, tiebreak: [groups[0].value, groups[1].value] };
  }
  if (groups[0].count === 3 && groups[1].count === 2) {
    return { category: 6, tiebreak: [groups[0].value, groups[1].value] };
  }
  if (flush) {
    return { category: 5, tiebreak: values };
  }
  if (straightHigh) {
    return { category: 4, tiebreak: [straightHigh] };
  }
  if (groups[0].count === 3) {
    const kickers = groups.slice(1).map((g) => g.value).sort((a, b) => b - a);
    return { category: 3, tiebreak: [groups[0].value, ...kickers] };
  }
  if (groups[0].count === 2 && groups[1].count === 2) {
    const pairVals = [groups[0].value, groups[1].value].sort((a, b) => b - a);
    return { category: 2, tiebreak: [pairVals[0], pairVals[1], groups[2].value] };
  }
  if (groups[0].count === 2) {
    const kickers = groups.slice(1).map((g) => g.value).sort((a, b) => b - a);
    return { category: 1, tiebreak: [groups[0].value, ...kickers] };
  }
  return { category: 0, tiebreak: values };
}

function compareHands(a, b) {
  if (a.category !== b.category) {
    return a.category > b.category ? 1 : -1;
  }
  const len = Math.max(a.tiebreak.length, b.tiebreak.length);
  for (let i = 0; i < len; i += 1) {
    const av = a.tiebreak[i] || 0;
    const bv = b.tiebreak[i] || 0;
    if (av !== bv) {
      return av > bv ? 1 : -1;
    }
  }
  return 0;
}

const sevenCardCombos = [
  [0, 1, 2, 3, 4], [0, 1, 2, 3, 5], [0, 1, 2, 3, 6], [0, 1, 2, 4, 5], [0, 1, 2, 4, 6],
  [0, 1, 2, 5, 6], [0, 1, 3, 4, 5], [0, 1, 3, 4, 6], [0, 1, 3, 5, 6], [0, 1, 4, 5, 6],
  [0, 2, 3, 4, 5], [0, 2, 3, 4, 6], [0, 2, 3, 5, 6], [0, 2, 4, 5, 6], [0, 3, 4, 5, 6],
  [1, 2, 3, 4, 5], [1, 2, 3, 4, 6], [1, 2, 3, 5, 6], [1, 2, 4, 5, 6], [1, 3, 4, 5, 6],
  [2, 3, 4, 5, 6]
];

function evaluate7(cards) {
  let best = null;
  sevenCardCombos.forEach((combo) => {
    const candidate = evaluate5(combo.map((idx) => cards[idx]));
    if (!best || compareHands(candidate, best) > 0) {
      best = candidate;
    }
  });
  return best;
}

function validateNoDuplicates() {
  const seen = new Set();
  state.board.forEach((card) => {
    if (hasAssignedCard(card)) {
      const code = cardCode(card);
      if (seen.has(code)) {
        throw new Error(`Duplicate card found: ${code}`);
      }
      seen.add(code);
    }
  });
  for (const player of state.players) {
    if (!player.inHand) {
      continue;
    }
    for (const card of player.cards) {
      if (!isKnownHoleCard(card)) {
        continue;
      }
      const code = cardCode(card);
      if (seen.has(code)) {
        throw new Error(`Duplicate card found: ${code}`);
      }
      seen.add(code);
    }
  }
  return "";
}

function safeValidateNoDuplicates() {
  try {
    validateNoDuplicates();
    return "";
  } catch (error) {
    if (error instanceof Error) {
      return error.message;
    }
    return "Duplicate card found.";
  }
}

function drawRandomParsedCard(localDeck) {
  const pickIndex = Math.floor(Math.random() * localDeck.length);
  const [picked] = localDeck.splice(pickIndex, 1);
  return parseCardCode(picked);
}

function buildActiveSimulationPlayers(players) {
  return players
    .map((player, index) => ({ player, index }))
    .filter((entry) => entry.player.inHand)
    .map((entry) => {
      const knownCards = [];
      const knownCodes = [];
      let unknownCount = 0;
      let assignedCount = 0;
      entry.player.cards.forEach((card) => {
        if (!hasAssignedCard(card)) {
          return;
        }
        assignedCount += 1;
        if (isKnownHoleCard(card)) {
          knownCards.push(parseCardCode(cardCode(card)));
          knownCodes.push(cardCode(card));
        } else {
          unknownCount += 1;
        }
      });
      return {
        ...entry,
        knownCards,
        knownCodes,
        unknownCount,
        assignedCount
      };
    })
    .filter((entry) => entry.assignedCount === 2);
}

function buildLockedAnalysisCodes(activePlayers) {
  const used = new Set();
  state.board.forEach((card) => {
    if (hasAssignedCard(card)) {
      used.add(cardCode(card));
    }
  });
  activePlayers.forEach((entry) => {
    entry.knownCodes.forEach((code) => {
      used.add(code);
    });
  });
  return used;
}

function evaluateConfiguredIteration(activePlayers, baseDeckCodes, parsedShown, parsedHidden, unknownBoardCount, points) {
  const localDeck = baseDeckCodes.slice();
  const playerHands = activePlayers.map((entry) => {
    const hand = entry.knownCards.slice();
    for (let i = 0; i < entry.unknownCount; i += 1) {
      hand.push(drawRandomParsedCard(localDeck));
    }
    return hand;
  });

  const sampledBoard = [];
  for (let i = 0; i < unknownBoardCount; i += 1) {
    sampledBoard.push(drawRandomParsedCard(localDeck));
  }
  const completeBoard = [...parsedShown, ...parsedHidden, ...sampledBoard];
  const evaluations = playerHands.map((hand) => evaluate7([...hand, ...completeBoard]));

  let best = evaluations[0];
  let winnerIndexes = [0];
  for (let i = 1; i < evaluations.length; i += 1) {
    const cmp = compareHands(evaluations[i], best);
    if (cmp > 0) {
      best = evaluations[i];
      winnerIndexes = [i];
    } else if (cmp === 0) {
      winnerIndexes.push(i);
    }
  }
  const split = 1 / winnerIndexes.length;
  winnerIndexes.forEach((winnerIdx) => {
    points[winnerIdx] += split;
  });
}

function buildRawMultiwayByPlayerIndex(activePlayers, iterations) {
  const allDeckCodes = fullDeckCodes();
  const rawPoints = new Array(activePlayers.length).fill(0);

  for (let iter = 0; iter < iterations; iter += 1) {
    const opponentsCount = activePlayers.length - 1;
    for (let targetIdx = 0; targetIdx < activePlayers.length; targetIdx += 1) {
      const target = activePlayers[targetIdx];
      const deckCodes = allDeckCodes.filter((code) => !target.knownCodes.includes(code));

      const targetHand = target.knownCards.slice();
      for (let i = 0; i < target.unknownCount; i += 1) {
        targetHand.push(drawRandomParsedCard(deckCodes));
      }

      const opponentHands = [];
      for (let o = 0; o < opponentsCount; o += 1) {
        opponentHands.push([drawRandomParsedCard(deckCodes), drawRandomParsedCard(deckCodes)]);
      }

      const boardCards = [];
      for (let b = 0; b < 5; b += 1) {
        boardCards.push(drawRandomParsedCard(deckCodes));
      }

      const targetEval = evaluate7([...targetHand, ...boardCards]);
      let bestHand = targetEval;
      let winnerCount = 1;
      let targetIsWinner = true;

      for (let o = 0; o < opponentHands.length; o += 1) {
        const oppEval = evaluate7([...opponentHands[o], ...boardCards]);
        const cmp = compareHands(oppEval, bestHand);
        if (cmp > 0) {
          bestHand = oppEval;
          winnerCount = 1;
          targetIsWinner = false;
        } else if (cmp === 0) {
          winnerCount += 1;
        }
      }

      if (targetIsWinner) {
        rawPoints[targetIdx] += 1 / winnerCount;
      }
    }
  }

  const byPlayerRawMultiwayIndex = {};
  activePlayers.forEach((entry, idx) => {
    byPlayerRawMultiwayIndex[entry.index] = (rawPoints[idx] / iterations) * 100;
  });
  return byPlayerRawMultiwayIndex;
}

function runEquityAnalysis(iterations) {
  const duplicateError = safeValidateNoDuplicates();
  if (duplicateError) {
    return { error: duplicateError };
  }

  const activePlayers = buildActiveSimulationPlayers(state.players);
  if (activePlayers.length < 1) {
    return { error: "Need at least 1 included player with both hole cards assigned (face up or down)." };
  }

  const shownBoardCards = state.board.filter((card) => hasAssignedCard(card) && card.faceUp);
  const hiddenBoardCards = state.board.filter((card) => hasAssignedCard(card) && !card.faceUp);
  const unknownBoardCount = 5 - shownBoardCards.length - hiddenBoardCards.length;
  if (unknownBoardCount < 0) {
    return { error: "Board configuration error." };
  }

  const unknownHoleCount = activePlayers.reduce((sum, entry) => sum + entry.unknownCount, 0);
  const used = buildLockedAnalysisCodes(activePlayers);
  const deck = fullDeckCodes().filter((code) => !used.has(code));
  if (deck.length < unknownBoardCount + unknownHoleCount) {
    return { error: "Not enough cards left to complete board and hidden hole cards." };
  }

  const points = new Array(activePlayers.length).fill(0);
  const parsedShown = shownBoardCards.map((c) => parseCardCode(cardCode(c)));
  const parsedHidden = hiddenBoardCards.map((c) => parseCardCode(cardCode(c)));

  for (let iter = 0; iter < iterations; iter += 1) {
    evaluateConfiguredIteration(activePlayers, deck, parsedShown, parsedHidden, unknownBoardCount, points);
  }

  const byPlayerIndex = {};
  activePlayers.forEach((entry, idx) => {
    byPlayerIndex[entry.index] = (points[idx] / iterations) * 100;
  });
  const byPlayerRawMultiwayIndex = buildRawMultiwayByPlayerIndex(activePlayers, iterations);
  return { byPlayerIndex, byPlayerRawMultiwayIndex };
}

function runEquityAnalysisAsync(iterations, requestId, mode) {
  const duplicateError = safeValidateNoDuplicates();
  if (duplicateError) {
    if (requestId === latestAnalysisRequestId) {
      applyAnalysisResult({ error: duplicateError }, iterations, mode);
    }
    return;
  }

  const activePlayers = buildActiveSimulationPlayers(state.players);
  if (activePlayers.length < 1) {
    if (requestId === latestAnalysisRequestId) {
      applyAnalysisResult({ error: "Need at least 1 included player with both hole cards assigned (face up or down)." }, iterations, mode);
    }
    return;
  }

  const shownBoardCards = state.board.filter((card) => hasAssignedCard(card) && card.faceUp);
  const hiddenBoardCards = state.board.filter((card) => hasAssignedCard(card) && !card.faceUp);
  const unknownBoardCount = 5 - shownBoardCards.length - hiddenBoardCards.length;
  if (unknownBoardCount < 0) {
    if (requestId === latestAnalysisRequestId) {
      applyAnalysisResult({ error: "Board configuration error." }, iterations, mode);
    }
    return;
  }

  const unknownHoleCount = activePlayers.reduce((sum, entry) => sum + entry.unknownCount, 0);
  const used = buildLockedAnalysisCodes(activePlayers);
  const deck = fullDeckCodes().filter((code) => !used.has(code));
  if (deck.length < unknownBoardCount + unknownHoleCount) {
    if (requestId === latestAnalysisRequestId) {
      applyAnalysisResult({ error: "Not enough cards left to complete board and hidden hole cards." }, iterations, mode);
    }
    return;
  }

  const parsedShown = shownBoardCards.map((c) => parseCardCode(cardCode(c)));
  const parsedHidden = hiddenBoardCards.map((c) => parseCardCode(cardCode(c)));
  const points = new Array(activePlayers.length).fill(0);
  const rawPoints = new Array(activePlayers.length).fill(0);
  const allDeckCodes = fullDeckCodes();
  const chunkSize = 100;
  let iter = 0;

  function processChunk() {
    if (requestId !== latestAnalysisRequestId) {
      return;
    }

    const end = Math.min(iter + chunkSize, iterations);
    for (; iter < end; iter += 1) {
      evaluateConfiguredIteration(activePlayers, deck, parsedShown, parsedHidden, unknownBoardCount, points);

      const opponentsCount = activePlayers.length - 1;
      for (let targetIdx = 0; targetIdx < activePlayers.length; targetIdx += 1) {
        const target = activePlayers[targetIdx];
        const deckCodes = allDeckCodes.filter((code) => !target.knownCodes.includes(code));

        const targetHand = target.knownCards.slice();
        for (let i = 0; i < target.unknownCount; i += 1) {
          targetHand.push(drawRandomParsedCard(deckCodes));
        }

        const opponentHands = [];
        for (let o = 0; o < opponentsCount; o += 1) {
          opponentHands.push([drawRandomParsedCard(deckCodes), drawRandomParsedCard(deckCodes)]);
        }

        const boardCards = [];
        for (let b = 0; b < 5; b += 1) {
          boardCards.push(drawRandomParsedCard(deckCodes));
        }

        const targetEval = evaluate7([...targetHand, ...boardCards]);
        let bestHand = targetEval;
        let winnerCount = 1;
        let targetIsWinner = true;

        for (let o = 0; o < opponentHands.length; o += 1) {
          const oppEval = evaluate7([...opponentHands[o], ...boardCards]);
          const cmp = compareHands(oppEval, bestHand);
          if (cmp > 0) {
            bestHand = oppEval;
            winnerCount = 1;
            targetIsWinner = false;
          } else if (cmp === 0) {
            winnerCount += 1;
          }
        }

        if (targetIsWinner) {
          rawPoints[targetIdx] += 1 / winnerCount;
        }
      }
    }

    if (iter < iterations) {
      state.analysis.status = `Running analysis... ${Math.floor((iter / iterations) * 100)}%`;
      renderAll();
      setTimeout(processChunk, 0);
      return;
    }

    const byPlayerIndex = {};
    const byPlayerRawMultiwayIndex = {};
    activePlayers.forEach((entry, idx) => {
      byPlayerIndex[entry.index] = (points[idx] / iterations) * 100;
      byPlayerRawMultiwayIndex[entry.index] = (rawPoints[idx] / iterations) * 100;
    });
    if (requestId === latestAnalysisRequestId) {
      applyAnalysisResult({ byPlayerIndex, byPlayerRawMultiwayIndex }, iterations, mode);
    }
  }

  setTimeout(processChunk, 0);
}

function computeEvFromEquity() {
  const totalBets = state.players.reduce((sum, player) => sum + clampInt(player.bet, 0, 100000000, 0), 0);
  const potOnly = state.pot;
  const potPlusBets = state.pot + totalBets;
  let hasPotOnly = false;
  let hasPotPlusBets = false;

  state.players.forEach((player) => {
    if (!player.inHand || typeof player.winPct !== "number") {
      player.evPotOnly = null;
      player.evPotPlusBets = null;
      return;
    }

    const equity = player.winPct / 100;

    if (potOnly > 0) {
      const sprPotOnly = player.stack / potOnly;
      player.evPotOnly = potOnly * (equity * (1 + 2 * sprPotOnly) - sprPotOnly);
      hasPotOnly = true;
    } else {
      player.evPotOnly = null;
    }

    if (potPlusBets > 0) {
      const sprPotPlusBets = player.stack / potPlusBets;
      player.evPotPlusBets = potPlusBets * (equity * (1 + 2 * sprPotPlusBets) - sprPotPlusBets);
      hasPotPlusBets = true;
    } else {
      player.evPotPlusBets = null;
    }
  });

  return { hasPotOnly, hasPotPlusBets };
}

function applyAnalysisResult(result, iterations, mode) {
  if (result.error) {
    invalidateAnalysis();
    state.analysis.status = result.error;
  } else {
    const rawMultiway = result.byPlayerRawMultiwayIndex || {};
    state.players.forEach((player, index) => {
      player.winPct = Object.prototype.hasOwnProperty.call(result.byPlayerIndex, index)
        ? result.byPlayerIndex[index]
        : null;
      player.rawMultiwayPct = Object.prototype.hasOwnProperty.call(rawMultiway, index)
        ? rawMultiway[index]
        : null;
    });

    if (mode === "ev") {
      const evStatus = computeEvFromEquity();
      if (evStatus.hasPotOnly && evStatus.hasPotPlusBets) {
        state.analysis.status = `Estimated EV (Pot and Pot+Bets) over ${iterations.toLocaleString()} simulations using equity + SPR (all-in, one-caller model).`;
      } else if (evStatus.hasPotPlusBets) {
        state.analysis.status = `Estimated EV (Pot+Bets) over ${iterations.toLocaleString()} simulations. Pot-only EV requires pot > 0.`;
      } else {
        state.analysis.status = `EV requires at least one positive pot basis. Equity estimated over ${iterations.toLocaleString()} simulations.`;
      }
    } else {
      state.players.forEach((player) => {
        player.evPotOnly = null;
        player.evPotPlusBets = null;
      });
      state.analysis.status = `Estimated win chance over ${iterations.toLocaleString()} simulations.`;
    }
  }
  ui.analyzeBtn.disabled = false;
  ui.analyzeEvBtn.disabled = false;
  renderAll();
}

function analysisPayload(iterations, requestId, mode) {
  return {
    requestId,
    iterations,
    mode,
    players: state.players.map((player, index) => ({
      index,
      inHand: player.inHand,
      cards: player.cards.map((card) => ({
        rank: card.rank,
        suit: card.suit,
        faceUp: card.faceUp
      }))
    })),
    board: state.board.map((card) => ({
      rank: card.rank,
      suit: card.suit,
      faceUp: card.faceUp
    }))
  };
}

function ensureEquityWorker() {
  if (equityWorker) {
    return true;
  }
  if (typeof window.Worker !== "function") {
    return false;
  }
  try {
    equityWorker = new Worker("equity-worker.js");
    equityWorker.addEventListener("message", (event) => {
      const result = event.data;
      if (!result || result.requestId !== latestAnalysisRequestId) {
        return;
      }
      applyAnalysisResult(result, state.analysis.iterations, result.mode || state.analysis.mode);
    });
    equityWorker.addEventListener("error", () => {
      equityWorker = null;
      if (ui.analyzeBtn.disabled) {
        const iterations = state.analysis.iterations;
        const requestId = latestAnalysisRequestId;
        const mode = state.analysis.mode;
        state.analysis.status = "Worker unavailable, running chunked main-thread analysis...";
        renderAll();
        runEquityAnalysisAsync(iterations, requestId, mode);
      }
    });
    return true;
  } catch {
    equityWorker = null;
    return false;
  }
}

function wireEvents() {
  document.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });

  ui.addPlayerBtn.addEventListener("click", addPlayer);
  ui.collectBetsBtn.addEventListener("click", collectBetsToPot);

  ui.potVisual.addEventListener("click", () => {
    if (state.inlineEdit.type === "pot") {
      return;
    }
    startPotInlineEdit();
  });

  ui.table.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }
    const editType = target.dataset.inlineEditInput;
    if (!editType) {
      return;
    }
    state.inlineEdit.value = target.value;
  });

  ui.table.addEventListener("keydown", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }
    if (!target.dataset.inlineEditInput) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      commitInlineEdit();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelInlineEdit();
    }
  });

  ui.table.addEventListener("focusout", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }
    if (!target.dataset.inlineEditInput) {
      return;
    }
    setTimeout(() => {
      if (!ui.table.contains(document.activeElement)) {
        commitInlineEdit();
        return;
      }
      const active = document.activeElement;
      if (!(active instanceof HTMLInputElement) || !active.dataset.inlineEditInput) {
        commitInlineEdit();
      }
    }, 0);
  });

  function startAnalysis(mode) {
    const iterations = clampInt(ui.analysisIters.value, 500, 50000, 8000);
    ui.analysisIters.value = iterations;
    state.analysis.iterations = iterations;
    state.analysis.mode = mode;
    latestAnalysisRequestId += 1;
    const requestId = latestAnalysisRequestId;
    state.analysis.status = mode === "ev" ? "Running EV analysis..." : "Running analysis...";
    ui.analyzeBtn.disabled = true;
    ui.analyzeEvBtn.disabled = true;
    renderAll();

    if (ensureEquityWorker()) {
      equityWorker.postMessage(analysisPayload(iterations, requestId, mode));
      return;
    }

    runEquityAnalysisAsync(iterations, requestId, mode);
  }

  ui.analyzeBtn.addEventListener("click", () => {
    startAnalysis("equity");
  });

  ui.analyzeEvBtn.addEventListener("click", () => {
    startAnalysis("ev");
  });

  document.querySelector(".panel").addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }
    const context = target.dataset.context;
    const field = target.dataset.field;
    if (!context || !field) {
      return;
    }
    updateFromContext(context, field, target.value, target.checked);
    if (field === "inHand") {
      invalidateAnalysis();
    }
    renderTable();
    ui.analysisOutput.textContent = state.analysis.status;
  });

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const betMarker = target.closest("[data-bet-player]");
    if (betMarker instanceof HTMLElement) {
      const idx = Number(betMarker.dataset.betPlayer);
      if (Number.isNaN(idx) || !state.players[idx]) {
        return;
      }
      startBetInlineEdit(idx);
      return;
    }
    const removeBtn = target.closest("[data-remove-player]");
    if (removeBtn instanceof HTMLButtonElement) {
      const idx = Number(removeBtn.dataset.removePlayer);
      removePlayer(idx);
      return;
    }
    const card = target.closest(".card-slot");
    if (!card) {
      return;
    }
    const context = card.dataset.slotContext;
    if (!context) {
      return;
    }
    openCardModal(context);
  });

  document.addEventListener("contextmenu", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const card = target.closest(".card-slot");
    if (!card) {
      return;
    }
    const context = card.dataset.slotContext;
    if (!context) {
      return;
    }
    const slotCard = readCardByContext(context);
    if (!slotCard || !hasAssignedCard(slotCard)) {
      return;
    }
    event.preventDefault();
    toggleCardFace(context);
  });

  ui.boardVisual.addEventListener("contextmenu", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const card = target.closest(".card-slot");
    if (!card) {
      return;
    }
    const context = card.dataset.slotContext;
    if (!context) {
      return;
    }
    const slotCard = readCardByContext(context);
    if (!slotCard || !hasAssignedCard(slotCard)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    toggleCardFace(context);
  });

  ui.closeModalBtn.addEventListener("click", closeCardModal);

  ui.modalBackdrop.addEventListener("click", (event) => {
    if (event.target === ui.modalBackdrop) {
      closeCardModal();
    }
  });

  ui.clearSlotBtn.addEventListener("click", () => {
    if (!state.modal.context) {
      return;
    }
    clearCard(state.modal.context);
    closeCardModal();
    renderAll();
  });

  ui.deckGrid.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) {
      return;
    }
    const code = target.dataset.deckCode;
    if (!code || !state.modal.context) {
      return;
    }
    setCardAtContext(state.modal.context, code);
    closeCardModal();
    renderAll();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.modal.open) {
      closeCardModal();
    }
  });

  window.addEventListener("resize", () => {
    renderTable();
  });
}

function init() {
  state.players = Array.from({ length: 6 }, (_, index) => createDefaultPlayer(index));
  ensurePlayers();
  wireEvents();
  renderAll();
}

init();

