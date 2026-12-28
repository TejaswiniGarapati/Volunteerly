import React, {useRef, useState} from 'react';
import {Building2, Camera, Trash2, User, ZoomIn, Check, X} from 'lucide-react';

interface ProfileAvatarUploaderProps {
  label: string;
  subtitle?: string;
  currentImageUrl?: string | null;
  placeholderVariant?: 'person' | 'org';
  onUpload: (file: File) => Promise<{url: string; thumbnailUrl?: string}>;
  onRemove: () => Promise<void>;
  onUpdated?: (url: string | null) => void;
}

const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 3 * 1024 * 1024;

/**
 * Reusable profile photo / organization logo uploader with client-side preview,
 * HTML5 Canvas square crop + zoom + horizontal/vertical reposition, replace, and remove.
 */
export const ProfileAvatarUploader: React.FC<ProfileAvatarUploaderProps> = ({
  label,
  subtitle,
  currentImageUrl,
  placeholderVariant = 'person',
  onUpload,
  onRemove,
  onUpdated,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [selectedName, setSelectedName] = useState<string>('avatar.jpg');
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('Please select a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Image size must be 3 MB or less.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPreviewSrc(reader.result);
        setSelectedName(file.name.replace(/\.[^/.]+$/, '') + '.jpg');
        setZoom(1);
        setOffsetX(0);
        setOffsetY(0);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveCrop = async () => {
    if (!imgRef.current) return;
    setBusy(true);
    setError(null);
    setMessage(null);

    try {
      const img = imgRef.current;
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable in this browser.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);

      const minDim = Math.min(img.naturalWidth, img.naturalHeight);
      const cropSize = minDim / zoom;
      const maxShiftX = (img.naturalWidth - cropSize) / 2;
      const maxShiftY = (img.naturalHeight - cropSize) / 2;
      const sx = Math.max(0, (img.naturalWidth - cropSize) / 2 - (offsetX / 100) * maxShiftX);
      const sy = Math.max(0, (img.naturalHeight - cropSize) / 2 - (offsetY / 100) * maxShiftY);

      ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, size, size);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to export cropped image.'))),
          'image/jpeg',
          0.9
        );
      });

      const croppedFile = new File([blob], selectedName, {type: 'image/jpeg'});
      const result = await onUpload(croppedFile);
      setPreviewSrc(null);
      setMessage('Image saved.');
      onUpdated?.(result.thumbnailUrl || result.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload image.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await onRemove();
      setMessage('Image removed.');
      onUpdated?.(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove image.');
    } finally {
      setBusy(false);
    }
  };

  const roundedClass = placeholderVariant === 'org' ? 'rounded-xl' : 'rounded-full';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={`relative h-16 w-16 shrink-0 overflow-hidden border border-slate-200 bg-slate-100 ${roundedClass} flex items-center justify-center`}
        >
          {currentImageUrl ? (
            <img
              src={currentImageUrl}
              alt={label}
              className="h-full w-full object-cover"
            />
          ) : placeholderVariant === 'org' ? (
            <Building2 className="h-7 w-7 text-slate-400" />
          ) : (
            <User className="h-7 w-7 text-slate-400" />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <h4 className="text-sm font-semibold text-slate-900">{label}</h4>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Camera className="h-3.5 w-3.5" />
              {currentImageUrl ? 'Replace' : 'Upload Photo'}
            </button>
            {currentImageUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={handleRemove}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>
      </div>

      {previewSrc && (
        <div className="mt-4 space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3">
          <p className="text-xs font-semibold text-slate-800">Crop & reposition preview</p>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div
              className={`relative h-32 w-32 shrink-0 overflow-hidden border-2 border-indigo-400 bg-white ${roundedClass}`}
            >
              <img
                ref={imgRef}
                src={previewSrc}
                alt="Crop preview"
                className="h-full w-full object-cover select-none"
                style={{
                  transform: `scale(${zoom}) translate(${offsetX * 0.35}%, ${offsetY * 0.35}%)`,
                  transformOrigin: 'center',
                }}
              />
            </div>
            <div className="flex-1 space-y-2 text-xs text-slate-700">
              <label className="flex items-center gap-2">
                <ZoomIn className="h-3.5 w-3.5 text-slate-500" />
                <span className="w-16">Zoom</span>
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="flex-1"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="w-20 pl-5">Horizontal</span>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={offsetX}
                  onChange={(e) => setOffsetX(Number(e.target.value))}
                  className="flex-1"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="w-20 pl-5">Vertical</span>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={offsetY}
                  onChange={(e) => setOffsetY(Number(e.target.value))}
                  className="flex-1"
                />
              </label>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveCrop}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  {busy ? 'Saving...' : 'Save Image'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPreviewSrc(null)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
      {message && <p className="mt-2 text-xs text-emerald-700">{message}</p>}
    </div>
  );
};
