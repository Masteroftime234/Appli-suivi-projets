import { IPC } from '../../shared/ipc'
import { getPrisma } from '../db/client'
import { handle } from './handle'
import { settingKey, text } from './validate'

// Premier domaine complet : sert de modèle pour les futurs (projets, tâches, sessions…).
export function registerSettingsHandlers(): void {
  handle(IPC.settings.get, async (key) => {
    const row = await getPrisma().setting.findUnique({ where: { key: settingKey(key) } })
    return row?.value ?? null
  })

  handle(IPC.settings.set, async (key, value) => {
    const k = settingKey(key)
    const v = text(value, 'La valeur', 100_000, true)
    await getPrisma().setting.upsert({ where: { key: k }, update: { value: v }, create: { key: k, value: v } })
    return null
  })
}
