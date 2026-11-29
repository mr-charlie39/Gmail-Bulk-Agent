import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History as HistoryIcon } from 'lucide-react';
import { historyApi } from '../services/api';
import { EmailMessage } from '../types';

export const History: React.FC = () => {
  const [selectedStatus, setSelectedStatus] = useState('');

  const { data: historyList } = useQuery<EmailMessage[]>({
    queryKey: ['emailHistory', selectedStatus],
    queryFn: () => historyApi.list(selectedStatus ? { status: selectedStatus } : undefined),
    refetchInterval: 10000,
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <HistoryIcon className="h-6 w-6 text-brand-400" />
            Dispatch Ledger &amp; Audit History
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Transaction log of outbound SMTP attempts, Message-IDs, bounces, and detected replies.
          </p>
        </div>

        <select
          value={selectedStatus}
          onChange={(e) => setSelectedStatus(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-brand-500"
        >
          <option value="">All Statuses</option>
          <option value="SMTP_ACCEPTED">SMTP Accepted</option>
          <option value="REPLIED">Replied</option>
          <option value="BOUNCED">Bounced</option>
          <option value="FAILED">Failed</option>
        </select>
      </div>

      <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-900/40">
              <th className="py-3.5 px-6">Recipient</th>
              <th className="py-3.5 px-6">Subject Line</th>
              <th className="py-3.5 px-6">Status</th>
              <th className="py-3.5 px-6">Message ID / Error</th>
              <th className="py-3.5 px-6 text-right">Timestamp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-xs text-slate-200">
            {historyList && historyList.length > 0 ? (
              historyList.map((item) => (
                <tr key={item.id} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-3.5 px-6">
                    <div className="font-semibold text-white">
                      {item.recipient?.name || item.recipient?.email}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">{item.recipient?.email}</div>
                  </td>
                  <td className="py-3.5 px-6">
                    <div className="font-medium text-slate-200 line-clamp-1">{item.subject}</div>
                    <div className="text-[11px] text-slate-500">
                      Campaign: {item.campaign?.name || 'General Outreach'}
                    </div>
                  </td>
                  <td className="py-3.5 px-6">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                        item.status === 'SMTP_ACCEPTED' || item.status === 'REPLIED'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : item.status === 'BOUNCED'
                          ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                          : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                      }`}
                    >
                      {item.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-3.5 px-6 font-mono text-[11px] text-slate-400">
                    {item.messageId ? (
                      <span className="text-emerald-400 truncate max-w-xs block" title={item.messageId}>
                        {item.messageId}
                      </span>
                    ) : item.bounceReason || item.errorMessage || item.errorLog ? (
                      <span
                        className="text-rose-400 truncate max-w-xs block"
                        title={item.bounceReason || item.errorMessage || item.errorLog}
                      >
                        {item.bounceReason || item.errorMessage || item.errorLog}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-3.5 px-6 text-right text-[11px] text-slate-400">
                    {new Date(item.sentAt || item.updatedAt).toLocaleString()}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="py-12 text-center text-slate-500">
                  No dispatch records found matching criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
