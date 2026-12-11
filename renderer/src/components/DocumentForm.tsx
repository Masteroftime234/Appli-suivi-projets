import { useMemo, useState, type FormEvent } from 'react'
import {
  DOC_LIMITS, DOC_TYPES, DOC_TYPE_LABELS, formatBytes,
  type DocType, type DocumentDTO, type DocumentInput, type FolderDTO
} from '../../../shared/documents'
import type { CategoryDTO, ProjectDTO } from '../../../shared/projects'
import { documentsApi, errorMessage } from '../lib/api'
import { folderOptions } from '../lib/folders'
import Field from './ui/Field'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props {
  /** Document à modifier (fichier ou lien). Absent : création d'un lien. */
  doc?: DocumentDTO
  defaults?: { projectId: string | null; folderId: string | null }
  projects: ProjectDTO[]
  folders: FolderDTO[]
  categories: CategoryDTO[]
  onClose: () => void
  onSaved: (d: DocumentDTO) => void
  onManageCategories: () => void
}

export default function DocumentForm({ doc, defaults, projects, folders, categories, onClose, onSaved, onManageCategories }: Props) {
  const kind = doc?.kind ?? 'LINK'
  const [title, setTitle] = useState(doc?.title ?? '')
  const [url, setUrl] = useState(doc?.url ?? '')
  const [docType, setDocType] = useState<DocType>(doc?.docType ?? 'LINKS')
  const [description, setDescription] = useState(doc?.description ?? '')
  const [favorite, setFavorite] = useState(doc?.favorite ?? false)
  const [projectId, setProjectId] = useState(doc ? doc.projectId ?? '' : defaults?.projectId ?? '')
  const [folderId, setFolderId] = useState(doc ? doc.folderId ?? '' : defaults?.folderId ?? '')
  const [categoryId, setCategoryId] = useState(doc?.categoryId ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const folderChoices = useMemo(() => folderOptions(folders, projectId || null), [folders, projectId])

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (kind === 'LINK' && !url.trim().toLowerCase().startsWith('https://')) { setError('Un lien doit commencer par https://'); return }
    if (kind === 'FILE' && !title.trim()) { setError('Le titre est obligatoire.'); return }
    setSaving(true)
    setError(null)
    const input: DocumentInput = {
      docType, title: title.trim(), description, content: '', url: kind === 'LINK' ? url.trim() : '', favorite,
      projectId: projectId || null, folderId: folderId || null, categoryId: categoryId || null
    }
    try {
      onSaved(doc ? await documentsApi.update(doc.id, input) : await documentsApi.create({ ...input, kind: 'LINK' }))
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={doc ? (kind === 'FILE' ? 'Informations du fichier' : 'Modifier le lien') : 'Ajouter un lien'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        {kind === 'LINK' && (
          <Field label="Adresse (https://…)">
            <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} maxLength={DOC_LIMITS.url} placeholder="https://www.prisma.io/docs" autoFocus={!doc} />
          </Field>
        )}
        <Field label="Titre">
          <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={DOC_LIMITS.title}
            placeholder={kind === 'LINK' ? 'Facultatif : le nom du site sera utilisé' : ''} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type de contenu">
            <select className={inputCls} value={docType} onChange={(e) => setDocType(e.target.value as DocType)}>
              {DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Catégorie" action={<button type="button" onClick={onManageCategories} className="text-xs text-indigo-400 hover:underline">Gérer</button>}>
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Aucune catégorie</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Projet">
            <select className={inputCls} value={projectId} onChange={(e) => { setProjectId(e.target.value); setFolderId('') }}>
              <option value="">Aucun projet (général)</option>
              {projects.filter((p) => !p.archived || p.id === doc?.projectId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Dossier">
            <select className={inputCls} value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">Sans dossier</option>
              {folderChoices.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Description">
          <textarea className={`${inputCls} resize-y`} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={DOC_LIMITS.description} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} className="h-4 w-4 accent-indigo-500" /> Favori
        </label>

        {doc?.kind === 'FILE' && (
          <dl className="space-y-1 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 text-xs">
            <div className="flex justify-between gap-4"><dt className="text-zinc-500">Nom d’origine</dt><dd className="truncate text-zinc-300">{doc.originalName}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-zinc-500">Taille</dt><dd className="text-zinc-300">{formatBytes(doc.sizeBytes)}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-zinc-500">Type</dt><dd className="text-zinc-300">{doc.mimeType}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-zinc-500">Empreinte SHA-256</dt><dd className="font-mono text-zinc-300">{doc.sha256.slice(0, 16)}…</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-zinc-500">État sur le disque</dt><dd className={doc.fileMissing ? 'text-red-400' : 'text-emerald-400'}>{doc.fileMissing ? 'Fichier introuvable' : 'Présent'}</dd></div>
            {!doc.openable && <p className="pt-1 text-zinc-500">Par sécurité, ce type de fichier ne s’ouvre pas automatiquement : utilise « Afficher dans le dossier ».</p>}
          </dl>
        )}

        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btnGhost} onClick={onClose} disabled={saving}>Annuler</button>
          <button type="submit" className={btnPrimary} disabled={saving}>{saving ? 'Enregistrement…' : doc ? 'Enregistrer' : 'Ajouter le lien'}</button>
        </div>
      </form>
    </Modal>
  )
}
