/** Substitutions tolerated as "the same protein, mutated": 2 % of its length, at least 1. */
export function allowedSubstitutions(length: number): number {
  return Math.max(1, Math.floor(length * 0.02));
}
