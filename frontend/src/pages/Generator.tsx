import React, { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Mail,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  attachmentApi,
  composerApi,
  extractApiError,
  recipientApi,
  suppressionApi,
} from '../services/api';
import { AttachmentConfig, AttachmentItem, Recipient } from '../types';
import {
  CONCERN_MAX_LENGTH,
  MAX_RECIPIENTS_PER_BATCH,
  buildBulkSubject,
  detectUnknownTokens,
  normalizeConcern,
  renderBodyPreview,
} from '../utils/bulkComposer';
import {
  CSV_CHUNK_SIZE,
  CsvParseSummary,
  downloadSampleCsv,
  parseRecipientCsvFile,
} from '../utils/csvImport';

type RecipientMode = 'individual' | 'batch';

export const Generator: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<RecipientMode>('individual');
  const [selectedRecipientId, setSelectedRecipientId] = useState<string>('');
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');

  // Inline quick-add for Individual mode
  const [showInlineAdd, setShowInlineAdd] = useState(false);
  const [inlineEmail, setInlineEmail] = useState('');
  const [inlineCompany, setInlineCompany] = useState('');
  const [inlineName, setInlineName] = useState('');

  // Inline "Needs company" editor keyed by recipientId
  const [companyEdits, setCompanyEdits] = useState<Record<string, string>>({});
  const [savingCompanyId, setSavingCompanyId] = useState<string | null>(null);

  // CSV upload state
  const [csvSummary, setCsvSummary] = useState<CsvParseSummary | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvImportProgress, setCsvImportProgress] = useState<string | null>(null);
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: Message state
  const [concern, setConcern] = useState('');
  const [bodyTemplate, setBodyTemplate] = useState('');
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Optional Attachments state
  const [uploadedAttachments, setUploadedAttachments] = useState<AttachmentItem[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);

  // Submission state
  const [formError, setFormError] = useState<string | null>(null);
  const [clientRequestId, setClientRequestId] = useState<string>(() => crypto.randomUUID());

  const { data: recipients = [], isLoading: loadingRecipients } = useQuery<Recipient[]>({
    queryKey: ['recipients'],
    queryFn: () => recipientApi.list(),
  });

  const { data: suppressionList = [] } = useQuery<Array<{ id: string; email: string; reason?: string }>>({
    queryKey: ['suppression'],
    queryFn: () => suppressionApi.list(),
  });

  const { data: attachmentConfig } = useQuery<AttachmentConfig>({
    queryKey: ['attachment-config'],
    queryFn: () => attachmentApi.getConfig(),
    retry: false,
  });

  const suppressedSet = useMemo(() => {
    return new Set(suppressionList.map((s) => s.email.trim().toLowerCase()));
  }, [suppressionList]);

  const recipientMap = useMemo(() => {
    const map = new Map<string, Recipient>();
    for (const r of recipients) {
      map.set(r.id, r);
    }
    return map;
  }, [recipients]);

  const filteredRecipients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return recipients;
    return recipients.filter(
      (r) =>
        r.email.toLowerCase().includes(q) ||
        (r.company || '').toLowerCase().includes(q) ||
        (r.name || '').toLowerCase().includes(q)
    );
  }, [recipients, searchTerm]);

  const activeRecipientIds = useMemo(() => {
    const rawIds = mode === 'individual' ? (selectedRecipientId ? [selectedRecipientId] : []) : selectedBatchIds;
    return rawIds.filter((id) => {
      const r = recipientMap.get(id);
      if (!r) return false;
      const isSuppressed = suppressedSet.has(r.email.trim().toLowerCase());
      const hasCompany = Boolean(r.company && r.company.trim().length > 0);
      return !isSuppressed && hasCompany;
    });
  }, [mode, selectedRecipientId, selectedBatchIds, recipientMap, suppressedSet]);

  const sampleCompany = useMemo(() => {
    if (activeRecipientIds.length > 0) {
      const first = recipientMap.get(activeRecipientIds[0]);
      if (first?.company) return first.company.trim();
    }
    if (mode === 'individual' && selectedRecipientId) {
      const r = recipientMap.get(selectedRecipientId);
      if (r?.company) return r.company.trim();
    }
    return 'Acme Corp';
  }, [activeRecipientIds, recipientMap, mode, selectedRecipientId]);

  const cleanConcern = useMemo(() => normalizeConcern(concern), [concern]);
  const subjectPreview = useMemo(() => {
    if (!cleanConcern) return `[Your Concern] ${sampleCompany} Team`;
    return buildBulkSubject(cleanConcern, sampleCompany);
  }, [cleanConcern, sampleCompany]);

  const unknownTokens = useMemo(() => detectUnknownTokens(bodyTemplate), [bodyTemplate]);
  const hasCompanyToken = bodyTemplate.includes('{{company}}');

  const resetIdempotencyKey = () => {
    setClientRequestId(crypto.randomUUID());
  };

  // Inline create single recipient
  const createRecipientMutation = useMutation({
    mutationFn: (data: { email: string; company: string; name?: string }) =>
      recipientApi.create(data),
    onSuccess: (created: Recipient) => {
      queryClient.invalidateQueries({ queryKey: ['recipients'] });
      setSelectedRecipientId(created.id);
      setShowInlineAdd(false);
      setInlineEmail('');
      setInlineCompany('');
      setInlineName('');
      setFormError(null);
      resetIdempotencyKey();
    },
    onError: (err) => {
      setFormError(extractApiError(err));
    },
  });

  const handleSaveInlineCompany = async (recipientId: string) => {
    const nextCompany = (companyEdits[recipientId] || '').trim();
    if (!nextCompany) {
      setFormError('Please enter a non-empty company name.');
      return;
    }
    setSavingCompanyId(recipientId);
    setFormError(null);
    try {
      await recipientApi.update(recipientId, { company: nextCompany });
      await queryClient.invalidateQueries({ queryKey: ['recipients'] });
      setCompanyEdits((prev) => {
        const copy = { ...prev };
        delete copy[recipientId];
        return copy;
      });
      resetIdempotencyKey();
    } catch (err) {
      setFormError(extractApiError(err));
    } finally {
      setSavingCompanyId(null);
    }
  };

  const handleCsvFileSelected = async (file: File) => {
    setCsvError(null);
    setCsvImportProgress(null);
    try {
      const summary = await parseRecipientCsvFile(file, suppressedSet);
      setCsvSummary(summary);
    } catch (err: any) {
      setCsvSummary(null);
      setCsvError(err?.message || 'Failed to parse CSV file.');
    }
  };

  const handleImportCsvValidRows = async () => {
    if (!csvSummary || csvSummary.validRows.length === 0) return;
    setCsvImporting(true);
    setCsvError(null);
    try {
      const importedIds: string[] = [];
      const rows = csvSummary.validRows;
      for (let i = 0; i < rows.length; i += CSV_CHUNK_SIZE) {
        const chunk = rows.slice(i, i + CSV_CHUNK_SIZE);
        setCsvImportProgress(
          `Importing ${Math.min(i + chunk.length, rows.length)} of ${rows.length} recipients...`
        );
        const res = await recipientApi.batchCreate(chunk);
        const list: Recipient[] = res.recipients || [];
        for (const r of list) {
          importedIds.push(r.id);
        }
      }

      await queryClient.invalidateQueries({ queryKey: ['recipients'] });
      setSelectedBatchIds((prev) => {
        const merged = Array.from(new Set([...prev, ...importedIds]));
        return merged.slice(0, MAX_RECIPIENTS_PER_BATCH);
      });
      setCsvImportProgress(
        `Imported ${importedIds.length} recipient(s) and selected them for this batch.`
      );
      resetIdempotencyKey();
    } catch (err) {
      setCsvError(extractApiError(err));
    } finally {
      setCsvImporting(false);
    }
  };

  const handleInsertCompanyToken = () => {
    const el = bodyTextareaRef.current;
    const token = '{{company}}';
    if (!el) {
      setBodyTemplate((prev) => prev + token);
      resetIdempotencyKey();
      return;
    }
    const start = el.selectionStart ?? bodyTemplate.length;
    const end = el.selectionEnd ?? bodyTemplate.length;
    const updated = bodyTemplate.slice(0, start) + token + bodyTemplate.slice(end);
    setBodyTemplate(updated);
    resetIdempotencyKey();
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleAttachmentFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !attachmentConfig?.enabled) return;
    setAttachmentError(null);

    const incoming = Array.from(files);
    if (uploadedAttachments.length + incoming.length > attachmentConfig.maxFiles) {
      setAttachmentError(`Maximum ${attachmentConfig.maxFiles} attachments allowed per batch.`);
      return;
    }

    const currentBytes = uploadedAttachments.reduce((acc, a) => acc + a.sizeBytes, 0);
    const addedBytes = incoming.reduce((acc, f) => acc + f.size, 0);
    if (currentBytes + addedBytes > attachmentConfig.maxTotalBytes) {
      setAttachmentError(
        `Total attachment size cannot exceed ${Math.round(
          attachmentConfig.maxTotalBytes / (1024 * 1024)
        )} MB.`
      );
      return;
    }

    setUploadingAttachment(true);
    try {
      for (const file of incoming) {
        const mimeType = file.type || 'application/octet-stream';
        const signed = await attachmentApi.signUpload({
          filename: file.name,
          mimeType,
          size: file.size,
        });

        const uploadResp = await fetch(signed.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': signed.mimeType || mimeType },
          body: file,
        });

        if (!uploadResp.ok) {
          throw new Error(`Storage upload failed for ${file.name} (HTTP ${uploadResp.status}).`);
        }

        const finalized: AttachmentItem = await attachmentApi.finalize({
          storagePath: signed.storagePath,
          filename: signed.sanitizedFilename || file.name,
          mimeType: signed.mimeType || mimeType,
        });

        setUploadedAttachments((prev) => [...prev, finalized]);
        resetIdempotencyKey();
      }
    } catch (err) {
      setAttachmentError(extractApiError(err));
    } finally {
      setUploadingAttachment(false);
      if (attachmentInputRef.current) {
        attachmentInputRef.current.value = '';
      }
    }
  };

  const handleRemoveAttachment = async (attachmentId: string) => {
    setAttachmentError(null);
    try {
      await attachmentApi.remove(attachmentId);
      setUploadedAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
      resetIdempotencyKey();
    } catch (err) {
      setAttachmentError(extractApiError(err));
    }
  };

  const bulkCreateMutation = useMutation({
    mutationFn: () =>
      composerApi.bulkCreate({
        clientRequestId,
        concern: cleanConcern,
        bodyTemplate,
        recipientIds: activeRecipientIds,
        attachmentIds: uploadedAttachments.map((a) => a.id),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
      queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      const basePath = location.pathname.startsWith('/user') ? '/user/approval' : '/approval';
      navigate(`${basePath}?campaignId=${encodeURIComponent(res.campaign.id)}`);
    },
    onError: (err) => {
      setFormError(extractApiError(err));
    },
  });

  const handleToggleBatchRecipient = (id: string) => {
    setSelectedBatchIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= MAX_RECIPIENTS_PER_BATCH) {
        setFormError(`You can select at most ${MAX_RECIPIENTS_PER_BATCH} recipients per batch.`);
        return prev;
      }
      return [...prev, id];
    });
    resetIdempotencyKey();
  };

  const handleSelectAllEligible = () => {
    const eligibleIds = filteredRecipients
      .filter((r) => !suppressedSet.has(r.email.trim().toLowerCase()) && Boolean(r.company?.trim()))
      .map((r) => r.id)
      .slice(0, MAX_RECIPIENTS_PER_BATCH);
    setSelectedBatchIds(eligibleIds);
    resetIdempotencyKey();
  };

  const canSubmit =
    activeRecipientIds.length > 0 &&
    activeRecipientIds.length <= MAX_RECIPIENTS_PER_BATCH &&
    cleanConcern.length > 0 &&
    cleanConcern.length <= CONCERN_MAX_LENGTH &&
    bodyTemplate.trim().length > 0 &&
    unknownTokens.length === 0 &&
    !bulkCreateMutation.isPending &&
    !uploadingAttachment;

  const selectedIndividualRecipient = selectedRecipientId
    ? recipientMap.get(selectedRecipientId)
    : undefined;
  const individualSuppressed = selectedIndividualRecipient
    ? suppressedSet.has(selectedIndividualRecipient.email.trim().toLowerCase())
    : false;
  const individualNeedsCompany =
    Boolean(selectedIndividualRecipient) &&
    !individualSuppressed &&
    !selectedIndividualRecipient?.company?.trim();

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
            <Mail className="w-6 h-6 text-indigo-400" />
            Compose Bulk Outreach
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Select recipients, set your concern and message, then review and send from the Approval Queue.
          </p>
        </div>
        <div className="text-xs text-slate-400 bg-slate-900/70 border border-slate-800 px-3 py-2 rounded-lg">
          Ready to create:{' '}
          <span className="font-semibold text-indigo-300">{activeRecipientIds.length}</span>{' '}
          {activeRecipientIds.length === 1 ? 'email' : 'emails'}
        </div>
      </div>

      {formError && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1">{formError}</div>
          <button onClick={() => setFormError(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* STEP 1: Recipients */}
      <section className="glass-card rounded-2xl border border-slate-800 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              Step 1
            </div>
            <h2 className="text-lg font-semibold text-white">Choose Recipients</h2>
          </div>

          <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('individual');
                resetIdempotencyKey();
              }}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                mode === 'individual'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Individual
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('batch');
                resetIdempotencyKey();
              }}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
                mode === 'batch'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Users className="w-4 h-4" />
              Batch
            </button>
          </div>
        </div>

        {loadingRecipients ? (
          <div className="flex items-center gap-2 text-sm text-slate-400 py-4">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading recipients...
          </div>
        ) : mode === 'individual' ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Select a saved recipient
                </label>
                <select
                  value={selectedRecipientId}
                  onChange={(e) => {
                    setSelectedRecipientId(e.target.value);
                    resetIdempotencyKey();
                  }}
                  className="w-full px-3.5 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">-- Choose a recipient --</option>
                  {recipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.email}
                      {r.company ? ` — ${r.company}` : ' — (Needs company)'}
                      {suppressedSet.has(r.email.trim().toLowerCase()) ? ' [Suppressed]' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setShowInlineAdd((v) => !v)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium flex items-center gap-1.5 border border-slate-700"
                >
                  <Plus className="w-4 h-4" />
                  {showInlineAdd ? 'Cancel' : 'Add New Recipient'}
                </button>
              </div>
            </div>

            {showInlineAdd && (
              <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Email *</label>
                  <input
                    type="email"
                    value={inlineEmail}
                    onChange={(e) => setInlineEmail(e.target.value)}
                    placeholder="alex@acme.io"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Company *</label>
                  <input
                    type="text"
                    value={inlineCompany}
                    onChange={(e) => setInlineCompany(e.target.value)}
                    placeholder="Acme Corp"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Name (optional)</label>
                  <input
                    type="text"
                    value={inlineName}
                    onChange={(e) => setInlineName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={
                    !inlineEmail.trim() ||
                    !inlineCompany.trim() ||
                    createRecipientMutation.isPending
                  }
                  onClick={() =>
                    createRecipientMutation.mutate({
                      email: inlineEmail.trim(),
                      company: inlineCompany.trim(),
                      name: inlineName.trim() || undefined,
                    })
                  }
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium"
                >
                  {createRecipientMutation.isPending ? 'Saving...' : 'Save & Select'}
                </button>
              </div>
            )}

            {individualSuppressed && selectedIndividualRecipient && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  <strong>{selectedIndividualRecipient.email}</strong> is on your suppression list and cannot be emailed.
                </span>
              </div>
            )}

            {individualNeedsCompany && selectedIndividualRecipient && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex items-center gap-2 text-amber-200 text-sm flex-1">
                  <Building2 className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <strong>Needs company:</strong> Add a company name for{' '}
                    {selectedIndividualRecipient.email} to build the subject line.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={companyEdits[selectedIndividualRecipient.id] ?? ''}
                    onChange={(e) =>
                      setCompanyEdits((prev) => ({
                        ...prev,
                        [selectedIndividualRecipient.id]: e.target.value,
                      }))
                    }
                    placeholder="Company name"
                    className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white"
                  />
                  <button
                    type="button"
                    disabled={savingCompanyId === selectedIndividualRecipient.id}
                    onClick={() => handleSaveInlineCompany(selectedIndividualRecipient.id)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                  >
                    {savingCompanyId === selectedIndividualRecipient.id ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {/* CSV Upload Box */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingCsv(true);
              }}
              onDragLeave={() => setIsDraggingCsv(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingCsv(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleCsvFileSelected(file);
              }}
              className={`p-5 rounded-xl border-2 border-dashed transition-colors ${
                isDraggingCsv
                  ? 'border-indigo-400 bg-indigo-500/10'
                  : 'border-slate-700 bg-slate-900/40'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <FileSpreadsheet className="w-6 h-6 text-indigo-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-medium text-white">
                      Upload a CSV file of recipients
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Columns: <code className="text-slate-300">email, company, name</code> (max 2 MB, 5,000 rows). Drag and drop or browse.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={downloadSampleCsv}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-slate-700"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Sample CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Choose CSV
                  </button>
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleCsvFileSelected(file);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {csvError && (
                <div className="mt-3 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
                  {csvError}
                </div>
              )}

              {csvImportProgress && (
                <div className="mt-3 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  {csvImportProgress}
                </div>
              )}

              {csvSummary && (
                <div className="mt-4 space-y-3 border-t border-slate-800 pt-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      Valid: {csvSummary.validRows.length}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      Needs company: {csvSummary.missingCompanyRows.length}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                      Invalid email: {csvSummary.invalidRows.length}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                      Duplicates: {csvSummary.duplicateCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                      Suppressed: {csvSummary.suppressedRows.length}
                    </span>
                  </div>

                  {csvSummary.warnings.map((w) => (
                    <div key={w} className="text-xs text-amber-300">
                      {w}
                    </div>
                  ))}

                  {csvSummary.previewRows.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-900/90 text-slate-400">
                          <tr>
                            <th className="px-3 py-2">Row</th>
                            <th className="px-3 py-2">Email</th>
                            <th className="px-3 py-2">Company</th>
                            <th className="px-3 py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/80 text-slate-200">
                          {csvSummary.previewRows.map((row) => (
                            <tr key={`${row.rowNumber}-${row.email}`}>
                              <td className="px-3 py-1.5 text-slate-500">{row.rowNumber}</td>
                              <td className="px-3 py-1.5">{row.email}</td>
                              <td className="px-3 py-1.5">{row.company || '—'}</td>
                              <td className="px-3 py-1.5">{row.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400">
                      Showing up to 20 preview rows of {csvSummary.totalRows}.
                    </span>
                    <button
                      type="button"
                      disabled={csvSummary.validRows.length === 0 || csvImporting}
                      onClick={handleImportCsvValidRows}
                      className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      {csvImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Import {csvSummary.validRows.length} Valid Recipients
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Saved Recipients Picker */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filter saved recipients by email, company, or name..."
                  className="flex-1 px-3.5 py-2 bg-slate-900 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
                />
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={handleSelectAllEligible}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                  >
                    Select All Eligible
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBatchIds([]);
                      resetIdempotencyKey();
                    }}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                  >
                    Clear ({selectedBatchIds.length})
                  </button>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-800 divide-y divide-slate-800/70 bg-slate-950/40">
                {filteredRecipients.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-500">
                    No recipients found. Upload a CSV or add recipients first.
                  </div>
                ) : (
                  filteredRecipients.map((r) => {
                    const isSuppressed = suppressedSet.has(r.email.trim().toLowerCase());
                    const hasCompany = Boolean(r.company && r.company.trim().length > 0);
                    const eligible = !isSuppressed && hasCompany;
                    const checked = selectedBatchIds.includes(r.id);

                    return (
                      <div
                        key={r.id}
                        className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-900/40"
                      >
                        <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            disabled={!eligible}
                            checked={checked && eligible}
                            onChange={() => handleToggleBatchRecipient(r.id)}
                            className="rounded border-slate-600 bg-slate-900 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                          />
                          <div className="min-w-0">
                            <div className="text-sm text-white truncate">
                              {r.email}{' '}
                              {r.name && (
                                <span className="text-slate-400 font-normal">({r.name})</span>
                              )}
                            </div>
                            <div className="text-xs text-slate-400">
                              {hasCompany ? r.company : 'No company set'}
                            </div>
                          </div>
                        </label>

                        <div className="flex items-center gap-2 shrink-0">
                          {isSuppressed ? (
                            <span className="px-2 py-0.5 rounded-full text-xs bg-rose-500/15 text-rose-300 border border-rose-500/30">
                              Suppressed
                            </span>
                          ) : !hasCompany ? (
                            <div className="flex items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                Needs company
                              </span>
                              <input
                                type="text"
                                value={companyEdits[r.id] ?? ''}
                                onChange={(e) =>
                                  setCompanyEdits((prev) => ({ ...prev, [r.id]: e.target.value }))
                                }
                                placeholder="Add company"
                                className="w-32 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-white"
                              />
                              <button
                                type="button"
                                disabled={savingCompanyId === r.id}
                                onClick={() => handleSaveInlineCompany(r.id)}
                                className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                              >
                                {savingCompanyId === r.id ? '...' : 'Save'}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              <div className="text-xs text-slate-400">
                Max {MAX_RECIPIENTS_PER_BATCH} recipients per batch. Recipients marked{' '}
                <span className="text-amber-300">Needs company</span> or{' '}
                <span className="text-rose-300">Suppressed</span> are automatically excluded.
              </div>
            </div>
          </div>
        )}
      </section>

      {/* STEP 2: Message */}
      <section className="glass-card rounded-2xl border border-slate-800 p-6 space-y-5">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
            Step 2
          </div>
          <h2 className="text-lg font-semibold text-white">Write Your Concern & Message</h2>
        </div>

        {/* Concern Input */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="concern-input" className="block text-sm font-medium text-slate-200">
              Concern *
            </label>
            <span className="text-xs text-slate-400">
              {cleanConcern.length}/{CONCERN_MAX_LENGTH}
            </span>
          </div>
          <input
            id="concern-input"
            type="text"
            maxLength={CONCERN_MAX_LENGTH}
            value={concern}
            onChange={(e) => {
              setConcern(e.target.value.replace(/[\r\n]+/g, ' '));
              resetIdempotencyKey();
            }}
            placeholder="e.g. Question about cloud security for"
            className="w-full px-4 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs text-slate-400">Live Subject Preview:</div>
            <div className="text-sm font-medium text-indigo-300 break-all">{subjectPreview}</div>
          </div>
        </div>

        {/* Body Template */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="body-template" className="block text-sm font-medium text-slate-200">
              Email Content *
            </label>
            <button
              type="button"
              onClick={handleInsertCompanyToken}
              className="px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-xs font-medium flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Insert {'{{company}}'}
            </button>
          </div>
          <textarea
            id="body-template"
            ref={bodyTextareaRef}
            rows={8}
            value={bodyTemplate}
            onChange={(e) => {
              setBodyTemplate(e.target.value);
              resetIdempotencyKey();
            }}
            placeholder={`Hi {{company}} team,\n\nPaste your outreach message here. Every occurrence of {{company}} will be replaced with each recipient's company name.`}
            className="w-full px-4 py-3 bg-slate-900 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500 font-sans"
          />

          {!hasCompanyToken && bodyTemplate.trim().length > 0 && (
            <div className="text-xs text-slate-400">
              Tip: Your body does not include <code className="text-indigo-300">{'{{company}}'}</code>{' '}
              yet — the same body will be sent to all recipients, while each subject still includes their company name.
            </div>
          )}

          {unknownTokens.length > 0 && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                Unsupported placeholder(s):{' '}
                <strong>{unknownTokens.join(', ')}</strong>. Only{' '}
                <code>{'{{company}}'}</code> is supported.
              </span>
            </div>
          )}

          {bodyTemplate.trim().length > 0 && (
            <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
              <div className="text-xs font-medium text-slate-400">
                Body Preview ({sampleCompany}):
              </div>
              <pre className="text-xs text-slate-200 whitespace-pre-wrap font-sans">
                {renderBodyPreview(bodyTemplate, sampleCompany)}
              </pre>
            </div>
          )}
        </div>

        {/* Optional Attachments (only shown if backend ATTACHMENTS_ENABLED=true) */}
        {attachmentConfig?.enabled && (
          <div className="space-y-3 border-t border-slate-800 pt-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-200 flex items-center gap-1.5">
                  <Paperclip className="w-4 h-4 text-indigo-400" />
                  Attachments (Optional)
                </div>
                <p className="text-xs text-slate-400">
                  Up to {attachmentConfig.maxFiles} files,{' '}
                  {Math.round(attachmentConfig.maxTotalBytes / (1024 * 1024))} MB total (
                  {attachmentConfig.allowedExtensions.join(', ')}).
                </p>
              </div>
              <button
                type="button"
                disabled={
                  uploadingAttachment ||
                  uploadedAttachments.length >= attachmentConfig.maxFiles
                }
                onClick={() => attachmentInputRef.current?.click()}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-slate-700"
              >
                {uploadingAttachment ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Attach File
              </button>
              <input
                ref={attachmentInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleAttachmentFiles(e.target.files)}
              />
            </div>

            {attachmentError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
                {attachmentError}
              </div>
            )}

            {uploadedAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {uploadedAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                  >
                    <Paperclip className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{att.filename}</span>
                    <span className="text-slate-500">
                      ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(att.id)}
                      className="text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* STEP 3: Create */}
      <section className="glass-card rounded-2xl border border-slate-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
            Step 3
          </div>
          <h2 className="text-lg font-semibold text-white">Create Emails for Approval</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Creates personalized drafts in your Approval Queue. Nothing is sent until you approve and click Send.
          </p>
        </div>

        <button
          type="button"
          disabled={!canSubmit}
          onClick={() => {
            setFormError(null);
            bulkCreateMutation.mutate();
          }}
          className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/20"
        >
          {bulkCreateMutation.isPending ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Creating...
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              Create {activeRecipientIds.length}{' '}
              {activeRecipientIds.length === 1 ? 'Email' : 'Emails'}
            </>
          )}
        </button>
      </section>
    </div>
  );
};
