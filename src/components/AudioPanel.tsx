import { useRef, type ChangeEvent, type RefObject } from 'react';
import { AlertTriangle, Trash2, Upload, Volume2 } from 'lucide-react';
import {
  compareAudioVideoDuration,
  formatDurationSeconds,
} from '../utils/audioHelpers';
import { formatBytes } from '../utils/renderMath';
import { AudioSplitter } from './AudioSplitter';
import type { NarratorAudioAsset } from '../utils/audioProcessor';
import type { StorySegmentMatch } from '../utils/audioSplitter';
import type { Story } from '../types/story';

interface AudioPanelProps {
  audioAsset: NarratorAudioAsset | null;
  effectiveAudioUrl: string | null;
  effectiveAudioDuration: number;
  isArranged: boolean;
  arrangeNotice: string | null;
  story: Story;
  videoDurationSeconds: number;
  audioError: string | null;
  isDecoding: boolean;
  disabled: boolean;
  audioRef: RefObject<HTMLAudioElement | null>;
  onUploadFile: (file: File) => void;
  onRemoveAudio: () => void;
  onApplyArrangement: (match: StorySegmentMatch) => void;
  onResetArrangement: () => void;
}

export function AudioPanel({
  audioAsset,
  effectiveAudioUrl,
  effectiveAudioDuration,
  isArranged,
  arrangeNotice,
  story,
  videoDurationSeconds,
  audioError,
  isDecoding,
  disabled,
  audioRef,
  onUploadFile,
  onRemoveAudio,
  onApplyArrangement,
  onResetArrangement,
}: AudioPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    event.target.value = '';
  };

  const comparison = audioAsset
    ? compareAudioVideoDuration(effectiveAudioDuration, videoDurationSeconds)
    : null;

  return (
    <section
      id="audio"
      aria-label="Suara narator"
      className="scroll-mt-20 rounded-xl bg-[#181b20] border border-[#262b31] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#f3f4f6]">Suara narator (opsional)</h2>
          <p className="text-xs text-[#9aa3ad] leading-relaxed">
            Unggah MP3, M4A, atau WAV. Audio diputar bersamaan dengan pratinjau dan digabung ke MP4
            sebagai AAC. Tanpa audio, render tetap berjalan normal.
          </p>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav"
          aria-label="Pilih file audio narator"
          className="hidden"
          onChange={handleFileChange}
        />

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || isDecoding}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#1f2329] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#272c34] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            {isDecoding ? 'Membaca...' : audioAsset ? 'Ganti Audio' : 'Unggah Audio'}
          </button>

          {audioAsset && (
            <button
              type="button"
              onClick={onRemoveAudio}
              disabled={disabled}
              aria-label="Hapus audio narator"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2a1517] border border-[#7f2d32] text-xs font-semibold text-[#fecaca] hover:bg-[#381c1f] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              Hapus
            </button>
          )}
        </div>
      </div>

      {/* Upload / decode error */}
      {audioError && (
        <div
          role="alert"
          data-testid="audio-error"
          className="rounded-lg bg-[#2a1517] border border-[#7f2d32] px-4 py-3 flex items-start gap-2.5 text-[#fecaca]"
        >
          <AlertTriangle className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs leading-relaxed">{audioError}</p>
        </div>
      )}

      {/* Loaded audio details, checker player, and side-by-side duration comparison */}
      {audioAsset && comparison && (
        <>
          <div
            data-testid="audio-loaded"
            className="rounded-lg bg-[#121519] border border-[#2c323b] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-[#e5e7eb] truncate">
                <Volume2 className="w-4 h-4 text-[#ffd23f] shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {audioAsset.fileName}
                  {isArranged ? ' (susunan adegan)' : ''}
                </span>
              </span>
              <span className="font-mono tabular-nums text-[#9aa3ad] shrink-0">
                {formatBytes(audioAsset.sizeBytes)}
              </span>
            </div>

            <audio
              ref={audioRef}
              src={effectiveAudioUrl ?? audioAsset.url}
              controls
              preload="metadata"
              aria-label="Pemutar cek suara narator"
              className="w-full h-10"
            />

            {/* Side-by-side audio vs video duration */}
            <dl className="grid grid-cols-2 gap-4 pt-3 border-t border-[#262b31]">
              <div>
                <dt className="text-xs text-[#9aa3ad]">
                  {isArranged ? 'Durasi Audio (Susunan)' : 'Durasi Audio'}
                </dt>
                <dd
                  data-testid="audio-duration"
                  className="text-sm font-mono tabular-nums text-[#f3f4f6] mt-0.5"
                >
                  {formatDurationSeconds(comparison.audioSeconds)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#9aa3ad]">Durasi Video (JSON)</dt>
                <dd
                  data-testid="video-duration"
                  className="text-sm font-mono tabular-nums text-[#f3f4f6] mt-0.5"
                >
                  {formatDurationSeconds(comparison.videoSeconds)}
                </dd>
              </div>
            </dl>

            {/* Warning when difference exceeds 1 second */}
            {comparison.needsWarning && comparison.warningMessage && (
              <div
                role="status"
                data-testid="audio-duration-warning"
                className="rounded-lg bg-[#251f11] border border-[#6b531b] px-3.5 py-2.5 flex items-start gap-2.5 text-[#fde68a]"
              >
                <AlertTriangle className="w-4 h-4 text-[#fbbf24] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs leading-relaxed">{comparison.warningMessage}</p>
              </div>
            )}
          </div>

          <AudioSplitter
            sourceBuffer={audioAsset.buffer}
            story={story}
            isArranged={isArranged}
            arrangeNotice={arrangeNotice}
            disabled={disabled}
            onApplyArrangement={onApplyArrangement}
            onResetArrangement={onResetArrangement}
          />
        </>
      )}
    </section>
  );
}

