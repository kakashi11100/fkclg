/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { dbService } from '../../services/db';
import { Search } from 'lucide-react';

export const AuditTrailView: React.FC = () => {
  const auditLogs = dbService.getAuditLogs();
  const [searchQuery, setSearchQuery] = useState('');

  const filteredLogs = auditLogs.filter((log) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      log.action.toLowerCase().includes(q) ||
      log.tableName.toLowerCase().includes(q) ||
      (log.notes && log.notes.toLowerCase().includes(q)) ||
      (log.oldValue && log.oldValue.toLowerCase().includes(q)) ||
      (log.newValue && log.newValue.toLowerCase().includes(q)) ||
      log.userName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Audit Log
        </h1>
        <span className="text-xs text-slate-500 font-medium">
          {filteredLogs.length} records
        </span>
      </div>

      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search action, table, user, or notes..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full text-xs pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
          />
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 font-semibold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Entity</th>
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Details / Values</th>
                <th className="py-2.5 px-4 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-slate-700 dark:text-slate-300">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400 font-sans">
                    No matching audit records found.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          log.action === 'UPDATE'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            : log.action === 'BULK_INGEST'
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        }`}
                      >
                        {log.action}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 dark:text-slate-100 font-semibold">
                      {log.tableName}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-slate-600 dark:text-slate-300">
                      {log.userName}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-slate-600 dark:text-slate-300 space-y-1">
                      {log.notes && <div>{log.notes}</div>}
                      {(log.oldValue || log.newValue) && (
                        <div className="text-[11px] font-mono">
                          {log.field && <span className="text-slate-400 mr-1">[{log.field}]</span>}
                          {log.oldValue && (
                            <span className="line-through text-rose-500 mr-1">{log.oldValue}</span>
                          )}
                          {log.oldValue && log.newValue && <span className="mr-1">&rarr;</span>}
                          {log.newValue && (
                            <strong className="text-emerald-600 dark:text-emerald-400">{log.newValue}</strong>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-400 text-[11px] font-sans whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
