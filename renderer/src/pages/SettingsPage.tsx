import { useEffect, useState } from 'react'
import { Check, FolderOpen, FolderInput } from 'lucide-react'
import { formatBytes } from '../../../shared/documents'
import type { AppInfo, DataInfo, DbStatus } from '../../../shared/ipc'
import BackupSection from '../components/settings/BackupSection'
import TransferSection from '../components/settings/TransferSection'
import { Row, Section, Segmented, Toggle } from '../components/settings/parts'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { btnGhost, inputCls } from '../components/ui/styles'
import { appApi, errorMessage, remindersApi, settingsApi } from '../lib/api'
import { CURRENT_STEP, NAV, ROADMAP, type PageId } from '../lib/nav'
import { ACCENTS, ACCENT_LABELS, ACCENT_SWATCH, THEMES, THEME_LABELS, modKey, setPref, usePrefs, type Theme } from '../lib/prefs'

const REMINDERS_KEY = 'calendar.reminders'

const TOC = [
  ['apparence', 'Apparence'], ['general', 'Général'], ['sauvegardes', 'Sauvegardes'], ['exporter', 'Exporter'], ['importer', 'Importer'], ['a-propos', 'À propos']
] as const

export default function SettingsPage() {
  const prefs = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<DataInfo | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [db, setDb] = useState<DbStatus | null>(null)
  const [reminders, setReminders] = useState(true)
  const [reminderNote, setReminderNote] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [moveBusy, setMoveBusy] = useState(false)
  const [moveError, setMoveError] = useState<string | null>(null)
  const [selfTest, setSelfTest] = useState<string | null>(null)

  useEffect(() => {
    appApi.dataInfo().then(setData).catch((e) => setError(errorMessage(e)))
    appApi.info().then(setInfo).catch(() => undefined)
    window.api?.db.status().then((r) => { if (r.ok) setDb(r.data) })
    settingsApi.get(REMINDERS_KEY).then((v) => setReminders(v !== 'off')).catch(() => undefined)
  }, [])

  const update = <K extends Parameters<typeof setPref>[0]>(k: K, v: Parameters<typeof setPref<K>>[1]): void => {
    setPref(k, v).catch((e) => setError(errorMessage(e)))
  }

  async function toggleReminders(on: boolean): Promise<void> {
    setReminders(on)
    try { await settingsApi.set(REMINDERS_KEY, on ? 'on' : 'off') } catch (e) { setError(errorMessage(e)) }
  }

  async function testNotification(): Promise<void> {
    try {
      const r = await remindersApi.test()
      setReminderNote(r.supported ? 'Notification envoyée. Si rien ne s’affiche, vérifie les notifications de ton système pour « Suivi Projets IA ».' : 'Ce système ne permet pas les notifications.')
    } catch (e) { setReminderNote(errorMessage(e)) }
  }

  async function move(): Promise<void> {
    setMoveBusy(true); setMoveError(null)
    try {
      const r = await appApi.moveDataFolder()
      if (r.canceled) setMoving(false)
    } catch (e) { setMoveError(errorMessage(e)) } finally { setMoveBusy(false) }
  }

  async function runSelfTest(): Promise<void> {
    const r = await window.api?.db.selfTest()
    setSelfTest(r && r.ok ? (r.data.ok ? `Test réussi (${r.data.steps.length} étapes).` : `Échec : ${r.data.steps.filter((s) => !s.ok).map((s) => s.name).join(', ')}`) : 'Test impossible.')
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Paramètres</h1>
      <p className="mt-1 text-sm text-zinc-500">Tout est enregistré sur cet ordinateur.</p>
      <nav className="sticky top-0 z-10 -mx-2 mt-4 flex flex-wrap gap-1 bg-zinc-950/90 px-2 py-2 backdrop-blur" aria-label="Sections des paramètres">
        {TOC.map(([id, label]) => (
          <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: prefs.animations ? 'smooth' : 'auto' }) }}
            className="rounded-md px-2.5 py-1 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">{label}</a>
        ))}
      </nav>
      {error && <p className="mt-3 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}

      <div className="mt-4 space-y-5">
        <Section id="apparence" title="Apparence">
          <Row label="Thème">
            <Segmented<Theme> label="Thème" value={prefs.theme} onChange={(v) => update('theme', v)} options={THEMES.map((t) => ({ value: t, label: THEME_LABELS[t] }))} />
          </Row>
          <Row label="Couleur d’accentuation" hint="Boutons, sélections, graphiques.">
            <div className="flex gap-2" role="radiogroup" aria-label="Couleur d’accentuation">
              {ACCENTS.map((a) => (
                <button key={a} role="radio" aria-checked={prefs.accent === a} title={ACCENT_LABELS[a]} aria-label={ACCENT_LABELS[a]} onClick={() => update('accent', a)}
                  className="flex h-7 w-7 items-center justify-center rounded-full ring-offset-2 ring-offset-zinc-900 transition-shadow hover:ring-2 hover:ring-zinc-600"
                  style={{ background: ACCENT_SWATCH[a] }}>
                  {prefs.accent === a && <Check size={14} className="text-white" />}
                </button>
              ))}
            </div>
          </Row>
          <Row label="Affichage compact" hint="Un peu moins d’espace et un texte légèrement plus petit.">
            <Toggle label="Affichage compact" checked={prefs.compact} onChange={(v) => update('compact', v)} />
          </Row>
          <Row label="Animations" hint="Désactive les transitions et effets d’apparition.">
            <Toggle label="Animations" checked={prefs.animations} onChange={(v) => update('animations', v)} />
          </Row>
        </Section>

        <Section id="general" title="Général">
          <Row label="Dossier de stockage" hint={data ? `Base : ${formatBytes(data.dbSizeBytes)} · fichiers : ${formatBytes(data.filesSizeBytes)}${data.isDefault ? ' · emplacement par défaut' : ''}` : '…'}>
            <code className="max-w-[360px] truncate rounded bg-zinc-950 px-2 py-1 text-xs text-zinc-400" title={data?.dataRoot}>{data?.dataRoot ?? '…'}</code>
            <button className={btnGhost} onClick={() => void appApi.openDataFolder().catch((e) => setError(errorMessage(e)))} title="Ouvrir le dossier"><FolderOpen size={15} /></button>
            <button className={btnGhost} onClick={() => { setMoveError(null); setMoving(true) }}><FolderInput size={15} /> Déplacer…</button>
          </Row>
          <Row label="Page au démarrage">
            <select className={`${inputCls} w-52`} value={prefs.startPage} onChange={(e) => update('startPage', e.target.value as PageId)} aria-label="Page au démarrage">
              {NAV.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </select>
          </Row>
          <Row label="Ouvrir au démarrage de l’ordinateur" hint={data && !data.openAtLoginSupported ? 'Disponible sous Windows et macOS uniquement.' : 'L’application s’ouvre quand tu te connectes à ta session.'}>
            <Toggle label="Ouvrir au démarrage de l’ordinateur" checked={data?.openAtLogin ?? false} disabled={!data?.openAtLoginSupported}
              onChange={(v) => appApi.setOpenAtLogin(v).then(setData).catch((e) => setError(errorMessage(e)))} />
          </Row>
          <Row label="Notifications locales" hint="Rappels des événements du calendrier (application ouverte). Aucune notification ne passe par Internet.">
            <button className={btnGhost} onClick={() => void testNotification()}>Tester</button>
            <Toggle label="Notifications locales" checked={reminders} onChange={(v) => void toggleReminders(v)} />
          </Row>
          {reminderNote && <p className="-mt-2 text-xs text-zinc-500">{reminderNote}</p>}
          <Row label="Raccourcis clavier" hint={`${modKey()} + 1 à 9 : aller directement à une page.`}>
            <Toggle label="Raccourcis de navigation" checked={prefs.navShortcuts} onChange={(v) => update('navShortcuts', v)} />
          </Row>
          <div className="rounded-md border border-zinc-800">
            <table className="w-full text-sm">
              <tbody>
                {[
                  [`${modKey()} + K`, 'Recherche universelle (partout, même dans Claude et ChatGPT)'],
                  [`${modKey()} + 1 … 9`, NAV.map((n, i) => `${i + 1} ${n.label}`).join(' · ')],
                  [`${modKey()} + S`, 'Enregistrer la note en cours'],
                  ['↑ ↓ puis Entrée', 'Choisir et ouvrir un résultat de recherche'],
                  ['Échap', 'Fermer la fenêtre ouverte']
                ].map(([k, v]) => (
                  <tr key={k} className="border-t border-zinc-800 first:border-0">
                    <td className="w-40 px-3 py-2 align-top"><kbd className="rounded border border-zinc-700 px-1.5 py-0.5 text-xs text-zinc-300">{k}</kbd></td>
                    <td className="px-3 py-2 text-xs text-zinc-400">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <BackupSection />
        <TransferSection />

        <Section id="a-propos" title="À propos">
          <Row label="Version">
            <span className="text-sm text-zinc-400">{info ? `${info.version} · Electron ${info.electron} · ${info.platform}` : '…'}</span>
          </Row>
          <Row label="Base de données" hint={db ? `Schéma v${db.schemaVersion} · ${db.path}` : undefined}>
            <span className={`text-sm ${db?.ready ? 'text-emerald-400' : 'text-red-400'}`}>{db ? (db.ready ? 'Prête' : db.error ?? 'En erreur') : '…'}</span>
            <button className={btnGhost} onClick={() => void runSelfTest()}>Tester la base</button>
          </Row>
          {selfTest && <p className="-mt-2 text-xs text-zinc-500">{selfTest}</p>}
          <Row label="Journal d’erreurs" hint={data?.logsDir}>
            <span className="text-xs text-zinc-500">main.log</span>
          </Row>
          <div>
            <h3 className="mb-2 text-sm font-medium">Avancement du développement</h3>
            <ul className="space-y-1.5">
              {ROADMAP.map((r) => {
                const done = r.step <= CURRENT_STEP
                return (
                  <li key={r.step} className="flex items-center gap-3 text-sm">
                    <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${done ? 'bg-indigo-500 text-white' : 'border border-zinc-700 text-zinc-500'}`}>
                      {done ? <Check size={12} /> : r.step}
                    </span>
                    <span className={done ? 'text-zinc-100' : 'text-zinc-500'}>{r.label}</span>
                  </li>
                )
              })}
            </ul>
          </div>
        </Section>
      </div>

      {moving && (
        <ConfirmDialog
          title="Déplacer le dossier de stockage ?"
          message="Choisis ensuite un dossier VIDE. Toutes tes données (base et fichiers) y seront copiées puis vérifiées, et l’application redémarrera en utilisant ce nouveau dossier. L’ancien dossier n’est pas effacé : tu pourras le supprimer toi-même une fois rassuré."
          confirmLabel={moveBusy ? 'Copie…' : 'Choisir le dossier…'}
          busy={moveBusy}
          error={moveError}
          onConfirm={() => void move()}
          onCancel={() => setMoving(false)}
        />
      )}
    </div>
  )
}
