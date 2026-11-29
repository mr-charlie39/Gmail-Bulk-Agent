import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Edit3,
  Loader2,
  Mail,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import {
  approvalApi,
  emailApi,
  extractApiError,
  userApi,
} from '../services/api';
import { EmailMessage, SendReadiness } from '../types';

const STATUS_BADGE: Record<string, string> = {
  PENDING_APPROVAL: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  DRAFT: 'bg-slate-700/60 text-slate-300 border-slate-600',
  APPROVED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  QUEUED: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  SENDING: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  SMTP_ACCEPTED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  SENT: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  FAILED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  REJECTED: 'bg-slate-800 text-slate-400 border-slate-700',
};

export const ApprovalQueue: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const campaignIdParam = searchParams.get('campaignId') || '';

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Edit modal state
  const [editingEmail, setEditingEmail] = useState<EmailMessage | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');

  // Reject modal state
  const [rejectingEmail, setRejectingEmail] = useState<EmailMessage | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Send confirmation & progress state
  const [showSendConfirm, setShowSendConfirm] = useState(false);
  const [isSendingBatch, setIsSendingBatch] = useState(false);
  const [sendProgressText, setSendProgressText] = useState<string | null>(null);

  const {
    data: queue = [],
    isLoading: loadingQueue,
    refetch: refetchQueue,
  } = useQuery<EmailMessage[]>({
    queryKey: ['approvals', 'queue', campaignIdParam],
    queryFn: () => approvalApi.getQueue(campaignIdParam || undefined),
    refetchInterval: (query) => {
      const rows = (query.state.data as EmailMessage[] | undefined) || [];
      const hasInFlight = rows.some((r) => r.status === 'QUEUED' || r.status === 'SENDING');
      return isSendingBatch || hasInFlight ? 3000 : false;
    },
  });

  const { data: readiness, refetch: refetchReadiness } = useQuery<SendReadiness>({
    queryKey: ['send-readiness'],
    queryFn: () => userApi.getSendReadiness(),
    refetchInterval: isSendingBatch ? 4000 : false,
  });

  // Extract distinct batches/campaigns from loaded queue when unfiltered, or keep current
  const batchOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of queue) {
      if (item.campaignId && item.campaign?.name) {
        map.set(item.campaignId, item.campaign.name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [queue]);

  useEffect(() => {
    setSelectedIds([]);
  }, [campaignIdParam]);

  const pendingItems = useMemo(
    () => queue.filter((e) => e.status === 'PENDING_APPROVAL' || e.status === 'DRAFT'),
    [queue]
  );

  const approvedItems = useMemo(() => queue.filter((e) => e.status === 'APPROVED'), [queue]);
  const queuedItems = useMemo(() => queue.filter((e) => e.status === 'QUEUED'), [queue]);

  const refreshAll = async () => {
    await Promise.all([refetchQueue(), refetchReadiness()]);
    queryClient.invalidateQueries({ queryKey: ['analyticsOverview'] });
  };

  const updateDraftMutation = useMutation({
    mutationFn: (payload: { id: string; subject: string; bodyText: string }) =>
      approvalApi.updateDraft(payload.id, {
        subject: payload.subject,
        bodyText: payload.bodyText,
      }),
    onSuccess: async () => {
      setEditingEmail(null);
      setErrorBanner(null);
      setStatusNotice('Draft updated.');
      await refreshAll();
    },
    onError: (err) => setErrorBanner(extractApiError(err)),
  });

  const approveSingleMutation = useMutation({
    mutationFn: (id: string) => approvalApi.approve(id, false),
    onSuccess: async () => {
      setErrorBanner(null);
      await refreshAll();
    },
    onError: (err) => setErrorBanner(extractApiError(err)),
  });

  const batchApproveMutation = useMutation({
    mutationFn: (ids: string[]) => approvalApi.batchApprove(ids, false),
    onSuccess: async (res) => {
      setErrorBanner(null);
      setSelectedIds([]);
      setStatusNotice(`Approved ${res.approvedCount ?? 0} email(s). Click "Send Approved" when ready.`);
      await refreshAll();
    },
    onError: (err) => setErrorBanner(extractApiError(err)),
  });

  const rejectMutation = useMutation({
    mutationFn: (payload: { id: string; reason?: string }) =>
      approvalApi.reject(payload.id, payload.reason),
    onSuccess: async () => {
      setRejectingEmail(null);
      setRejectReason('');
      setErrorBanner(null);
      await refreshAll();
    },
    onError: (err) => setErrorBanner(extractApiError(err)),
  });

  const retryMutation = useMutation({
    mutationFn: async (id: string) => {
      await approvalApi.retry(id);
      return userApi.processSendQueue(5);
    },
    onSuccess: async (res) => {
      setErrorBanner(null);
      setStatusNotice(
        `Retry processed: ${res.sent ?? 0} sent, ${res.failed ?? 0} failed, ${res.deferred ?? 0} deferred.`
      );
      await refreshAll();
    },
    onError: (err) => setErrorBanner(extractApiError(err)),
  });

  const handleConfirmSendApproved = async () => {
    setShowSendConfirm(false);
    setErrorBanner(null);
    setIsSendingBatch(true);
    setSendProgressText('Queueing approved emails...');

    try {
      const approvedIds = approvedItems.map((e) => e.id);
      if (approvedIds.length > 0) {
        await emailApi.batchSend(approvedIds);
      }

      let totalSent = 0;
      let totalFailed = 0;
      let totalDeferred = 0;
      let keepGoing = true;
      let safetyRounds = 0;

      while (keepGoing && safetyRounds < 200) {
        safetyRounds++;
        setSendProgressText(
          `Sending via SMTP... (${totalSent} sent, ${totalFailed} failed)`
        );
        const res = await userApi.processSendQueue(5);
        totalSent += res.sent ?? 0;
        totalFailed += res.failed ?? 0;
        totalDeferred += res.deferred ?? 0;

        await refetchQueue();

        if (
          (res.remainingQueued ?? 0) === 0 ||
          (res.processed ?? 0) === 0 ||
          ((res.sent ?? 0) === 0 && (res.failed ?? 0) === 0 && (res.deferred ?? 0) > 0)
        ) {
          keepGoing = false;
        }
      }

      await refreshAll();
      if (totalSent > 0) {
        setStatusNotice(
          `Sent ${totalSent} email(s) via SMTP${
            totalFailed > 0 ? `, ${totalFailed} failed` : ''
          }${totalDeferred > 0 ? `, ${totalDeferred} queued for pacing/window` : ''}.`
        );
      } else if (totalFailed > 0) {
        setErrorBanner(
          `0 emails sent; ${totalFailed} failed. Check the error details on each row below.`
        );
      } else if (totalDeferred > 0) {
        setErrorBanner(
          `0 emails sent right now — ${totalDeferred} queued email(s) are waiting on your mailbox pacing cooldown or send window.`
        );
      } else {
        setErrorBanner('No queued emails were processed.');
      }
    } catch (err) {
      setErrorBanner(extractApiError(err));
    } finally {
      setIsSendingBatch(false);
      setSendProgressText(null);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllPending = () => {
    const ids = pendingItems.map((e) => e.id);
    if (selectedIds.length === ids.length && ids.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(ids);
    }
  };

  const sendableCount = approvedItems.length + queuedItems.length;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-indigo-400" />
            Approval & Send Queue
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Review, edit, approve, and dispatch your outreach emails with live SMTP status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {campaignIdParam && (
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700"
            >
              Show All Batches
            </button>
          )}
          {batchOptions.length > 0 && !campaignIdParam && (
            <select
              value={campaignIdParam}
              onChange={(e) =>
                setSearchParams(e.target.value ? { campaignId: e.target.value } : {})
              }
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200"
            >
              <option value="">All Batches</option>
              {batchOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => refreshAll()}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Mailbox Readiness Banner */}
      {readiness && !readiness.ready && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 text-sm text-amber-200">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-amber-100">
                Sending blocked: {readiness.code || 'MAILBOX_NOT_READY'}
              </div>
              <div className="text-xs text-amber-200/90 mt-0.5">{readiness.reason}</div>
            </div>
          </div>
          <Link
            to="/user/mailboxes"
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold shrink-0 text-center"
          >
            Fix / Connect Mailbox
          </Link>
        </div>
      )}

      {errorBanner && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1">{errorBanner}</div>
          <button onClick={() => setErrorBanner(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{statusNotice}</span>
          </div>
          <button onClick={() => setStatusNotice(null)} className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {sendProgressText && (
        <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-200 text-xs flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-400 shrink-0" />
          <span>{sendProgressText}</span>
        </div>
      )}

      {/* Action Bar */}
      <div className="glass-card rounded-2xl border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSelectAllPending}
            disabled={pendingItems.length === 0}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium border border-slate-700 flex items-center gap-1.5"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {selectedIds.length === pendingItems.length && pendingItems.length > 0
              ? 'Deselect Pending'
              : `Select All Pending (${pendingItems.length})`}
          </button>

          <button
            type="button"
            disabled={selectedIds.length === 0 || batchApproveMutation.isPending}
            onClick={() => batchApproveMutation.mutate(selectedIds)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <ThumbsUp className="w-3.5 h-3.5" />
            Approve Selected ({selectedIds.length})
          </button>
        </div>

        <button
          type="button"
          disabled={sendableCount === 0 || !readiness?.ready || isSendingBatch}
          onClick={() => setShowSendConfirm(true)}
          className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20"
        >
          {isSendingBatch ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          Send Approved ({sendableCount})
        </button>
      </div>

      {/* Queue Table */}
      <div className="glass-card rounded-2xl border border-slate-800 overflow-hidden">
        {loadingQueue ? (
          <div className="p-10 text-center text-sm text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading queue...
          </div>
        ) : queue.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Mail className="w-8 h-8 text-slate-600 mx-auto" />
            <div className="text-sm font-medium text-slate-300">No emails in this queue</div>
            <p className="text-xs text-slate-500">
              Create a new outreach batch from Compose Outreach to review and send emails.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/70 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="py-3 px-4 w-10"></th>
                  <th className="py-3 px-4">Recipient & Company</th>
                  <th className="py-3 px-4">Subject & Body</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {queue.map((item) => {
                  const isPending =
                    item.status === 'PENDING_APPROVAL' || item.status === 'DRAFT';
                  const isEditable =
                    item.status !== 'QUEUED' &&
                    item.status !== 'SENDING' &&
                    item.status !== 'SMTP_ACCEPTED' &&
                    item.status !== 'SENT';
                  const checked = selectedIds.includes(item.id);
                  const badgeClass =
                    STATUS_BADGE[item.status] || 'bg-slate-800 text-slate-300 border-slate-700';

                  return (
                    <tr key={item.id} className="hover:bg-slate-900/40 align-top">
                      <td className="py-3.5 px-4">
                        {isPending && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(item.id)}
                            className="rounded border-slate-600 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
                          />
                        )}
                      </td>

                      <td className="py-3.5 px-4 min-w-[200px]">
                        <div className="font-medium text-white">
                          {item.recipient?.email}
                        </div>
                        <div className="text-slate-400 mt-0.5">
                          {item.recipient?.company || 'No company'}
                          {item.recipient?.name ? ` · ${item.recipient.name}` : ''}
                        </div>
                        {item.campaign?.name && (
                          <div className="text-[11px] text-indigo-300/80 mt-1">
                            Batch: {item.campaign.name}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 max-w-md">
                        <div className="font-semibold text-slate-100 flex items-center gap-2 flex-wrap">
                          <span>{item.subject}</span>
                          {item.editedManually && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                              Edited
                            </span>
                          )}
                        </div>
                        <p className="text-slate-400 mt-1 line-clamp-2 whitespace-pre-wrap">
                          {item.bodyText}
                        </p>
                        {item.attachments && item.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {item.attachments.map((ea) => (
                              <span
                                key={ea.attachment.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[11px]"
                              >
                                <Paperclip className="w-3 h-3 text-indigo-400" />
                                {ea.attachment.filename}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 min-w-[160px]">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badgeClass}`}
                        >
                          {item.status}
                        </span>
                        {item.status === 'FAILED' && item.errorMessage && (
                          <div className="text-[11px] text-rose-300 mt-1.5 max-w-[240px]">
                            {item.errorMessage}
                          </div>
                        )}
                        {item.status === 'REJECTED' && item.rejectionReason && (
                          <div className="text-[11px] text-slate-400 mt-1.5">
                            Reason: {item.rejectionReason}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {isEditable && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEmail(item);
                                setEditSubject(item.subject);
                                setEditBody(item.bodyText);
                              }}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                              title="Edit Subject & Body"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {isPending && (
                            <>
                              <button
                                type="button"
                                disabled={approveSingleMutation.isPending}
                                onClick={() => approveSingleMutation.mutate(item.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1"
                              >
                                <ThumbsUp className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingEmail(item);
                                  setRejectReason('');
                                }}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-slate-700"
                                title="Reject"
                              >
                                <ThumbsDown className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}

                          {(item.status === 'FAILED' || item.status === 'SENDING') && (
                            <button
                              type="button"
                              disabled={retryMutation.isPending}
                              onClick={() => retryMutation.mutate(item.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold flex items-center gap-1"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Retry
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Draft Modal */}
      {editingEmail && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-2xl w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Edit Email for {editingEmail.recipient?.email}
              </h3>
              <button
                onClick={() => setEditingEmail(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Subject</label>
                <input
                  type="text"
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value.replace(/[\r\n]+/g, ' '))}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Body</label>
                <textarea
                  rows={8}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white font-sans"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEmail(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={updateDraftMutation.isPending || !editSubject.trim() || !editBody.trim()}
                onClick={() =>
                  updateDraftMutation.mutate({
                    id: editingEmail.id,
                    subject: editSubject,
                    bodyText: editBody,
                  })
                }
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {updateDraftMutation.isPending ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectingEmail && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold text-white">
              Reject Email to {rejectingEmail.recipient?.email}
            </h3>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Optional rejection reason..."
              className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingEmail(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rejectMutation.isPending}
                onClick={() =>
                  rejectMutation.mutate({
                    id: rejectingEmail.id,
                    reason: rejectReason.trim() || undefined,
                  })
                }
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Send Confirmation Modal */}
      {showSendConfirm && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Send className="w-5 h-5 text-emerald-400" />
              Confirm SMTP Dispatch
            </h3>
            <div className="text-xs text-slate-300 space-y-2">
              <p>
                You are about to send <strong>{sendableCount}</strong> approved email(s) via{' '}
                <strong>{readiness?.primaryMailbox?.email}</strong>.
              </p>
              <p className="text-slate-400">
                Remaining daily cap: {readiness?.dailyCapRemaining ?? 0} email(s).
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSendConfirm(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSendApproved}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                Yes, Send Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
