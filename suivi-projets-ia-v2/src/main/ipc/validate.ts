import { AppError } from '../errors'
import {
  LIMITS, PROJECT_PRIORITIES, PROJECT_STATUSES,
  type CategoryInput, type ProjectInput
} from '../../shared/projects'

export function text(value: unknown, field: string, max = 10_000, allowEmpty = false): string {
  if (typeof value !== 'string') throw new AppError('VALIDATION', `${field} doit être du texte.`)
  if (!allowEmpty && value.trim() === '') throw new AppError('VALIDATION', `${field} ne peut pas être vide.`)
  if (value.length > max) throw new AppError('VALIDATION', `${field} est trop long (maximum ${max} caractères).`)
  return value
}

export function settingKey(value: unknown): string {
  const key = text(value, 'La clé', 64)
  if (!/^[a-zA-Z0-9_.-]+$/.test(key) || key.startsWith('__')) {
    throw new AppError('VALIDATION', 'Clé de réglage invalide.')
  }
  return key
}

// ───────── Projets et catégories ─────────
function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('VALIDATION', `${what} est invalide.`)
  }
  return value as Record<string, unknown>
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T
  throw new AppError('VALIDATION', `${field} est invalide.`)
}

export function entityId(value: unknown): string {
  const id = text(value, 'L’identifiant', 64)
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new AppError('VALIDATION', 'Identifiant invalide.')
  return id
}

export function hexColor(value: unknown): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value
  throw new AppError('VALIDATION', 'La couleur est invalide.')
}

function imageData(value: unknown): string {
  const data = text(value, 'L’image', LIMITS.imageChars)
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) {
    throw new AppError('VALIDATION', 'Format d’image non pris en charge (PNG, JPEG ou WebP).')
  }
  return data
}

export function projectInput(raw: unknown): ProjectInput {
  const o = record(raw, 'Le projet')
  return {
    name: text(o.name, 'Le nom', LIMITS.name).trim(),
    description: text(o.description ?? '', 'La description', LIMITS.description, true),
    status: oneOf(o.status, PROJECT_STATUSES, 'Le statut'),
    priority: oneOf(o.priority, PROJECT_PRIORITIES, 'La priorité'),
    icon: text(o.icon ?? '', 'L’icône', LIMITS.icon, true),
    color: hexColor(o.color),
    image: o.image === null || o.image === undefined ? null : imageData(o.image),
    categoryId: o.categoryId === null || o.categoryId === undefined ? null : entityId(o.categoryId)
  }
}

export function categoryInput(raw: unknown): CategoryInput {
  const o = record(raw, 'La catégorie')
  return {
    name: text(o.name, 'Le nom de la catégorie', LIMITS.categoryName).trim(),
    color: hexColor(o.color)
  }
}

export function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new AppError('VALIDATION', `${field} est invalide.`)
  return value
}
