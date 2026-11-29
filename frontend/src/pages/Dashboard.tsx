import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Send,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  Users,
  Activity,
  Layers,
  ChevronRight,
} from 'lucide-react';
import { analyticsApi } from '../services/api';
import { AnalyticsOverview } from '../types';

export const Dashboard: React.FC = () => {
  const { data: analytics } = useQuery<AnalyticsOverview>({
    queryKey: ['analyticsOverview'],
    queryFn: analyticsApi.getOverview,
    refetchInterval: 10000,
  });

  const kpis = analytics?.kpis || {
    totalEmails: 0,
    sent: 0,
    queued: 0,
    sending: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    failed: 0,
    bounced: 0,
    replied: 0,
    totalRecipients: 0,
    campaigns: 0,
    approvalRate: 100,
  };

  const mailboxSummary = analytics?.mailboxSummary || {
    totalCount: 0,
    activeCount: 0,
    imapConfiguredCount: 0,
    totalSentToday: 0,
    totalDailyLimit: 0,
    mailboxes: [],
  };

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Outreach Operations Hub</h1>
          <p className="text-sm text-slate-400 mt-1">
            Real-time status of your paced SMTP outreach queue, mailboxes, and human approval guardrails.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to="/user/ai-studio"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-sm font-semibold shadow-lg shadow-brand-600/20 transition-all"
          >
            <Sparkles className="h-4 w-4" />
            Generate New Drafts
          </Link>
          <Link
            to="/user/approval"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold border border-slate-700 transition-all"
          >
            <CheckCircle2 className="h-4 w-4 text-amber-400" />
            Review Queue ({kpis.pending})
          </Link>
        </div>
      </div>

      {mailboxSummary.activeCount === 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 backdrop-blur-sm">
          <div className="flex items-start gap-3.5">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 mt-0.5">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-amber-200">No Active Sending Mailbox Configured</h3>
              <p className="text-xs text-amber-300/80 mt-0.5 leading-relaxed">
                Add and verify at least one SMTP mailbox (Gmail App Password, Microsoft 365, Zoho, or custom domain) to enable queued sending.
              </p>
            </div>
          </div>
          <Link
            to="/user/mailboxes"
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs uppercase tracking-wider shrink-0 transition-all shadow-md shadow-amber-500/20 flex items-center gap-2"
          >
            Configure Mailbox
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 hover:border-slate-700/80 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">SMTP Accepted</span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
              <Send className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-white">{kpis.sent}</span>
            <span className="text-xs text-emerald-400 font-medium">accepted by SMTP</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span>Queued / Sending</span>
            <span className="font-medium text-indigo-400">
              {kpis.queued} queued · {kpis.sending} sending
            </span>
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 hover:border-slate-700/80 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Pending Human Review</span>
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-amber-400">{kpis.pending}</span>
            <span className="text-xs text-slate-400 font-medium">Awaiting approval</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span>Safety Guardrail</span>
            <span className="font-semibold text-amber-400">Enforced</span>
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 hover:border-slate-700/80 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Verified Prospects</span>
            <div className="p-2 rounded-xl bg-brand-500/10 text-brand-400">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-white">{kpis.totalRecipients}</span>
            <span className="text-xs text-slate-400 font-medium">In repository</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span>Replies / Bounces</span>
            <span className="font-medium text-slate-300">
              {kpis.replied} replied · {kpis.bounced} bounced
            </span>
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 hover:border-slate-700/80 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Outreach Campaigns</span>
            <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-400">
              <Layers className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-white">{kpis.campaigns}</span>
            <span className="text-xs text-slate-400 font-medium">Campaigns</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span>Composition</span>
            <span className="font-medium text-indigo-400">Deterministic Templates</span>
          </div>
        </div>
      </div>

      {/* Mailbox Status Card & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">SMTP Mailboxes</h3>
                <p className="text-xs text-slate-400">Paced Queue Rotation</p>
              </div>
            </div>
            <span
              className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                mailboxSummary.activeCount > 0
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
              }`}
            >
              {mailboxSummary.activeCount} Active
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1 border-b border-slate-800/60">
              <span className="text-slate-400">24h Usage / Cap</span>
              <span className="font-mono text-slate-200">
                {mailboxSummary.totalSentToday} / {mailboxSummary.totalDailyLimit}
              </span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-slate-800/60">
              <span className="text-slate-400">Credential Storage</span>
              <span className="text-emerald-400 font-mono">AES-256-GCM Encrypted</span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-slate-800/60">
              <span className="text-slate-400">IMAP Bounce/Reply Sync</span>
              <span className="text-slate-300 font-medium">
                {mailboxSummary.imapConfiguredCount}/{mailboxSummary.totalCount} mailboxes
              </span>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-slate-400">Outbound Policy</span>
              <span className="text-indigo-400 font-semibold">Explicit Approval Enforced</span>
            </div>
          </div>

          <div className="pt-2">
            <Link
              to="/user/mailboxes"
              className="w-full py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border border-slate-700"
            >
              Manage SMTP Mailboxes
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-2 bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-brand-400" />
              <h3 className="text-sm font-bold text-white">Recent Dispatch Activity</h3>
            </div>
            <Link to="/user/history" className="text-xs text-brand-400 hover:text-brand-300 font-medium flex items-center gap-1">
              View All History <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="space-y-2.5">
            {analytics?.recentActivity && analytics.recentActivity.length > 0 ? (
              analytics.recentActivity.slice(0, 5).map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-slate-800/40 border border-slate-800/80 flex items-center justify-between gap-4 hover:border-slate-700 transition-all"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-200 truncate">
                        {item.recipient?.name || item.recipient?.email}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono truncate">
                        &lt;{item.recipient?.email}&gt;
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 truncate mt-0.5">{item.subject}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                        item.status === 'SMTP_ACCEPTED' || item.status === 'REPLIED'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : item.status === 'QUEUED' || item.status === 'SENDING'
                          ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                          : item.status === 'PENDING_APPROVAL'
                          ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                          : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                      }`}
                    >
                      {item.status.replace('_', ' ')}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {new Date(item.sentAt || item.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-12 text-center text-slate-500 text-xs">
                No email activity recorded yet. Start by composing drafts in Email Studio.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
