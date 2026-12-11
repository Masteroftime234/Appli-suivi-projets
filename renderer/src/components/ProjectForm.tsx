import { useRef, useState, type FormEvent } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import {
  LIMITS, PRIORITY_LABELS, PROJECT_PRIORITIES, PROJECT_STATUSES, STATUS_LABELS,
  type CategoryDTO, type ProjectDTO, type ProjectInput, type ProjectPriority, type ProjectStatus
} from '../../../shared/projects'
import { errorMessage, projectsApi } from '../lib/api'
import { fileToAvatar } from '../lib/image'
import { ICONS, PALETTE } from '../lib/projectUi'
import ColorPicker from './ColorPicker'
import ProjectAvatar from './ProjectAvatar'
import Field from './ui/Field'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props {
  project?: ProjectDTO
  categories: CategoryDTO[]
  onClose: () => void
  onSaved: (project: ProjectDTO) => void
  onManageCategories: () => void
}

export default function ProjectForm({ project, categories, onClose, onSaved, onManageCategories }: Props) {
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'ACTIVE')
  const [priority, setPriority] = useState<ProjectPriority>(project?.priority ?? 'NORMAL')
  const [categoryId, setCategoryId] = useState(project?.categoryId ?? '')
  const [icon, setIcon] = useState(project?.icon ?? '')
  const [color, setColor] = useState(project?.color ?? PALETTE[0])
  const [image, setImage] = useState<string | null>(project?.image ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  async function pickImage(file: File | undefined): Promise<void> {
    if (!file) return
    try {
      setImage(await fileToAvatar(file))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!name.trim()) { setError('Le nom du projet est obligatoire.'); return }
    setSaving(true)
    setError(null)
    const input: ProjectInput = {
      name: name.trim(), description, status, priority, icon, color, image,
      categoryId: categoryId === '' ? null : categoryId
    }
    try {
      const saved = project ? await projectsApi.update(project.id, input) : await projectsApi.create(input)
      onSaved(saved)
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={project ? 'Modifier le projet' : 'Nouveau projet'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nom">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.name} placeholder="Ex. Refonte du site" autoFocus />
        </Field>
        <Field label="Description détaillée">
          <textarea className={`${inputCls} resize-y`} rows={5} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={LIMITS.description} placeholder="Objectifs, contexte, technologies…" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Statut">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
          <Field label="Priorité">
            <select className={inputCls} value={priority} onChange={(e) => setPriority(e.target.value as ProjectPriority)}>
              {PROJECT_PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
            </select>
          </Field>
        </div>
        <Field
          label="Catégorie"
          action={<button type="button" onClick={onManageCategories} className="text-xs text-indigo-400 hover:underline">Gérer les catégories</button>}
        >
          <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Aucune catégorie</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>

        <Field label="Aperçu, icône et couleur">
          <div className="flex items-start gap-4">
            <ProjectAvatar project={{ name: name || 'P', icon, color, image }} size={56} />
            <div className="flex-1 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => setIcon('')} className={`h-8 rounded-md border px-2 text-xs ${icon === '' ? 'border-indigo-500 text-zinc-50' : 'border-zinc-800 text-zinc-400 hover:bg-zinc-800'}`}>
                  Initiale
                </button>
                {ICONS.map((i) => (
                  <button key={i} type="button" onClick={() => setIcon(i)} aria-label={`Icône ${i}`}
                    className={`h-8 w-8 rounded-md border text-base ${icon === i ? 'border-indigo-500 bg-zinc-800' : 'border-zinc-800 hover:bg-zinc-800'}`}>
                    {i}
                  </button>
                ))}
              </div>
              <ColorPicker value={color} onChange={setColor} />
            </div>
          </div>
        </Field>

        <Field label="Image du projet (remplace l’icône)">
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
              onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = '' }} />
            <button type="button" className={btnGhost} onClick={() => fileRef.current?.click()}>
              <ImagePlus size={15} /> {image ? 'Changer l’image' : 'Choisir une image'}
            </button>
            {image && (
              <button type="button" className={btnGhost} onClick={() => setImage(null)}>
                <Trash2 size={15} /> Retirer
              </button>
            )}
          </div>
        </Field>

        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btnGhost} onClick={onClose} disabled={saving}>Annuler</button>
          <button type="submit" className={btnPrimary} disabled={saving}>
            {saving ? 'Enregistrement…' : project ? 'Enregistrer' : 'Créer le projet'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
