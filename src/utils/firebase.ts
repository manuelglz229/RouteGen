import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  collection,
  getDocs,
  deleteDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { LiveParticipant, LiveRoomSnapshot } from '../types/liveRoom';
import { recomputeParticipantFromRounds, sortLiveParticipants } from './liveRoomHelpers';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Validate Firestore connection on startup (non-blocking)
void (async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase Firestore offline: revisa la configuración en firebase-applet-config.json.');
    }
  }
})();

export interface RouteGenUser {
  uid: string;
  email: string;
  displayName: string;
  company: string;
  role: 'admin' | 'forwarder' | 'student';
}

export class FirebaseAuthUiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function formatFirebaseAuthError(err: unknown): { code: string; message: string } {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err);

  if (code === 'auth/popup-blocked') {
    return {
      code,
      message:
        'El navegador ha bloqueado la ventana emergente de Google. Permite las ventanas emergentes para este sitio o pulsa «Reintentar con redirección».',
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      message: 'Se cerró la ventana de Google antes de completar el acceso. Vuelve a intentarlo.',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'este dominio';
    return {
      code,
      message: `El dominio «${host}» aún no está autorizado en Firebase Authentication (Authorized Domains). Añádelo en la consola de Firebase o entra con código de clase / invitado.`,
    };
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return {
      code,
      message:
        'Este entorno embebido restringe las ventanas emergentes de Google. Prueba a abrir la app en una pestaña nueva o usa «Reintentar con redirección».',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: 'Error de red al conectar con Google Auth. Comprueba tu conexión e inténtalo de nuevo.',
    };
  }
  return {
    code: code || 'auth/unknown',
    message: rawMessage || 'No se pudo completar el inicio de sesión con Google.',
  };
}

function buildBaseUser(fbUser: FirebaseUser): RouteGenUser {
  const email = fbUser.email || '';
  const isAdmin = email.toLowerCase() === 'manuelglz229@gmail.com';
  return {
    uid: fbUser.uid,
    email,
    displayName: fbUser.displayName || email.split('@')[0] || 'Operador Logístico',
    company: isAdmin ? 'RouteGen Master Admin' : 'TransGlobal Freight Forwarders S.L.',
    role: isAdmin ? 'admin' : 'forwarder',
  };
}

const inflightProfileSync = new Map<string, Promise<RouteGenUser>>();

export async function syncUserProfile(fbUser: FirebaseUser): Promise<RouteGenUser> {
  const existingPromise = inflightProfileSync.get(fbUser.uid);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const baseUser = buildBaseUser(fbUser);
    const isAdmin = baseUser.role === 'admin';
    const userRef = doc(db, 'users', fbUser.uid);

    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data() as Partial<RouteGenUser>;
        const merged: RouteGenUser = {
          uid: fbUser.uid,
          email: baseUser.email || data.email || '',
          displayName: fbUser.displayName || data.displayName || baseUser.displayName,
          company: data.company || baseUser.company,
          role: isAdmin ? 'admin' : (data.role || 'forwarder'),
        };
        if (isAdmin && data.role !== 'admin') {
          await setDoc(userRef, { ...merged, updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
        }
        return merged;
      }

      await setDoc(
        userRef,
        { ...baseUser, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        { merge: true }
      );
      return baseUser;
    } catch (err) {
      // Do NOT block a valid Google Authentication session if Firestore profile sync fails/is offline
      console.warn('No se pudo sincronizar el perfil en Firestore (se usará sesión Google local):', err);
      return baseUser;
    } finally {
      inflightProfileSync.delete(fbUser.uid);
    }
  })();

  inflightProfileSync.set(fbUser.uid, task);
  return task;
}

export async function loginWithGoogle(): Promise<RouteGenUser> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return await syncUserProfile(result.user);
  } catch (err) {
    const formatted = formatFirebaseAuthError(err);
    throw new FirebaseAuthUiError(formatted.code, formatted.message);
  }
}

export async function loginWithGoogleRedirect(): Promise<void> {
  try {
    await signInWithRedirect(auth, googleProvider);
  } catch (err) {
    const formatted = formatFirebaseAuthError(err);
    throw new FirebaseAuthUiError(formatted.code, formatted.message);
  }
}

export async function consumeGoogleRedirectResult(): Promise<RouteGenUser | null> {
  try {
    const result = await getRedirectResult(auth);
    if (result?.user) {
      return await syncUserProfile(result.user);
    }
    return null;
  } catch (err) {
    const formatted = formatFirebaseAuthError(err);
    throw new FirebaseAuthUiError(formatted.code, formatted.message);
  }
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface Ra2SubmissionRecord {
  id: string;
  userId: string;
  studentName: string;
  studentEmail: string;
  missionId: string;
  missionTitle: string;
  incoterm: string;
  totalDistanceKm: number;
  totalDurationHours: number;
  estimatedCostEur: number;
  co2Kg: number;
  scoreOutOf10: number;
  passedCriteriaCount: number;
  justificationText: string;
  legsSummary: string;
  createdAt: string;
}

const LOCAL_RA2_KEY = 'routgen_ra2_submissions_v1';

export function getLocalRa2Submissions(): Ra2SubmissionRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_RA2_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveRa2Submission(
  submission: Omit<Ra2SubmissionRecord, 'id' | 'createdAt'>,
  isGuest: boolean
): Promise<Ra2SubmissionRecord> {
  const cleanId = `ra2_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const record: Ra2SubmissionRecord = {
    ...submission,
    id: cleanId,
    createdAt: new Date().toISOString(),
  };

  // Always save locally for instant UX continuity
  const existingLocal = getLocalRa2Submissions();
  localStorage.setItem(LOCAL_RA2_KEY, JSON.stringify([record, ...existingLocal].slice(0, 30)));

  if (!isGuest && auth.currentUser) {
    const path = `ra2Submissions/${cleanId}`;
    try {
      await setDoc(doc(db, 'ra2Submissions', cleanId), record);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return record;
}

export async function fetchRa2Submissions(
  userId: string,
  isAdmin: boolean,
  isGuest: boolean
): Promise<Ra2SubmissionRecord[]> {
  if (isGuest || !auth.currentUser) {
    return getLocalRa2Submissions();
  }
  const path = 'ra2Submissions';
  try {
    const colRef = collection(db, path);
    const q = isAdmin ? colRef : query(colRef, where('userId', '==', userId));
    const snap = await getDocs(q);
    const rows: Ra2SubmissionRecord[] = [];
    snap.forEach((d) => {
      rows.push(d.data() as Ra2SubmissionRecord);
    });
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return rows;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface ExamBankCaseItem {
  id: string;
  title: string;
  originCity: string;
  originCountry: string;
  originLat: number;
  originLng: number;
  originRegion: 'UE' | 'MENA' | 'América' | 'Asia';
  destinationCity: string;
  destinationCountry: string;
  destinationLat: number;
  destinationLng: number;
  destinationRegion: 'UE' | 'MENA' | 'América' | 'Asia';
  productName: string;
  cargoType: import('../types/logistics').CargoType;
  weightKg: number;
  volumeM3: number;
  maxBudgetEur: number;
  maxDays: number;
  briefing: string;
  recommendedIncoterms: string[];
  recommendedLoadUnits: string[];
}

export interface ExamBankRecord {
  id: string;
  title: string;
  description?: string;
  ownerUid: string;
  ownerEmail?: string;
  examPacing: 'student_paced' | 'teacher_paced';
  casesCount: number;
  cases: ExamBankCaseItem[];
  createdAt: string;
  updatedAt: string;
}

const LOCAL_EXAM_BANKS_KEY = 'routgen_exam_banks_v1';

export function getLocalExamBanks(): ExamBankRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_EXAM_BANKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setLocalExamBanks(banks: ExamBankRecord[]) {
  try {
    localStorage.setItem(LOCAL_EXAM_BANKS_KEY, JSON.stringify(banks.slice(0, 30)));
  } catch {}
}

export async function saveExamBank(input: {
  id?: string;
  title: string;
  description?: string;
  examPacing: 'student_paced' | 'teacher_paced';
  cases: ExamBankCaseItem[];
  createdAt?: string;
}): Promise<ExamBankRecord> {
  const now = new Date().toISOString();
  const cleanId =
    input.id && /^[a-zA-Z0-9_-]{4,120}$/.test(input.id)
      ? input.id
      : `exam_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const trimmedCases = input.cases.slice(0, 50);
  const ownerUid = auth.currentUser?.uid || 'local_admin';
  const record: ExamBankRecord = {
    id: cleanId,
    title: input.title.trim().slice(0, 160) || 'Examen Práctico RouteGen',
    description: (input.description || '').trim().slice(0, 400),
    ownerUid,
    ownerEmail: auth.currentUser?.email || 'manuelglz229@gmail.com',
    examPacing: input.examPacing,
    casesCount: trimmedCases.length,
    cases: trimmedCases,
    createdAt: input.createdAt || now,
    updatedAt: now,
  };

  const existingLocal = getLocalExamBanks().filter((b) => b.id !== cleanId);
  setLocalExamBanks([record, ...existingLocal]);

  if (auth.currentUser) {
    const path = `examBanks/${cleanId}`;
    try {
      await setDoc(doc(db, 'examBanks', cleanId), record);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return record;
}

export async function fetchExamBanks(): Promise<ExamBankRecord[]> {
  const local = getLocalExamBanks();
  if (!auth.currentUser) {
    return local;
  }
  const path = 'examBanks';
  try {
    const colRef = collection(db, path);
    const q = query(colRef, where('ownerUid', '==', auth.currentUser.uid));
    const snap = await getDocs(q);
    const rows: ExamBankRecord[] = [];
    snap.forEach((d) => {
      rows.push(d.data() as ExamBankRecord);
    });
    rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (rows.length > 0) {
      setLocalExamBanks(rows);
      return rows;
    }
    return local;
  } catch (error) {
    console.warn('Error al leer examBanks de Firestore (usando caché local):', error);
    return local;
  }
}

export async function deleteExamBank(id: string): Promise<void> {
  const filtered = getLocalExamBanks().filter((b) => b.id !== id);
  setLocalExamBanks(filtered);

  if (auth.currentUser) {
    const path = `examBanks/${id}`;
    try {
      await deleteDoc(doc(db, 'examBanks', id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

// ============================================================================
// LIVE CLASSROOM ROOMS & REAL-TIME SUBMISSIONS (FIRESTORE SYNC)
// ============================================================================
export interface LiveRoomFirestoreRecord
  extends Omit<LiveRoomSnapshot, 'startedAt' | 'finishedAt'> {
  startedAt?: string | null;
  finishedAt?: string | null;
  ownerUid: string;
  casesCount: number;
  updatedAt: string;
}

const LOCAL_LIVE_ROOMS_KEY = 'routgen_teacher_live_rooms_v1';

export function getLocalSavedLiveRooms(): LiveRoomFirestoreRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_LIVE_ROOMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function upsertLocalSavedLiveRoom(record: LiveRoomFirestoreRecord) {
  try {
    const existing = getLocalSavedLiveRooms().filter((r) => r.code !== record.code);
    localStorage.setItem(LOCAL_LIVE_ROOMS_KEY, JSON.stringify([record, ...existing].slice(0, 30)));
  } catch {}
}

function stripUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((v) => stripUndefinedDeep(v)) as unknown as T;
  }
  if (val !== null && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
}

export async function saveLiveRoomSnapshotToFirestore(
  room: LiveRoomSnapshot
): Promise<void> {
  const cleanCode = (room.code || '').trim().toUpperCase();
  if (!/^[a-zA-Z0-9_\-]{4,16}$/.test(cleanCode)) return;

  const ownerUid = auth.currentUser?.uid || 'local_admin';
  const totalCases = Math.max(1, Math.min(50, room.cases?.length || 1));
  const sanitizedParticipants = sortLiveParticipants(
    (room.participants || [])
      .slice(0, 200)
      .map((p) => recomputeParticipantFromRounds(p, totalCases))
  );

  const record: LiveRoomFirestoreRecord = stripUndefinedDeep({
    code: cleanCode,
    ownerUid,
    hostName: (room.hostName || 'Profesor').trim().slice(0, 80) || 'Profesor',
    examTitle: (room.examTitle || room.mission?.title || `Sala ${cleanCode}`).trim().slice(0, 160),
    examPacing: room.examPacing === 'teacher_paced' ? 'teacher_paced' : 'student_paced',
    currentCaseIndex: Math.max(0, Math.min(totalCases - 1, Number(room.currentCaseIndex) || 0)),
    status: room.status,
    casesCount: totalCases,
    cases: (room.cases || []).slice(0, 50),
    participants: sanitizedParticipants,
    mission: room.mission,
    originHub: room.originHub,
    destinationHub: room.destinationHub,
    createdAt: (room.createdAt || new Date().toISOString()).slice(0, 40),
    ...(room.startedAt ? { startedAt: String(room.startedAt).slice(0, 40) } : {}),
    ...(room.finishedAt ? { finishedAt: String(room.finishedAt).slice(0, 40) } : {}),
    updatedAt: new Date().toISOString(),
  });

  upsertLocalSavedLiveRoom(record);

  if (!auth.currentUser) return;
  const path = `liveRooms/${cleanCode}`;
  try {
    await setDoc(doc(db, 'liveRooms', cleanCode), record, { merge: true });
  } catch (error) {
    console.warn('No se pudo sincronizar la sala en vivo en Firestore:', error);
  }
}

export async function fetchLiveRoomFromFirestore(
  code: string
): Promise<LiveRoomSnapshot | null> {
  const cleanCode = (code || '').trim().toUpperCase();
  if (!/^[a-zA-Z0-9_\-]{4,16}$/.test(cleanCode) || !auth.currentUser) {
    return null;
  }
  const path = `liveRooms/${cleanCode}`;
  try {
    const snap = await getDoc(doc(db, 'liveRooms', cleanCode));
    if (!snap.exists()) return null;
    const data = snap.data() as LiveRoomFirestoreRecord;
    return {
      code: data.code,
      hostName: data.hostName,
      examTitle: data.examTitle,
      examPacing: data.examPacing,
      currentCaseIndex: data.currentCaseIndex ?? 0,
      status: data.status,
      createdAt: data.createdAt,
      startedAt: data.startedAt ?? null,
      finishedAt: data.finishedAt ?? null,
      mission: data.mission,
      originHub: data.originHub,
      destinationHub: data.destinationHub,
      cases: data.cases || [],
      participants: Array.isArray(data.participants) ? data.participants : [],
    };
  } catch (error) {
    console.warn(`Error leyendo ${path} en Firestore:`, error);
    return null;
  }
}

export async function fetchTeacherLiveRooms(): Promise<LiveRoomFirestoreRecord[]> {
  const local = getLocalSavedLiveRooms();
  if (!auth.currentUser) return local;
  const path = 'liveRooms';
  try {
    const q = query(collection(db, path), where('ownerUid', '==', auth.currentUser.uid));
    const snap = await getDocs(q);
    const byCode = new Map<string, LiveRoomFirestoreRecord>();
    local.forEach((r) => byCode.set(r.code, r));
    snap.forEach((d) => {
      const data = d.data() as LiveRoomFirestoreRecord;
      byCode.set(data.code, data);
    });
    const list = Array.from(byCode.values()).sort((a, b) =>
      (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
    );
    return list;
  } catch (error) {
    console.warn('Error listando salas guardadas en Firestore (usando caché local):', error);
    return local;
  }
}

export async function deleteTeacherLiveRoomFromFirestore(code: string): Promise<void> {
  const cleanCode = (code || '').trim().toUpperCase();
  try {
    const remaining = getLocalSavedLiveRooms().filter((r) => r.code !== cleanCode);
    localStorage.setItem(LOCAL_LIVE_ROOMS_KEY, JSON.stringify(remaining));
  } catch {}
  if (!auth.currentUser || !/^[a-zA-Z0-9_\-]{4,16}$/.test(cleanCode)) return;
  try {
    await deleteDoc(doc(db, 'liveRooms', cleanCode));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `liveRooms/${cleanCode}`);
  }
}

export async function saveStudentLiveSubmissionToFirestore(
  roomCode: string,
  participant: LiveParticipant
): Promise<void> {
  if (!auth.currentUser) return;
  const cleanCode = (roomCode || '').trim().toUpperCase();
  const cleanPid = (participant.participantId || '').trim();
  if (!/^[a-zA-Z0-9_\-]{4,16}$/.test(cleanCode) || !/^[a-zA-Z0-9_\-]{1,128}$/.test(cleanPid)) {
    return;
  }

  const normalized = recomputeParticipantFromRounds(
    participant,
    Math.max(1, participant.roundResults?.length || 1)
  );
  const payload = stripUndefinedDeep({
    participantId: cleanPid,
    userId: auth.currentUser.uid,
    name: (normalized.name || 'Alumno').trim().slice(0, 80) || 'Alumno',
    connected: Boolean(normalized.connected),
    step: Math.max(0, Math.min(4, Number(normalized.step) || 0)),
    currentCaseIndex: Math.max(0, Math.min(49, Number(normalized.currentCaseIndex) || 0)),
    completedCount: Math.max(0, Math.min(50, Number(normalized.completedCount) || 0)),
    totalScorePoints: Math.max(0, Math.min(500, Number(normalized.totalScorePoints) || 0)),
    legsCount: Math.max(0, Number(normalized.legsCount) || 0),
    submitted: Boolean(normalized.submitted),
    joinedAt: (normalized.joinedAt || new Date().toISOString()).slice(0, 40),
    ...(normalized.submittedAt ? { submittedAt: String(normalized.submittedAt).slice(0, 40) } : {}),
    ...(normalized.scoreOutOf10 !== null && normalized.scoreOutOf10 !== undefined
      ? { scoreOutOf10: Number(normalized.scoreOutOf10) }
      : {}),
    ...(normalized.totalCostEur !== null && normalized.totalCostEur !== undefined
      ? { totalCostEur: Number(normalized.totalCostEur) }
      : {}),
    ...(normalized.totalDays !== null && normalized.totalDays !== undefined
      ? { totalDays: Number(normalized.totalDays) }
      : {}),
    ...(normalized.totalDistanceKm !== null && normalized.totalDistanceKm !== undefined
      ? { totalDistanceKm: Number(normalized.totalDistanceKm) }
      : {}),
    ...(normalized.incoterm ? { incoterm: String(normalized.incoterm).slice(0, 20) } : {}),
    ...(normalized.loadUnit ? { loadUnit: String(normalized.loadUnit).slice(0, 40) } : {}),
    ...(normalized.legsSummary ? { legsSummary: String(normalized.legsSummary).slice(0, 500) } : {}),
    ...(normalized.justificationText
      ? { justificationText: String(normalized.justificationText).slice(0, 2000) }
      : {}),
    ...(normalized.budgetOk !== null && normalized.budgetOk !== undefined
      ? { budgetOk: Boolean(normalized.budgetOk) }
      : {}),
    ...(normalized.deadlineOk !== null && normalized.deadlineOk !== undefined
      ? { deadlineOk: Boolean(normalized.deadlineOk) }
      : {}),
    roundResults: (normalized.roundResults || []).slice(0, 50),
    updatedAt: new Date().toISOString(),
  });

  const path = `liveRooms/${cleanCode}/submissions/${cleanPid}`;
  try {
    await setDoc(doc(db, 'liveRooms', cleanCode, 'submissions', cleanPid), payload, {
      merge: true,
    });
  } catch (error) {
    console.warn(`No se pudo guardar entrega en Firestore (${path}):`, error);
  }
}

export function subscribeToLiveRoomSubmissions(
  roomCode: string,
  onUpdate: (submissions: LiveParticipant[]) => void
): () => void {
  const cleanCode = (roomCode || '').trim().toUpperCase();
  if (!auth.currentUser || !/^[a-zA-Z0-9_\-]{4,16}$/.test(cleanCode)) {
    return () => {};
  }
  const colRef = collection(db, 'liveRooms', cleanCode, 'submissions');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: LiveParticipant[] = [];
      snap.forEach((d) => {
        const data = d.data() as Partial<LiveParticipant>;
        if (!data.participantId) return;
        list.push({
          participantId: data.participantId,
          name: data.name || 'Alumno',
          connected: Boolean(data.connected),
          step: (data.step ?? 1) as LiveParticipant['step'],
          currentCaseIndex: data.currentCaseIndex ?? 0,
          completedCount: data.completedCount ?? 0,
          totalScorePoints: data.totalScorePoints ?? 0,
          legsCount: data.legsCount ?? 0,
          submitted: Boolean(data.submitted),
          joinedAt: data.joinedAt || new Date().toISOString(),
          submittedAt: data.submittedAt ?? null,
          scoreOutOf10: data.scoreOutOf10 ?? null,
          totalCostEur: data.totalCostEur ?? null,
          totalDays: data.totalDays ?? null,
          totalDistanceKm: data.totalDistanceKm ?? null,
          incoterm: data.incoterm ?? null,
          loadUnit: data.loadUnit ?? null,
          legsSummary: data.legsSummary ?? null,
          justificationText: data.justificationText ?? null,
          budgetOk: data.budgetOk ?? null,
          deadlineOk: data.deadlineOk ?? null,
          roundResults: Array.isArray(data.roundResults) ? data.roundResults : [],
        });
      });
      onUpdate(list);
    },
    (error) => {
      console.warn(`Listener liveRooms/${cleanCode}/submissions en espera:`, error);
    }
  );
}

export function subscribeToLiveRoomDoc(
  roomCode: string,
  onUpdate: (room: LiveRoomSnapshot) => void
): () => void {
  const cleanCode = (roomCode || '').trim().toUpperCase();
  if (!auth.currentUser || !/^[a-zA-Z0-9_\-]{4,16}$/.test(cleanCode)) {
    return () => {};
  }
  return onSnapshot(
    doc(db, 'liveRooms', cleanCode),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as LiveRoomFirestoreRecord;
      onUpdate({
        code: data.code,
        hostName: data.hostName,
        examTitle: data.examTitle,
        examPacing: data.examPacing,
        currentCaseIndex: data.currentCaseIndex ?? 0,
        status: data.status,
        createdAt: data.createdAt,
        startedAt: data.startedAt ?? null,
        finishedAt: data.finishedAt ?? null,
        mission: data.mission,
        originHub: data.originHub,
        destinationHub: data.destinationHub,
        cases: data.cases || [],
        participants: Array.isArray(data.participants) ? data.participants : [],
      });
    },
    (error) => {
      console.warn(`Listener liveRooms/${cleanCode} en espera:`, error);
    }
  );
}



