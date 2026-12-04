import {
  ALL_FILES,
  MAX_TAGS_PER_DOCUMENT,
  MAX_TAG_NAME,
  UNTAGGED,
  addTagTo,
  effectiveTagFilter,
  filterByTags,
  hasTag,
  normalizeTagName,
  normalizeTags,
  removeTagFrom,
  renameTagIn,
  resolveTagName,
  sameTag,
  tagCounts,
  tagsOfRow,
  toggleTagInFilter,
  toggleUntaggedInFilter,
} from './tags';

const row = (id: string, ...tags: string[]) => ({ id, ...(tags.length === 0 ? {} : { tags }) });

describe('normalizeTagName', () => {
  it('trims and folds runs of white space into one space', () => {
    expect(normalizeTagName('  Cloning \t series\n 2  ')).toBe('Cloning series 2');
  });

  it('gives null for nothing, blank, or not a string', () => {
    expect(normalizeTagName('')).toBeNull();
    expect(normalizeTagName('  \n ')).toBeNull();
    expect(normalizeTagName(undefined)).toBeNull();
    expect(normalizeTagName(null)).toBeNull();
    expect(normalizeTagName(7)).toBeNull();
  });

  it('cuts a name past the limit, and trims the cut', () => {
    const long = 'a'.repeat(MAX_TAG_NAME + 20);
    expect(normalizeTagName(long)).toBe('a'.repeat(MAX_TAG_NAME));
    // The cut falls on a space: it is not kept.
    expect(normalizeTagName(`${'a'.repeat(MAX_TAG_NAME - 1)} b`)).toBe(
      'a'.repeat(MAX_TAG_NAME - 1),
    );
    expect(normalizeTagName('a'.repeat(MAX_TAG_NAME))).toHaveLength(MAX_TAG_NAME);
  });
});

describe('same tag, whatever the case', () => {
  it('compares without case', () => {
    expect(sameTag('Parts', 'parts')).toBe(true);
    expect(sameTag('Parts', 'Part')).toBe(false);
  });

  it('resolves a typed name to the spelling already there', () => {
    expect(resolveTagName(['Parts', 'Vectors'], ' parts ')).toBe('Parts');
    expect(resolveTagName(['Parts'], 'Final constructs')).toBe('Final constructs');
    expect(resolveTagName(['Parts'], '   ')).toBeNull();
  });
});

describe('the tags of one document', () => {
  it('normalises, drops what is not a name, keeps one of each case, and sorts', () => {
    expect(
      normalizeTags([' part ', 'Project  X', 'PART', '', 5, null, 'Project 10', 'Project 2']),
    ).toEqual(['part', 'Project 2', 'Project 10', 'Project X']);
    expect(normalizeTags('part')).toEqual([]);
    expect(normalizeTags(undefined)).toEqual([]);
    expect(normalizeTags([])).toEqual([]);
  });

  it('keeps the first of the tags past the cap, then sorts them', () => {
    const many = Array.from({ length: MAX_TAGS_PER_DOCUMENT + 5 }, (_, i) => `t${String(99 - i)}`);
    const kept = normalizeTags(many);
    expect(kept).toHaveLength(MAX_TAGS_PER_DOCUMENT);
    expect(kept).toContain('t99');
    expect(kept).not.toContain('t0');
    expect(kept).toEqual(
      [...kept].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    );
  });

  it('reads a row: tags, or the single folder of the development build as one tag', () => {
    expect(tagsOfRow({ tags: ['b', 'a'] })).toEqual(['a', 'b']);
    expect(tagsOfRow({ folder: '  My   parts ' })).toEqual(['My parts']);
    expect(tagsOfRow({ tags: ['x'], folder: 'Old' })).toEqual(['x']);
    expect(tagsOfRow({ tags: [], folder: 'Old' })).toEqual([]);
    expect(tagsOfRow({})).toEqual([]);
    for (const bad of ['', '   ', 5, null, ['x'], {}])
      expect(tagsOfRow({ folder: bad })).toEqual([]);
    expect(tagsOfRow({ tags: 'x' })).toEqual([]);
  });

  it('adds a tag in its place, once, and not past the cap', () => {
    expect(addTagTo(undefined, ' part ')).toEqual(['part']);
    expect(addTagTo(['b', 'd'], 'c')).toEqual(['b', 'c', 'd']);
    expect(addTagTo(['Part'], 'part')).toEqual(['Part']);
    expect(addTagTo(['a'], '  ')).toEqual(['a']);
    const full = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT },
      (_, i) => `t${String(i).padStart(2, '0')}`,
    );
    expect(addTagTo(full, 'extra')).toEqual(full);
    expect(addTagTo(full, 't03')).toEqual(full);
  });

  it('does not change the list it is given', () => {
    const tags = ['a'];
    addTagTo(tags, 'b');
    removeTagFrom(tags, 'a');
    renameTagIn(tags, 'a', 'c');
    expect(tags).toEqual(['a']);
  });

  it('takes a tag off, whatever the case', () => {
    expect(removeTagFrom(['a', 'B', 'c'], 'b')).toEqual(['a', 'c']);
    expect(removeTagFrom(undefined, 'b')).toEqual([]);
    expect(hasTag(['a', 'B'], 'b')).toBe(true);
    expect(hasTag(undefined, 'b')).toBe(false);
  });

  it('renames a tag, and makes one of two that become the same', () => {
    expect(renameTagIn(['a', 'b'], 'a', 'z')).toEqual(['b', 'z']);
    expect(renameTagIn(['a', 'b'], 'A', 'b')).toEqual(['b']);
    expect(renameTagIn(['a', 'b'], 'a', 'A')).toEqual(['A', 'b']);
    expect(renameTagIn(['a'], 'nothing', 'z')).toEqual(['a']);
    expect(renameTagIn(['a'], 'a', '  ')).toEqual([]);
  });
});

describe('filterByTags', () => {
  const rows = [row('a', 'Parts'), row('b'), row('c', 'Parts', 'X'), row('d', 'X')];

  it('lets all through, the untagged, or the documents with every tag chosen, in order', () => {
    expect(filterByTags(rows, ALL_FILES).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(filterByTags(rows, UNTAGGED).map((r) => r.id)).toEqual(['b']);
    expect(filterByTags(rows, { kind: 'tags', names: ['Parts'] }).map((r) => r.id)).toEqual([
      'a',
      'c',
    ]);
    expect(filterByTags(rows, { kind: 'tags', names: ['Parts', 'x'] }).map((r) => r.id)).toEqual([
      'c',
    ]);
    expect(filterByTags(rows, { kind: 'tags', names: ['Parts', 'Nope'] })).toEqual([]);
  });

  it('does not give back the array it was given', () => {
    expect(filterByTags(rows, ALL_FILES)).not.toBe(rows);
  });

  it('toggles tags into the filter and out, and none left is All', () => {
    let f = toggleTagInFilter(ALL_FILES, 'A');
    expect(f).toEqual({ kind: 'tags', names: ['A'] });
    f = toggleTagInFilter(f, 'B');
    expect(f).toEqual({ kind: 'tags', names: ['A', 'B'] });
    f = toggleTagInFilter(f, 'a');
    expect(f).toEqual({ kind: 'tags', names: ['B'] });
    expect(toggleTagInFilter(f, 'B')).toEqual(ALL_FILES);
    // Choosing a tag leaves Untagged.
    expect(toggleTagInFilter(UNTAGGED, 'A')).toEqual({ kind: 'tags', names: ['A'] });
  });

  it('toggles Untagged, which replaces the tags chosen', () => {
    expect(toggleUntaggedInFilter(ALL_FILES)).toEqual(UNTAGGED);
    expect(toggleUntaggedInFilter({ kind: 'tags', names: ['A'] })).toEqual(UNTAGGED);
    expect(toggleUntaggedInFilter(UNTAGGED)).toEqual(ALL_FILES);
  });

  it('leaves off a chosen tag no document has any more, and falls back to All', () => {
    const counts = [{ name: 'Parts', count: 2 }];
    expect(effectiveTagFilter({ kind: 'tags', names: ['parts', 'Gone'] }, counts)).toEqual({
      kind: 'tags',
      names: ['Parts'],
    });
    expect(effectiveTagFilter({ kind: 'tags', names: ['Gone'] }, counts)).toEqual(ALL_FILES);
    expect(effectiveTagFilter(UNTAGGED, [])).toEqual(UNTAGGED);
    expect(effectiveTagFilter(ALL_FILES, [])).toEqual(ALL_FILES);
  });
});

describe('tagCounts', () => {
  it('counts each tag and the untagged, tags by name with numbers as numbers', () => {
    const rows = [
      row('a', 'Set 10', 'x'),
      row('b'),
      row('c', 'Set 2'),
      row('d', 'Set 10'),
      row('e'),
    ];
    expect(tagCounts(rows)).toEqual({
      tags: [
        { name: 'Set 2', count: 1 },
        { name: 'Set 10', count: 2 },
        { name: 'x', count: 1 },
      ],
      untagged: 2,
    });
  });

  it('counts two spellings of one tag as one, under the first met, and a repeat once', () => {
    expect(tagCounts([row('a', 'Parts'), row('b', 'parts'), row('c', 'Parts', 'parts')])).toEqual({
      tags: [{ name: 'Parts', count: 3 }],
      untagged: 0,
    });
  });

  it('has no tags and no untagged for nothing', () => {
    expect(tagCounts([])).toEqual({ tags: [], untagged: 0 });
  });
});
