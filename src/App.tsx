/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { UserRole } from './types';
import { dbService } from './services/db';
import { Header } from './components/common/Header';
import { Sidebar } from './components/common/Sidebar';
import { PrincipalOfficeView } from './components/views/PrincipalOfficeView';
import { IngestionView } from './components/views/IngestionView';
import { DataEditorView } from './components/views/DataEditorView';
import { VerificationView } from './components/views/VerificationView';
import { AuditTrailView } from './components/views/AuditTrailView';

export default function App() {
  const [currentRole, setCurrentRole] = useState<UserRole>('principal');
  const [activeView, setActiveView] = useState<string>('reports');
  const [hasUnsavedGridEdits, setHasUnsavedGridEdits] = useState<boolean>(false);
  const [ingestionTarget, setIngestionTarget] = useState<{ batchName?: string; branchCode?: string } | null>(null);
  const [pendingNav, setPendingNav] = useState<
    | { type: 'role'; role: UserRole }
    | { type: 'view'; view: string }
    | null
  >(null);
  const [, setDbVersion] = useState<number>(0);

  useEffect(() => {
    const unsubscribe = dbService.subscribe(() => {
      setDbVersion((v) => v + 1);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    dbService.setPauseBackendSync(hasUnsavedGridEdits);
  }, [hasUnsavedGridEdits]);

  const applyRoleChange = (newRole: UserRole) => {
    setHasUnsavedGridEdits(false);
    setCurrentRole(newRole);
    if (newRole === 'principal') {
      setActiveView('reports');
    } else {
      setActiveView('ingestion');
    }
  };

  const handleRoleChange = (newRole: UserRole) => {
    if (activeView === 'data-editor' && hasUnsavedGridEdits && newRole !== currentRole) {
      setPendingNav({ type: 'role', role: newRole });
      return;
    }
    applyRoleChange(newRole);
  };

  const handleSelectView = (view: string) => {
    if (currentRole === 'principal') {
      setActiveView('reports');
      return;
    }
    if (activeView === 'data-editor' && view !== 'data-editor' && hasUnsavedGridEdits) {
      setPendingNav({ type: 'view', view });
      return;
    }
    if (view !== 'data-editor') {
      setHasUnsavedGridEdits(false);
    }
    setActiveView(view);
  };

  const confirmPendingNavigation = () => {
    if (!pendingNav) return;
    if (pendingNav.type === 'role') {
      applyRoleChange(pendingNav.role);
    } else {
      setHasUnsavedGridEdits(false);
      setActiveView(pendingNav.view);
    }
    setPendingNav(null);
  };

  const saveError = dbService.getLastSaveError();

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans">
      <Header
        currentRole={currentRole}
        onRoleChange={handleRoleChange}
        activeView={activeView}
      />

      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        <Sidebar
          currentRole={currentRole}
          activeView={activeView}
          onSelectView={handleSelectView}
        />

        <main
          className={`flex-1 overflow-y-auto bg-slate-50/70 dark:bg-slate-950 ${
            currentRole === 'admin' && activeView === 'data-editor'
              ? 'p-3 sm:p-4 md:p-5'
              : 'p-4 sm:p-6 md:p-8'
          }`}
        >
          <div
            className={
              currentRole === 'admin' && activeView === 'data-editor'
                ? 'w-full'
                : 'max-w-7xl mx-auto'
            }
          >
            {saveError && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200 text-xs shadow-xs">
                <p className="font-bold">Storage save warning</p>
                <p className="mt-0.5 text-rose-800 dark:text-rose-300">{saveError}</p>
              </div>
            )}

            {currentRole === 'principal' && <PrincipalOfficeView />}

            {currentRole === 'admin' && activeView === 'ingestion' && (
              <IngestionView
                targetContext={ingestionTarget}
                onClearTargetContext={() => setIngestionTarget(null)}
              />
            )}
            {currentRole === 'admin' && activeView === 'data-editor' && (
              <DataEditorView
                currentRole={currentRole}
                onUnsavedChange={setHasUnsavedGridEdits}
              />
            )}
            {currentRole === 'admin' && activeView === 'verification' && (
              <VerificationView
                onNavigateToIngestion={(target) => {
                  setIngestionTarget(target || null);
                  handleSelectView('ingestion');
                }}
              />
            )}
            {currentRole === 'admin' && activeView === 'audit-trail' && <AuditTrailView />}
          </div>
        </main>
      </div>

      {pendingNav && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-lg">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Unsaved Data Grid Changes
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              You have unsaved staged edits in the Data Grid. Discard them and leave?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingNav(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                Stay
              </button>
              <button
                type="button"
                onClick={confirmPendingNavigation}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Discard & Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
