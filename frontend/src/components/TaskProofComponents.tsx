import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  ImagePlus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchAdminTaskProofsApi,
  fetchAuthorizedTaskProofImageBlobUrl,
  recordAdminTaskProofNoteApi,
  reviewNgoTaskProofApi,
  submitStudentTaskProofWithProgressApi,
  type AdminTaskProofItemDto,
  type NgoTaskItemDto,
  type StudentTaskItemDto,
  type TaskProofImageDto,
  type TaskProofStatus,
  type TaskProofSubmissionDto,
} from '../services/api';

const ACCEPTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatProofStatusLabel(status?: TaskProofStatus | string): string {
  switch (status) {
    case 'awaiting_submission':
      return 'Proof Needed';
    case 'pending_review':
      return 'Pending Review';
    case 'changes_requested':
      return 'Resubmission Requested';
    case 'rejected':
      return 'Rejected';
    case 'approved':
      return 'Proof Approved';
    default:
      return 'No Proof Required';
  }
}

export function proofStatusBadgeClass(status?: TaskProofStatus | string): string {
  switch (status) {
    case 'approved':
      return 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]';
    case 'pending_review':
      return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
    case 'changes_requested':
      return 'bg-[#FFF7ED] text-[#9A3412] border-[#FED7AA]';
    case 'rejected':
      return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
    case 'awaiting_submission':
      return 'bg-surface-muted text-ink-primary border-border-subtle';
    default:
      return 'bg-surface-muted text-ink-secondary border-border-subtle';
  }
}

export function TaskProofStatusBadge({
  status,
  required,
}: {
  status?: TaskProofStatus | string;
  required?: boolean;
}) {
  if (!required && (!status || status === 'not_required')) return null;
  const effective = status || 'awaiting_submission';
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border ${proofStatusBadgeClass(
        effective
      )}`}
    >
      <Camera className="w-3 h-3" aria-hidden="true" />
      {formatProofStatusLabel(effective)}
    </span>
  );
}

/**
 * Fetches a private task proof image using Bearer/cookie auth and renders it via an
 * ephemeral object URL. Never uses permanent public URLs.
 */
export function SecureTaskProofImage({
  token,
  image,
  alt,
  className = 'w-24 h-24 object-cover rounded-lg border border-border-subtle',
  onPreview,
}: {
  token: string | null;
  image: TaskProofImageDto;
  alt?: string;
  className?: string;
  onPreview?: (objectUrl: string, image: TaskProofImageDto) => void;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);
    void fetchAuthorizedTaskProofImageBlobUrl(token, image.previewUrl)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setObjectUrl(url);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load image.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [token, image.previewUrl]);

  if (loading) {
    return (
      <div
        className={`${className} bg-surface-muted animate-pulse flex items-center justify-center text-[10px] text-ink-secondary`}
      >
        Loading…
      </div>
    );
  }

  if (error || !objectUrl) {
    return (
      <div
        className={`${className} bg-[#FEF2F2] border-[#FECACA] text-[#991B1B] p-2 flex flex-col items-center justify-center text-center text-[10px]`}
        title={error || 'Unable to load image'}
      >
        <ShieldAlert className="w-4 h-4 mb-1" aria-hidden="true" />
        Unavailable
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview?.(objectUrl, image)}
      className="group relative rounded-lg overflow-hidden focus:outline-none focus:ring-2 focus:ring-sage cursor-pointer shrink-0"
      title={`Preview ${image.originalName} (${formatBytes(image.bytes)})`}
    >
      <img
        src={objectUrl}
        alt={alt || image.originalName}
        className={className}
      />
      {onPreview && (
        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
          <Eye className="w-5 h-5 text-white" aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

function LightboxModal({
  url,
  image,
  onClose,
}: {
  url: string;
  image: TaskProofImageDto;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Proof image preview"
      onClick={onClose}
    >
      <div
        className="bg-surface border border-border-subtle rounded-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-border-subtle flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-ink-primary truncate">
              {image.originalName}
            </div>
            <div className="text-xs text-ink-secondary font-mono tabular-nums">
              {image.mimeType} · {formatBytes(image.bytes)} · Uploaded{' '}
              {formatDateTime(image.uploadedAt)}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="p-1.5 rounded-lg border border-border-subtle hover:bg-surface-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 bg-canvas flex items-center justify-center overflow-auto">
          <img
            src={url}
            alt={image.originalName}
            className="max-h-[70vh] w-auto object-contain rounded-lg"
          />
        </div>
      </div>
    </div>
  );
}

function SubmissionHistoryCard({
  token,
  submission,
  onPreview,
}: {
  token: string | null;
  submission: TaskProofSubmissionDto;
  onPreview: (url: string, img: TaskProofImageDto) => void;
}) {
  return (
    <div className="border border-border-subtle rounded-lg p-3.5 bg-canvas space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink-primary font-mono tabular-nums">
            Submission #{submission.submissionNumber}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md border font-medium ${proofStatusBadgeClass(
              submission.status
            )}`}
          >
            {formatProofStatusLabel(submission.status)}
          </span>
        </div>
        <span className="text-ink-secondary font-mono tabular-nums">
          {formatDateTime(submission.submittedAt)}
        </span>
      </div>

      {submission.note && (
        <p className="text-xs text-ink-secondary">
          <span className="font-medium text-ink-primary">Volunteer note:</span>{' '}
          {submission.note}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {submission.images.map((img) => (
          <SecureTaskProofImage
            key={img._id}
            token={token}
            image={img}
            onPreview={onPreview}
          />
        ))}
      </div>

      {submission.reviewNote && (
        <div
          className={`text-xs rounded-lg p-2.5 border ${
            submission.status === 'approved'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              : submission.status === 'changes_requested'
                ? 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          <span className="font-semibold">
            {submission.status === 'changes_requested'
              ? 'Resubmission instructions: '
              : submission.status === 'rejected'
                ? 'Rejection reason: '
                : 'NGO review note: '}
          </span>
          {submission.reviewNote}
          {submission.reviewedAt && (
            <span className="block mt-1 opacity-80 font-mono tabular-nums">
              Reviewed {formatDateTime(submission.reviewedAt)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface SelectedFileItem {
  id: string;
  file: File;
  previewUrl: string;
}

export function StudentTaskProofPanel({
  token,
  task,
  eventCancelled,
  onSubmitted,
}: {
  token: string | null;
  task: StudentTaskItemDto;
  eventCancelled: boolean;
  onSubmitted: (updatedTask: StudentTaskItemDto, message: string) => void;
}) {
  const config = task.proofConfig;
  const submissions = task.proofSubmissions || [];
  const minImages = config?.minImages ?? 1;
  const maxImages = config?.maxImages ?? 3;
  const maxBytes = config?.maxFileSizeBytes ?? 5 * 1024 * 1024;

  const canUpload =
    Boolean(config?.required) &&
    !eventCancelled &&
    task.status !== 'completed' &&
    task.proofStatus !== 'approved' &&
    task.proofStatus !== 'pending_review';

  const [selectedFiles, setSelectedFiles] = useState<SelectedFileItem[]>([]);
  const [note, setNote] = useState('');
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    url: string;
    image: TaskProofImageDto;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceIndexRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      selectedFiles.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, [selectedFiles]);

  const validateSingleFile = (file: File): string | null => {
    if (!ACCEPTED_MIME_TYPES.has((file.type || '').toLowerCase())) {
      return `Unsupported format for '${file.name}'. Use JPG, JPEG, PNG, or WebP.`;
    }
    if (file.size === 0) {
      return `File '${file.name}' is empty.`;
    }
    if (file.size > maxBytes) {
      return `File '${file.name}' exceeds the ${formatBytes(maxBytes)} limit.`;
    }
    return null;
  };

  const handleFilesChosen = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);

    if (replaceIndexRef.current !== null) {
      const idx = replaceIndexRef.current;
      replaceIndexRef.current = null;
      const replacement = fileList[0];
      const validationErr = validateSingleFile(replacement);
      if (validationErr) {
        setError(validationErr);
        return;
      }
      setSelectedFiles((prev) =>
        prev.map((item, i) => {
          if (i !== idx) return item;
          URL.revokeObjectURL(item.previewUrl);
          return {
            id: `${Date.now()}_${Math.random()}`,
            file: replacement,
            previewUrl: URL.createObjectURL(replacement),
          };
        })
      );
      return;
    }

    const incoming = Array.from(fileList);
    if (selectedFiles.length + incoming.length > maxImages) {
      setError(`You can upload at most ${maxImages} image${maxImages === 1 ? '' : 's'} for this task.`);
      return;
    }

    const nextItems: SelectedFileItem[] = [];
    for (const file of incoming) {
      const validationErr = validateSingleFile(file);
      if (validationErr) {
        nextItems.forEach((item) => URL.revokeObjectURL(item.previewUrl));
        setError(validationErr);
        return;
      }
      nextItems.push({
        id: `${Date.now()}_${Math.random()}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    setSelectedFiles((prev) => [...prev, ...nextItems]);
  };

  const removeSelected = (id: string) => {
    setSelectedFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setError(null);
    if (selectedFiles.length < minImages) {
      setError(
        `Select at least ${minImages} image${minImages === 1 ? '' : 's'} before submitting proof.`
      );
      return;
    }
    setSubmitting(true);
    setUploadPercent(0);
    try {
      const res = await submitStudentTaskProofWithProgressApi(
        token,
        task._id,
        selectedFiles.map((s) => s.file),
        note,
        (pct) => setUploadPercent(pct)
      );
      selectedFiles.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      setSelectedFiles([]);
      setNote('');
      onSubmitted(res.task, res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Proof submission failed.');
    } finally {
      setSubmitting(false);
      setUploadPercent(null);
    }
  };

  if (!config?.required) return null;

  return (
    <div className="mt-4 pt-4 border-t border-border-subtle space-y-4">
      <div className="rounded-lg border border-border-subtle bg-canvas p-3.5 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-ink-primary flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5 text-sage" aria-hidden="true" />
            Required Image Proof ({minImages}–{maxImages} image{maxImages === 1 ? '' : 's'}, max{' '}
            {formatBytes(maxBytes)} each)
          </div>
          <TaskProofStatusBadge status={task.proofStatus} required />
        </div>
        <p className="text-xs text-ink-secondary">{config.instructions}</p>
        <p className="text-[11px] text-ink-secondary">
          Accepted formats: JPG, JPEG, PNG, WebP. Completion is finalized after NGO verification.
        </p>
      </div>

      {task.proofStatus === 'pending_review' && (
        <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] flex items-center gap-2">
          <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
          Your latest submission is awaiting NGO review. You cannot submit duplicate proof while review is pending.
        </div>
      )}

      {canUpload && (
        <div className="space-y-3 rounded-lg border border-border-subtle p-3.5 bg-surface">
          <div className="text-xs font-semibold text-ink-primary">
            {submissions.length > 0 ? 'Upload Updated Proof (Resubmission)' : 'Submit Proof Images'}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            multiple={replaceIndexRef.current === null}
            className="hidden"
            onChange={(e) => {
              handleFilesChosen(e.target.files);
              e.target.value = '';
            }}
          />

          {selectedFiles.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {selectedFiles.map((item, idx) => (
                <div
                  key={item.id}
                  className="relative w-28 border border-border-subtle rounded-lg overflow-hidden bg-canvas"
                >
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="w-28 h-24 object-cover"
                  />
                  <div className="p-1.5 text-[10px] text-ink-secondary truncate">
                    {item.file.name}
                  </div>
                  <div className="flex border-t border-border-subtle text-[10px]">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        replaceIndexRef.current = idx;
                        fileInputRef.current?.click();
                      }}
                      className="flex-1 py-1 hover:bg-surface-muted text-ink-primary cursor-pointer disabled:opacity-40"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => removeSelected(item.id)}
                      aria-label={`Remove ${item.file.name}`}
                      className="px-2 py-1 hover:bg-[#FEF2F2] text-[#991B1B] border-l border-border-subtle cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {selectedFiles.length < maxImages && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  replaceIndexRef.current = null;
                  fileInputRef.current?.click();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Images ({selectedFiles.length}/{maxImages})
              </button>
            )}
          </div>

          <div>
            <label
              htmlFor={`proof-note-${task._id}`}
              className="block text-[11px] font-medium text-ink-secondary mb-1"
            >
              Submission Note (optional)
            </label>
            <textarea
              id={`proof-note-${task._id}`}
              rows={2}
              maxLength={500}
              disabled={submitting}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Briefly describe what your uploaded images show."
              className="w-full px-3 py-2 text-xs bg-canvas border border-border-subtle rounded-lg"
            />
          </div>

          {uploadPercent !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-ink-secondary font-mono tabular-nums">
                <span>Uploading securely…</span>
                <span>{uploadPercent}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-surface-muted overflow-hidden">
                <div
                  className="h-full bg-sage transition-all duration-150"
                  style={{width: `${uploadPercent}%`}}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={submitting || selectedFiles.length < minImages}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {submitting
                ? 'Submitting…'
                : submissions.length > 0
                  ? 'Resubmit Proof for Review'
                  : 'Submit Proof for Review'}
            </button>
          </div>
        </div>
      )}

      {submissions.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-ink-primary">
            Evidence Submission History ({submissions.length})
          </div>
          {submissions.map((sub) => (
            <SubmissionHistoryCard
              key={sub._id}
              token={token}
              submission={sub}
              onPreview={(url, image) => setLightbox({url, image})}
            />
          ))}
        </div>
      )}

      {lightbox && (
        <LightboxModal
          url={lightbox.url}
          image={lightbox.image}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

export function NgoTaskProofReviewPanel({
  token,
  task,
  onReviewed,
}: {
  token: string | null;
  task: NgoTaskItemDto;
  onReviewed: (updatedTask: NgoTaskItemDto, message: string) => void;
}) {
  const submissions = task.proofSubmissions || [];
  const [reviewNote, setReviewNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    url: string;
    image: TaskProofImageDto;
  } | null>(null);

  if (!task.proofConfig?.required) return null;

  const pendingSubmission = submissions.find((s) => s.status === 'pending_review');

  const handleDecision = async (
    submissionId: string,
    action: 'approve' | 'request_resubmission' | 'reject'
  ) => {
    setError(null);
    if (
      (action === 'reject' || action === 'request_resubmission') &&
      reviewNote.trim().length < 5
    ) {
      setError(
        action === 'reject'
          ? 'Enter a clear rejection reason (at least 5 characters).'
          : 'Enter clear resubmission instructions (at least 5 characters).'
      );
      return;
    }

    setBusyAction(action);
    try {
      const res = await reviewNgoTaskProofApi(token, task._id, submissionId, {
        action,
        reviewNote: reviewNote.trim(),
      });
      setReviewNote('');
      onReviewed(res.task, res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save review decision.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="mt-4 pt-4 border-t border-border-subtle space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-ink-secondary">
          <span className="font-semibold text-ink-primary">Proof requirement:</span>{' '}
          {task.proofConfig.instructions} ({task.proofConfig.minImages}–
          {task.proofConfig.maxImages} images)
        </div>
        <TaskProofStatusBadge status={task.proofStatus} required />
      </div>

      {submissions.length === 0 ? (
        <div className="text-xs text-ink-secondary italic">
          No proof images submitted by the volunteer yet.
        </div>
      ) : (
        <div className="space-y-3">
          {submissions.map((sub) => (
            <div key={sub._id} className="space-y-2">
              <SubmissionHistoryCard
                token={token}
                submission={sub}
                onPreview={(url, image) => setLightbox({url, image})}
              />

              {pendingSubmission && pendingSubmission._id === sub._id && (
                <div className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-2.5">
                  <label
                    htmlFor={`ngo-review-note-${sub._id}`}
                    className="block text-xs font-medium text-ink-primary"
                  >
                    Review Feedback / Rejection Reason / Resubmission Instructions
                  </label>
                  <textarea
                    id={`ngo-review-note-${sub._id}`}
                    rows={2}
                    maxLength={1000}
                    disabled={busyAction !== null}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Optional for approval; required (min 5 chars) to request resubmission or reject."
                    className="w-full px-3 py-2 text-xs bg-canvas border border-border-subtle rounded-lg"
                  />

                  {error && (
                    <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                      {error}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 justify-end">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDecision(sub._id, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      {busyAction === 'reject' ? 'Rejecting…' : 'Reject Evidence'}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDecision(sub._id, 'request_resubmission')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#9A3412] bg-[#FFF7ED] border border-[#FED7AA] rounded-lg hover:bg-[#FFEDD5] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      {busyAction === 'request_resubmission'
                        ? 'Requesting…'
                        : 'Request Resubmission'}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDecision(sub._id, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {busyAction === 'approve' ? 'Approving…' : 'Approve Completion'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {lightbox && (
        <LightboxModal
          url={lightbox.url}
          image={lightbox.image}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

export function AdminTaskProofOversightPanel({
  token,
  focusTaskId,
}: {
  token: string | null;
  focusTaskId?: string;
}) {
  const [items, setItems] = useState<AdminTaskProofItemDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(focusTaskId || null);
  const [noteText, setNoteText] = useState('');
  const [notifyParties, setNotifyParties] = useState(false);
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteMessage, setNoteMessage] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    url: string;
    image: TaskProofImageDto;
  } | null>(null);

  const loadProofs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminTaskProofsApi(token, {
        proofStatus: statusFilter || undefined,
        search: search.trim() || undefined,
        limit: 25,
      });
      setItems(res.tasks || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load task proof oversight queue.');
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter, search]);

  useEffect(() => {
    void loadProofs();
  }, [loadProofs]);

  useEffect(() => {
    if (focusTaskId) {
      setExpandedTaskId(focusTaskId);
    }
  }, [focusTaskId]);

  const handleSaveNote = async (taskId: string) => {
    if (noteText.trim().length < 5) {
      setError('Oversight note must be at least 5 characters.');
      return;
    }
    setNoteBusy(true);
    setNoteMessage(null);
    setError(null);
    try {
      const res = await recordAdminTaskProofNoteApi(token, taskId, {
        note: noteText.trim(),
        notifyParties,
      });
      setNoteText('');
      setNotifyParties(false);
      setNoteMessage(res.message);
      await loadProofs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save oversight note.');
    } finally {
      setNoteBusy(false);
    }
  };

  return (
    <section
      id="admin-section-task-proofs"
      className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink-primary flex items-center gap-2">
            <Camera className="w-5 h-5 text-sage" aria-hidden="true" />
            Task Image Proof Oversight
          </h2>
          <p className="text-xs text-ink-secondary mt-0.5">
            Inspect private volunteer proof submissions, review history, and audit trails when resolving disputes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadProofs()}
          className="px-3 py-1.5 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer self-start"
        >
          Refresh
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search task, event, student or NGO Platform ID…"
          className="flex-1 px-3 py-2 text-xs bg-canvas border border-border-subtle rounded-lg"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-canvas border border-border-subtle rounded-lg"
        >
          <option value="">All Proof Statuses</option>
          <option value="awaiting_submission">Proof Needed</option>
          <option value="pending_review">Pending Review</option>
          <option value="changes_requested">Resubmission Requested</option>
          <option value="rejected">Rejected</option>
          <option value="approved">Approved</option>
        </select>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
          {error}
        </div>
      )}
      {noteMessage && (
        <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46]">
          {noteMessage}
        </div>
      )}

      {loading ? (
        <div className="h-24 rounded-lg bg-surface-muted animate-pulse" />
      ) : items.length === 0 ? (
        <div className="text-xs text-ink-secondary py-6 text-center">
          No proof-required tasks match this filter.
        </div>
      ) : (
        <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl">
          {items.map((item) => {
            const expanded = expandedTaskId === item._id;
            const submissions = item.proofSubmissions || [];
            return (
              <div key={item._id} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-ink-primary">{item.title}</span>
                      <TaskProofStatusBadge status={item.proofStatus} required />
                    </div>
                    <div className="text-[11px] text-ink-secondary flex flex-wrap gap-x-2 gap-y-0.5">
                      <span>Event: {item.event?.title || '—'}</span>
                      <span>·</span>
                      <span>
                        Student: {item.student.fullName || item.student.email}{' '}
                        {item.student.uniquePlatformId ? `(${item.student.uniquePlatformId})` : ''}
                      </span>
                      <span>·</span>
                      <span>
                        NGO: {item.ngo.organizationName || item.ngo.email}{' '}
                        {item.ngo.uniquePlatformId ? `(${item.ngo.uniquePlatformId})` : ''}
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {submissions.length} submission{submissions.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedTaskId(expanded ? null : item._id)}
                    className="px-3 py-1.5 text-xs font-medium bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] cursor-pointer self-start shrink-0"
                  >
                    {expanded ? 'Hide Details' : 'Inspect Proof'}
                  </button>
                </div>

                {expanded && (
                  <div className="pt-3 border-t border-border-subtle space-y-4">
                    {submissions.length === 0 ? (
                      <div className="text-xs text-ink-secondary italic">
                        No proof images submitted yet.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {submissions.map((sub) => (
                          <SubmissionHistoryCard
                            key={sub._id}
                            token={token}
                            submission={sub}
                            onPreview={(url, image) => setLightbox({url, image})}
                          />
                        ))}
                      </div>
                    )}

                    {item.auditTrail.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-ink-primary">
                          Audit History
                        </div>
                        <div className="space-y-1 max-h-40 overflow-auto pr-1">
                          {item.auditTrail.map((log) => (
                            <div
                              key={log._id}
                              className="text-[11px] text-ink-secondary bg-canvas border border-border-subtle rounded-md px-2.5 py-1.5 flex flex-wrap justify-between gap-2"
                            >
                              <span className="font-mono">{log.action}</span>
                              <span>
                                {log.actorRole} · {formatDateTime(log.createdAt)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-2">
                      <div className="text-xs font-semibold text-ink-primary">
                        Record Admin Dispute / Oversight Note
                      </div>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder="Document dispute findings or instructions (append-only audit record)."
                        className="w-full px-3 py-2 text-xs bg-surface border border-border-subtle rounded-lg"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                          <input
                            type="checkbox"
                            checked={notifyParties}
                            onChange={(e) => setNotifyParties(e.target.checked)}
                          />
                          Notify student & NGO
                        </label>
                        <button
                          type="button"
                          disabled={noteBusy}
                          onClick={() => void handleSaveNote(item._id)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-sage rounded-lg hover:bg-sage-hover cursor-pointer disabled:opacity-50"
                        >
                          {noteBusy ? 'Saving…' : 'Save Audit Note'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {lightbox && (
        <LightboxModal
          url={lightbox.url}
          image={lightbox.image}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
}
