import type { Ra2Hub, Ra2Mission } from '../data/ra2Cases';

export type LiveRoomStatus = 'lobby' | 'active' | 'finished';

export type ExamPacingMode = 'student_paced' | 'teacher_paced';

export type LiveParticipantStep = 0 | 1 | 2 | 3 | 4;

export interface LiveRoomCase {
  mission: Ra2Mission;
  originHub: Ra2Hub;
  destinationHub: Ra2Hub;
}

export interface LiveParticipantRoundResult {
  caseIndex: number;
  missionTitle: string;
  scoreOutOf10: number;
  totalCostEur: number;
  totalDays: number;
  totalDistanceKm: number;
  incoterm: string;
  loadUnit: string;
  legsCount: number;
  legsSummary: string;
  justificationText: string;
  budgetOk: boolean;
  deadlineOk: boolean;
  submittedAt: string;
}

export interface LiveParticipant {
  participantId: string;
  name: string;
  connected: boolean;
  step: LiveParticipantStep; // 0 = lobby waiting, 1 = step 1, 2 = step 2 map, 3 = step 3 review, 4 = submitted
  currentCaseIndex: number;
  completedCount: number;
  totalScorePoints: number;
  legsCount: number;
  submitted: boolean;
  joinedAt: string;
  submittedAt: string | null;
  scoreOutOf10: number | null; // Average across completed cases
  totalCostEur: number | null;
  totalDays: number | null;
  totalDistanceKm: number | null;
  incoterm: string | null;
  loadUnit: string | null;
  legsSummary: string | null;
  justificationText: string | null;
  budgetOk: boolean | null;
  deadlineOk: boolean | null;
  roundResults: LiveParticipantRoundResult[];
}

export interface LiveRoomSnapshot {
  code: string;
  hostName: string;
  examTitle: string;
  examPacing: ExamPacingMode;
  currentCaseIndex: number;
  status: LiveRoomStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  mission: Ra2Mission;
  originHub: Ra2Hub;
  destinationHub: Ra2Hub;
  cases: LiveRoomCase[];
  participants: LiveParticipant[];
}

export type LiveRoomClientMessage =
  | { type: 'host:subscribe'; code: string; hostSecret: string }
  | { type: 'host:start'; code: string; hostSecret: string }
  | { type: 'host:finish'; code: string; hostSecret: string }
  | { type: 'host:reopen'; code: string; hostSecret: string }
  | { type: 'host:next_case'; code: string; hostSecret: string }
  | { type: 'host:set_case'; code: string; hostSecret: string; caseIndex: number }
  | { type: 'student:join'; code: string; participantId: string; name: string }
  | {
      type: 'student:progress';
      code: string;
      participantId: string;
      name?: string;
      caseIndex?: number;
      step: LiveParticipantStep;
      legsCount: number;
    }
  | {
      type: 'student:submit';
      code: string;
      participantId: string;
      name?: string;
      caseIndex?: number;
      scoreOutOf10: number;
      totalCostEur: number;
      totalDays: number;
      totalDistanceKm: number;
      incoterm: string;
      loadUnit: string;
      legsCount: number;
      legsSummary: string;
      justificationText: string;
      budgetOk: boolean;
      deadlineOk: boolean;
    };

export type LiveRoomServerMessage =
  | { type: 'room:state'; room: LiveRoomSnapshot }
  | { type: 'room:error'; message: string };
