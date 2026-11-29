import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminApi } from '../../services/api';
import { AdminMailbox } from '../../types';
import { Mail, CheckCircle2, AlertCircle, PauseCircle, RefreshCw, Lock, Sliders } from 'lucide-react';

export const AdminMailboxes: React.FC = () => {
  const queryClient = useQueryClient();
  const [overrideTarget, setOverrideTarget] = useState<AdminMailbox | null>(null);
  const [overrideCapInput, setOverrideCapInput] = useState('400');

  const { data: mailboxes = [], isLoading, refetch } = useQuery<AdminMailbox[]>({
    queryKey: ['adminMailboxes'],
    queryFn: adminApi.listMailboxes,
    refetchInterval: 15000,
  });

  const overrideMutation = useMutation({
    mutationFn: ({ id, dailyLimit }: { id: string; dailyLimit: number }) =>
      adminApi.overrideMailboxDailyLimit(id, {
        dailyLimit,
        adminMaxDailyLimitOverride: dailyLimit,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminMailboxes'] });
      setOverrideTarget(null);
    },
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Mail className="h-6 w-6 text-rose-500" />
            Configured SMTP Mailboxes
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Platform-wide view of employee SMTP/IMAP mailboxes, daily usage caps, and verification status.
          </p>
        </div>

        <button
          onClick={() => refetch()}
          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors border border-slate-700"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh Mailboxes</span>
        </button>
      </div>

      {/* Security Boundary Banner */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-rose-950/40 via-slate-900 to-slate-900 border border-rose-500/30 flex items-start gap-3">
        <div className="h-9 w-9 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center shrink-0 mt-0.5">
          <Lock className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <h4 className="text-xs font-bold text-rose-200">
            Cryptographic Credential Isolation (AES-256-GCM)
          </h4>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            All SMTP and IMAP passwords are encrypted at rest with AES-256-GCM (unique IV, auth tag, and key version). Passwords, ciphertexts, IVs, and auth tags are never exposed in admin or user API responses.
          </p>
        </div>
      </div>

      <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl overflow-hidden shadow-sm">
        {isLoading ? (
          <div className="p-12 text-center text-xs text-slate-400">Loading mailboxes...</div>
        ) : mailboxes.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No employee has configured an SMTP mailbox yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/90 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Mailbox</th>
                  <th className="py-3 px-4">SMTP / IMAP</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">24h Usage / Cap</th>
                  <th className="py-3 px-4">Key Ver</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {mailboxes.map((mb) => (
                  <tr key={mb.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-200">{mb.employeeName}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{mb.employeeLoginEmail}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-200">{mb.label}</div>
                      <div className="text-[11px] text-brand-300 font-mono">{mb.fromEmail}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[11px] text-slate-300">
                      <div>{mb.smtpHost}:{mb.smtpPort}</div>
                      <div className="text-slate-500">
                        {mb.imapConfigured ? `IMAP ${mb.imapHost}:${mb.imapPort}` : 'No IMAP'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {mb.status === 'ACTIVE' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          <CheckCircle2 className="h-3 w-3" />
                          ACTIVE
                        </span>
                      ) : mb.status === 'PAUSED' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-amber-500/10 text-amber-400 border border-amber-500/20">
                          <PauseCircle className="h-3 w-3" />
                          PAUSED
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-rose-500/10 text-rose-400 border border-rose-500/20" title={mb.lastError || ''}>
                          <AlertCircle className="h-3 w-3" />
                          ERROR
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-200">
                      {mb.sentToday} / {mb.effectiveDailyLimit}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-400 text-[11px]">
                      v{mb.keyVersion}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        onClick={() => {
                          setOverrideTarget(mb);
                          setOverrideCapInput(String(mb.dailyLimit));
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] border border-slate-700"
                      >
                        <Sliders className="h-3 w-3" />
                        Set Cap
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {overrideTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-sm w-full space-y-4">
            <h3 className="text-sm font-bold text-white">
              Override Daily Cap for {overrideTarget.fromEmail}
            </h3>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Daily Limit Override</label>
              <input
                type="number"
                min={1}
                max={10000}
                value={overrideCapInput}
                onChange={(e) => setOverrideCapInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setOverrideTarget(null)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={() =>
                  overrideMutation.mutate({
                    id: overrideTarget.id,
                    dailyLimit: Number(overrideCapInput) || 30,
                  })
                }
                disabled={overrideMutation.isPending}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                Save Override
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
