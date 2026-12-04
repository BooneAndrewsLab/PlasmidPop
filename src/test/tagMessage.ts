import { expect } from 'vitest';

/** Matches a tag toast's text maker (a function of how many documents changed) by what it says for `changed`. */
export function says(changed: number, text: string): unknown {
  return expect.toSatisfy(
    (message: unknown) =>
      typeof message === 'function' && (message as (n: number) => string)(changed) === text,
    `a message that says ${text}`,
  );
}
