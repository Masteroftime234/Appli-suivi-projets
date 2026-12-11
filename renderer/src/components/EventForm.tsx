import { useState, type FormEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { CALENDAR_LIMITS, isoToLocalFields, localToInstant, toYmd, type EventDTO, type EventInput } from '../../../shared/calendar'
import type { CategoryDTO, ProjectDTO } from '../../../shared/projects'
import { errorMessage, eventsApi } from '../lib/api'
import { REMINDER_CHOICES, addLocalMinutes, fmtMinutes, timeZoneName } from '../lib/calendarUi'
import ConfirmDialog from './ui/ConfirmDialog'
import Field from './ui/Field'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props {
  event?: EventDTO
  defaults?: { date: string; minutes: number | null }
  projects: ProjectDTO[]
  categories: CategoryDTO[]
  onClose: () => void
  onSaved: () => void
  onManageCategories: () => void
}

interface Times { allDay: boolean; startDate: string; startTime: string; hasEnd: boolean; endDate: string; endTime: string }

function initialTimes(event: EventDTO | undefined, defaults: Props['defaults']): Times {
  if (event) {
    if (event.allDay) return { allDay: true, startDate: event.start, startTime: '09:00', hasEnd: event.end !== null, endDate: event.end ?? event.start, endTime: '10:00' }
    const s = isoToLocalFields(event.start)
    const e = event.end ? isoToLocalFields(event.end) : null
    const fallback = addLocalMinutes(s.date, s.time, 60)
    return { allDay: false, startDate: s.date, startTime: s.time, hasEnd: e !== null, endDate: e?.date ?? fallback.date, endTime: e?.time ?? fallback.time }
  }
  const date = defaults?.date ?? toYmd(new Date())
  const startTime = fmtMinutes(defaults?.minutes ?? 9 * 60)
  const end = addLocalMinutes(date, startTime, 60)
  return { allDay: false, startDate: date, startTime, hasEnd: true, endDate: end.date, endTime: end.time }
}

export default function EventForm({ event, defaults, projects, categories, onClose, onSaved, onManageCategories }: Props) {
  const [title, setTitle] = useState(event?.title ?? '')
  const [description, setDescription] = useState(event?.description ?? '')
  const [t, setT] = useState<Times>(() => initialTimes(event, defaults))
  const [projectId, setProjectId] = useState(event?.projectId ?? '')
  const [categoryId, setCategoryId] = useState(event?.categoryId ?? '')
  const [reminder, setReminder] = useState(event?.reminderMinutes === null || event?.reminderMinutes === undefined ? '' : String(event.reminderMinutes))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Changer le début déplace aussi la fin : la durée est conservée.
  function moveStart(date: string, time: string): void {
    if (!date || (!t.allDay && !time)) { setT({ ...t, startDate: date, startTime: time }); return }
    if (t.allDay) { setT({ ...t, startDate: date, endDate: t.endDate < date ? date : t.endDate }); return }
    if (t.hasEnd && t.endDate && t.endTime && t.startDate && t.startTime) {
      const before = new Date(localToInstant(t.startDate, t.startTime).iso).getTime()
      const after = new Date(localToInstant(t.endDate, t.endTime).iso).getTime()
      const minutes = after >= before ? Math.round((after - before) / 60_000) : 60
      const end = addLocalMinutes(date, time, minutes)
      setT({ ...t, startDate: date, startTime: time, endDate: end.date, endTime: end.time })
    } else setT({ ...t, startDate: date, startTime: time })
  }

  function changeAllDay(allDay: boolean): void {
    setT({ ...t, allDay, hasEnd: allDay ? false : t.hasEnd, endDate: t.endDate < t.startDate ? t.startDate : t.endDate })
    if (allDay && !['', '0', '1440', '2880'].includes(reminder)) setReminder('')
  }

  const startInfo = !t.allDay && t.startDate && t.startTime ? localToInstant(t.startDate, t.startTime) : null
  const endInfo = !t.allDay && t.hasEnd && t.endDate && t.endTime ? localToInstant(t.endDate, t.endTime) : null
  const choices = t.allDay ? REMINDER_CHOICES.allDay : REMINDER_CHOICES.timed

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!title.trim()) { setError('Le titre est obligatoire.'); return }
    if (!t.startDate || (!t.allDay && !t.startTime)) { setError('Renseigne la date de début.'); return }
    if (t.hasEnd && (!t.endDate || (!t.allDay && !t.endTime))) { setError('Renseigne la date de fin, ou décoche « Fin ».'); return }
    let start: string
    let end: string | null = null
    if (t.allDay) {
      start = t.startDate
      end = t.hasEnd ? t.endDate : null
      if (end !== null && end < start) { setError('La fin doit être après le début.'); return }
    } else {
      start = (startInfo as { iso: string }).iso
      end = endInfo ? endInfo.iso : null
      if (end !== null && end < start) { setError('La fin doit être après le début.'); return }
    }
    setSaving(true)
    setError(null)
    const input: EventInput = {
      title: title.trim(), description, allDay: t.allDay, start, end,
      projectId: projectId || null, categoryId: categoryId || null,
      reminderMinutes: reminder === '' ? null : Number(reminder)
    }
    try {
      if (event) await eventsApi.update(event.id, input)
      else await eventsApi.create(input)
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  async function doDelete(): Promise<void> {
    if (!event) return
    setSaving(true)
    setDeleteError(null)
    try {
      await eventsApi.remove(event.id)
      onSaved()
    } catch (err) {
      setDeleteError(errorMessage(err))
      setSaving(false)
    }
  }

  const dateInput = `${inputCls} [color-scheme:dark]`

  return (
    <Modal title={event ? 'Modifier l’événement' : 'Nouvel événement'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Titre">
          <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={CALENDAR_LIMITS.title} placeholder="Ex. Revue de sprint" autoFocus />
        </Field>

        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input type="checkbox" checked={t.allDay} onChange={(e) => changeAllDay(e.target.checked)} className="h-4 w-4 accent-indigo-500" /> Toute la journée
        </label>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Début">
            <div className="flex gap-2">
              <input type="date" className={dateInput} value={t.startDate} onChange={(e) => moveStart(e.target.value, t.startTime)} />
              {!t.allDay && <input type="time" className={`${dateInput} !w-28`} value={t.startTime} onChange={(e) => moveStart(t.startDate, e.target.value)} />}
            </div>
          </Field>
          <Field label="Fin" action={
            <label className="flex items-center gap-1.5 font-normal">
              <input type="checkbox" checked={t.hasEnd} onChange={(e) => setT({ ...t, hasEnd: e.target.checked })} className="h-3.5 w-3.5 accent-indigo-500" /> Définir une fin
            </label>
          }>
            <div className="flex gap-2">
              <input type="date" className={dateInput} value={t.endDate} min={t.startDate} disabled={!t.hasEnd} onChange={(e) => setT({ ...t, endDate: e.target.value })} />
              {!t.allDay && <input type="time" className={`${dateInput} !w-28`} value={t.endTime} disabled={!t.hasEnd} onChange={(e) => setT({ ...t, endTime: e.target.value })} />}
            </div>
          </Field>
        </div>
        {(startInfo?.shifted || endInfo?.shifted) && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            Cette heure n’existe pas ce jour-là (passage à l’heure d’été) : l’heure suivante sera utilisée
            ({startInfo?.shifted ? isoToLocalFields(startInfo.iso).time : endInfo ? isoToLocalFields(endInfo.iso).time : ''}).
          </p>
        )}
        <p className="-mt-2 text-xs text-zinc-500">
          {t.allDay ? 'Un événement « toute la journée » reste sur la même date, quel que soit le fuseau horaire.' : `Les heures sont celles de ton ordinateur (${timeZoneName()}).`}
        </p>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Projet">
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Aucun projet</option>
              {projects.filter((p) => !p.archived || p.id === event?.projectId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Catégorie" action={<button type="button" onClick={onManageCategories} className="text-xs text-indigo-400 hover:underline">Gérer</button>}>
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Aucune catégorie</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Rappel">
          <select className={inputCls} value={reminder} onChange={(e) => setReminder(e.target.value)}>
            {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </Field>
        <Field label="Description">
          <textarea className={`${inputCls} resize-y`} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={CALENDAR_LIMITS.description} />
        </Field>

        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex items-center justify-between pt-1">
          {event ? (
            <button type="button" className={`${btnGhost} hover:!text-red-400`} onClick={() => { setDeleteError(null); setConfirmDelete(true) }} disabled={saving}><Trash2 size={14} /> Supprimer</button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" className={btnGhost} onClick={onClose} disabled={saving}>Annuler</button>
            <button type="submit" className={btnPrimary} disabled={saving}>{saving ? 'Enregistrement…' : event ? 'Enregistrer' : 'Créer l’événement'}</button>
          </div>
        </div>
      </form>
      {confirmDelete && (
        <ConfirmDialog title="Supprimer cet événement ?" message={`« ${event?.title ?? ''} » sera supprimé définitivement, avec son rappel.`} confirmLabel="Supprimer" danger busy={saving}
          error={deleteError} onConfirm={() => void doDelete()} onCancel={() => setConfirmDelete(false)} />
      )}
    </Modal>
  )
}
