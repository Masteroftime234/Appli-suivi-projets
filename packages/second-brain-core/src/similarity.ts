import { foldText } from './vocab.ts';

const STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'd', 'l', 'et', 'ou', 'en', 'au', 'aux', 'a', 'pour', 'par',
  'sur', 'dans', 'ce', 'cette', 'ces', 'est', 'the', 'of', 'and', 'to', 'in',
]);

export const isStopword = (word: string): boolean => STOPWORDS.has(word);

/** Mots significatifs d'un texte : sans accents, sans mots vides, pluriels simplifiés. */
export function significantTokens(text: string): string[] {
  const words = foldText(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  // les nombres comptent même sur un seul chiffre (« taxe à 5 % » et « taxe à 8 % » sont deux notes différentes)
  return [...new Set(words.filter((w) => !STOPWORDS.has(w) && (w.length > 1 || /\d/.test(w))).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)))];
}

/** Ressemblance de deux titres (0 à 1) : proportion de mots communs, ou inclusion d'un titre court dans un plus long. */
export function titleScore(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const inter = a.filter((x) => setB.has(x)).length;
  if (inter === 0) return 0;
  const jaccardScore = inter / (a.length + b.length - inter);
  const overlap = inter / Math.min(a.length, b.length);
  return Math.max(jaccardScore, Math.min(a.length, b.length) >= 2 ? overlap * 0.85 : 0);
}

export function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const inter = a.filter((x) => setB.has(x)).length;
  return inter / (a.length + b.length - inter);
}
