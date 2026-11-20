import type {
  LiveParticipant,
  LiveParticipantRoundResult,
  LiveRoomSnapshot,
} from '../types/liveRoom.ts';

export function deduplicateRoundResults(
  results: LiveParticipantRoundResult[] | undefined | null
): LiveParticipantRoundResult[] {
  if (!Array.isArray(results) || results.length === 0) return [];
  const byCase = new Map<number, LiveParticipantRoundResult>();
  for (const r of results) {
    if (!r || typeof r.caseIndex !== 'number') continue;
    const prev = byCase.get(r.caseIndex);
    if (!prev || (r.submittedAt || '') >= (prev.submittedAt || '')) {
      byCase.set(r.caseIndex, r);
    }
  }
  return Array.from(byCase.values()).sort((a, b) => a.caseIndex - b.caseIndex);
}

export function recomputeParticipantFromRounds(
  participant: LiveParticipant,
  totalCases: number
): LiveParticipant {
  const safeTotalCases = Math.max(1, totalCases);
  const rounds = deduplicateRoundResults(participant.roundResults);

  if (rounds.length === 0) {
    const fallbackPoints =
      typeof participant.totalScorePoints === 'number' && participant.totalScorePoints > 0
        ? Math.round(participant.totalScorePoints * 10) / 10
        : participant.submitted && typeof participant.scoreOutOf10 === 'number'
          ? Math.round(participant.scoreOutOf10 * 10) / 10
          : 0;
    return {
      ...participant,
      roundResults: [],
      completedCount: participant.completedCount || (participant.submitted ? 1 : 0),
      totalScorePoints: fallbackPoints,
    };
  }

  const sumPoints = rounds.reduce((acc, r) => acc + (Number(r.scoreOutOf10) || 0), 0);
  const completedCount = rounds.length;
  const totalScorePoints = Math.round(sumPoints * 10) / 10;
  const avgScore = Math.round((sumPoints / completedCount) * 100) / 100;

  let latestRound = rounds[rounds.length - 1];
  for (const r of rounds) {
    if ((r.submittedAt || '') >= (latestRound.submittedAt || '')) {
      latestRound = r;
    }
  }

  return {
    ...participant,
    roundResults: rounds,
    completedCount,
    totalScorePoints,
    scoreOutOf10: avgScore,
    submitted: completedCount >= safeTotalCases,
    submittedAt: latestRound.submittedAt || participant.submittedAt,
    totalCostEur: latestRound.totalCostEur,
    totalDays: latestRound.totalDays,
    totalDistanceKm: latestRound.totalDistanceKm,
    incoterm: latestRound.incoterm,
    loadUnit: latestRound.loadUnit,
    legsCount: latestRound.legsCount,
    legsSummary: latestRound.legsSummary,
    justificationText: latestRound.justificationText,
    budgetOk: latestRound.budgetOk,
    deadlineOk: latestRound.deadlineOk,
  };
}

export function sortLiveParticipants(list: LiveParticipant[]): LiveParticipant[] {
  return [...list].sort((a, b) => {
    const aDone = a.completedCount || (a.submitted ? 1 : 0);
    const bDone = b.completedCount || (b.submitted ? 1 : 0);
    const aHas = aDone > 0 ? 1 : 0;
    const bHas = bDone > 0 ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;

    if (aHas > 0 && bHas > 0) {
      const aPts =
        typeof a.totalScorePoints === 'number' && a.totalScorePoints > 0
          ? a.totalScorePoints
          : (a.scoreOutOf10 ?? 0) * aDone;
      const bPts =
        typeof b.totalScorePoints === 'number' && b.totalScorePoints > 0
          ? b.totalScorePoints
          : (b.scoreOutOf10 ?? 0) * bDone;
      const ptsDiff = bPts - aPts;
      if (Math.abs(ptsDiff) > 0.05) return ptsDiff;

      const avgDiff = (b.scoreOutOf10 ?? 0) - (a.scoreOutOf10 ?? 0);
      if (Math.abs(avgDiff) > 0.01) return avgDiff;

      if (aDone !== bDone) return bDone - aDone;

      const costDiff = (a.totalCostEur ?? 999999) - (b.totalCostEur ?? 999999);
      if (costDiff !== 0) return costDiff;

      return (a.submittedAt || '').localeCompare(b.submittedAt || '');
    }

    if (b.step !== a.step) return b.step - a.step;
    return (a.joinedAt || '').localeCompare(b.joinedAt || '');
  });
}

export function mergeLiveParticipants(
  lists: LiveParticipant[][],
  totalCases: number
): LiveParticipant[] {
  const byId = new Map<string, LiveParticipant>();

  for (const group of lists) {
    if (!Array.isArray(group)) continue;
    for (const incoming of group) {
      if (!incoming?.participantId) continue;
      const existing = byId.get(incoming.participantId);
      if (!existing) {
        byId.set(incoming.participantId, recomputeParticipantFromRounds(incoming, totalCases));
        continue;
      }

      const mergedRounds = deduplicateRoundResults([
        ...(existing.roundResults || []),
        ...(incoming.roundResults || []),
      ]);

      const mergedStep = Math.max(existing.step || 0, incoming.step || 0) as LiveParticipant['step'];
      const mergedCaseIndex = Math.max(
        existing.currentCaseIndex || 0,
        incoming.currentCaseIndex || 0
      );

      const candidate: LiveParticipant = {
        ...existing,
        ...incoming,
        name: incoming.name || existing.name,
        connected: Boolean(existing.connected || incoming.connected),
        step: mergedStep,
        currentCaseIndex: mergedCaseIndex,
        joinedAt:
          existing.joinedAt && incoming.joinedAt
            ? existing.joinedAt <= incoming.joinedAt
              ? existing.joinedAt
              : incoming.joinedAt
            : existing.joinedAt || incoming.joinedAt,
        roundResults: mergedRounds,
      };
      byId.set(incoming.participantId, recomputeParticipantFromRounds(candidate, totalCases));
    }
  }

  return sortLiveParticipants(Array.from(byId.values()));
}

const STATUS_PRIORITY: Record<LiveRoomSnapshot['status'], number> = {
  lobby: 0,
  active: 1,
  finished: 2,
};

export function mergeLiveRoomSnapshots(
  primary: LiveRoomSnapshot | null,
  secondary: LiveRoomSnapshot | null,
  extraParticipants: LiveParticipant[] = []
): LiveRoomSnapshot | null {
  const base = primary || secondary;
  if (!base) return null;

  const totalCases = Math.max(
    1,
    primary?.cases?.length || 0,
    secondary?.cases?.length || 0
  );

  const mergedParticipants = mergeLiveParticipants(
    [
      primary?.participants || [],
      secondary?.participants || [],
      extraParticipants,
    ],
    totalCases
  );

  const chosenStatus =
    primary && secondary
      ? STATUS_PRIORITY[secondary.status] > STATUS_PRIORITY[primary.status]
        ? secondary.status
        : primary.status
      : base.status;

  const chosenCaseIdx = Math.max(
    primary?.currentCaseIndex || 0,
    secondary?.currentCaseIndex || 0
  );
  const casesList =
    (primary?.cases?.length ? primary.cases : secondary?.cases) || base.cases;
  const activeCase = casesList[Math.min(chosenCaseIdx, Math.max(0, casesList.length - 1))];

  return {
    ...base,
    status: chosenStatus,
    startedAt: primary?.startedAt || secondary?.startedAt || null,
    finishedAt: primary?.finishedAt || secondary?.finishedAt || null,
    currentCaseIndex: chosenCaseIdx,
    cases: casesList,
    mission: activeCase?.mission || base.mission,
    originHub: activeCase?.originHub || base.originHub,
    destinationHub: activeCase?.destinationHub || base.destinationHub,
    participants: mergedParticipants,
  };
}
