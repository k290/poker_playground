const RANKS = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"];
const SUITS = ["s", "h", "d", "c"];

const sevenCardCombos = [
  [0, 1, 2, 3, 4], [0, 1, 2, 3, 5], [0, 1, 2, 3, 6], [0, 1, 2, 4, 5], [0, 1, 2, 4, 6],
  [0, 1, 2, 5, 6], [0, 1, 3, 4, 5], [0, 1, 3, 4, 6], [0, 1, 3, 5, 6], [0, 1, 4, 5, 6],
  [0, 2, 3, 4, 5], [0, 2, 3, 4, 6], [0, 2, 3, 5, 6], [0, 2, 4, 5, 6], [0, 3, 4, 5, 6],
  [1, 2, 3, 4, 5], [1, 2, 3, 4, 6], [1, 2, 3, 5, 6], [1, 2, 4, 5, 6], [1, 3, 4, 5, 6],
  [2, 3, 4, 5, 6]
];

function hasAssignedCard(card) {
  return Boolean(card && card.rank && card.suit);
}

function cardCode(card) {
  return `${card.rank}${card.suit}`;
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

function fullDeckCodes() {
  const deck = [];
  RANKS.forEach((rank) => {
    SUITS.forEach((suit) => {
      deck.push(`${rank}${suit}`);
    });
  });
  return deck;
}

function isKnownHoleCard(card) {
  return hasAssignedCard(card) && card.faceUp;
}

function safeValidateNoDuplicates(players, board) {
  const seen = new Set();
  for (const card of board) {
    if (!hasAssignedCard(card)) {
      continue;
    }
    const code = cardCode(card);
    if (seen.has(code)) {
      return `Duplicate card found: ${code}`;
    }
    seen.add(code);
  }
  for (const player of players) {
    if (!player.inHand) {
      continue;
    }
    for (const card of player.cards) {
      if (!isKnownHoleCard(card)) {
        continue;
      }
      const code = cardCode(card);
      if (seen.has(code)) {
        return `Duplicate card found: ${code}`;
      }
      seen.add(code);
    }
  }
  return "";
}

function drawRandomParsedCard(localDeck) {
  const pickIndex = Math.floor(Math.random() * localDeck.length);
  const [picked] = localDeck.splice(pickIndex, 1);
  return parseCardCode(picked);
}

function buildActiveSimulationPlayers(players) {
  return players
    .filter((player) => player.inHand)
    .map((player) => {
      const knownCards = [];
      const knownCodes = [];
      let unknownCount = 0;
      let assignedCount = 0;
      player.cards.forEach((card) => {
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
        index: player.index,
        knownCards,
        knownCodes,
        unknownCount,
        assignedCount
      };
    })
    .filter((player) => player.assignedCount === 2);
}

function buildLockedAnalysisCodes(activePlayers, board) {
  const used = new Set();
  board.forEach((card) => {
    if (hasAssignedCard(card)) {
      used.add(cardCode(card));
    }
  });
  activePlayers.forEach((player) => {
    player.knownCodes.forEach((code) => {
      used.add(code);
    });
  });
  return used;
}

function evaluateConfiguredIteration(activePlayers, baseDeckCodes, parsedShown, parsedHidden, unknownBoardCount, points) {
  const localDeck = baseDeckCodes.slice();
  const playerHands = activePlayers.map((player) => {
    const hand = player.knownCards.slice();
    for (let i = 0; i < player.unknownCount; i += 1) {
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
  activePlayers.forEach((player, idx) => {
    byPlayerRawMultiwayIndex[player.index] = (rawPoints[idx] / iterations) * 100;
  });
  return byPlayerRawMultiwayIndex;
}

function runEquityAnalysis(payload) {
  const { players, board, iterations } = payload;
  const duplicateError = safeValidateNoDuplicates(players, board);
  if (duplicateError) {
    return { error: duplicateError };
  }

  const activePlayers = buildActiveSimulationPlayers(players);

  if (activePlayers.length < 1) {
    return { error: "Need at least 1 included player with both hole cards assigned (face up or down)." };
  }

  const shownBoardCards = board.filter((card) => hasAssignedCard(card) && card.faceUp);
  const hiddenBoardCards = board.filter((card) => hasAssignedCard(card) && !card.faceUp);
  const unknownBoardCount = 5 - shownBoardCards.length - hiddenBoardCards.length;
  if (unknownBoardCount < 0) {
    return { error: "Board configuration error." };
  }

  const unknownHoleCount = activePlayers.reduce((sum, player) => sum + player.unknownCount, 0);
  const used = buildLockedAnalysisCodes(activePlayers, board);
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
  activePlayers.forEach((player, idx) => {
    byPlayerIndex[player.index] = (points[idx] / iterations) * 100;
  });
  const byPlayerRawMultiwayIndex = buildRawMultiwayByPlayerIndex(activePlayers, iterations);
  return { byPlayerIndex, byPlayerRawMultiwayIndex };
}

self.addEventListener("message", (event) => {
  const payload = event.data;
  const result = runEquityAnalysis(payload);
  self.postMessage({
    requestId: payload.requestId,
    mode: payload.mode,
    ...result
  });
});
