import React, { useState } from 'react';
import { Building2, Shield, User, X } from 'lucide-react';
import { getForwarderProfile, saveForwarderProfile, type ForwarderProfile } from '../utils/freightAuth';

interface ForwarderAuthModalProps {
  open: boolean;
  onClose: () => void;
}

export const ForwarderAuthModal: React.FC<ForwarderAuthModalProps> = ({ open, onClose }) => {
  const current = getForwarderProfile();
  const [name, setName] = useState(current.name);
  const [company, setCompany] = useState(current.company);
  const [role, setRole] = useState<ForwarderProfile['role']>(current.role);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !company.trim()) return;
    saveForwarderProfile({
      name: name.trim(),
      company: company.trim(),
      role,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-[#F8FAFC]">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-[#1A4CE0] text-white flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Perfil de Freight Forwarder</h3>
              <p className="text-[11px] text-slate-500">Identificación de operador logístico / alumno</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-8 h-8 rounded-xl hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-[#1A4CE0]" />
              <span>Nombre y Apellidos del Operador / Alumno</span>
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Manuel González"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-[#F8FAFC] text-xs text-slate-900 focus:bg-white focus:border-[#1A4CE0] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-[#1A4CE0]" />
              <span>Empresa / Agencia Forwarder</span>
            </label>
            <input
              type="text"
              required
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Ej. TransGlobal Freight Forwarders S.L."
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-[#F8FAFC] text-xs text-slate-900 focus:bg-white focus:border-[#1A4CE0] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#1A4CE0]" />
              <span>Rol Académico / Profesional</span>
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as any)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-[#F8FAFC] text-xs text-slate-900 focus:bg-white focus:border-[#1A4CE0] focus:outline-none"
            >
              <option value="Forwarder / Operador Logístico">Forwarder / Operador Logístico</option>
              <option value="Director de Tráfico">Director de Tráfico / Supply Chain Manager</option>
              <option value="Estudiante / Alumno">Estudiante / Alumno de Logística</option>
              <option value="Gestor de Flota">Gestor de Flota e Intermodal</option>
            </select>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
            >
              Guardar perfil de Forwarder
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
