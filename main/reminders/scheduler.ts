import { BrowserWindow, Notification } from 'electron'
import { dueReminders, reminderBody, type ReminderEvent } from '../../shared/calendar'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { logger } from '../logger'

const CHECK_EVERY_MS = 30_000
const DAY = 86_400_000
export const REMINDERS_SETTING = 'calendar.reminders'

let timer: NodeJS.Timeout | null = null
let running = false

function show(title: string, body: string): boolean {
  if (!Notification.isSupported()) return false
  const n = new Notification({ title, body })
  n.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })
  n.show()
  return true
}

export function sendTestNotification(): boolean {
  return show('Suivi Projets IA', 'Les rappels fonctionnent : tu verras ce type de notification avant tes événements.')
}

async function tick(): Promise<void> {
  if (running) return
  running = true
  try {
    const db = getPrisma()
    const setting = await db.setting.findUnique({ where: { key: REMINDERS_SETTING } })
    if (setting?.value === 'off') return
    const now = new Date()
    // Un rappel dure au plus 2 jours : inutile de regarder plus loin (les événements passés depuis plus de 3 jours sont ignorés).
    const rows = await db.calendarEvent.findMany({
      where: { reminderMinutes: { not: null }, remindedAt: null, startsAt: { gte: new Date(now.getTime() - 3 * DAY), lte: new Date(now.getTime() + 4 * DAY) } },
      orderBy: { startsAt: 'asc' },
      take: 200
    })
    const byId = new Map(rows.map((r) => [r.id, r]))
    const events: (ReminderEvent & { title: string })[] = rows.map((r) => ({
      id: r.id,
      title: r.title,
      allDay: r.allDay,
      start: r.allDay ? r.startsAt.toISOString().slice(0, 10) : r.startsAt.toISOString(),
      end: r.endsAt ? (r.allDay ? r.endsAt.toISOString().slice(0, 10) : r.endsAt.toISOString()) : null,
      reminderMinutes: r.reminderMinutes,
      remindedAt: null
    }))
    for (const { event, notify } of dueReminders(events, now)) {
      if (notify) show(event.title, reminderBody(event, now))
      // Marqué comme traité (sans changer la date de modification) : le rappel ne se répète pas.
      await db.calendarEvent.update({ where: { id: event.id }, data: { remindedAt: now, updatedAt: byId.get(event.id)?.updatedAt } })
    }
  } catch (e) {
    // Base pas encore prête : on réessaiera au prochain passage.
    if (!(e instanceof AppError && e.code === 'DB_NOT_READY')) logger.error('Vérification des rappels impossible', e)
  } finally {
    running = false
  }
}

export function startReminders(): void {
  if (timer) return
  void tick()
  timer = setInterval(() => void tick(), CHECK_EVERY_MS)
}

export function stopReminders(): void {
  if (timer) clearInterval(timer)
  timer = null
}
