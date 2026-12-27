import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Database, RefreshCw, RotateCcw, Upload} from 'lucide-react';
import {
  fetchMcaDatasetImports,
  rollbackMcaDatasetImportApi,
  uploadMcaDatasetImportApi,
  type ActiveMcaSnapshotSummaryDto,
  type McaDatasetImportDto,
} from '../services/api';

interface McaDatasetImportPanelProps {
  token: string | null;
  onDatasetChanged?: () => Promise<void> | void;
}

export function McaDatasetImportPanel({
  token,
  onDatasetChanged,
}: McaDatasetImportPanelProps) {
  const [imports, setImports] = useState<McaDatasetImportDto[]>([]);
  const [activeSummary, setActiveSummary] =
    useState<ActiveMcaSnapshotSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [datasetFile, setDatasetFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState('https://www.data.gov.in/catalog/company-master-data');
  const [sourceLabel, setSourceLabel] = useState('Official MCA Company Master Data');
  const [datasetDate, setDatasetDate] = useState('');
  const [downloadedAt, setDownloadedAt] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [coverage, setCoverage] = useState('All India');

  const loadImports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchMcaDatasetImports(token);
      setImports(res.imports);
      setActiveSummary(res.activeSummary);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load MCA dataset history.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadImports();
  }, [loadImports]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!datasetFile) {
      setBanner({type: 'error', text: 'Select a .csv or .json official MCA dataset file.'});
      return;
    }

    setUploading(true);
    setBanner(null);
    try {
      const fd = new FormData();
      fd.append('dataset', datasetFile);
      fd.append('sourceUrl', sourceUrl);
      fd.append('sourceLabel', sourceLabel);
      fd.append('datasetDate', datasetDate);
      fd.append('downloadedAt', downloadedAt);
      fd.append('coverage', coverage);

      const res = await uploadMcaDatasetImportApi(token, fd);
      setBanner({type: 'success', text: res.message});
      setDatasetFile(null);
      await loadImports();
      if (onDatasetChanged) await onDatasetChanged();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Dataset import failed.',
      });
      await loadImports();
    } finally {
      setUploading(false);
    }
  }

  async function handleRollback(importId: string) {
    setRollingBackId(importId);
    setBanner(null);
    try {
      const res = await rollbackMcaDatasetImportApi(token, importId);
      setBanner({type: 'success', text: res.message});
      await loadImports();
      if (onDatasetChanged) await onDatasetChanged();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Rollback failed.',
      });
    } finally {
      setRollingBackId(null);
    }
  }

  return (
    <section className="bg-surface border border-border-subtle rounded-xl p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-sage" />
            <h3 className="text-base font-semibold text-ink-primary">
              Official MCA Dataset Snapshots (Non-Live Verification Fallback)
            </h3>
          </div>
          <p className="text-xs text-ink-secondary">
            Admin-only import for authentic official MCA / data.gov.in CSV or JSON exports. Snapshot matches are strictly non-live, never overwrite newer datasets, and never auto-approve NGOs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadImports()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-subtle bg-surface-muted hover:bg-[#EAEAE5] cursor-pointer self-start"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Snapshots</span>
        </button>
      </div>

      {activeSummary ? (
        <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs text-[#1E3A8A] flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Active Snapshot:</strong> {activeSummary.datasetSource} · Dated{' '}
            <span className="font-mono">{activeSummary.datasetDate}</span> (
            {activeSummary.snapshotAgeDays} day(s) old) · Coverage:{' '}
            {activeSummary.dataCoverage}
          </div>
          <div className="font-mono">
            {activeSummary.activeRecordCount.toLocaleString()} active CIN record(s)
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-border-subtle bg-canvas p-3.5 text-xs text-ink-secondary">
          No imported official MCA snapshot is currently active. Administrators verify Section 8 NGOs manually against official MCA records unless an optional MCA dataset snapshot is imported below.
        </div>
      )}

      {banner && (
        <div
          role="status"
          className={`rounded-lg border p-3 text-xs ${
            banner.type === 'success'
              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
          }`}
        >
          {banner.text}
        </div>
      )}

      <form
        onSubmit={handleUpload}
        className="rounded-lg border border-border-subtle bg-canvas p-4 space-y-3"
      >
        <div className="text-xs font-semibold text-ink-primary">
          Import Official MCA CSV / JSON Dataset
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label className="block text-ink-secondary">
              Dataset File (.csv or .json, max 25 MB) *
            </label>
            <input
              type="file"
              accept=".csv,.json,text/csv,application/json"
              onChange={(e) => setDatasetFile(e.target.files?.[0] || null)}
              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-ink-secondary">Official Dataset Date *</label>
            <input
              type="date"
              required
              value={datasetDate}
              onChange={(e) => setDatasetDate(e.target.value)}
              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-ink-secondary">Downloaded Date *</label>
            <input
              type="date"
              required
              value={downloadedAt}
              onChange={(e) => setDownloadedAt(e.target.value)}
              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-ink-secondary">Official Source URL *</label>
            <input
              type="url"
              required
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://www.data.gov.in/..."
              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-ink-secondary">Coverage Scope *</label>
            <input
              type="text"
              required
              value={coverage}
              onChange={(e) => setCoverage(e.target.value)}
              placeholder="All India or State name"
              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-ink-secondary">Source Label</label>
            <input
              type="text"
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              className="w-full rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={uploading}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover disabled:opacity-50 cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>{uploading ? 'Staging & Validating Dataset...' : 'Import Official MCA Snapshot'}</span>
        </button>
      </form>

      {/* Import History */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-ink-primary">
          MCA Snapshot Import History ({imports.length})
        </div>
        {imports.length === 0 ? (
          <p className="text-xs text-ink-secondary">No official MCA dataset imports recorded yet.</p>
        ) : (
          <div className="overflow-x-auto border border-border-subtle rounded-lg">
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-muted text-ink-secondary">
                  <th className="py-2 px-2.5 font-medium">Dataset Date / Imported</th>
                  <th className="py-2 px-2.5 font-medium">Source &amp; Coverage</th>
                  <th className="py-2 px-2.5 font-medium">Status</th>
                  <th className="py-2 px-2.5 font-medium">Counts (Total / Ins / Upd / Dup / Rej)</th>
                  <th className="py-2 px-2.5 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {imports.map((imp) => (
                  <tr key={imp._id}>
                    <td className="py-2 px-2.5 font-mono text-ink-primary align-top whitespace-nowrap">
                      <div>{imp.datasetDateIso}</div>
                      <div className="text-[10px] text-ink-secondary">
                        Imported: {new Date(imp.importedAt).toLocaleString()}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <div className="font-medium text-ink-primary">{imp.sourceLabel}</div>
                      <div className="text-[10px] text-ink-secondary">
                        {imp.coverage} · {imp.fileName} ({imp.fileFormat.toUpperCase()})
                      </div>
                      {/^https?:\/\//i.test(imp.sourceUrl) ? (
                        <a
                          href={imp.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10px] font-mono text-sage underline"
                        >
                          {imp.sourceUrl}
                        </a>
                      ) : (
                        <span className="text-[10px] font-mono text-ink-secondary">
                          {imp.sourceUrl}
                        </span>
                      )}
                      {imp.errorSummary && (
                        <div className="text-[10px] text-[#991B1B] mt-0.5">
                          {imp.errorSummary}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5 align-top whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded border font-mono text-[10px] uppercase ${
                          imp.status === 'active'
                            ? 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                            : imp.status === 'failed'
                              ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                              : 'bg-surface-muted text-ink-secondary border-border-subtle'
                        }`}
                      >
                        {imp.status}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-ink-secondary align-top whitespace-nowrap">
                      {imp.recordCount} / {imp.insertedCount} / {imp.updatedCount} /{' '}
                      {imp.duplicateCount} / {imp.rejectedCount}
                      {imp.skippedOlderCount > 0 ? ` (skipped older: ${imp.skippedOlderCount})` : ''}
                    </td>
                    <td className="py-2 px-2.5 align-top whitespace-nowrap">
                      {imp.status === 'active' && (
                        <button
                          type="button"
                          disabled={rollingBackId === imp._id}
                          onClick={() => void handleRollback(imp._id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>
                            {rollingBackId === imp._id ? 'Rolling back...' : 'Rollback'}
                          </span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
