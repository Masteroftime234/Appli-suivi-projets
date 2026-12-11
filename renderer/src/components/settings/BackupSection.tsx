import { useCallback, useEffect, useState } from 'react'
import { Archive, CheckCircle2, FolderOpen, HardDriveDownload, RotateCcw, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import {
  AUTO_FREQUENCIES, AUTO_LABELS, BACKUP_KIND_LABELS, KEEP_CHOICES,
  type BackupConfig, type BackupInfo, type VerifyReport
} from '../../../../shared/backup'
import { formatBytes } from '../../../../shared/documents'
import { backupApi, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import ConfirmDialog from '../ui/ConfirmDialog'
import Modal from '../ui/Modal'
import { btnDanger, btnGhost, btnPrimary, inputCls } from '../ui/styles'
import { Section, Row } from './parts'

type Config = BackupConfig & { effectiveFolder: string; lastAuto: string | null }

const COUNT_LABELS: Record<string, string> = {
  projects: 'projets', tasks: 'tâches', sessions: 'sessions', documents: 'documents', folders: 'dossiers', categories: 'catégories', events: 'événements'
}
export const countsText = (c: Record<string, number> | null): string =>
  c ? Object.entries(c).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${COUNT_LABELS[k] ?? k}`).join(' · ') || 'aucune donnée' : 'détails indisponibles'

export function VerifyBox({ report }: { report: VerifyReport }) {
  return (
    <div className={`rounded-md px-3 py-2 text-sm ${report.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-red-500/10 text-red-300'}`}>
      <div className="flex items-center gap-2 font-medium">
        {report.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
        {report.ok ? 'Sauvegarde intacte : tous les fichiers ont été vérifiés (empreintes SHA-256 et intégrité de la base).' : 'Cette sauvegarde ne peut pas être restaurée.'}
      </div>
      {report.problems.length > 0 && <ul className="ml-6 mt-1 list-disc text-xs">{report.problems.slice(0, 6).map((p) => <li key={p}>{p}</li>)}</ul>}
      {report.warnings.length > 0 && <ul className="ml-6 mt-1 list-disc text-xs text-amber-300">{report.warnings.map((p) => <li key={p}>{p}</li>)}</ul>}
      {report.ok && report.counts && <p className="mt-1 text-xs text-zinc-400">Contenu : {countsText(report.counts)}</p>}
    </div>
  )
}

export default function BackupSection() {
  const [cfg, setCfg] = useState<Config | null>(null)
  const [list, setList] = useState<BackupInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<{ b: BackupInfo; report: VerifyReport | null } | null>(null)
  const [deleting, setDeleting] = useState<BackupInfo | null>(null)
  const [reports, setReports] = useState<Record<string, VerifyReport>>({})

  const load = useCallback(async () => {
    try {
      const [c, l] = await Promise.all([backupApi.getConfig(), backupApi.list()])
      setCfg(c); setList(l); setError(null)
    } catch (e) { setError(errorMessage(e)) }
  }, [])
  useEffect(() => { void load() }, [load])

  async function run(label: string, fn: () => Promise<void>): Promise<void> {
    setBusy(label); setError(null); setNotice(null)
    try { await fn() } catch (e) { setError(errorMessage(e)) } finally { setBusy(null) }
  }

  const save = (next: BackupConfig): Promise<void> => run('config', async () => {
    await backupApi.setConfig(next)
    await load()
    setNotice('Réglages des sauvegardes enregistrés.')
  })

  const chooseFolder = (): Promise<void> => run('folder', async () => {
    if (!cfg) return
    const f = await backupApi.chooseFolder()
    if (f) {
      await backupApi.setConfig({ folder: f, auto: cfg.auto, keep: cfg.keep })
      await load()
      setNotice('Dossier des sauvegardes modifié. Les sauvegardes déjà faites restent dans l’ancien dossier.')
    }
  })

  const backupNow = (): Promise<void> => run('create', async () => {
    const b = await backupApi.create()
    await load()
    setNotice(`Sauvegarde créée : ${b.fileName} (${formatBytes(b.sizeBytes)}).`)
  })

  const verify = (b: BackupInfo): Promise<void> => run(`verify:${b.fileName}`, async () => {
    const r = await backupApi.verify(b.fileName)
    setReports((m) => ({ ...m, [b.fileName]: r }))
  })

  async function startRestore(b: BackupInfo): Promise<void> {
    setRestoring({ b, report: null })
    try {
      const r = await backupApi.verify(b.fileName)
      setRestoring({ b, report: r })
    } catch (e) {
      setRestoring(null)
      setError(errorMessage(e))
    }
  }

  async function confirmRestore(): Promise<void> {
    if (!restoring) return
    setBusy('restore')
    try {
      await backupApi.restore(restoring.b.fileName)
      setNotice('Restauration réussie : l’application redémarre…')
    } catch (e) {
      setError(errorMessage(e))
      setRestoring(null)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Section id="sauvegardes" title="Sauvegardes" description="Une sauvegarde est une archive ZIP qui contient la base de données, tous les fichiers importés et une empreinte de chaque élément pour vérifier qu’elle est intacte.">
      {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      {notice && <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400">{notice}</p>}

      <Row label="Sauvegarde manuelle" hint="Crée immédiatement une sauvegarde complète. Une sauvegarde existante n’est jamais remplacée.">
        <button className={btnPrimary} onClick={() => void backupNow()} disabled={busy !== null}>
          <HardDriveDownload size={15} /> {busy === 'create' ? 'Sauvegarde en cours…' : 'Sauvegarder maintenant'}
        </button>
      </Row>

      <Row label="Dossier de destination" hint={cfg?.folder ? 'Dossier choisi.' : 'Par défaut, dans le dossier des données. Pour te protéger d’une panne de disque, choisis plutôt une clé USB, un disque externe ou un dossier synchronisé (OneDrive, iCloud…).'}>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
          <code className="max-w-[420px] truncate rounded bg-zinc-950 px-2 py-1 text-xs text-zinc-400" title={cfg?.effectiveFolder}>{cfg?.effectiveFolder ?? '…'}</code>
          <div className="flex gap-2">
            <button className={btnGhost} onClick={() => void chooseFolder()} disabled={busy !== null || !cfg}>Choisir…</button>
            {cfg?.folder && <button className={btnGhost} onClick={() => cfg && void save({ folder: null, auto: cfg.auto, keep: cfg.keep })} disabled={busy !== null}>Par défaut</button>}
            <button className={btnGhost} onClick={() => void backupApi.openFolder().catch((e) => setError(errorMessage(e)))} title="Ouvrir le dossier"><FolderOpen size={15} /></button>
          </div>
        </div>
      </Row>

      <Row label="Sauvegarde automatique" hint={cfg ? `Vérifiée à chaque démarrage puis toutes les heures, application ouverte. Dernière : ${cfg.lastAuto ? formatDateTime(cfg.lastAuto) : 'jamais'}.` : ''}>
        <div className="flex gap-2">
          <select className={`${inputCls} w-40`} value={cfg?.auto ?? 'daily'} disabled={!cfg || busy !== null}
            onChange={(e) => cfg && void save({ folder: cfg.folder, auto: e.target.value as BackupConfig['auto'], keep: cfg.keep })} aria-label="Fréquence">
            {AUTO_FREQUENCIES.map((f) => <option key={f} value={f}>{AUTO_LABELS[f]}</option>)}
          </select>
          <select className={`${inputCls} w-48`} value={cfg?.keep ?? 10} disabled={!cfg || busy !== null || cfg.auto === 'off'}
            onChange={(e) => cfg && void save({ folder: cfg.folder, auto: cfg.auto, keep: Number(e.target.value) })} aria-label="Nombre de sauvegardes automatiques gardées">
            {KEEP_CHOICES.map((k) => <option key={k} value={k}>{k === 0 ? 'Garder toutes' : `Garder les ${k} dernières`}</option>)}
          </select>
        </div>
      </Row>
      <p className="-mt-2 text-xs text-zinc-500">Seules les sauvegardes AUTOMATIQUES les plus anciennes sont supprimées au-delà du nombre choisi. Les sauvegardes manuelles et de sécurité ne sont jamais supprimées automatiquement.</p>

      <div>
        <h3 className="mb-2 text-sm font-medium">Historique des sauvegardes</h3>
        {list.length === 0 ? (
          <p className="rounded-md border border-dashed border-zinc-800 py-6 text-center text-sm text-zinc-500">Aucune sauvegarde dans ce dossier.</p>
        ) : (
          <ul className="divide-y divide-zinc-800 rounded-md border border-zinc-800">
            {list.map((b) => (
              <li key={b.fileName} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <Archive size={16} className="shrink-0 text-zinc-500" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{formatDateTime(b.createdAt)} <span className="text-xs text-zinc-500">· {b.kind ? BACKUP_KIND_LABELS[b.kind] : 'Autre'} · {formatBytes(b.sizeBytes)}</span></div>
                    <div className="truncate text-xs text-zinc-500">{countsText(b.counts)}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button className={btnGhost} onClick={() => void verify(b)} disabled={busy !== null} title="Vérifier l’intégrité"><ShieldCheck size={15} /> {busy === `verify:${b.fileName}` ? 'Vérification…' : 'Vérifier'}</button>
                    <button className={btnGhost} onClick={() => void startRestore(b)} disabled={busy !== null}><RotateCcw size={15} /> Restaurer</button>
                    <button className={btnGhost} onClick={() => setDeleting(b)} disabled={busy !== null} aria-label="Supprimer cette sauvegarde"><Trash2 size={15} /></button>
                  </div>
                </div>
                {reports[b.fileName] && <div className="mt-2"><VerifyBox report={reports[b.fileName]} /></div>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {restoring && (
        <Modal title="Restaurer une sauvegarde" onClose={() => { if (busy !== 'restore') setRestoring(null) }} width="max-w-lg">
          <p className="text-sm text-zinc-300">Sauvegarde du <strong>{formatDateTime(restoring.b.createdAt)}</strong>.</p>
          <div className="mt-3">
            {restoring.report === null ? <p className="text-sm text-zinc-500">Vérification de l’intégrité en cours…</p> : <VerifyBox report={restoring.report} />}
          </div>
          {restoring.report?.ok && (
            <div className="mt-3 space-y-2 text-sm text-zinc-300">
              <p><strong>Toutes tes données actuelles seront remplacées</strong> par celles de cette sauvegarde.</p>
              <p className="text-xs text-zinc-500">Par sécurité, une sauvegarde de tes données actuelles est faite juste avant. Si la restauration est interrompue (coupure, plantage), les données d’avant sont remises en place au prochain démarrage. L’application redémarre ensuite.</p>
            </div>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button className={btnGhost} onClick={() => setRestoring(null)} disabled={busy === 'restore'}>Annuler</button>
            {restoring.report?.ok && (
              <button className={btnDanger} onClick={() => void confirmRestore()} disabled={busy === 'restore'}>
                {busy === 'restore' ? 'Restauration…' : 'Remplacer mes données'}
              </button>
            )}
          </div>
        </Modal>
      )}
      {deleting && (
        <ConfirmDialog
          title="Supprimer cette sauvegarde ?"
          message={`La sauvegarde du ${formatDateTime(deleting.createdAt)} sera définitivement supprimée du disque. Tes données actuelles ne sont pas touchées.`}
          confirmLabel="Supprimer la sauvegarde"
          danger
          busy={busy === 'delete'}
          onConfirm={() => void run('delete', async () => { await backupApi.remove(deleting.fileName); setDeleting(null); await load() })}
          onCancel={() => setDeleting(null)}
        />
      )}
    </Section>
  )
}
