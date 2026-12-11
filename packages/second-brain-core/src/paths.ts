import fs from 'node:fs';
import path from 'node:path';
import { SecondBrainError } from './errors.ts';

export const INTERNAL_DIR = '.secondbrain';
export const NOTE_EXTENSION = '.md';

const MAX_SEGMENT_LENGTH = 200;
const MAX_PATH_LENGTH = 400;
const FORBIDDEN_CHARS = /[<>:"|?*\u0000-\u001f]/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export interface PathOptions {
  /** Autorise le dossier interne `.secondbrain` (réservé au code du module, jamais aux outils IA). */
  allowInternal?: boolean;
  /** Autorise les autres éléments cachés (ex. `.obsidian`). */
  allowHidden?: boolean;
}

/**
 * Transforme un chemin fourni par l'utilisateur ou une IA en chemin relatif propre
 * (séparateur `/`, Unicode NFC). Refuse tout ce qui pourrait sortir du coffre.
 */
export function normalizeRelPath(input: unknown, options: PathOptions = {}): string {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new SecondBrainError('INVALID_PATH', 'Chemin vide ou invalide.');
  }
  if (input.includes('\u0000')) {
    throw new SecondBrainError('INVALID_PATH', 'Le chemin contient un caractère nul.');
  }

  const unified = input.normalize('NFC').replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) {
    throw new SecondBrainError('OUTSIDE_ROOT', 'Les chemins absolus sont refusés.');
  }

  const segments: string[] = [];
  for (const segment of unified.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      throw new SecondBrainError('OUTSIDE_ROOT', 'Le chemin ne peut pas contenir « .. ».');
    }
    if (FORBIDDEN_CHARS.test(segment)) {
      throw new SecondBrainError('INVALID_PATH', `Caractère interdit dans « ${segment} ».`);
    }
    if (/[. ]$/.test(segment)) {
      throw new SecondBrainError('INVALID_PATH', `« ${segment} » ne peut pas finir par un point ou un espace.`);
    }
    if (WINDOWS_RESERVED.test(segment)) {
      throw new SecondBrainError('INVALID_PATH', `« ${segment} » est un nom réservé par Windows.`);
    }
    if (segment.length > MAX_SEGMENT_LENGTH) {
      throw new SecondBrainError('INVALID_PATH', 'Nom de dossier ou de fichier trop long.');
    }
    if (segment.startsWith('.')) {
      const isInternal = segment.toLowerCase() === INTERNAL_DIR;
      const allowed = isInternal ? options.allowInternal === true : options.allowHidden === true;
      if (!allowed) {
        throw new SecondBrainError('FORBIDDEN_PATH', `Accès refusé à l'élément caché « ${segment} ».`);
      }
    }
    segments.push(segment);
  }

  if (segments.length === 0) {
    throw new SecondBrainError('INVALID_PATH', 'Chemin vide.');
  }
  const rel = segments.join('/');
  if (rel.length > MAX_PATH_LENGTH) {
    throw new SecondBrainError('INVALID_PATH', 'Chemin trop long.');
  }
  return rel;
}

/** Comme `normalizeRelPath`, mais exige l'extension `.md`. */
export function normalizeNotePath(input: unknown): string {
  const rel = normalizeRelPath(input);
  if (!rel.toLowerCase().endsWith(NOTE_EXTENSION)) {
    throw new SecondBrainError('INVALID_PATH', 'Une note doit avoir l\'extension .md.');
  }
  return rel;
}

/**
 * Résout un chemin relatif à l'intérieur de `rootReal` (chemin RÉEL du coffre).
 * Refuse les liens symboliques rencontrés sur le chemin.
 */
export function resolveInside(
  rootReal: string,
  relInput: string,
  options: PathOptions = {},
): { rel: string; abs: string } {
  const rel = normalizeRelPath(relInput, options);
  const segments = rel.split('/');

  let current = rootReal;
  for (const segment of segments) {
    current = path.join(current, segment);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') break;
      throw new SecondBrainError('IO_ERROR', `Lecture impossible : ${(error as Error).message}`);
    }
    if (stat.isSymbolicLink()) {
      throw new SecondBrainError('OUTSIDE_ROOT', 'Les liens symboliques sont refusés.');
    }
  }

  const abs = path.join(rootReal, ...segments);
  const relative = path.relative(rootReal, abs);
  if (relative === '' || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new SecondBrainError('OUTSIDE_ROOT', 'Le chemin sort du dossier autorisé.');
  }
  return { rel, abs };
}
