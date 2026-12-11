import type { FmValue } from './frontmatter.ts';

/** Types de connaissance reconnus. Une note peut avoir un autre type (le module ne l'empêche pas), mais `lint` le signale. */
export const NOTE_TYPES = ['information', 'idée', 'hypothèse', 'décision', 'fonction-terminée', 'fonction-à-faire', 'bug'] as const;
export type NoteType = (typeof NOTE_TYPES)[number];

/** Cycle de vie : brouillon → proposé → validé → obsolète ou remplacé. */
export const STATUTS = ['brouillon', 'proposé', 'validé', 'obsolète', 'remplacé'] as const;
export type Statut = (typeof STATUTS)[number];

export const IMPORTANCES = ['critique', 'normale', 'faible'] as const;
export type Importance = (typeof IMPORTANCES)[number];

/** Statuts exclus par défaut des recherches et des résumés (les notes ne sont jamais supprimées). */
export const OBSOLETE_STATUTS: readonly string[] = ['obsolète', 'remplacé'];

/** Minuscules, sans accents, espaces et soulignés remplacés par des tirets : sert à reconnaître « Idee », « fonction terminée »… */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-');
}

/** Comme `fold` mais garde les espaces (pour comparer des noms de projet). */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

const TYPE_ALIASES: Record<string, NoteType> = {
  information: 'information', info: 'information', 'information-validee': 'information', 'information-valide': 'information',
  idee: 'idée', idea: 'idée',
  hypothese: 'hypothèse', hypothesis: 'hypothèse',
  decision: 'décision',
  'fonction-terminee': 'fonction-terminée', 'fonctionnalite-terminee': 'fonction-terminée', 'feature-done': 'fonction-terminée',
  'fonction-a-faire': 'fonction-à-faire', 'fonction-a-developper': 'fonction-à-faire',
  'fonctionnalite-a-developper': 'fonction-à-faire', 'fonctionnalite-a-faire': 'fonction-à-faire', 'a-developper': 'fonction-à-faire',
  bug: 'bug', 'bug-connu': 'bug', 'probleme-connu': 'bug', probleme: 'bug',
};

const STATUT_ALIASES: Record<string, Statut> = {
  brouillon: 'brouillon', draft: 'brouillon',
  propose: 'proposé', proposee: 'proposé', proposition: 'proposé', proposed: 'proposé',
  valide: 'validé', validee: 'validé', validated: 'validé',
  obsolete: 'obsolète',
  remplace: 'remplacé', remplacee: 'remplacé', superseded: 'remplacé',
};

const IMPORTANCE_ALIASES: Record<string, Importance> = {
  critique: 'critique', critical: 'critique', haute: 'critique',
  normale: 'normale', normal: 'normale', moyenne: 'normale',
  faible: 'faible', basse: 'faible', low: 'faible',
};

function lookup<T extends string>(table: Record<string, T>, value: unknown): T | null {
  if (typeof value !== 'string') return null;
  return table[fold(value)] ?? null;
}

export const canonicalType = (value: unknown): NoteType | null => lookup(TYPE_ALIASES, value);
export const canonicalStatut = (value: unknown): Statut | null => lookup(STATUT_ALIASES, value);
export const canonicalImportance = (value: unknown): Importance | null => lookup(IMPORTANCE_ALIASES, value);

/** `[[Les Royaumes]]` devient `Les Royaumes` ; un texte simple est renvoyé tel quel. */
export function stripWiki(value: string): string {
  const m = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(value.trim());
  return (m ? m[1] : value).trim();
}

export interface Lifecycle {
  type: string | null;
  statut: string | null;
  projet: string | null;
  importance: string | null;
}

function scalarText(value: FmValue | undefined): string | null {
  if (value === undefined || value === null || Array.isArray(value)) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

/** Valeurs de cycle de vie telles que l'index les retient (forme canonique si reconnue, sinon forme simplifiée). */
export function lifecycleOf(props: Record<string, FmValue>): Lifecycle {
  const type = scalarText(props.type);
  const statut = scalarText(props.statut);
  const projet = scalarText(props.projet);
  const importance = scalarText(props.importance);
  return {
    type: type === null ? null : (canonicalType(type) ?? fold(type)),
    statut: statut === null ? null : (canonicalStatut(statut) ?? fold(statut)),
    projet: projet === null ? null : foldText(stripWiki(projet)),
    importance: importance === null ? null : (canonicalImportance(importance) ?? fold(importance)),
  };
}

/** Une IA ne peut jamais produire `validé`, `obsolète` ou `remplacé` : ces décisions reviennent à l'utilisateur. */
export function isAutomatedActor(actor: string | undefined): boolean {
  return typeof actor === 'string' && actor.startsWith('ia:');
}
