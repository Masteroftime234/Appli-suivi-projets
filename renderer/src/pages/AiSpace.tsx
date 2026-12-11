import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, BookmarkPlus, ClipboardList, ExternalLink, Home, LogOut, RotateCw } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import { AI_LABELS, checkConversationUrl, type AiCommand, type AiTool, type AiViewState } from '../../../shared/sessions'
import AiEmbeddedView from '../components/AiEmbeddedView'
import ResumeDialog from '../components/ResumeDialog'
import SessionForm from '../components/SessionForm'
import SessionJournal from '../components/SessionJournal'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { btnGhost, btnPrimary } from '../components/ui/styles'
import { aiApi, errorMessage, projectsApi } from '../lib/api'

type Tab = 'web' | 'journal'

export default function AiSpace({ tool, focusSessionId }: { tool: AiTool; focusSessionId?: string }) {
  const label = AI_LABELS[tool]
  const [tab, setTab] = useState<Tab>(focusSessionId ? 'journal' : 'web')
  const [state, setState] = useState<AiViewState | null>(null)
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [saving, setSaving] = useState<{ url: string } | null>(null)
  const [resume, setResume] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearBusy, setClearBusy] = useState(false)
  const [clearError, setClearError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [journalVersion, setJournalVersion] = useState(0)

  useEffect(() => { projectsApi.list().then(setProjects).catch((e) => setError(errorMessage(e))) }, [])

  // État de la navigation (boutons précédent / suivant, adresse) : on interroge la vue une fois par seconde.
  useEffect(() => {
    if (tab !== 'web') return
    let alive = true
    const tick = async (): Promise<void> => {
      try {
        const s = await aiApi.state(tool)
        if (alive) setState(s)
      } catch { /* l'état se rafraîchira à la prochaine seconde */ }
    }
    void tick()
    const id = window.setInterval(() => void tick(), 1000)
    return () => { alive = false; window.clearInterval(id) }
  }, [tab, tool])

  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(id)
  }, [notice])

  const run = (c: AiCommand): void => { void aiApi.command(tool, c).catch((e) => setError(errorMessage(e))) }

  // L'adresse de la page ouverte n'est proposée que sur un clic, et seulement si c'est bien une conversation du service.
  function openSave(): void {
    let url = ''
    if (state?.url) {
      const c = checkConversationUrl(tool, state.url)
      if (c.ok && c.url !== '' && new URL(c.url).pathname.length > 1) url = c.url
    }
    setSaving({ url })
  }

  function openHere(url: string): void {
    setTab('web')
    void aiApi.navigate(tool, url).catch((e) => setError(errorMessage(e)))
  }

  async function doClear(): Promise<void> {
    setClearBusy(true)
    setClearError(null)
    try {
      await aiApi.clearData(tool)
      setConfirmClear(false)
      setNotice(`Connexion ${label} effacée de cette application.`)
    } catch (e) {
      setClearError(errorMessage(e))
    } finally {
      setClearBusy(false)
    }
  }

  const iconBtn = 'rounded-md p-2 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{label}</h1>
          <p className="mt-1 text-sm text-zinc-500">Espace intégré, journal des conversations et reprise de contexte.</p>
        </div>
        <button className={btnPrimary} onClick={() => setResume(true)}><ClipboardList size={15} /> Générer un résumé de reprise</button>
      </div>

      <div className="mt-4 flex items-center justify-between border-b border-zinc-800 pb-2">
        <div className="flex gap-1">
          {([['web', `Espace ${label}`], ['journal', 'Journal des conversations']] as const).map(([id, name]) => (
            <button key={id} onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${tab === id ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'}`}>
              {name}
            </button>
          ))}
        </div>
        {notice && <span className="animate-fade text-sm text-emerald-400">{notice}</span>}
      </div>

      {error && (
        <p className="mt-3 flex items-center justify-between rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <span>{error}</span>
          <button className="underline" onClick={() => setError(null)}>Fermer</button>
        </p>
      )}

      {tab === 'web' ? (
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <button className={iconBtn} onClick={() => run('back')} disabled={!state?.canGoBack} aria-label="Page précédente" title="Précédent"><ArrowLeft size={17} /></button>
            <button className={iconBtn} onClick={() => run('forward')} disabled={!state?.canGoForward} aria-label="Page suivante" title="Suivant"><ArrowRight size={17} /></button>
            <button className={iconBtn} onClick={() => run('reload')} aria-label="Recharger" title="Recharger"><RotateCw size={16} className={state?.loading ? 'animate-spin' : ''} /></button>
            <button className={iconBtn} onClick={() => run('home')} aria-label="Accueil" title={`Accueil ${label}`}><Home size={17} /></button>
            <span className="mx-2 min-w-0 flex-1 truncate text-xs text-zinc-500" title={state?.url}>{state?.url || ''}</span>
            <button className={btnGhost} onClick={openSave}><BookmarkPlus size={15} /> Enregistrer cette conversation</button>
            <button className={btnGhost} onClick={() => void aiApi.openExternal(tool, null).catch((e) => setError(errorMessage(e)))}><ExternalLink size={15} /> Navigateur externe</button>
            <button className={btnGhost} onClick={() => { setClearError(null); setConfirmClear(true) }} title="Efface la connexion enregistrée dans cet espace"><LogOut size={15} /> Se déconnecter</button>
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40">
            <AiEmbeddedView tool={tool} active={tab === 'web'} />
          </div>
          <p className="text-xs text-zinc-500">
            Ta connexion reste mémorisée dans cet espace (cookies du site, jamais tes mots de passe). Si {label} bloque l’affichage ici ou la connexion
            (par exemple « Continuer avec Google »), utilise « Navigateur externe ». L’application ne lit pas tes conversations.
          </p>
        </div>
      ) : (
        <div className="mt-4 min-h-0 flex-1">
          <SessionJournal tool={tool} projects={projects} version={journalVersion} onOpenHere={openHere} focusId={focusSessionId} />
        </div>
      )}

      {saving && (
        <SessionForm
          tool={tool}
          projects={projects}
          initialUrl={saving.url}
          onClose={() => setSaving(null)}
          onSaved={() => { setSaving(null); setJournalVersion((v) => v + 1); setNotice('Conversation enregistrée dans le journal.') }}
        />
      )}
      {resume && (
        <ResumeDialog
          projects={projects}
          onClose={() => setResume(false)}
          onProjectUpdated={(p) => setProjects((prev) => prev.map((x) => (x.id === p.id ? p : x)))}
        />
      )}
      {confirmClear && (
        <ConfirmDialog
          title={`Se déconnecter de ${label} ?`}
          message={`La connexion enregistrée dans cet espace sera effacée (cookies et données du site). Tes conversations restent sur ${label}, et ton journal ici n’est pas touché.`}
          confirmLabel="Effacer la connexion"
          danger
          busy={clearBusy}
          error={clearError}
          onConfirm={() => void doClear()}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </div>
  )
}
