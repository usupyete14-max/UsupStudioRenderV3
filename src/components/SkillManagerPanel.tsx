import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { parseSkillZipBuffer, type SkillPackage } from '../utils/skillPackage';

interface SkillManagerPanelProps {
  skills: SkillPackage[];
  selectedSkillId: string | null;
  skillRuntimeError: string | null;
  disabled: boolean;
  onSaveSkill: (skill: SkillPackage) => Promise<void>;
  onSelectSkill: (skillId: string | null) => void;
  onDeleteSkill: (skillId: string) => Promise<void>;
}

function formatKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SkillManagerPanel({
  skills,
  selectedSkillId,
  skillRuntimeError,
  disabled,
  onSaveSkill,
  onSelectSkill,
  onDeleteSkill,
}: SkillManagerPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingSkill, setPendingSkill] = useState<SkillPackage | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploadError(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseSkillZipBuffer(buffer, file.name);
      if (!parsed.ok) {
        setUploadError(parsed.message);
        return;
      }
      // Always show security trust confirmation before saving untrusted skill code
      setPendingSkill(parsed.skill);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? `Gagal membaca file .zip: ${err.message}`
          : 'Gagal membaca file .zip.',
      );
    }
  };

  const handleConfirmSave = async () => {
    if (!pendingSkill || isSaving) return;
    setIsSaving(true);
    setUploadError(null);
    try {
      await onSaveSkill(pendingSkill);
      setPendingSkill(null);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? `Gagal menyimpan skill: ${err.message}`
          : 'Gagal menyimpan skill ke IndexedDB.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      id="skill"
      aria-label="Skill mesin animasi"
      className="scroll-mt-20 rounded-xl bg-[#181b20] border border-[#262b31] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h2 className="text-base font-semibold text-[#f3f4f6]">Skill Mesin</h2>
          <p className="text-xs text-[#9aa3ad] leading-relaxed">
            Gunakan mesin bawaan atau unggah paket <span className="font-mono text-[#d1d5db]">.zip</span> berisi <span className="font-mono text-[#d1d5db]">SKILL.md</span>, <span className="font-mono text-[#d1d5db]">engine.js</span>, dan <span className="font-mono text-[#d1d5db]">contoh.json</span>.
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,application/zip"
          data-testid="skill-file-input"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />
        <button
          type="button"
          data-testid="btn-upload-skill"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#1f2329] border border-[#2c323b] text-xs font-semibold text-[#e5e7eb] hover:bg-[#272c34] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          Upload Skill
        </button>
      </div>

      {uploadError && (
        <div
          role="alert"
          data-testid="skill-upload-error"
          className="rounded-lg bg-[#2a1517] border border-[#7f2d32] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#fecaca]"
        >
          <AlertTriangle className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" aria-hidden="true" />
          <span className="leading-relaxed">{uploadError}</span>
        </div>
      )}

      {skillRuntimeError && selectedSkillId !== null && (
        <div
          role="alert"
          data-testid="skill-runtime-error"
          className="rounded-lg bg-[#2a1517] border border-[#7f2d32] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#fecaca]"
        >
          <AlertTriangle className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold text-[#fee2e2]">Error dari mesin skill</p>
            <p className="leading-relaxed break-words">{skillRuntimeError}</p>
          </div>
        </div>
      )}

      <div className="space-y-2" role="radiogroup" aria-label="Pilih mesin animasi">
        {/* Default built-in engine */}
        <button
          type="button"
          data-testid="skill-option-builtin"
          role="radio"
          aria-checked={selectedSkillId === null}
          disabled={disabled}
          onClick={() => onSelectSkill(null)}
          className={`w-full text-left rounded-lg border px-3.5 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            selectedSkillId === null
              ? 'bg-[#242014] border-[#ffd23f] text-[#f3f4f6]'
              : 'bg-[#12151a] border-[#262b31] text-[#d1d5db] hover:bg-[#1a1f27]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Cpu
              className={`w-4 h-4 shrink-0 ${
                selectedSkillId === null ? 'text-[#ffd23f]' : 'text-[#8b949e]'
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">Mesin Bawaan (WebGL2)</p>
              <p className="text-[11px] text-[#9aa3ad] truncate">
                Studio Cerita 3D dengan validasi penuh &amp; pemeriksaan visual.
              </p>
            </div>
          </div>
          {selectedSkillId === null && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#ffd23f] shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Aktif
            </span>
          )}
        </button>

        {/* Uploaded skills list */}
        {skills.map((skill) => {
          const isActive = selectedSkillId === skill.id;
          return (
            <div
              key={skill.id}
              data-testid={`skill-item-${skill.id}`}
              className={`rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                isActive
                  ? 'bg-[#242014] border-[#ffd23f]'
                  : 'bg-[#12151a] border-[#262b31] hover:bg-[#1a1f27]'
              }`}
            >
              <button
                type="button"
                role="radio"
                aria-checked={isActive}
                disabled={disabled}
                onClick={() => onSelectSkill(skill.id)}
                className="flex-1 min-w-0 text-left cursor-pointer disabled:cursor-not-allowed"
              >
                <p className="text-xs font-semibold text-[#f3f4f6] truncate">
                  {skill.name}
                </p>
                <p className="text-[11px] text-[#9aa3ad] truncate">
                  {skill.fileName} · {formatKb(skill.sizeBytes)} · Sandbox tanpa jaringan
                </p>
              </button>

              <div className="flex items-center gap-2 shrink-0">
                {isActive && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#ffd23f]">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Aktif
                  </span>
                )}
                <button
                  type="button"
                  data-testid={`skill-delete-${skill.id}`}
                  aria-label={`Hapus skill ${skill.name}`}
                  disabled={disabled}
                  onClick={() => void onDeleteSkill(skill.id)}
                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-[#9aa3ad] hover:text-[#f87171] hover:bg-[#2a1517] disabled:opacity-45 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}

        {skills.length === 0 && (
          <p className="text-[11px] text-[#8b949e] pt-0.5">
            Belum ada skill tambahan. Semua skill tersimpan aman secara lokal di IndexedDB browser Anda.
          </p>
        )}
      </div>

      {/* Security confirmation modal before saving untrusted skill code */}
      {pendingSkill && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="skill-trust-title"
          data-testid="skill-trust-modal"
        >
          <div className="w-full max-w-md rounded-xl bg-[#181b20] border border-[#614a1e] shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2.5 px-5 py-4 border-b border-[#262b31] bg-[#221c12]">
              <ShieldAlert className="w-5 h-5 text-[#facc15] shrink-0" aria-hidden="true" />
              <h3 id="skill-trust-title" className="text-sm font-semibold text-[#fef3c7]">
                Peringatan Keamanan Skill
              </h3>
            </div>

            <div className="p-5 space-y-3 text-xs text-[#d1d5db] leading-relaxed">
              <p>
                Skill <strong className="text-[#f3f4f6]">{pendingSkill.name}</strong> ({pendingSkill.fileName}) berisi <strong className="text-[#fde68a]">kode JavaScript</strong> yang akan dieksekusi di browser.
              </p>
              <p className="text-[#9aa3ad]">
                Kode <span className="font-mono text-[#e5e7eb]">engine.js</span> dijalankan di dalam <span className="font-mono text-[#e5e7eb]">iframe sandbox=&quot;allow-scripts&quot;</span> tanpa akses origin maupun jaringan. Tetap hanya unggah skill dari sumber yang Anda percaya.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#262b31]">
                <button
                  type="button"
                  data-testid="skill-trust-cancel"
                  disabled={isSaving}
                  onClick={() => setPendingSkill(null)}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1f2329] border border-[#2c323b] text-xs font-semibold text-[#d1d5db] hover:bg-[#272c34] transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  data-testid="skill-trust-confirm"
                  disabled={isSaving}
                  onClick={() => void handleConfirmSave()}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#ffd23f] text-[#1c1408] text-xs font-semibold hover:bg-[#ffdc66] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isSaving ? 'Menyimpan...' : 'Saya percaya & Simpan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
