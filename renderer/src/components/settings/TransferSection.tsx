import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import {
  EXPORT_ALLOWED, EXPORT_SCOPES, EXPORT_SCOPE_LABELS, IMPORT_TABLES, IMPORT_TABLE_LABELS,
  type ExportFormat, type ExportScope, type ImportAnalysis, type ImportMode
} from '../../../../shared/backup'
import { errorMessage, transferApi } from '../../lib/api'
import ConfirmDialog from '../ui/ConfirmDialog'
import Modal from '../ui/Modal'
import { btnGhost, btnPrimary } from '../ui/styles'
import { Row, Section } from './parts'

const FORMAT_LABELS: Record<ExportFormat, string> = { json: 'JSON', csv: 'CSV', zip: 'ZIP complet' }
const SCOPE_HINTS: Record<ExportScope, string> = {
  projects: 'Avec leur avancement et leur nombre de tâches.',
  tasks: 'Toutes les tâches, avec leur projet.',
  sessions: 'Le journal Claude et ChatGPT.',
  notes: 'Les notes Markdown, avec leur contenu.',
  all: 'JSON : toutes les données (réimportable). ZIP : sauvegarde complète avec les fichiers.'
}

const MODE_LABELS: Record<ImportMode, string> = {
  'merge-skip': 'Ajouter seulement ce qui manque',
  'merge-replace': 'Ajouter et mettre à jour les doublons',
  'replace-all': 'Remplacer toutes mes données'
}
const MODE_HINTS: Record<ImportMode, string> = {
  'merge-skip': 'Les éléments déjà présents ne sont pas touchés. Recommandé.',
  'merge-replace': 'Les éléments déjà présents sont remplacés par la version du fichier.',
  'replace-all': 'Tes données actuelles sont remplacées par la sauvegarde (restauration complète). L’application redémarre.'
}

export default function TransferSection() {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null)
  const [mode, setMode] = useState<ImportMode>('merge-skip')
  const [confirming, setConfirming] = useState(false)

  async function doExport(scope: ExportScope, format: ExportFormat): Promise<void> {
    setBusy(`${scope}:${format}`); setError(null); setNotice(null)
    try {
      const r = await transferApi.exportData(scope, format)
      if (!r.canceled) setNotice(`Export terminé : ${r.count} élément(s) enregistré(s) dans ${r.path}`)
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(null) }
  }

  async function pick(): Promise<void> {
    setBusy('analyze'); setError(null); setNotice(null)
    try {
      const a = await transferApi.importAnalyze()
      if (a) { setAnalysis(a); setMode('merge-skip') }
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(null) }
  }

  function close(): void {
    if (analysis?.ok) void transferApi.importCancel(analysis.token).catch(() => undefined)
    setAnalysis(null)
    setConfirming(false)
  }

  async function apply(): Promise<void> {
    if (!analysis) return
    setBusy('apply'); setError(null)
    try {
      const r = await transferApi.importApply(analysis.token, mode)
      setAnalysis(null)
      setConfirming(false)
      setNotice(r.restartRequired
        ? 'Données remplacées : l’application redémarre…'
        : `Import terminé : ${r.added} ajouté(s), ${r.replaced} mis à jour, ${r.skipped} déjà présent(s) gardé(s). Une sauvegarde de sécurité a été faite avant (${r.safetyBackup}).`)
    } catch (e) {
      setError(errorMessage(e))
      setConfirming(false)
      setAnalysis(null)
    } finally { setBusy(null) }
  }

  const totals = analysis ? IMPORT_TABLES.reduce((acc, t) => ({ added: acc.added + analysis.tables[t].added, dup: acc.dup + analysis.tables[t].duplicates, changed: acc.changed + analysis.tables[t].changed }), { added: 0, dup: 0, changed: 0 }) : null
  const modes: ImportMode[] = analysis?.canReplaceAll ? ['merge-skip', 'merge-replace', 'replace-all'] : ['merge-skip', 'merge-replace']

  return (
    <>
      <Section id="exporter" title="Exporter" description="JSON pour les données, CSV pour ouvrir dans Excel ou LibreOffice (séparateur « ; »), ZIP pour une sauvegarde complète avec les documents.">
        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        {notice && <p className="break-all rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400">{notice}</p>}
        {EXPORT_SCOPES.map((s) => (
          <Row key={s} label={s === 'all' ? 'Exporter toutes les données' : `Exporter les ${EXPORT_SCOPE_LABELS[s].toLowerCase()}`} hint={SCOPE_HINTS[s]}>
            {EXPORT_ALLOWED[s].map((f) => (
              <button key={f} className={btnGhost} onClick={() => void doExport(s, f)} disabled={busy !== null}>
                <Download size={14} /> {busy === `${s}:${f}` ? 'Export…' : FORMAT_LABELS[f]}
              </button>
            ))}
          </Row>
        ))}
      </Section>

      <Section id="importer" title="Importer" description="Importe une sauvegarde ZIP ou un export « toutes les données » (JSON). Le fichier est d’abord vérifié et comparé à tes données : rien n’est modifié avant ta confirmation.">
        <Row label="Importer une sauvegarde" hint="Les doublons (même élément déjà présent) sont détectés. Une sauvegarde de sécurité est faite avant tout import.">
          <button className={btnPrimary} onClick={() => void pick()} disabled={busy !== null}><Upload size={15} /> {busy === 'analyze' ? 'Vérification…' : 'Choisir un fichier…'}</button>
        </Row>
      </Section>

      {analysis && (
        <Modal title={`Importer « ${analysis.fileName} »`} onClose={() => { if (busy !== 'apply') close() }} width="max-w-2xl">
          {!analysis.ok ? (
            <div className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-300">
              <p className="font-medium">Ce fichier ne peut pas être importé.</p>
              <ul className="ml-5 mt-1 list-disc text-xs">{analysis.problems.slice(0, 8).map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          ) : (
            <>
              <p className="text-sm text-zinc-300">Fichier vérifié ({analysis.source === 'zip' ? 'sauvegarde ZIP : empreintes et intégrité contrôlées' : 'export JSON'}). Comparaison avec tes données actuelles :</p>
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-zinc-500">
                    <th className="py-1 font-medium">Type</th><th className="py-1 text-right font-medium">Dans le fichier</th><th className="py-1 text-right font-medium">Nouveaux</th>
                    <th className="py-1 text-right font-medium">Doublons</th><th className="py-1 text-right font-medium">dont différents</th><th className="py-1 text-right font-medium">Ignorés</th>
                  </tr>
                </thead>
                <tbody>
                  {IMPORT_TABLES.map((t) => {
                    const r = analysis.tables[t]
                    return (
                      <tr key={t} className="border-t border-zinc-800 tabular-nums">
                        <td className="py-1.5 text-zinc-300">{IMPORT_TABLE_LABELS[t]}</td>
                        <td className="py-1.5 text-right">{r.total}</td>
                        <td className="py-1.5 text-right text-emerald-400">{r.added}</td>
                        <td className="py-1.5 text-right">{r.duplicates}</td>
                        <td className={`py-1.5 text-right ${r.changed > 0 ? 'text-amber-400' : ''}`}>{r.changed}</td>
                        <td className={`py-1.5 text-right ${r.rejected > 0 ? 'text-rose-400' : 'text-zinc-500'}`}>{r.rejected}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {analysis.warnings.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-amber-400">{analysis.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}

              <fieldset className="mt-4 space-y-2">
                <legend className="mb-1 text-sm font-medium">Que faire ?</legend>
                {modes.map((m) => (
                  <label key={m} className={`flex cursor-pointer gap-3 rounded-md border px-3 py-2 ${mode === m ? 'border-indigo-500 bg-indigo-500/10' : 'border-zinc-800'}`}>
                    <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} className="mt-1 accent-indigo-500" />
                    <span>
                      <span className="block text-sm">{MODE_LABELS[m]}</span>
                      <span className="block text-xs text-zinc-500">{MODE_HINTS[m]}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button className={btnGhost} onClick={close} disabled={busy === 'apply'}>{analysis.ok ? 'Annuler' : 'Fermer'}</button>
            {analysis.ok && (
              <button className={btnPrimary} disabled={busy === 'apply' || (mode === 'merge-skip' && totals?.added === 0)}
                onClick={() => (mode === 'merge-skip' ? void apply() : setConfirming(true))}>
                {busy === 'apply' ? 'Import…' : mode === 'merge-skip' && totals?.added === 0 ? 'Rien de nouveau à ajouter' : 'Importer'}
              </button>
            )}
          </div>
        </Modal>
      )}
      {analysis && confirming && (
        <ConfirmDialog
          title={mode === 'replace-all' ? 'Remplacer toutes tes données ?' : 'Mettre à jour les doublons ?'}
          message={mode === 'replace-all'
            ? 'Toutes tes données actuelles seront remplacées par celles de cette sauvegarde. Une sauvegarde de sécurité de tes données actuelles sera faite juste avant, puis l’application redémarrera.'
            : `${totals?.changed ?? 0} élément(s) déjà présent(s) seront remplacés par la version du fichier, et ${totals?.added ?? 0} élément(s) seront ajoutés. Une sauvegarde de sécurité sera faite juste avant.`}
          confirmLabel={mode === 'replace-all' ? 'Remplacer mes données' : 'Mettre à jour'}
          danger
          busy={busy === 'apply'}
          onConfirm={() => void apply()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  )
}
