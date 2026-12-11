/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { UserRole } from '../../types';
import { ArrowRightLeft } from 'lucide-react';

interface HeaderProps {
  currentRole: UserRole;
  onRoleChange: (role: UserRole) => void;
  activeView?: string;
}

export const Header: React.FC<HeaderProps> = ({ currentRole, onRoleChange }) => {
  return (
    <header className="flex items-center justify-between gap-4 px-4 sm:px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 uppercase truncate">
            Nirmala College of Engineering
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold shrink-0">
            KTU · NIE
          </span>
        </div>
        <p className="text-[11px] text-slate-500 font-medium truncate">
          {currentRole === 'principal' ? "Principal's Office" : 'Admin Console'}
        </p>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div className="hidden sm:block text-right text-xs leading-tight">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            {currentRole === 'principal' ? 'Prof. M D Sreekumar' : 'Academic Cell Admin'}
          </p>
          <p className="text-[10px] text-slate-500">
            {currentRole === 'principal' ? 'Principal' : 'Administrator'}
          </p>
        </div>

        <button
          onClick={() => onRoleChange(currentRole === 'principal' ? 'admin' : 'principal')}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg border border-slate-300 dark:border-slate-700 transition-colors whitespace-nowrap cursor-pointer"
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>Switch to {currentRole === 'principal' ? 'Admin' : 'Principal'}</span>
        </button>
      </div>
    </header>
  );
};
