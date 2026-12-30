import { useRef, type ChangeEvent } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, Upload } from 'lucide-react';
import type { StoryValidationError } from '../utils/storyValidator';

interface StoryEditorProps {
  editorText: string;
  isDirty: boolean;
  uploadedFileName: string | null;
  validationError: StoryValidationError | null;
  applyNotice: string | null;
  engineReady: boolean;
  onChangeText: (value: string) => void;
  onUploadFile: (file: File) => void;
  onApply: () => void;
  onResetSample: () => void;
}

export function StoryEditor({
  editorText,
  isDirty,
  uploadedFileName,
  validationError,
  applyNotice,
  engineReady,
  onChangeText,
  onUploadFile,
  onApply,
  onResetSample,
}: StoryEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    // Reset input value so the same file can be re-selected later
    event.target.value = '';
  };

  return (
    <section
      id="editor"
      aria-label="Editor JSON cerita"
      className="scroll-mt-20 rounded-xl bg-[#181b20] border border-[#262b31] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#f3f4f6]">Editor JSON cerita</h2>
          <p className="text-xs text-[#9aa3ad]">
            {uploadedFileName ? `${uploadedFileName} · ` : 'Contoh bawaan · '}
            {isDirty ? 'Ada perubahan belum diterapkan' : 'Tersinkron dengan pratinjau'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Pilih file cerita.json"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#1f2329] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#272c34] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            Unggah cerita.json
          </button>
        </div>
      </div>

      {/* Editor textarea */}
      <div className="space-y-1.5">
        <label htmlFor="story-json-editor" className="sr-only">
          Isi JSON cerita
        </label>
        <textarea
          id="story-json-editor"
          data-testid="json-editor"
          value={editorText}
          onChange={(e) => onChangeText(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          rows={13}
          placeholder='{\n  "ukuran": [720, 1280],\n  "fps": 24,\n  "shots": []\n}'
          className={`w-full rounded-lg bg-[#111317] border px-3.5 py-3 text-xs sm:text-[13px] font-mono leading-relaxed text-[#e5e7eb] placeholder:text-[#5c6470] resize-y focus:outline-none focus:ring-2 transition-colors ${
            validationError
              ? 'border-[#b94a4f] focus:ring-[#f87171]/40'
              : 'border-[#2c323b] focus:border-[#ffd23f] focus:ring-[#ffd23f]/30'
          }`}
        />
      </div>

      {/* Error feedback keeping old preview intact */}
      {validationError && (
        <div
          role="alert"
          data-testid="json-error"
          className="rounded-lg bg-[#2a1517] border border-[#7f2d32] px-4 py-3 space-y-2 text-[#fecaca]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-xs font-semibold text-[#fca5a5]">
                Error di {validationError.location}
              </p>
              <p className="text-xs leading-relaxed text-[#fee2e2]">{validationError.message}</p>
              <p className="text-[11px] text-[#fca5a5]/90">
                Pratinjau lama tetap dipakai sampai JSON valid diterapkan.
              </p>
            </div>
          </div>
          {validationError.snippet && (
            <pre className="overflow-x-auto rounded bg-[#1a0d0e] border border-[#5c2327] px-3 py-2 text-[11px] font-mono leading-snug text-[#fecaca]">
              {validationError.snippet}
            </pre>
          )}
        </div>
      )}

      {/* Success notice after Apply */}
      {!validationError && applyNotice && (
        <div
          role="status"
          data-testid="json-success"
          className="rounded-lg bg-[#14251b] border border-[#245938] px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#bbf7d0]"
        >
          <CheckCircle2 className="w-4 h-4 text-[#4ade80] shrink-0" aria-hidden="true" />
          <span>{applyNotice}</span>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onApply}
          disabled={!engineReady}
          className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-[#ffd23f] text-[#1c1408] text-sm font-semibold hover:bg-[#ffdc66] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Terapkan
        </button>

        <button
          type="button"
          onClick={onResetSample}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#1f2329] border border-[#2c323b] text-xs font-semibold text-[#d1d5db] hover:bg-[#272c34] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Contoh Awal
        </button>
      </div>
    </section>
  );
}
