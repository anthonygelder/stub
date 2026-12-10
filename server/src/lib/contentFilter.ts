/**
 * Minimal objectionable-text filter for user-entered text (App Review Guideline 1.2
 * asks for "a method for filtering objectionable material"). This is a first line of
 * defense only; reports + manual review handle the rest. Extend the list as needed.
 */
const BLOCKED_TERMS = [
  // Slurs and hate terms (matched as whole words, optional plural).
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'kike', 'spic', 'chink', 'tranny', 'wetback', 'gook',
  // Explicit sexual content.
  'porn', 'pornhub', 'xxx', 'blowjob', 'cumshot', 'onlyfans',
  // Violent threats.
  'kill yourself', 'kys',
];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[0@]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[4]/g, 'a')
    .replace(/[5$]/g, 's');
}

const patterns = BLOCKED_TERMS.map(
  (term) => new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}s?(?![a-z])`, 'i'),
);

export function containsObjectionable(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = normalize(text);
  return patterns.some((p) => p.test(t));
}

/** Checks every string value in a flat or nested object (e.g. personalData). */
export function anyObjectionable(values: unknown): boolean {
  if (typeof values === 'string') return containsObjectionable(values);
  if (Array.isArray(values)) return values.some(anyObjectionable);
  if (values && typeof values === 'object') return Object.values(values).some(anyObjectionable);
  return false;
}
