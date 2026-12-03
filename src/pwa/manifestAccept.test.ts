import { describe, expect, it } from 'vitest';

import { FILE_HANDLER_ACCEPT, SHARE_TARGET_ACCEPT } from './manifestAccept';

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const EXTENSION = /^\.[a-z0-9]+$/;

describe('manifest accept lists (#493)', () => {
  it('file_handlers keys are valid type/subtype tokens, never chemical/*', () => {
    for (const mime of Object.keys(FILE_HANDLER_ACCEPT)) {
      expect(mime).toMatch(MIME);
      expect(mime.startsWith('chemical/')).toBe(false);
    }
  });

  it('every file_handlers extension is a dotted extension, listed once', () => {
    const all = Object.values(FILE_HANDLER_ACCEPT).flat();
    for (const ext of all) expect(ext).toMatch(EXTENSION);
    expect(new Set(all).size).toBe(all.length);
  });

  it('share_target entries are valid MIME types or extensions', () => {
    for (const entry of SHARE_TARGET_ACCEPT) {
      expect(entry.startsWith('.') ? EXTENSION.test(entry) : MIME.test(entry)).toBe(true);
      expect(entry.startsWith('chemical/')).toBe(false);
    }
    expect(SHARE_TARGET_ACCEPT).toContain('application/octet-stream');
  });

  it('every file_handlers extension can also be shared', () => {
    for (const ext of Object.values(FILE_HANDLER_ACCEPT).flat()) {
      expect(SHARE_TARGET_ACCEPT).toContain(ext);
    }
  });
});
