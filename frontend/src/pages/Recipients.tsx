import React, { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Users,
  UserPlus,
  Upload,
  Search,
  Trash2,
  FileSpreadsheet,
  Download,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { extractApiError, recipientApi, suppressionApi } from '../services/api';
import { Recipient } from '../types';
import {
  CSV_CHUNK_SIZE,
  CsvParseSummary,
  downloadSampleCsv,
  parseRecipientCsvFile,
} from '../utils/csvImport';

export const Recipients: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  // New recipient form state
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newWebsite, setNewWebsite] = useState('');
  const [newCategory, setNewCategory] = useState('ENTERPRISE');

  // CSV file state
  const [csvSummary, setCsvSummary] = useState<CsvParseSummary | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvProgress, setCsvProgress] = useState<string | null>(null);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  const { data: recipients, isLoading } = useQuery<Recipient[]>({
    queryKey: ['recipientsList', searchTerm, selectedCategory],
    queryFn: () => recipientApi.list(searchTerm || undefined, selectedCategory || undefined),
  });

  const { data: suppressionList = [] } = useQuery<Array<{ id: string; email: string }>>({
    queryKey: ['suppression'],
    queryFn: () => suppressionApi.list(),
  });

  const suppressedSet = new Set(suppressionList.map((s) => s.email.trim().toLowerCase()));

  const createMutation = useMutation({
    mutationFn: recipientApi.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recipientsList'] });
      queryClient.invalidateQueries({ queryKey: ['recipients'] });
      queryClient.invalidateQueries({ queryKey: ['analyticsOverview'] });
      setIsAddModalOpen(false);
      setPageError(null);
      resetForm();
    },
    onError: (err) => {
      setPageError(extractApiError(err));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: recipientApi.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recipientsList'] });
      queryClient.invalidateQueries({ queryKey: ['recipients'] });
      queryClient.invalidateQueries({ queryKey: ['analyticsOverview'] });
    },
    onError: (err) => {
      setPageError(extractApiError(err));
    },
  });

  const resetForm = () => {
    setNewEmail('');
    setNewName('');
    setNewCompany('');
    setNewWebsite('');
    setNewCategory('ENTERPRISE');
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    createMutation.mutate({
      email: newEmail.trim(),
      name: newName.trim() || undefined,
      company: newCompany.trim() || undefined,
      website: newWebsite.trim() || undefined,
      category: newCategory,
    });
  };

  const handleCsvFileSelected = async (file: File) => {
    setCsvError(null);
    setCsvProgress(null);
    try {
      const summary = await parseRecipientCsvFile(file, suppressedSet);
      setCsvSummary(summary);
    } catch (err: any) {
      setCsvSummary(null);
      setCsvError(err?.message || 'Failed to parse CSV file.');
    }
  };

  const handleImportCsv = async () => {
    if (!csvSummary) return;
    const rowsToImport = [
      ...csvSummary.validRows,
      ...csvSummary.missingCompanyRows.map((r) => ({
        email: r.email,
        company: '',
        name: r.name,
        website: r.website,
      })),
    ];
    if (rowsToImport.length === 0) return;

    setCsvImporting(true);
    setCsvError(null);
    try {
      let totalCreated = 0;
      let totalUpdated = 0;
      for (let i = 0; i < rowsToImport.length; i += CSV_CHUNK_SIZE) {
        const chunk = rowsToImport.slice(i, i + CSV_CHUNK_SIZE);
        setCsvProgress(
          `Importing ${Math.min(i + chunk.length, rowsToImport.length)} of ${rowsToImport.length}...`
        );
        const res = await recipientApi.batchCreate(chunk);
        totalCreated += res.createdCount ?? 0;
        totalUpdated += res.updatedCount ?? 0;
      }

      await queryClient.invalidateQueries({ queryKey: ['recipientsList'] });
      await queryClient.invalidateQueries({ queryKey: ['recipients'] });
      await queryClient.invalidateQueries({ queryKey: ['analyticsOverview'] });
      setCsvProgress(`Done: ${totalCreated} created, ${totalUpdated} updated.`);
    } catch (err) {
      setCsvError(extractApiError(err));
    } finally {
      setCsvImporting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <Users className="h-6 w-6 text-brand-400" />
            Prospect & Recipient Repository
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Manage your contacts, company names, and CSV imports.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              setCsvSummary(null);
              setCsvError(null);
              setCsvProgress(null);
              setIsCsvModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors"
          >
            <Upload className="h-4 w-4" />
            Import CSV
          </button>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-md shadow-brand-600/20"
          >
            <UserPlus className="h-4 w-4" />
            Add Contact
          </button>
        </div>
      </div>

      {pageError && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{pageError}</span>
        </div>
      )}

      {/* Filter and Search controls */}
      <div className="flex flex-col sm:flex-row gap-3 bg-slate-900/60 border border-slate-800/80 p-3.5 rounded-2xl">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by name, email, or company..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-800/70 border border-slate-700 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-brand-500"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-slate-800/70 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-brand-500"
        >
          <option value="">All Categories</option>
          <option value="ENTERPRISE">Enterprise</option>
          <option value="STARTUP">Startup</option>
          <option value="INVESTOR">Investor</option>
          <option value="RECRUITER">Recruiter</option>
          <option value="GENERAL">General</option>
        </select>
      </div>

      {/* Recipients Table */}
      <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-900/40">
              <th className="py-3.5 px-6">Name</th>
              <th className="py-3.5 px-6">Email Address</th>
              <th className="py-3.5 px-6">Company & Website</th>
              <th className="py-3.5 px-6">Audience Tier</th>
              <th className="py-3.5 px-6 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-xs text-slate-200">
            {isLoading ? (
              <tr>
                <td colSpan={5} className="py-12 text-center text-slate-500">
                  Loading recipients...
                </td>
              </tr>
            ) : recipients && recipients.length > 0 ? (
              recipients.map((r) => (
                <tr key={r.id} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-3.5 px-6 font-semibold text-white">
                    {r.name || '—'}
                  </td>
                  <td className="py-3.5 px-6 font-mono text-slate-300">{r.email}</td>
                  <td className="py-3.5 px-6">
                    <div className="font-medium">
                      {r.company ? (
                        r.company
                      ) : (
                        <span className="text-amber-300">Needs company</span>
                      )}
                    </div>
                    {r.website && (
                      <div className="text-[11px] text-slate-400">{r.website}</div>
                    )}
                  </td>
                  <td className="py-3.5 px-6">
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-400 border border-brand-500/20">
                      {r.category || 'GENERAL'}
                    </span>
                  </td>
                  <td className="py-3.5 px-6 text-right">
                    <button
                      onClick={() => deleteMutation.mutate(r.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      title="Delete Recipient"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="py-12 text-center text-slate-500">
                  No prospects found. Add a contact or import a CSV file to begin.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add Single Recipient Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddSubmit}
            className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-brand-400" />
              Add Target Prospect
            </h3>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Email Address <span className="text-rose-400">*</span>
              </label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="alex.mercer@company.com"
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Company <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder="Acme Corp"
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-brand-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Full Name</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Website</label>
                <input
                  type="text"
                  value={newWebsite}
                  onChange={(e) => setNewWebsite(e.target.value)}
                  placeholder="https://acme.io"
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-brand-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Audience Tier</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-brand-500"
              >
                <option value="ENTERPRISE">ENTERPRISE</option>
                <option value="STARTUP">STARTUP</option>
                <option value="INVESTOR">INVESTOR</option>
                <option value="RECRUITER">RECRUITER</option>
                <option value="GENERAL">GENERAL</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold shadow-md shadow-brand-600/20"
              >
                Save Contact
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV File Import Modal */}
      {isCsvModalOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-2xl w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <FileSpreadsheet className="h-5 w-5 text-emerald-400" />
                Import Prospects from CSV File
              </h3>
              <button
                type="button"
                onClick={downloadSampleCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs border border-slate-700"
              >
                <Download className="w-3.5 h-3.5" />
                Sample CSV
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Upload a <code>.csv</code> file (max 2 MB, 5,000 rows) with columns such as{' '}
              <code className="text-emerald-400">email, company, name, website</code>.
            </p>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-4 h-4" />
                Choose .csv File
              </button>
              <input
                ref={csvFileInputRef}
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

            {csvError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
                {csvError}
              </div>
            )}

            {csvProgress && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                {csvProgress}
              </div>
            )}

            {csvSummary && (
              <div className="space-y-3 border-t border-slate-800 pt-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                    Valid: {csvSummary.validRows.length}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300">
                    Needs company: {csvSummary.missingCompanyRows.length}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">
                    Invalid email: {csvSummary.invalidRows.length}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Duplicates: {csvSummary.duplicateCount}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Suppressed: {csvSummary.suppressedRows.length}
                  </span>
                </div>

                {csvSummary.previewRows.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950 text-slate-400">
                        <tr>
                          <th className="px-3 py-1.5">Row</th>
                          <th className="px-3 py-1.5">Email</th>
                          <th className="px-3 py-1.5">Company</th>
                          <th className="px-3 py-1.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-slate-200">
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
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsCsvModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                disabled={
                  !csvSummary ||
                  csvSummary.validRows.length + csvSummary.missingCompanyRows.length === 0 ||
                  csvImporting
                }
                onClick={handleImportCsv}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {csvImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Import{' '}
                {csvSummary
                  ? csvSummary.validRows.length + csvSummary.missingCompanyRows.length
                  : 0}{' '}
                Prospects
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
