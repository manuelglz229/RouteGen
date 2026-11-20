import React, { useEffect, useMemo, useState } from 'react';
import { Award, ClipboardCheck, Download, FileSpreadsheet, Shield, ShieldAlert, Trophy, User, Users, RefreshCw, Database } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import {
  db,
  fetchRa2Submissions,
  fetchTeacherLiveRooms,
  type LiveRoomFirestoreRecord,
  type Ra2SubmissionRecord,
  type RouteGenUser,
} from '../utils/firebase';
import {
  exportLiveRoomGradesToExcel,
  exportPracticeSubmissionsToExcel,
} from '../utils/examWorkbook';
import type { LiveRoomSnapshot } from '../types/liveRoom';
import { ExamBuilderStudio } from './ExamBuilderStudio';

interface AdminDashboardProps {
  currentUser: RouteGenUser;
  onLaunchLiveRoom?: (payload: {
    code: string;
    hostSecret: string;
    room: LiveRoomSnapshot;
  }) => void;
}

type AdminSection = 'exams' | 'users' | 'ra2';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  onLaunchLiveRoom,
}) => {
  const [section, setSection] = useState<AdminSection>('exams');
  const [users, setUsers] = useState<RouteGenUser[]>([]);
  const [submissions, setSubmissions] = useState<Ra2SubmissionRecord[]>([]);
  const [savedLiveRooms, setSavedLiveRooms] = useState<LiveRoomFirestoreRecord[]>([]);
  const [expandedRoomCode, setExpandedRoomCode] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAllData = async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await getDocs(collection(db, 'users'));
      const list: RouteGenUser[] = [];
      snap.forEach((d) => {
        list.push(d.data() as RouteGenUser);
      });
      setUsers(list);

      const [subs, rooms] = await Promise.all([
        fetchRa2Submissions(currentUser.uid, true, false),
        fetchTeacherLiveRooms(),
      ]);
      setSubmissions(subs);
      setSavedLiveRooms(rooms);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los registros de Firestore.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAllData();
  }, [currentUser.uid]);

  const studentPracticeRanking = useMemo(() => {
    const byStudent = new Map<
      string,
      {
        key: string;
        studentName: string;
        studentEmail: string;
        count: number;
        totalPoints: number;
        lastDate: string;
      }
    >();
    for (const s of submissions) {
      const key = (s.userId || s.studentEmail || s.studentName || 'anon').toLowerCase();
      const prev = byStudent.get(key);
      const pts = Number(s.scoreOutOf10) || 0;
      if (!prev) {
        byStudent.set(key, {
          key,
          studentName: s.studentName || 'Alumno',
          studentEmail: s.studentEmail || '',
          count: 1,
          totalPoints: pts,
          lastDate: s.createdAt || '',
        });
      } else {
        prev.count += 1;
        prev.totalPoints += pts;
        if ((s.createdAt || '') > prev.lastDate) {
          prev.lastDate = s.createdAt || '';
        }
      }
    }
    return Array.from(byStudent.values()).sort(
      (a, b) => b.totalPoints - a.totalPoints || b.count - a.count
    );
  }, [submissions]);

  if (currentUser.role !== 'admin') {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-[#F4F6FA]">
        <div className="bg-white border border-rose-200 rounded-2xl p-6 max-w-md text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">Acceso restringido a Administradores</h2>
          <p className="text-xs text-slate-600">
            Esta sección de control y auditoría solo está disponible para el administrador principal (<code className="font-mono">manuelglz229@gmail.com</code>).
          </p>
        </div>
      </div>
    );
  }

  const avgScore =
    submissions.length > 0
      ? (submissions.reduce((s, r) => s + r.scoreOutOf10, 0) / submissions.length).toFixed(1)
      : '—';

  return (
    <main className="flex-1 flex flex-col overflow-y-auto bg-[#F4F6FA] p-4 sm:p-6 lg:p-8">
      <div className="max-w-6xl w-full mx-auto space-y-6">
        {/* Header banner */}
        <div className="bg-white rounded-3xl border border-slate-200/90 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 text-[11px] font-bold">
              <Shield className="w-3.5 h-3.5" />
              <span>Panel de Control Admin · Base de Datos «routgen»</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Gestión Docente, Exámenes QR y Casos Prácticos
            </h1>
            <p className="text-xs text-slate-500">
              Importa exámenes desde Excel, genera salas Kahoot con código QR y revisa cuentas y entregas en Firestore.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-[#F3F5F8] p-1 rounded-xl border border-slate-200/80 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setSection('exams')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  section === 'exams' ? 'bg-white text-[#1A4CE0] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Exámenes y QR</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('users')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  section === 'users' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cuentas ({users.length})
              </button>
              <button
                type="button"
                onClick={() => setSection('ra2')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  section === 'ra2' ? 'bg-white text-[#1A4CE0] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Entregas ({submissions.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => void fetchAllData()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-700 text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#1A4CE0]' : ''}`} />
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        {error && section !== 'exams' && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        )}

        {section === 'exams' && (
          <ExamBuilderStudio
            defaultHostName={currentUser.displayName || 'Profesor'}
            onLaunchLiveRoom={(payload) => {
              if (onLaunchLiveRoom) onLaunchLiveRoom(payload);
            }}
          />
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-1">
            <div className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#1A4CE0]" />
              <span>Cuentas Registradas</span>
            </div>
            <div className="text-2xl font-black text-slate-900 font-mono tabular-nums">
              {users.length}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-1">
            <div className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 text-[#1A4CE0]" />
              <span>Prácticas Recibidas</span>
            </div>
            <div className="text-2xl font-black text-slate-900 font-mono tabular-nums">
              {submissions.length}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-1">
            <div className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <Award className="w-4 h-4 text-emerald-600" />
              <span>Nota Media</span>
            </div>
            <div className="text-2xl font-black text-emerald-700 font-mono tabular-nums">
              {avgScore} / 10
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-1">
            <div className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <Database className="w-4 h-4 text-purple-600" />
              <span>Base de Datos Firestore</span>
            </div>
            <div className="text-xs font-bold text-slate-900 font-mono pt-1">
              routgen (Activa)
            </div>
          </div>
        </div>

        {/* Users Table */}
        {section === 'users' && (
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Listado de Usuarios en Firestore</h3>
              <span className="text-xs font-mono text-slate-400">Total: {users.length}</span>
            </div>

            {loading ? (
              <div className="p-12 text-center space-y-2">
                <RefreshCw className="w-6 h-6 text-[#1A4CE0] animate-spin mx-auto" />
                <p className="text-xs text-slate-500">Cargando registros de usuarios...</p>
              </div>
            ) : users.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-500">
                No hay usuarios registrados todavía.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="p-3.5 pl-5">Operador / Alumno</th>
                      <th className="p-3.5">Correo Electrónico</th>
                      <th className="p-3.5">Empresa / Forwarder</th>
                      <th className="p-3.5">Rol en la App</th>
                      <th className="p-3.5 pr-5 font-mono">UID Firebase</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => {
                      const isAdminUser = u.email?.toLowerCase() === 'manuelglz229@gmail.com' || u.role === 'admin';
                      return (
                        <tr key={u.uid} className="hover:bg-slate-50/70 transition-colors">
                          <td className="p-3.5 pl-5 font-bold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                              <User className="w-3.5 h-3.5" />
                            </span>
                            <span>{u.displayName || 'Sin nombre'}</span>
                          </td>
                          <td className="p-3.5 text-slate-600 font-mono">{u.email}</td>
                          <td className="p-3.5 text-slate-700 font-medium">{u.company}</td>
                          <td className="p-3.5">
                            <span
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase ${
                                isAdminUser
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-blue-50 text-[#1A4CE0]'
                              }`}
                            >
                              {isAdminUser ? 'Administrador' : 'Forwarder'}
                            </span>
                          </td>
                          <td className="p-3.5 pr-5 font-mono text-[11px] text-slate-400">{u.uid}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Student Submissions & Accumulated Rankings */}
        {section === 'ra2' && (
          <div className="space-y-5">
            {/* Saved Live Classroom Rooms (Exámenes QR con notas persistidas) */}
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-500" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Salas en Vivo y Exámenes QR Guardados ({savedLiveRooms.length})
                  </h3>
                </div>
                <span className="text-[11px] text-slate-500">
                  Incluye puntos acumulados, podio y descarga directa a Excel
                </span>
              </div>

              {savedLiveRooms.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Aún no hay salas en vivo guardadas. Cuando lances un examen o reto en vivo se archivará aquí automáticamente.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {savedLiveRooms.map((rm) => {
                    const isExpanded = expandedRoomCode === rm.code;
                    const ranked = rm.participants || [];
                    const submittedCnt = ranked.filter(
                      (p) => (p.completedCount || (p.submitted ? 1 : 0)) > 0
                    ).length;
                    return (
                      <div key={rm.code} className="p-4 sm:p-5 space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md bg-[#EFF4FF] text-[#1A4CE0] font-mono font-bold">
                                {rm.code}
                              </span>
                              <span className="font-bold text-slate-900 text-sm">{rm.examTitle}</span>
                              <span className="text-[11px] text-slate-500">
                                ({rm.casesCount || rm.cases?.length || 1} supuestos)
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {ranked.length} alumnos ({submittedCnt} con entregas) ·{' '}
                              {new Date(rm.updatedAt || rm.createdAt).toLocaleString('es-ES')}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {ranked.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedRoomCode(isExpanded ? null : rm.code)}
                                className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-[#1A4CE0] text-slate-700 font-semibold cursor-pointer"
                              >
                                {isExpanded ? 'Ocultar Ranking' : 'Ver Podio y Ranking'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                exportLiveRoomGradesToExcel({
                                  ...rm,
                                  startedAt: rm.startedAt ?? null,
                                  finishedAt: rm.finishedAt ?? null,
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Excel</span>
                            </button>
                          </div>
                        </div>

                        {isExpanded && ranked.length > 0 && (
                          <div className="bg-[#F8FAFC] border border-slate-200 rounded-2xl overflow-hidden">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                                  <th className="py-2 px-3 w-10">#</th>
                                  <th className="py-2 px-3">Alumno</th>
                                  <th className="py-2 px-3 text-right">Completados</th>
                                  <th className="py-2 px-3 text-right">Nota Media</th>
                                  <th className="py-2 px-3 text-right">Puntos Acum.</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {ranked.map((p, idx) => (
                                  <tr key={p.participantId}>
                                    <td className="py-2 px-3 font-mono font-bold text-slate-500">
                                      {idx + 1}
                                    </td>
                                    <td className="py-2 px-3 font-bold text-slate-900">{p.name}</td>
                                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                                      {p.completedCount || (p.submitted ? 1 : 0)} /{' '}
                                      {rm.casesCount || rm.cases?.length || 1}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                                      {p.scoreOutOf10 !== null ? `${p.scoreOutOf10.toFixed(1)}/10` : '—'}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono font-black text-[#1A4CE0] tabular-nums">
                                      {(p.totalScorePoints || 0).toFixed(1)} pts
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Accumulated Student Practice Ranking */}
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#1A4CE0]" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Ranking Acumulado de Prácticas Individuales ({studentPracticeRanking.length} alumnos)
                  </h3>
                </div>
                {submissions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => exportPracticeSubmissionsToExcel(submissions)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Descargar Excel Acumulado</span>
                  </button>
                )}
              </div>

              {studentPracticeRanking.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Aún no hay prácticas individuales registradas.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-3 pl-5 w-12">#</th>
                        <th className="p-3">Alumno</th>
                        <th className="p-3">Email</th>
                        <th className="p-3 text-right">Prácticas</th>
                        <th className="p-3 text-right">Nota Media</th>
                        <th className="p-3 pr-5 text-right">Puntos Acumulados</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentPracticeRanking.map((row, idx) => (
                        <tr key={row.key} className="hover:bg-slate-50/70">
                          <td className="p-3 pl-5 font-mono font-bold text-slate-500">{idx + 1}</td>
                          <td className="p-3 font-bold text-slate-900">{row.studentName}</td>
                          <td className="p-3 font-mono text-slate-600">{row.studentEmail}</td>
                          <td className="p-3 text-right font-mono font-bold text-slate-800 tabular-nums">
                            {row.count}
                          </td>
                          <td className="p-3 text-right font-mono text-slate-700 tabular-nums">
                            {(row.totalPoints / Math.max(1, row.count)).toFixed(1)} / 10
                          </td>
                          <td className="p-3 pr-5 text-right font-mono font-black text-sm text-[#1A4CE0] tabular-nums">
                            {row.totalPoints.toFixed(1)} pts
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Individual Detailed Submissions Log */}
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Historial Detallado de Entregas Individuales
                </h3>
                <span className="text-xs font-mono text-slate-400">Total: {submissions.length}</span>
              </div>

              {loading ? (
                <div className="p-12 text-center space-y-2">
                  <RefreshCw className="w-6 h-6 text-[#1A4CE0] animate-spin mx-auto" />
                  <p className="text-xs text-slate-500">Cargando prácticas...</p>
                </div>
              ) : submissions.length === 0 ? (
                <div className="p-12 text-center text-xs text-slate-500">
                  Ningún alumno ha guardado entregas todavía en Firestore.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {submissions.map((s) => (
                    <div key={s.id} className="p-4 sm:p-5 hover:bg-slate-50/70 transition-colors space-y-2 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900 text-sm">{s.missionTitle}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            <strong>{s.studentName}</strong> ({s.studentEmail}) · Incoterm{' '}
                            <span className="font-mono font-bold text-slate-800">{s.incoterm}</span> ·{' '}
                            {new Date(s.createdAt).toLocaleString('es-ES')}
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums">
                          <div
                            className={`text-base font-black ${
                              s.scoreOutOf10 >= 7
                                ? 'text-emerald-700'
                                : s.scoreOutOf10 >= 5
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {s.scoreOutOf10.toFixed(1)} / 10
                          </div>
                        </div>
                      </div>

                      <div className="font-mono text-[11px] text-slate-700 tabular-nums bg-[#F8FAFC] border border-slate-200/70 rounded-xl px-3 py-2">
                        {s.legsSummary} · {s.totalDistanceKm.toLocaleString('es-ES')} km · {s.totalDurationHours} h ·{' '}
                        {s.estimatedCostEur.toLocaleString('es-ES')} € · {s.co2Kg} kg CO₂
                      </div>

                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        <strong>Conclusión:</strong> {s.justificationText}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
