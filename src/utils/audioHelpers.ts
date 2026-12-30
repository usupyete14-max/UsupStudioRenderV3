const ALLOWED_EXTENSIONS = ['.mp3', '.m4a', '.wav'] as const;
const ALLOWED_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
] as const;

export interface DurationComparison {
  audioSeconds: number;
  videoSeconds: number;
  diffSeconds: number;
  absDiffSeconds: number;
  needsWarning: boolean;
  relation: 'longer' | 'shorter' | 'match';
  warningMessage: string | null;
}

export function isSupportedAudioFile(fileName: string, mimeType = ''): boolean {
  const lowerName = fileName.trim().toLowerCase();
  const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (hasValidExt) return true;

  const lowerMime = mimeType.trim().toLowerCase();
  if (!lowerMime) return false;
  return ALLOWED_MIME_TYPES.some((m) => lowerMime === m || lowerMime.startsWith(`${m};`));
}

export function formatDurationSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0 dtk';
  if (seconds < 60) {
    return `${seconds.toFixed(1)} dtk`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  return `${mins} mnt ${rem.toFixed(1)} dtk`;
}

/**
 * Compares narrator audio duration against story video duration.
 * Emits a clear Indonesian warning whenever the absolute difference exceeds 1 second.
 */
export function compareAudioVideoDuration(
  audioSeconds: number,
  videoSeconds: number,
): DurationComparison {
  const safeAudio = Math.max(0, Number.isFinite(audioSeconds) ? audioSeconds : 0);
  const safeVideo = Math.max(0, Number.isFinite(videoSeconds) ? videoSeconds : 0);
  const diffSeconds = safeAudio - safeVideo;
  const absDiffSeconds = Math.abs(diffSeconds);
  const needsWarning = absDiffSeconds > 1.0 + 1e-6;

  let relation: DurationComparison['relation'] = 'match';
  let warningMessage: string | null = null;

  if (diffSeconds > 0.05) {
    relation = 'longer';
    if (needsWarning) {
      warningMessage = `Audio lebih panjang ${absDiffSeconds.toFixed(1)} dtk dari video. Bagian akhir audio akan dipotong saat render.`;
    }
  } else if (diffSeconds < -0.05) {
    relation = 'shorter';
    if (needsWarning) {
      warningMessage = `Audio lebih pendek ${absDiffSeconds.toFixed(1)} dtk dari video. Bagian akhir video akan dibiarkan hening.`;
    }
  }

  return {
    audioSeconds: safeAudio,
    videoSeconds: safeVideo,
    diffSeconds,
    absDiffSeconds,
    needsWarning,
    relation,
    warningMessage,
  };
}

/**
 * Copies source PCM samples into a target-length Float32Array.
 * Longer audio is truncated; shorter audio is zero-padded (digital silence).
 */
export function copySamplesToTargetLength(
  source: Float32Array,
  targetLength: number,
): Float32Array {
  const safeLength = Math.max(0, Math.round(targetLength));
  const out = new Float32Array(safeLength);
  const copyCount = Math.min(source.length, safeLength);
  if (copyCount > 0) {
    out.set(source.subarray(0, copyCount), 0);
  }
  return out;
}
