import { useState } from 'react'
import { Check, Pencil, Trash2, X } from 'lucide-react'
import { LIMITS, type CategoryDTO } from '../../../shared/projects'
import { categoriesApi, errorMessage } from '../lib/api'
import { PALETTE } from '../lib/projectUi'
import ColorPicker from './ColorPicker'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props {
  categories: CategoryDTO[]
  onChanged: () => Promise<void> | void
  onClose: () => void
}

export default function CategoryManager({ categories, onChanged, onClose }: Props) {
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(PALETTE[1])
  const [editId, setEditId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState(PALETTE[0])
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      await action()
      await onChanged()
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function add(): Promise<void> {
    if (!newName.trim()) { setError('Donne un nom à la catégorie.'); return }
    if (await run(() => categoriesApi.create({ name: newName.trim(), color: newColor }))) setNewName('')
  }

  async function saveEdit(): Promise<void> {
    if (!editId) return
    if (await run(() => categoriesApi.update(editId, { name: editName.trim(), color: editColor }))) setEditId(null)
  }

  return (
    <Modal title="Catégories" onClose={onClose}>
      <div className="space-y-4">
        <div className="space-y-3 rounded-lg border border-zinc-800 p-3">
          <div className="flex gap-2">
            <input className={inputCls} placeholder="Nouvelle catégorie…" value={newName} maxLength={LIMITS.categoryName}
              onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void add() }} />
            <button className={btnPrimary} onClick={() => void add()} disabled={busy}>Ajouter</button>
          </div>
          <ColorPicker value={newColor} onChange={setNewColor} />
        </div>

        {categories.length === 0 && <p className="py-4 text-center text-sm text-zinc-500">Aucune catégorie pour l’instant.</p>}

        <ul className="divide-y divide-zinc-800">
          {categories.map((c) =>
            editId === c.id ? (
              <li key={c.id} className="space-y-3 py-3">
                <div className="flex gap-2">
                  <input className={inputCls} value={editName} maxLength={LIMITS.categoryName} autoFocus
                    onChange={(e) => setEditName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit() }} />
                  <button className={btnPrimary} onClick={() => void saveEdit()} disabled={busy} aria-label="Valider"><Check size={15} /></button>
                  <button className={btnGhost} onClick={() => setEditId(null)} aria-label="Annuler"><X size={15} /></button>
                </div>
                <ColorPicker value={editColor} onChange={setEditColor} />
              </li>
            ) : confirmId === c.id ? (
              <li key={c.id} className="space-y-2 py-3">
                <p className="text-sm text-zinc-300">
                  Supprimer « {c.name} » ? {c.projectCount + c.documentCount + c.eventCount > 0 ? `Les ${c.projectCount} projet(s), ${c.documentCount} document(s) et ${c.eventCount} événement(s) concernés seront conservés, sans catégorie.` : 'Aucun élément n’est concerné.'}
                </p>
                <div className="flex gap-2">
                  <button className="rounded-md bg-red-500/90 px-3 py-1.5 text-sm text-white hover:bg-red-500 disabled:opacity-50" disabled={busy}
                    onClick={() => void run(() => categoriesApi.remove(c.id)).then(() => setConfirmId(null))}>Supprimer</button>
                  <button className={btnGhost} onClick={() => setConfirmId(null)}>Annuler</button>
                </div>
              </li>
            ) : (
              <li key={c.id} className="flex items-center gap-3 py-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                <span className="flex-1 truncate text-sm">{c.name}</span>
                <span className="text-xs text-zinc-500">{c.projectCount} projet{c.projectCount > 1 ? 's' : ''} · {c.documentCount} document{c.documentCount > 1 ? 's' : ''} · {c.eventCount} événement{c.eventCount > 1 ? 's' : ''}</span>
                <button className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" aria-label={`Renommer ${c.name}`}
                  onClick={() => { setEditId(c.id); setEditName(c.name); setEditColor(c.color) }}><Pencil size={14} /></button>
                <button className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-red-400" aria-label={`Supprimer ${c.name}`}
                  onClick={() => setConfirmId(c.id)}><Trash2 size={14} /></button>
              </li>
            )
          )}
        </ul>

        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      </div>
    </Modal>
  )
}
