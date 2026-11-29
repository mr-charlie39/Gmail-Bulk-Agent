import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Mail,
  Plus,
  CheckCircle2,
  AlertTriangle,
  PauseCircle,
  PlayCircle,
  Trash2,
  Edit2,
  RefreshCw,
  ShieldCheck,
  Clock,
  Info,
  X,
  Lock,
  Activity,
} from 'lucide-react';
import { mailboxApi } from '../services/api';
import { DnsCheckResult, Mailbox, MailboxPreset } from '../types';

interface MailboxFormState {
  label: string;
  presetKey: 'gmail_ssl' | 'gmail_starttls' | 'outlook' | 'zoho' | 'custom';
  fromEmail: string;
  fromName: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPassword: string;
  imapHost: string;
  imapPort: number | '';
  imapSecure: boolean;
  dailyLimit: number;
  minDelaySeconds: number;
  maxDelaySeconds: number;
  sendWindowStart: number;
  sendWindowEnd: number;
  timezone: string;
  gradualRampEnabled: boolean;
  rampStepPerDay: number;
}

const DEFAULT_FORM: MailboxFormState = {
  label: '',
  presetKey: 'gmail_ssl',
  fromEmail: '',
  fromName: '',
  smtpHost: 'smtp.gmail.com',
  smtpPort: 465,
  smtpSecure: true,
  smtpUsername: '',
  smtpPassword: '',
  imapHost: 'imap.gmail.com',
  imapPort: 993,
  imapSecure: true,
  dailyLimit: 30,
  minDelaySeconds: 30,
  maxDelaySeconds: 120,
  sendWindowStart: 8,
  sendWindowEnd: 18,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  gradualRampEnabled: false,
  rampStepPerDay: 10,
};

export const Mailboxes: React.FC = () => {
  const queryClient = useQueryClient();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingMailbox, setEditingMailbox] = useState<Mailbox | null>(null);
  const [form, setForm] = useState<MailboxFormState>(DEFAULT_FORM);
  const [smtpUsernameTouched, setSmtpUsernameTouched] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [dnsResultsByMailbox, setDnsResultsByMailbox] = useState<Record<string, DnsCheckResult>>({});

  const { data: presets = [] } = useQuery<MailboxPreset[]>({
    queryKey: ['mailboxPresets'],
    queryFn: mailboxApi.getPresets,
  });

  const { data: mailboxes = [], isLoading } = useQuery<Mailbox[]>({
    queryKey: ['mailboxesList'],
    queryFn: mailboxApi.list,
    refetchInterval: 15000,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['mailboxesList'] });
    queryClient.invalidateQueries({ queryKey: ['analyticsOverview'] });
  };

  const createMutation = useMutation({
    mutationFn: mailboxApi.create,
    onSuccess: (res) => {
      invalidateAll();
      setDnsResultsByMailbox((prev) => ({ ...prev, [res.mailbox.id]: res.dnsCheck }));
      setIsModalOpen(false);
      setEditingMailbox(null);
      setForm(DEFAULT_FORM);
      if (res.verification.verified) {
        setBannerMessage({
          type: res.dnsCheck.warnings.length > 0 ? 'warning' : 'success',
          text:
            res.dnsCheck.warnings.length > 0
              ? `Mailbox ${res.mailbox.fromEmail} verified and active, with ${res.dnsCheck.warnings.length} DNS warning(s) below.`
              : `Mailbox ${res.mailbox.fromEmail} verified and ready for queued sending.`,
        });
      } else {
        setBannerMessage({
          type: 'error',
          text: `Mailbox saved, but SMTP verification failed: ${res.verification.error}`,
        });
      }
    },
    onError: (err: any) => {
      setFormError(err.response?.data?.error || err.message || 'Failed to add mailbox.');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => mailboxApi.update(id, data),
    onSuccess: (res) => {
      invalidateAll();
      setIsModalOpen(false);
      setEditingMailbox(null);
      setBannerMessage({
        type: 'success',
        text: `Mailbox ${res.mailbox.fromEmail} updated. Click Test Connection to re-verify if credentials changed.`,
      });
    },
    onError: (err: any) => {
      setFormError(err.response?.data?.error || err.message || 'Failed to update mailbox.');
    },
  });

  const testMutation = useMutation({
    mutationFn: mailboxApi.test,
    onSuccess: (res) => {
      invalidateAll();
      setDnsResultsByMailbox((prev) => ({ ...prev, [res.mailbox.id]: res.dnsCheck }));
      setBannerMessage(
        res.success
          ? {
              type: 'success',
              text: `SMTP connection verified for ${res.mailbox.fromEmail}.`,
            }
          : {
              type: 'error',
              text: `SMTP test failed for ${res.mailbox.fromEmail}: ${res.error}`,
            }
      );
    },
    onError: (err: any) => {
      setBannerMessage({
        type: 'error',
        text: err.response?.data?.error || 'SMTP test failed.',
      });
    },
  });

  const pauseMutation = useMutation({
    mutationFn: mailboxApi.pause,
    onSuccess: invalidateAll,
  });

  const resumeMutation = useMutation({
    mutationFn: mailboxApi.resume,
    onSuccess: invalidateAll,
  });

  const deleteMutation = useMutation({
    mutationFn: mailboxApi.remove,
    onSuccess: invalidateAll,
  });

  const applyPreset = (presetKey: MailboxFormState['presetKey']) => {
    const preset = presets.find((p) => p.key === presetKey);
    if (!preset) {
      setForm((prev) => ({ ...prev, presetKey }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      presetKey,
      smtpHost: preset.smtpHost || prev.smtpHost,
      smtpPort: preset.smtpPort,
      smtpSecure: preset.smtpSecure,
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      imapSecure: preset.imapSecure,
      dailyLimit: Math.min(prev.dailyLimit || preset.defaultDailyLimit, preset.hardMaxDailyCap),
    }));
  };

  const openCreateModal = () => {
    setEditingMailbox(null);
    setSmtpUsernameTouched(false);
    setFormError(null);
    setForm(DEFAULT_FORM);
    setIsModalOpen(true);
  };

  const openEditModal = (mb: Mailbox) => {
    setEditingMailbox(mb);
    setSmtpUsernameTouched(true);
    setFormError(null);
    setForm({
      label: mb.label,
      presetKey: (mb.presetKey as any) || 'custom',
      fromEmail: mb.fromEmail,
      fromName: mb.fromName || '',
      smtpHost: mb.smtpHost,
      smtpPort: mb.smtpPort,
      smtpSecure: mb.smtpSecure,
      smtpUsername: mb.smtpUsername,
      smtpPassword: '',
      imapHost: mb.imapHost || '',
      imapPort: mb.imapPort || '',
      imapSecure: mb.imapSecure,
      dailyLimit: mb.dailyLimit,
      minDelaySeconds: mb.minDelaySeconds,
      maxDelaySeconds: mb.maxDelaySeconds,
      sendWindowStart: mb.sendWindowStart,
      sendWindowEnd: mb.sendWindowEnd,
      timezone: mb.timezone,
      gradualRampEnabled: mb.gradualRampEnabled,
      rampStepPerDay: mb.rampStepPerDay,
    });
    setIsModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload: Record<string, any> = {
      label: form.label,
      presetKey: form.presetKey,
      fromEmail: form.fromEmail,
      fromName: form.fromName || null,
      smtpHost: form.smtpHost,
      smtpPort: Number(form.smtpPort),
      smtpSecure: Boolean(form.smtpSecure),
      smtpUsername: form.smtpUsername,
      imapHost: form.imapHost.trim() || null,
      imapPort: form.imapHost.trim() ? Number(form.imapPort || 993) : null,
      imapSecure: Boolean(form.imapSecure),
      dailyLimit: Number(form.dailyLimit),
      minDelaySeconds: Number(form.minDelaySeconds),
      maxDelaySeconds: Number(form.maxDelaySeconds),
      sendWindowStart: Number(form.sendWindowStart),
      sendWindowEnd: Number(form.sendWindowEnd),
      timezone: form.timezone,
      gradualRampEnabled: Boolean(form.gradualRampEnabled),
      rampStepPerDay: Number(form.rampStepPerDay),
    };

    if (editingMailbox) {
      if (form.smtpPassword.trim()) {
        payload.smtpPassword = form.smtpPassword;
      }
      updateMutation.mutate({ id: editingMailbox.id, data: payload });
    } else {
      payload.smtpPassword = form.smtpPassword;
      createMutation.mutate(payload);
    }
  };

  const isGmailSelected =
    form.presetKey === 'gmail_ssl' ||
    form.presetKey === 'gmail_starttls' ||
    form.smtpHost.toLowerCase().includes('gmail');

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <Mail className="h-6 w-6 text-brand-400" />
            Sending Mailboxes (SMTP / IMAP)
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Attach one or more SMTP mailboxes for paced, rotating outreach. Credentials are encrypted with AES-256-GCM at rest.
          </p>
        </div>

        <button
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold uppercase tracking-wider shadow-md shadow-brand-600/20"
        >
          <Plus className="h-4 w-4" />
          Add Mailbox
        </button>
      </div>

      {/* Feedback Banner */}
      {bannerMessage && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            bannerMessage.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : bannerMessage.type === 'warning'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          <span>{bannerMessage.text}</span>
          <button onClick={() => setBannerMessage(null)} className="text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Security Notice */}
      <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800/80 flex items-start gap-3 text-xs">
        <Lock className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
        <p className="text-slate-400 leading-relaxed">
          All SMTP passwords and app passwords are encrypted with <span className="font-mono text-emerald-400">AES-256-GCM</span> before storage and are never returned to the browser. Private/loopback/metadata IP targets are blocked automatically.
        </p>
      </div>

      {/* Mailboxes List */}
      {isLoading ? (
        <div className="p-12 text-center text-xs text-slate-400 bg-slate-900/60 border border-slate-800 rounded-2xl">
          Loading mailboxes...
        </div>
      ) : mailboxes.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/60 border border-slate-800 rounded-2xl space-y-3">
          <Mail className="h-10 w-10 text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-slate-200">No Sending Mailboxes Configured</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Add a Gmail App Password mailbox, Microsoft 365, Zoho, or custom domain SMTP server to start queuing approved outreach.
          </p>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold"
          >
            <Plus className="h-4 w-4" />
            Connect Your First Mailbox
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {mailboxes.map((mb) => {
            const dnsInfo = dnsResultsByMailbox[mb.id];
            const usagePct = mb.effectiveDailyLimit > 0
              ? Math.min(100, Math.round((mb.sentToday / mb.effectiveDailyLimit) * 100))
              : 0;

            return (
              <div
                key={mb.id}
                className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-6 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-base font-bold text-white">{mb.label}</h3>
                      <span
                        className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full border ${
                          mb.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            : mb.status === 'PAUSED'
                            ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                            : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                        }`}
                      >
                        {mb.status}
                      </span>
                      {mb.gradualRampEnabled && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/30">
                          Ramp Active ({mb.effectiveDailyLimit}/{mb.dailyLimit})
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-slate-300">
                      {mb.fromName ? `${mb.fromName} <${mb.fromEmail}>` : mb.fromEmail}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono">
                      SMTP: {mb.smtpHost}:{mb.smtpPort} ({mb.smtpSecure ? 'SSL/TLS' : 'STARTTLS'})
                      {' · '}
                      {mb.imapConfigured
                        ? `IMAP: ${mb.imapHost}:${mb.imapPort}`
                        : 'IMAP: Not configured'}
                    </p>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => testMutation.mutate(mb.id)}
                      disabled={testMutation.isPending}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 flex items-center gap-1.5"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${testMutation.isPending ? 'animate-spin' : ''}`} />
                      Test Connection
                    </button>

                    {mb.status === 'ACTIVE' ? (
                      <button
                        onClick={() => pauseMutation.mutate(mb.id)}
                        className="px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold border border-amber-500/30 flex items-center gap-1.5"
                      >
                        <PauseCircle className="h-3.5 w-3.5" />
                        Pause
                      </button>
                    ) : (
                      <button
                        onClick={() => resumeMutation.mutate(mb.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-semibold border border-emerald-500/30 flex items-center gap-1.5"
                      >
                        <PlayCircle className="h-3.5 w-3.5" />
                        Resume
                      </button>
                    )}

                    <button
                      onClick={() => openEditModal(mb)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                      title="Edit Mailbox"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>

                    <button
                      onClick={() => {
                        if (window.confirm(`Delete mailbox ${mb.fromEmail}?`)) {
                          deleteMutation.mutate(mb.id);
                        }
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 border border-slate-700"
                      title="Delete Mailbox"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Usage, Pacing & Window Stats */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className="flex items-center gap-1">
                        <Activity className="h-3.5 w-3.5 text-brand-400" />
                        24h Usage vs Limit
                      </span>
                      <span className="font-mono font-semibold text-white">
                        {mb.sentToday} / {mb.effectiveDailyLimit}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          usagePct >= 90 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${usagePct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between md:justify-start md:gap-4 text-slate-400">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-indigo-400" />
                      Pacing & Window:
                    </span>
                    <span className="font-mono text-slate-200">
                      {mb.minDelaySeconds}–{mb.maxDelaySeconds}s · {mb.sendWindowStart}:00–{mb.sendWindowEnd}:00 {mb.timezone}
                    </span>
                  </div>

                  <div className="flex items-center justify-between md:justify-end gap-2 text-slate-400">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    <span>
                      {mb.lastVerifiedAt
                        ? `Verified ${new Date(mb.lastVerifiedAt).toLocaleString()}`
                        : 'Not yet verified'}
                    </span>
                  </div>
                </div>

                {/* IMAP not configured note */}
                {!mb.imapConfigured && (
                  <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
                    <Info className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>
                      IMAP is not configured for this mailbox. Outbound SMTP sending works normally, but automatic bounce and reply detection is disabled.
                    </span>
                  </div>
                )}

                {/* Last error */}
                {mb.lastError && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">Last Error: </span>
                      <span>{mb.lastError}</span>
                    </div>
                  </div>
                )}

                {/* DNS Check Warnings */}
                {dnsInfo && (
                  <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-semibold text-slate-300">
                        DNS Check ({dnsInfo.domain}):
                      </span>
                      <span className={dnsInfo.spf.found ? 'text-emerald-400' : 'text-amber-400'}>
                        SPF: {dnsInfo.spf.found ? 'Found' : 'Missing'}
                      </span>
                      <span className={dnsInfo.dkim.found ? 'text-emerald-400' : 'text-amber-400'}>
                        DKIM: {dnsInfo.dkim.found ? `Found (${dnsInfo.dkim.matchedSelectors.join(', ')})` : 'Not detected'}
                      </span>
                      <span className={dnsInfo.dmarc.found ? 'text-emerald-400' : 'text-amber-400'}>
                        DMARC: {dnsInfo.dmarc.found ? 'Found' : 'Missing'}
                      </span>
                    </div>
                    {dnsInfo.warnings.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1 text-[11px] text-amber-300/90">
                        {dnsInfo.warnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Mailbox Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 my-8 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white">
                {editingMailbox ? `Edit Mailbox: ${editingMailbox.fromEmail}` : 'Add SMTP Mailbox'}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              {/* Provider Preset */}
              <div>
                <label className="block font-semibold text-slate-300 mb-1">Provider Preset</label>
                <select
                  value={form.presetKey}
                  onChange={(e) => applyPreset(e.target.value as MailboxFormState['presetKey'])}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-100"
                >
                  {presets.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Plain-language Gmail App Password Guide */}
              {isGmailSelected && (
                <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-200 space-y-1.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <Info className="h-4 w-4 text-indigo-300" />
                    How to create a Gmail App Password
                  </div>
                  <ol className="list-decimal pl-5 space-y-1 text-[11px] text-indigo-200/90">
                    <li>Open your Google Account security settings and make sure <strong>2-Step Verification</strong> is turned on.</li>
                    <li>Search for <strong>App passwords</strong> in your Google Account settings.</li>
                    <li>Create a new app password (for example, named &ldquo;AeroReach&rdquo;).</li>
                    <li>Paste the 16-character password Google gives you into the SMTP Password field below — never your normal Google login password.</li>
                  </ol>
                  <p className="text-[11px] text-amber-300">
                    Personal Gmail accounts are capped at 400 emails/day by default for deliverability safety.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Mailbox Label *</label>
                  <input
                    type="text"
                    required
                    value={form.label}
                    onChange={(e) => setForm({ ...form, label: e.target.value })}
                    placeholder="e.g., Founder Outreach Gmail"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Sender Display Name</label>
                  <input
                    type="text"
                    value={form.fromName}
                    onChange={(e) => setForm({ ...form, fromName: e.target.value })}
                    placeholder="e.g., Alex Mercer"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">From Email *</label>
                  <input
                    type="email"
                    required
                    value={form.fromEmail}
                    onChange={(e) => {
                      const nextEmail = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        fromEmail: nextEmail,
                        smtpUsername: smtpUsernameTouched ? prev.smtpUsername : nextEmail,
                      }));
                    }}
                    placeholder="you@yourdomain.com"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">SMTP Username *</label>
                  <input
                    type="text"
                    required
                    value={form.smtpUsername}
                    onChange={(e) => {
                      setSmtpUsernameTouched(true);
                      setForm({ ...form, smtpUsername: e.target.value });
                    }}
                    placeholder="you@yourdomain.com"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-300 mb-1">
                  {editingMailbox
                    ? 'SMTP Password / App Password (leave blank to keep current)'
                    : 'SMTP Password / App Password *'}
                </label>
                <input
                  type="password"
                  required={!editingMailbox}
                  value={form.smtpPassword}
                  onChange={(e) => setForm({ ...form, smtpPassword: e.target.value })}
                  placeholder="••••••••••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">SMTP Host *</label>
                  <input
                    type="text"
                    required
                    value={form.smtpHost}
                    onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                    placeholder="smtp.gmail.com"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">SMTP Port *</label>
                  <select
                    value={form.smtpPort}
                    onChange={(e) => {
                      const port = Number(e.target.value);
                      setForm({ ...form, smtpPort: port, smtpSecure: port === 465 });
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono"
                  >
                    <option value={465}>465 (SSL/TLS)</option>
                    <option value={587}>587 (STARTTLS)</option>
                    <option value={25}>25</option>
                    <option value={2525}>2525</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.smtpSecure}
                      onChange={(e) => setForm({ ...form, smtpSecure: e.target.checked })}
                      className="rounded border-slate-700 bg-slate-800"
                    />
                    <span>Implicit TLS (SSL)</span>
                  </label>
                </div>
              </div>

              {/* Optional IMAP Configuration */}
              <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="font-semibold text-slate-300">
                  Optional IMAP Settings (for Bounce &amp; Reply Detection)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-slate-400 mb-1">IMAP Host</label>
                    <input
                      type="text"
                      value={form.imapHost}
                      onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
                      placeholder="imap.gmail.com"
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">IMAP Port</label>
                    <select
                      value={form.imapPort}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          imapPort: e.target.value ? Number(e.target.value) : '',
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono"
                    >
                      <option value={993}>993 (SSL/TLS)</option>
                      <option value={143}>143 (STARTTLS)</option>
                    </select>
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.imapSecure}
                        onChange={(e) => setForm({ ...form, imapSecure: e.target.checked })}
                        className="rounded border-slate-700 bg-slate-800"
                      />
                      <span>IMAP TLS</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Pacing & Daily Cap */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Daily Limit</label>
                  <input
                    type="number"
                    min={1}
                    max={isGmailSelected ? 400 : 1500}
                    value={form.dailyLimit}
                    onChange={(e) => setForm({ ...form, dailyLimit: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Min Delay (sec)</label>
                  <input
                    type="number"
                    min={5}
                    value={form.minDelaySeconds}
                    onChange={(e) => setForm({ ...form, minDelaySeconds: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Max Delay (sec)</label>
                  <input
                    type="number"
                    min={5}
                    value={form.maxDelaySeconds}
                    onChange={(e) => setForm({ ...form, maxDelaySeconds: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Timezone</label>
                  <input
                    type="text"
                    value={form.timezone}
                    onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                    placeholder="UTC"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Send Window Start (0-23h)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={form.sendWindowStart}
                    onChange={(e) => setForm({ ...form, sendWindowStart: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">Send Window End (0-23h)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={form.sendWindowEnd}
                    onChange={(e) => setForm({ ...form, sendWindowEnd: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white"
                  />
                </div>
                <label className="flex items-center gap-2 pb-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.gradualRampEnabled}
                    onChange={(e) => setForm({ ...form, gradualRampEnabled: e.target.checked })}
                    className="rounded border-slate-700 bg-slate-800"
                  />
                  <span>Gradual daily ramp (+{form.rampStepPerDay}/day)</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  className="px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-bold"
                >
                  {createMutation.isPending || updateMutation.isPending
                    ? 'Verifying & Saving...'
                    : editingMailbox
                    ? 'Save Mailbox Changes'
                    : 'Verify & Save Mailbox'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
