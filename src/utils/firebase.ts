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
  addDoc,
  deleteDoc,
  query,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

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
  cargoType: 'general' | 'refrigerated' | 'hazmat' | 'high_value' | 'heavy_bulk';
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


