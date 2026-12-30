import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  Copy,
  Film,
  Magnet,
  Maximize2,
  Mic,
  Pause,
  Play,
  SkipBack,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildSnapTargets,
  clampClipStart,
  computeClipBarGeometry,
  computeFitPxPerSecond,
  computeRulerTicks,
  computeWaveformPeaks,
  formatTimelineTimecode,
  pixelsToSeconds,
  secondsToPixels,
  snapSecondsToTargets,
} from '../utils/timelineMath';
import { formatDurationSeconds } from '../utils/audioHelpers';
import { mixBufferToMono, type NarratorAudioAsset, type SfxAudioClip } from '../utils/audioProcessor';
import type { StoryTimeline } from '../types/story';

type SelectedTrackRef =
  | { kind: 'narrator' }
  | { kind: 'sfx'; id: string }
  | null;

interface DragSession {
  kind: 'narrator' | 'sfx';
  clipId?: string;
  startClientX: number;
  initialOffsetSec: number;
}

interface TimelineEditorPageProps {
  projectTitle: string;
  timeline: StoryTimeline;
  sceneLabels: string[];
  currentFrame: number;
  isPlaying: boolean;
  isRendering: boolean;
  audioAsset: NarratorAudioAsset | null;
  effectiveAudioBuffer: AudioBuffer | null;
  effectiveAudioDuration: number;
  isArranged: boolean;
  narratorOffsetSeconds: number;
  narratorVolume: number;
  narratorMuted: boolean;
  isDecodingAudio: boolean;
  audioError: string | null;
  sfxClips: SfxAudioClip[];
  isDecodingSfx: boolean;
  sfxError: string | null;
  onBackToStudio: () => void;
  onOpenRender: () => void;
  onTogglePlay: () => void;
  onScrubFrame: (frame: number) => void;
  onUploadNarrator: (file: File) => void;
  onRemoveNarrator: () => void;
  onUpdateNarratorMix: (patch: {
    offsetSeconds?: number;
    volume?: number;
    muted?: boolean;
  }) => void;
  onUploadSfx: (file: File) => void;
  onUpdateSfxClip: (
    id: string,
    patch: Partial<Pick<SfxAudioClip, 'startSeconds' | 'volume' | 'muted'>>,
  ) => void;
  onDuplicateSfxClip: (id: string) => void;
  onRemoveSfxClip: (id: string) => void;
}

const MIN_PX_PER_SEC = 20;
const MAX_PX_PER_SEC = 240;

function WaveformBars({
  peaks,
  color,
  height = 38,
}: {
  peaks: number[];
  color: string;
  height?: number;
}) {
  const count = peaks.length;
  const vbWidth = Math.max(100, count * 4);
  const mid = height / 2;

  return (
    <svg
      viewBox={`0 0 ${vbWidth} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none opacity-85"
    >
      {peaks.map((peak, i) => {
        const barH = Math.max(2, peak * (height - 8));
        const x = i * 4 + 1;
        const y = mid - barH / 2;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width={2.2}
            height={barH}
            rx={1}
            fill={color}
          />
        );
      })}
    </svg>
  );
}

export function TimelineEditorPage({
  projectTitle,
  timeline,
  sceneLabels,
  currentFrame,
  isPlaying,
  isRendering,
  audioAsset,
  effectiveAudioBuffer,
  effectiveAudioDuration,
  isArranged,
  narratorOffsetSeconds,
  narratorVolume,
  narratorMuted,
  isDecodingAudio,
  audioError,
  sfxClips,
  isDecodingSfx,
  sfxError,
  onBackToStudio,
  onOpenRender,
  onTogglePlay,
  onScrubFrame,
  onUploadNarrator,
  onRemoveNarrator,
  onUpdateNarratorMix,
  onUploadSfx,
  onUpdateSfxClip,
  onDuplicateSfxClip,
  onRemoveSfxClip,
}: TimelineEditorPageProps) {
  const narratorInputRef = useRef<HTMLInputElement | null>(null);
  const sfxInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const isScrubbingRulerRef = useRef(false);

  const [pxPerSecond, setPxPerSecond] = useState<number>(80);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [snapGuideSeconds, setSnapGuideSeconds] = useState<number | null>(null);
  const [selected, setSelected] = useState<SelectedTrackRef>(null);
  const [isDraggingClip, setIsDraggingClip] = useState<boolean>(false);

  const totalSeconds = Math.max(1, timeline.totalSeconds);
  const playheadSeconds = Math.max(0, Math.min(totalSeconds, currentFrame / timeline.fps));
  const timelineWidthPx = Math.max(520, Math.ceil(secondsToPixels(totalSeconds, pxPerSecond)) + 64);

  // Auto-fit once on mount so the entire story timeline is cleanly visible right away.
  useEffect(() => {
    const el = scrollContainerRef.current;
    const availableWidth = el ? Math.max(320, el.clientWidth - 24) : 880;
    setPxPerSecond(computeFitPxPerSecond(totalSeconds, availableWidth));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Spacebar toggles play/pause while editing timeline (ignored when typing in inputs).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') {
        return;
      }
      event.preventDefault();
      if (!isRendering) {
        onTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRendering, onTogglePlay]);

  // Clear selection if deleted.
  useEffect(() => {
    if (selected?.kind === 'narrator' && !audioAsset) {
      setSelected(null);
    } else if (
      selected?.kind === 'sfx' &&
      !sfxClips.some((clip) => clip.id === selected.id)
    ) {
      setSelected(null);
    }
  }, [audioAsset, selected, sfxClips]);

  // Real mono waveform peaks computed once per loaded buffer.
  const narratorPeaks = useMemo(() => {
    if (!effectiveAudioBuffer) return [];
    const mono = mixBufferToMono(effectiveAudioBuffer);
    const barCount = Math.max(36, Math.min(260, Math.round(effectiveAudioDuration * 12)));
    return computeWaveformPeaks(mono, barCount);
  }, [effectiveAudioBuffer, effectiveAudioDuration]);

  const sfxPeaksById = useMemo(() => {
    const map: Record<string, number[]> = {};
    for (const clip of sfxClips) {
      const mono = mixBufferToMono(clip.asset.buffer);
      const barCount = Math.max(18, Math.min(180, Math.round(clip.asset.durationSeconds * 16)));
      map[clip.id] = computeWaveformPeaks(mono, barCount);
    }
    return map;
  }, [sfxClips]);

  const rulerTicks = useMemo(
    () => computeRulerTicks(totalSeconds, pxPerSecond),
    [totalSeconds, pxPerSecond],
  );

  const snapTargets = useMemo(
    () => buildSnapTargets(totalSeconds, timeline.starts, playheadSeconds, 0.5),
    [totalSeconds, timeline.starts, playheadSeconds],
  );

  const snapThresholdSeconds = useMemo(() => Math.max(0.08, 10 / pxPerSecond), [pxPerSecond]);

  const sceneBlocks = useMemo(() => {
    return timeline.starts.map((start, idx) => {
      const nextStart =
        idx < timeline.starts.length - 1 ? timeline.starts[idx + 1] : totalSeconds;
      const dur = Math.max(0.1, nextStart - start);
      return {
        index: idx,
        label: sceneLabels[idx] || `Adegan ${idx + 1}`,
        startSeconds: start,
        durationSeconds: dur,
        leftPx: secondsToPixels(start, pxPerSecond),
        widthPx: Math.max(18, secondsToPixels(dur, pxPerSecond)),
      };
    });
  }, [pxPerSecond, sceneLabels, timeline.starts, totalSeconds]);

  const activeSceneIndex = useMemo(() => {
    let idx = 0;
    for (let i = 0; i < timeline.starts.length; i++) {
      if (playheadSeconds + 1e-4 >= timeline.starts[i]) {
        idx = i;
      }
    }
    return idx;
  }, [playheadSeconds, timeline.starts]);

  const handleFitZoom = () => {
    const el = scrollContainerRef.current;
    const width = el ? el.clientWidth - 24 : 880;
    setPxPerSecond(computeFitPxPerSecond(totalSeconds, width));
  };

  const scrubFromClientX = (clientX: number, trackEl: HTMLElement) => {
    const rect = trackEl.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    const sec = clampClipStart(pixelsToSeconds(x, pxPerSecond), totalSeconds);
    const frame = Math.min(timeline.totalFrames - 1, Math.max(0, Math.round(sec * timeline.fps)));
    onScrubFrame(frame);
  };

  const handleRulerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isRendering) return;
    isScrubbingRulerRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubFromClientX(e.clientX, e.currentTarget);
  };

  const handleRulerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRulerRef.current) return;
    scrubFromClientX(e.clientX, e.currentTarget);
  };

  const handleRulerPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRulerRef.current) return;
    isScrubbingRulerRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const startClipDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    kind: 'narrator' | 'sfx',
    initialOffsetSec: number,
    clipId?: string,
  ) => {
    if (isRendering) return;
    e.stopPropagation();
    setSelected(kind === 'narrator' ? { kind: 'narrator' } : { kind: 'sfx', id: clipId! });
    dragRef.current = {
      kind,
      clipId,
      startClientX: e.clientX,
      initialOffsetSec,
    };
    setIsDraggingClip(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveClipDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session) return;

    const deltaPx = e.clientX - session.startClientX;
    const rawStart = clampClipStart(
      session.initialOffsetSec + deltaPx / pxPerSecond,
      totalSeconds,
    );

    const snapped = snapEnabled
      ? snapSecondsToTargets(rawStart, snapTargets, snapThresholdSeconds)
      : { seconds: Number(rawStart.toFixed(2)), snappedTo: null };

    setSnapGuideSeconds(snapped.snappedTo);

    if (session.kind === 'narrator') {
      onUpdateNarratorMix({ offsetSeconds: snapped.seconds });
    } else if (session.clipId) {
      onUpdateSfxClip(session.clipId, { startSeconds: snapped.seconds });
    }
  };

  const endClipDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setIsDraggingClip(false);
    setSnapGuideSeconds(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleNarratorFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onUploadNarrator(file);
    event.target.value = '';
  };

  const handleSfxFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onUploadSfx(file);
    event.target.value = '';
  };

  const selectedSfxClip =
    selected?.kind === 'sfx' ? sfxClips.find((c) => c.id === selected.id) ?? null : null;

  const narratorGeo = audioAsset
    ? computeClipBarGeometry(
        narratorOffsetSeconds,
        effectiveAudioDuration,
        totalSeconds,
        pxPerSecond,
      )
    : null;

  const playheadLeftPx = secondsToPixels(playheadSeconds, pxPerSecond);

  return (
    <div
      data-testid="timeline-editor-page"
      className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6 flex flex-col gap-4"
    >
      {/* Hidden upload inputs */}
      <input
        ref={narratorInputRef}
        type="file"
        accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav"
        aria-label="Pilih file audio narator di timeline"
        className="hidden"
        onChange={handleNarratorFile}
      />
      <input
        ref={sfxInputRef}
        type="file"
        accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav"
        aria-label="Pilih file audio SFX di timeline"
        className="hidden"
        onChange={handleSfxFile}
      />

      {/* Top editor header */}
      <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 border-b border-[#23272e]">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <button
            type="button"
            data-testid="btn-timeline-back"
            onClick={onBackToStudio}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2026] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#262b33] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Studio</span>
          </button>
          <div className="min-w-0 space-y-0.5">
            <h1
              className="text-lg sm:text-xl font-bold tracking-tight text-[#f3f4f6] truncate"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Timeline Audio & SFX
            </h1>
            <p className="text-xs text-[#9aa3ad] truncate">
              {projectTitle} · {timeline.starts.length} adegan ·{' '}
              {formatDurationSeconds(totalSeconds)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="timeline-upload-narrator"
            disabled={isRendering || isDecodingAudio}
            onClick={() => narratorInputRef.current?.click()}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2a2414] border border-[#6b531b] text-xs font-semibold text-[#fde68a] hover:bg-[#362e19] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isDecodingAudio ? 'Membaca...' : audioAsset ? 'Ganti Narator' : 'Unggah Narator'}</span>
          </button>
          <button
            type="button"
            data-testid="timeline-upload-sfx"
            disabled={isRendering || isDecodingSfx}
            onClick={() => sfxInputRef.current?.click()}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#162933] border border-[#2d586b] text-xs font-semibold text-[#bae6fd] hover:bg-[#1c3442] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isDecodingSfx ? 'Membaca...' : 'Tambah SFX'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenRender}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#ffd23f] text-[#1c1408] text-xs font-semibold hover:bg-[#ffdc66] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Film className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Render MP4</span>
          </button>
        </div>
      </section>

      {/* Errors if any */}
      {(audioError || sfxError) && (
        <div
          role="alert"
          className="rounded-lg bg-[#2a1517] border border-[#7f2d32] px-4 py-2.5 text-xs text-[#fecaca]"
        >
          {audioError || sfxError}
        </div>
      )}

      {/* Transport & Zoom Toolbar */}
      <section className="rounded-xl bg-[#181b20] border border-[#262b31] px-3 sm:px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onScrubFrame(0)}
            disabled={isRendering}
            aria-label="Ke awal timeline"
            title="Ke awal (00:00)"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg bg-[#1c2026] border border-[#2c323b] text-[#d1d5db] hover:bg-[#262b33] disabled:opacity-45 transition-colors cursor-pointer"
          >
            <SkipBack className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="timeline-toggle-play"
            onClick={onTogglePlay}
            disabled={isRendering}
            aria-pressed={isPlaying}
            className={`min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 ${
              isPlaying
                ? 'bg-[#2a2f36] border border-[#3c434d] text-[#f3f4f6] hover:bg-[#333942]'
                : 'bg-[#ffd23f] text-[#1c1408] hover:bg-[#ffdc66]'
            }`}
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Jeda</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Putar</span>
              </>
            )}
          </button>

          <div className="pl-2 flex items-center gap-2 text-xs">
            <span
              data-testid="timeline-timecode"
              className="font-mono tabular-nums font-semibold text-[#f3f4f6]"
            >
              {formatTimelineTimecode(playheadSeconds)}
            </span>
            <span className="text-[#6b7280]">/</span>
            <span className="font-mono tabular-nums text-[#9aa3ad]">
              {formatTimelineTimecode(totalSeconds)}
            </span>
            <span className="hidden sm:inline text-[#6b7280]" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline text-[#d1d5db] truncate max-w-[160px]">
              {sceneLabels[activeSceneIndex] || `Adegan ${activeSceneIndex + 1}`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="timeline-toggle-snap"
            onClick={() => setSnapEnabled((v) => !v)}
            aria-pressed={snapEnabled}
            title="Tempel otomatis ke batas adegan dan grid 0.5 detik"
            className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              snapEnabled
                ? 'bg-[#2a2414] border-[#6b531b] text-[#ffd23f]'
                : 'bg-[#1c2026] border-[#2c323b] text-[#9aa3ad] hover:text-[#e5e7eb]'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Snap {snapEnabled ? 'Aktif' : 'Mati'}</span>
          </button>

          <div className="flex items-center gap-1.5 pl-1">
            <button
              type="button"
              onClick={() => setPxPerSecond((v) => Math.max(MIN_PX_PER_SEC, Math.round(v * 0.8)))}
              aria-label="Perkecil zoom timeline"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-[#1c2026] border border-[#2c323b] text-[#d1d5db] hover:bg-[#262b33] cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <input
              type="range"
              aria-label="Skala zoom timeline"
              min={MIN_PX_PER_SEC}
              max={MAX_PX_PER_SEC}
              step={4}
              value={pxPerSecond}
              onChange={(e) => setPxPerSecond(Number(e.target.value))}
              className="w-20 sm:w-24 accent-[#ffd23f] cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setPxPerSecond((v) => Math.min(MAX_PX_PER_SEC, Math.round(v * 1.25)))}
              aria-label="Perbesar zoom timeline"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-[#1c2026] border border-[#2c323b] text-[#d1d5db] hover:bg-[#262b33] cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleFitZoom}
              title="Sesuaikan seluruh durasi ke layar"
              className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-[#1c2026] border border-[#2c323b] text-xs font-medium text-[#d1d5db] hover:bg-[#262b33] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-3 h-3" aria-hidden="true" />
              <span>Pas</span>
            </button>
          </div>
        </div>
      </section>

      {/* Main multi-track timeline workspace */}
      <section
        aria-label="Area timeline multi-track"
        className="rounded-xl bg-[#0e1014] border border-[#262b31] overflow-hidden flex"
      >
        {/* Fixed left track header column */}
        <div className="w-[152px] sm:w-[208px] shrink-0 bg-[#15181e] border-r border-[#262b31] flex flex-col select-none">
          {/* Ruler corner */}
          <div className="h-9 px-3 border-b border-[#262b31] flex items-center justify-between text-[11px] font-medium text-[#8b949e]">
            <span>Track</span>
            <span className="font-mono tabular-nums">{pxPerSecond}px/d</span>
          </div>

          {/* Track 1: Adegan */}
          <div className="h-14 px-3 border-b border-[#23272e] flex items-center gap-2">
            <Film className="w-3.5 h-3.5 text-[#9aa3ad] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#e5e7eb] truncate">Adegan</p>
              <p className="text-[11px] text-[#8b949e] font-mono tabular-nums truncate">
                {timeline.starts.length} klip
              </p>
            </div>
          </div>

          {/* Track 2: Narator VO */}
          <div className="h-[72px] px-3 border-b border-[#23272e] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Mic className="w-3.5 h-3.5 text-[#ffd23f] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#f3f4f6] truncate">Narator</p>
                <p className="text-[11px] text-[#8b949e] font-mono tabular-nums truncate">
                  {audioAsset ? `${Math.round(narratorVolume * 100)}%` : 'Kosong'}
                </p>
              </div>
            </div>
            {audioAsset && (
              <button
                type="button"
                aria-label={narratorMuted ? 'Aktifkan suara narator' : 'Bisukan suara narator'}
                aria-pressed={narratorMuted}
                onClick={() => onUpdateNarratorMix({ muted: !narratorMuted })}
                className={`min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                  narratorMuted
                    ? 'bg-[#2a1517] border-[#7f2d32] text-[#fca5a5]'
                    : 'bg-[#1c2026] border-[#2c323b] text-[#d1d5db] hover:bg-[#262b33]'
                }`}
              >
                {narratorMuted ? (
                  <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            )}
          </div>

          {/* Track 3..N: SFX */}
          {sfxClips.length === 0 ? (
            <div className="h-[72px] px-3 flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#7dd3fc] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#e5e7eb] truncate">SFX</p>
                <p className="text-[11px] text-[#8b949e] truncate">Belum ada</p>
              </div>
            </div>
          ) : (
            sfxClips.map((clip, idx) => (
              <div
                key={`header-${clip.id}`}
                onClick={() => setSelected({ kind: 'sfx', id: clip.id })}
                className={`h-[72px] px-3 border-b border-[#23272e] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  selected?.kind === 'sfx' && selected.id === clip.id
                    ? 'bg-[#1a222b]'
                    : 'hover:bg-[#191d24]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-[#7dd3fc] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p
                      className="text-xs font-semibold text-[#e5e7eb] truncate"
                      title={clip.asset.fileName}
                    >
                      SFX {idx + 1}
                    </p>
                    <p className="text-[11px] text-[#8b949e] font-mono tabular-nums truncate">
                      {Math.round(clip.volume * 100)}%
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={
                    clip.muted
                      ? `Aktifkan SFX ${clip.asset.fileName}`
                      : `Bisukan SFX ${clip.asset.fileName}`
                  }
                  aria-pressed={Boolean(clip.muted)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateSfxClip(clip.id, { muted: !clip.muted });
                  }}
                  className={`min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                    clip.muted
                      ? 'bg-[#2a1517] border-[#7f2d32] text-[#fca5a5]'
                      : 'bg-[#1c2026] border-[#2c323b] text-[#d1d5db] hover:bg-[#262b33]'
                  }`}
                >
                  {clip.muted ? (
                    <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            ))
          )}
        </div>

        {/* Scrollable timeline lanes */}
        <div ref={scrollContainerRef} className="flex-1 overflow-x-auto overflow-y-hidden relative">
          <div style={{ width: `${timelineWidthPx}px` }} className="relative flex flex-col">
            {/* Interactive Time Ruler */}
            <div
              data-testid="timeline-ruler"
              role="slider"
              aria-label="Penggaris waktu timeline"
              aria-valuemin={0}
              aria-valuemax={Number(totalSeconds.toFixed(1))}
              aria-valuenow={Number(playheadSeconds.toFixed(2))}
              tabIndex={0}
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
              className="relative h-9 bg-[#12151a] border-b border-[#262b31] cursor-ew-resize select-none touch-none"
            >
              {rulerTicks.map((tick) => (
                <div
                  key={`tick-${tick.seconds}`}
                  style={{ left: `${tick.positionPx}px` }}
                  className="absolute bottom-0 flex flex-col items-start pointer-events-none"
                >
                  {tick.isMajor && (
                    <span className="pl-1 pb-0.5 text-[10px] font-mono tabular-nums text-[#8b949e] leading-none">
                      {tick.label}
                    </span>
                  )}
                  <div
                    className={`w-px ${
                      tick.isMajor ? 'h-2.5 bg-[#4b5563]' : 'h-1.5 bg-[#2d333d]'
                    }`}
                  />
                </div>
              ))}
            </div>

            {/* Subtle background grid lines & snap guide across lanes */}
            <div className="relative flex flex-col">
              {/* Vertical major tick grid lines */}
              <div className="absolute inset-0 pointer-events-none">
                {rulerTicks
                  .filter((t) => t.isMajor)
                  .map((tick) => (
                    <div
                      key={`grid-${tick.seconds}`}
                      style={{ left: `${tick.positionPx}px` }}
                      className="absolute top-0 bottom-0 w-px bg-[#1c2128]"
                    />
                  ))}
                {/* End-of-video boundary line */}
                <div
                  style={{ left: `${secondsToPixels(totalSeconds, pxPerSecond)}px` }}
                  className="absolute top-0 bottom-0 w-px bg-[#4b5563]"
                />
                {/* Magnetic snap indicator line */}
                {snapGuideSeconds !== null && (
                  <div
                    style={{ left: `${secondsToPixels(snapGuideSeconds, pxPerSecond)}px` }}
                    className="absolute top-0 bottom-0 w-0.5 bg-[#38bdf8] z-20"
                  />
                )}
              </div>

              {/* Lane 1: Video Scenes Strip */}
              <div className="relative h-14 border-b border-[#23272e]">
                {sceneBlocks.map((scene) => {
                  const isActive = scene.index === activeSceneIndex;
                  return (
                    <button
                      key={`scene-${scene.index}`}
                      type="button"
                      onClick={() => {
                        const f = Math.min(
                          timeline.totalFrames - 1,
                          Math.round(scene.startSeconds * timeline.fps),
                        );
                        onScrubFrame(f);
                      }}
                      title={`${scene.label} (${scene.durationSeconds.toFixed(1)} dtk)`}
                      style={{
                        left: `${scene.leftPx}px`,
                        width: `${Math.max(12, scene.widthPx - 2)}px`,
                      }}
                      className={`absolute top-2 bottom-2 rounded-md border px-2 flex items-center justify-between gap-1 overflow-hidden text-left cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#252a33] border-[#ffd23f] text-[#f3f4f6]'
                          : 'bg-[#191d24] border-[#2c323b] text-[#d1d5db] hover:bg-[#20252d]'
                      }`}
                    >
                      <span className="text-[11px] font-semibold truncate">{scene.label}</span>
                      {scene.widthPx > 72 && (
                        <span className="text-[10px] font-mono tabular-nums text-[#8b949e] shrink-0">
                          {scene.durationSeconds.toFixed(1)}s
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Lane 2: Narrator VO Track */}
              <div className="relative h-[72px] border-b border-[#23272e]">
                {!audioAsset || !narratorGeo ? (
                  <button
                    type="button"
                    onClick={() => narratorInputRef.current?.click()}
                    disabled={isRendering || isDecodingAudio}
                    className="absolute inset-x-3 top-2.5 bottom-2.5 rounded-lg border border-dashed border-[#3a3320] bg-[#16140f] text-xs text-[#cbb87c] hover:bg-[#1e1b13] hover:border-[#6b531b] transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Klik untuk unggah suara narator (MP3 / M4A / WAV)</span>
                  </button>
                ) : (
                  <div
                    data-testid="timeline-narrator-clip"
                    role="button"
                    tabIndex={0}
                    aria-label={`Klip narator ${audioAsset.fileName}, mulai ${narratorOffsetSeconds.toFixed(2)} detik`}
                    onPointerDown={(e) => startClipDrag(e, 'narrator', narratorOffsetSeconds)}
                    onPointerMove={moveClipDrag}
                    onPointerUp={endClipDrag}
                    onPointerCancel={endClipDrag}
                    onClick={() => setSelected({ kind: 'narrator' })}
                    style={{
                      left: `${narratorGeo.leftPx}px`,
                      width: `${narratorGeo.widthPx}px`,
                    }}
                    className={`absolute top-2 bottom-2 rounded-lg border overflow-hidden select-none touch-none ${
                      isDraggingClip && selected?.kind === 'narrator'
                        ? 'cursor-grabbing'
                        : 'cursor-grab'
                    } ${
                      narratorMuted
                        ? 'bg-[#22201b] border-[#524831] opacity-55'
                        : selected?.kind === 'narrator'
                          ? 'bg-[#312811] border-[#ffd23f]'
                          : 'bg-[#292211] border-[#8c6c1d] hover:border-[#ffd23f]'
                    }`}
                  >
                    <WaveformBars
                      peaks={narratorPeaks}
                      color={narratorMuted ? '#9aa3ad' : '#ffd23f'}
                      height={54}
                    />
                    <div className="relative z-10 px-2 py-1 flex items-center justify-between gap-2 bg-gradient-to-b from-[#17130a]/85 to-transparent">
                      <span className="text-[11px] font-semibold text-[#fef3c7] truncate">
                        {audioAsset.fileName}
                        {isArranged ? ' (terpotong)' : ''}
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-[#fde68a] shrink-0">
                        {narratorOffsetSeconds.toFixed(2)}s
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Lane 3..N: SFX Tracks */}
              {sfxClips.length === 0 ? (
                <div className="relative h-[72px]">
                  <button
                    type="button"
                    onClick={() => sfxInputRef.current?.click()}
                    disabled={isRendering || isDecodingSfx}
                    className="absolute inset-x-3 top-2.5 bottom-2.5 rounded-lg border border-dashed border-[#24414f] bg-[#10181d] text-xs text-[#89bfd9] hover:bg-[#142027] hover:border-[#39738f] transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Klik untuk tambah efek suara / SFX lalu geser posisinya</span>
                  </button>
                </div>
              ) : (
                sfxClips.map((clip) => {
                  const geo = computeClipBarGeometry(
                    clip.startSeconds,
                    clip.asset.durationSeconds,
                    totalSeconds,
                    pxPerSecond,
                  );
                  const isSelected = selected?.kind === 'sfx' && selected.id === clip.id;
                  return (
                    <div
                      key={`lane-${clip.id}`}
                      className="relative h-[72px] border-b border-[#23272e]"
                    >
                      <div
                        data-testid="timeline-sfx-clip"
                        role="button"
                        tabIndex={0}
                        aria-label={`Klip SFX ${clip.asset.fileName}, mulai ${clip.startSeconds.toFixed(2)} detik`}
                        onPointerDown={(e) => startClipDrag(e, 'sfx', clip.startSeconds, clip.id)}
                        onPointerMove={moveClipDrag}
                        onPointerUp={endClipDrag}
                        onPointerCancel={endClipDrag}
                        onClick={() => setSelected({ kind: 'sfx', id: clip.id })}
                        style={{
                          left: `${geo.leftPx}px`,
                          width: `${geo.widthPx}px`,
                        }}
                        className={`absolute top-2 bottom-2 rounded-lg border overflow-hidden select-none touch-none ${
                          isDraggingClip && isSelected ? 'cursor-grabbing' : 'cursor-grab'
                        } ${
                          clip.muted
                            ? 'bg-[#192024] border-[#384752] opacity-55'
                            : isSelected
                              ? 'bg-[#123344] border-[#7dd3fc]'
                              : 'bg-[#112936] border-[#2d6d8c] hover:border-[#7dd3fc]'
                        }`}
                      >
                        <WaveformBars
                          peaks={sfxPeaksById[clip.id] ?? []}
                          color={clip.muted ? '#8b949e' : '#38bdf8'}
                          height={54}
                        />
                        <div className="relative z-10 px-2 py-1 flex items-center justify-between gap-2 bg-gradient-to-b from-[#0b1820]/85 to-transparent">
                          <span className="text-[11px] font-semibold text-[#e0f2fe] truncate">
                            {clip.asset.fileName}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-[#bae6fd] shrink-0">
                            {clip.startSeconds.toFixed(2)}s
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Global Playhead line spanning ruler + all tracks */}
            <div
              style={{ left: `${playheadLeftPx}px` }}
              className="absolute top-0 bottom-0 w-px bg-[#ffd23f] pointer-events-none z-30"
            >
              <div className="w-3 h-3 -ml-[5.5px] rounded-b-sm bg-[#ffd23f]" />
            </div>
          </div>
        </div>
      </section>

      {/* Precision Clip Inspector Bar */}
      <section
        aria-label="Inspektor klip terpilih"
        className="rounded-xl bg-[#181b20] border border-[#262b31] px-4 py-3.5"
      >
        {selected?.kind === 'narrator' && audioAsset ? (
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold text-[#fde68a] flex items-center gap-1.5 truncate">
                <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{audioAsset.fileName}</span>
              </p>
              <p className="text-[11px] text-[#9aa3ad] font-mono tabular-nums">
                Durasi {formatDurationSeconds(effectiveAudioDuration)} · Mulainya bisa digeser
                langsung di track
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-[#9aa3ad]">
                <span>Mulai (dtk)</span>
                <input
                  type="number"
                  min={0}
                  max={Number(totalSeconds.toFixed(1))}
                  step={0.1}
                  value={narratorOffsetSeconds}
                  disabled={isRendering}
                  onChange={(e) =>
                    onUpdateNarratorMix({
                      offsetSeconds: Number.isFinite(Number(e.target.value))
                        ? Number(e.target.value)
                        : 0,
                    })
                  }
                  className="w-20 min-h-[38px] rounded-lg bg-[#111317] border border-[#2c323b] px-2.5 text-xs font-mono tabular-nums text-[#f3f4f6] focus:outline-none focus:border-[#ffd23f]"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-[#9aa3ad]">
                <span>Volume</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(narratorVolume * 100)}
                  disabled={isRendering}
                  onChange={(e) =>
                    onUpdateNarratorMix({ volume: Number(e.target.value) / 100 })
                  }
                  className="w-24 accent-[#ffd23f] cursor-pointer"
                />
                <span className="w-9 text-right font-mono tabular-nums text-[#f3f4f6]">
                  {Math.round(narratorVolume * 100)}%
                </span>
              </label>

              <button
                type="button"
                onClick={() =>
                  onUpdateNarratorMix({ offsetSeconds: Number(playheadSeconds.toFixed(2)) })
                }
                disabled={isRendering}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#1c2026] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#262b33] cursor-pointer whitespace-nowrap shrink-0"
              >
                Taruh di Playhead
              </button>

              <button
                type="button"
                onClick={onRemoveNarrator}
                disabled={isRendering}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2a1517] border border-[#7f2d32] text-xs font-semibold text-[#fecaca] hover:bg-[#381c1f] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        ) : selectedSfxClip ? (
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold text-[#bae6fd] flex items-center gap-1.5 truncate">
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{selectedSfxClip.asset.fileName}</span>
              </p>
              <p className="text-[11px] text-[#9aa3ad] font-mono tabular-nums">
                Durasi {formatDurationSeconds(selectedSfxClip.asset.durationSeconds)} · Geser klip
                ke kiri/kanan untuk menyesuaikan momen efek
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-[#9aa3ad]">
                <span>Mulai (dtk)</span>
                <input
                  type="number"
                  min={0}
                  max={Number(totalSeconds.toFixed(1))}
                  step={0.1}
                  value={selectedSfxClip.startSeconds}
                  disabled={isRendering}
                  onChange={(e) =>
                    onUpdateSfxClip(selectedSfxClip.id, {
                      startSeconds: Number.isFinite(Number(e.target.value))
                        ? Number(e.target.value)
                        : 0,
                    })
                  }
                  className="w-20 min-h-[38px] rounded-lg bg-[#111317] border border-[#2c323b] px-2.5 text-xs font-mono tabular-nums text-[#f3f4f6] focus:outline-none focus:border-[#7dd3fc]"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-[#9aa3ad]">
                <span>Volume</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(selectedSfxClip.volume * 100)}
                  disabled={isRendering}
                  onChange={(e) =>
                    onUpdateSfxClip(selectedSfxClip.id, {
                      volume: Number(e.target.value) / 100,
                    })
                  }
                  className="w-24 accent-[#7dd3fc] cursor-pointer"
                />
                <span className="w-9 text-right font-mono tabular-nums text-[#f3f4f6]">
                  {Math.round(selectedSfxClip.volume * 100)}%
                </span>
              </label>

              <button
                type="button"
                onClick={() =>
                  onUpdateSfxClip(selectedSfxClip.id, {
                    startSeconds: Number(playheadSeconds.toFixed(2)),
                  })
                }
                disabled={isRendering}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#1c2026] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#262b33] cursor-pointer whitespace-nowrap shrink-0"
              >
                Taruh di Playhead
              </button>

              <button
                type="button"
                onClick={() => onDuplicateSfxClip(selectedSfxClip.id)}
                disabled={isRendering}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2026] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#262b33] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Duplikat</span>
              </button>

              <button
                type="button"
                onClick={() => onRemoveSfxClip(selectedSfxClip.id)}
                disabled={isRendering}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2a1517] border border-[#7f2d32] text-xs font-semibold text-[#fecaca] hover:bg-[#381c1f] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#9aa3ad] text-center sm:text-left">
            Pilih atau geser klip Narator maupun SFX pada timeline di atas untuk mengatur detik
            mulai, volume, duplikat, atau membisukan track. Tekan{' '}
            <kbd className="px-1.5 py-0.5 rounded bg-[#111317] border border-[#2c323b] font-mono text-[11px] text-[#e5e7eb]">
              Spasi
            </kbd>{' '}
            untuk putar / jeda.
          </p>
        )}
      </section>
    </div>
  );
}
