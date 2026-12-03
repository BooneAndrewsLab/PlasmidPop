import { createFeature } from './feature';
import {
  INWARD_MARK_WARNING,
  LocationError,
  NEGATIVE_WARNING,
  OFF_RECORD_WARNING,
  UNCERTAIN_POSITION_WARNING,
  UNKNOWN_END_WARNING,
  UnsupportedLocationError,
  formatLocation,
  isKeptAsReadWarning,
  parseLocation,
} from './location';
import { rangeSegment, siteSegment } from './segment';

const L = 100;

function segs(text: string, topology: 'linear' | 'circular' = 'linear') {
  const parsed = parseLocation(text, L, topology);
  return {
    strand: parsed.strand,
    segments: parsed.segments.map((s) =>
      s.kind === 'range'
        ? [s.start, s.end, s.partialStart ? '<' : '', s.partialEnd ? '>' : '']
        : ['site', s.position],
    ),
    warnings: parsed.warnings,
  };
}

describe('parseLocation', () => {
  it('parses simple ranges, points and partial markers', () => {
    expect(segs('10..20')).toMatchObject({ strand: 'forward', segments: [[9, 20, '', '']] });
    expect(segs('7')).toMatchObject({ segments: [[6, 7, '', '']] });
    expect(segs('<1..>100')).toMatchObject({ segments: [[0, 100, '<', '>']] });
    expect(segs('<5..9')).toMatchObject({ segments: [[4, 9, '<', '']] });
    expect(segs('5..>9')).toMatchObject({ segments: [[4, 9, '', '>']] });
    expect(segs('complement(10..20)')).toMatchObject({
      strand: 'reverse',
      segments: [[9, 20, '', '']],
    });
    expect(segs(' join( 1..3 , 7..9 ) ').segments).toEqual([
      [0, 3, '', ''],
      [6, 9, '', ''],
    ]);
  });

  it('keeps forward order for complement(join(...)) and reverses join(complement(...))', () => {
    const a = segs('complement(join(1..3,7..9))');
    const b = segs('join(complement(7..9),complement(1..3))');
    expect(a.strand).toBe('reverse');
    expect(a.segments).toEqual([
      [0, 3, '', ''],
      [6, 9, '', ''],
    ]);
    expect(b).toEqual({ ...a, warnings: [] });
  });

  it('parses sites and fuzzy ranges with warnings where meaning is lost', () => {
    expect(segs('5^6')).toMatchObject({ segments: [['site', 5]], warnings: [] });
    expect(segs('100^1', 'circular')).toMatchObject({ segments: [['site', 0]] });
    expect(segs('100^101')).toMatchObject({ segments: [['site', 100]] });
    expect(segs('5^9').warnings[0]).toMatch(/not between adjacent/);
    const fuzzy = segs('3.5');
    expect(fuzzy.segments).toEqual([[2, 5, '', '']]);
    expect(fuzzy.warnings[0]).toMatch(/fuzzy/);
  });

  it('keeps order() as the joining, without a warning (#95)', () => {
    const order = parseLocation('order(1..3,7..9)', L, 'linear');
    expect(order.segments).toHaveLength(2);
    expect(order.joining).toBe('order');
    expect(order.warnings).toEqual([]);
    expect(parseLocation('join(1..3,7..9)', L, 'linear').joining).toBeUndefined();
    expect(parseLocation('complement(order(1..3,7..9))', L, 'linear')).toMatchObject({
      strand: 'reverse',
      joining: 'order',
    });
    // Every part complemented: still an order, read on the reverse strand.
    expect(parseLocation('order(complement(7..9),complement(1..3))', L, 'linear')).toMatchObject({
      strand: 'reverse',
      joining: 'order',
      segments: [{ start: 0 }, { start: 6 }],
    });
    // An origin-spanning pair in an order is one segment, as in a join.
    const round = parseLocation('order(5..8,95..100,1..3)', L, 'circular');
    expect(round.segments).toHaveLength(2);
    expect(round.segments[1]).toMatchObject({ start: 94, end: 103 });
  });

  it('handles a list of the other kind nested inside as the outer one, and says so (#478)', () => {
    const inner = parseLocation('order(join(1..3,7..9),20..22)', L, 'linear');
    expect(segs('order(join(1..3,7..9),20..22)')).toEqual({
      strand: 'forward',
      segments: [
        [0, 3, '', ''],
        [6, 9, '', ''],
        [19, 22, '', ''],
      ],
      warnings: ['join(...) inside order(...): handled as one order(...), saved as read'],
    });
    expect(inner.joining).toBe('order');
    // The layout keeps the nesting, so it is written as read.
    expect(formatLocation(inner, L, 'linear')).toBe('order(join(1..3,7..9),20..22)');
    const outer = parseLocation('join(order(1..3,7..9),20..22)', L, 'linear');
    expect(outer.joining).toBeUndefined();
    expect(outer.segments).toHaveLength(3);
    expect(outer.warnings).toEqual([
      'order(...) inside join(...): handled as one join(...), saved as read',
    ]);
    expect(formatLocation(outer, L, 'linear')).toBe('join(order(1..3,7..9),20..22)');
    expect(outer.warnings.every(isKeptAsReadWarning)).toBe(true);
    // The same kind nested is no loss, and has no layout.
    const same = parseLocation('join(join(1..3,7..9),20..22)', L, 'linear');
    expect(same.warnings).toEqual([]);
    expect(same.layout).toBeUndefined();
  });

  it('keeps a nesting whose pieces meet across the origin as listed (#478, #492)', () => {
    // 95..100 and 1..3 would be one segment on a circle, but they lie in
    // different lists, which no layout can write back from one segment. They
    // stay two segments, so the nesting is kept and written as read.
    const split = parseLocation('order(join(50..60,95..100),1..3)', L, 'circular');
    expect(split.segments).toEqual([
      rangeSegment(49, 60),
      rangeSegment(94, 100),
      rangeSegment(0, 3),
    ]);
    expect(split.layout).toBeDefined();
    expect(split.warnings).toEqual([
      'join(...) inside order(...): handled as one order(...), saved as read',
    ]);
    expect(formatLocation(split, L, 'circular')).toBe('order(join(50..60,95..100),1..3)');
    // Listed complemented, in transcript order: the same.
    const turned = parseLocation(
      'join(complement(order(1..3,95..100)),complement(50..60))',
      L,
      'circular',
    );
    expect(turned.layout).toBeDefined();
    expect(turned.warnings).toEqual([
      'order(...) inside join(...): handled as one join(...), saved as read',
    ]);
    expect(formatLocation(turned, L, 'circular')).toBe(
      'join(complement(order(1..3,95..100)),complement(50..60))',
    );
    // Merged inside one list, the nesting is kept.
    const within = parseLocation('order(join(95..100,1..3),50..60)', L, 'circular');
    expect(within.segments).toEqual([rangeSegment(94, 103), rangeSegment(49, 60)]);
    expect(formatLocation(within, L, 'circular')).toBe('order(join(95..100,1..3),50..60)');
    // On a linear sequence nothing merges.
    const linear = parseLocation('order(join(50..60,95..100),1..3)', L, 'linear');
    expect(formatLocation(linear, L, 'linear')).toBe('order(join(50..60,95..100),1..3)');
  });

  it('unrolls origin-spanning locations on circular sequences', () => {
    expect(segs('90..10', 'circular')).toMatchObject({ segments: [[89, 110, '', '']] });
    expect(segs('join(90..100,1..10)', 'circular')).toMatchObject({
      segments: [[89, 110, '', '']],
    });
    expect(segs('join(<90..100,1..>10)', 'circular')).toMatchObject({
      segments: [[89, 110, '<', '>']],
    });
    expect(segs('complement(join(90..100,1..10))', 'circular')).toMatchObject({
      strand: 'reverse',
      segments: [[89, 110, '', '']],
    });
    // On a linear sequence the same join stays two segments.
    expect(segs('join(90..100,1..10)').segments).toHaveLength(2);
    // A join that happens to end at L and restart at 1 but covers everything is left alone.
    expect(segs('join(1..100,1..10)', 'circular').segments).toHaveLength(2);
  });

  it('flags mixed strands and nested complements', () => {
    const mixed = segs('join(1..3,complement(7..9))');
    expect(mixed.strand).toBe('forward');
    expect(mixed.warnings[0]).toMatch(/mixed-strand/);
    expect(segs('complement(join(1..3,complement(7..9)))').warnings[0]).toMatch(/nested/);
  });

  it('rejects what it cannot represent', () => {
    expect(() => parseLocation('90..10', L, 'linear')).toThrow(LocationError);
    expect(() => parseLocation('0..5', L, 'linear')).toThrow(/outside/);
    expect(() => parseLocation('5..101', L, 'linear')).toThrow(/outside/);
    expect(() => parseLocation('J00194.1:100..202', L, 'linear')).toThrow(/remote/);
    expect(() => parseLocation('join(1..3', L, 'linear')).toThrow(LocationError);
    expect(() => parseLocation('1..3)', L, 'linear')).toThrow(LocationError);
    expect(() => parseLocation('abc', L, 'linear')).toThrow(LocationError);
    expect(() => parseLocation('', L, 'linear')).toThrow(LocationError);
  });
});

describe('formatLocation', () => {
  const f = (
    segments: Parameters<typeof createFeature>[0]['segments'],
    strand: 'forward' | 'reverse' = 'forward',
    joining?: 'order',
  ) => createFeature({ type: 'misc', segments, strand, joining });

  it('formats every shape and round-trips through the parser', () => {
    const cases: [string, 'linear' | 'circular'][] = [
      ['10..20', 'linear'],
      ['7', 'linear'],
      ['<1..>100', 'linear'],
      ['complement(10..20)', 'linear'],
      ['join(1..3,7..9)', 'linear'],
      ['complement(join(1..3,7..9))', 'linear'],
      ['join(90..100,1..10)', 'circular'],
      ['complement(join(<90..100,1..>10))', 'circular'],
      ['5^6', 'linear'],
      ['100^1', 'circular'],
      ['join(5^6,10..12)', 'linear'],
      ['order(1..3,7..9)', 'linear'],
      ['order(31,34..35,38)', 'linear'],
      ['complement(order(1..3,7..9))', 'linear'],
      ['order(5..8,95..100,1..3)', 'circular'],
      ['order(5^6,10..12)', 'linear'],
    ];
    for (const [text, topology] of cases) {
      const parsed = parseLocation(text, L, topology);
      const feature = f(parsed.segments, parsed.strand, parsed.joining);
      expect(formatLocation(feature, L, topology)).toBe(text);
    }
  });

  it('writes one piece bare whatever the joining, and join() by default', () => {
    expect(formatLocation(f([rangeSegment(4, 9)], 'forward', 'order'), L, 'linear')).toBe('5..9');
    expect(formatLocation(f([rangeSegment(0, 3), rangeSegment(6, 9)]), L, 'linear')).toBe(
      'join(1..3,7..9)',
    );
  });

  it('writes a one-base partial as <N / >N only when it came in as a single position', () => {
    const one = (o: object) => formatLocation(f([rangeSegment(4, 5, o)]), L, 'linear');
    expect(one({ partialStart: true, single: true })).toBe('<5');
    expect(one({ partialEnd: true, single: true })).toBe('>5');
    expect(one({ partialStart: true })).toBe('<5..5');
    expect(one({ partialEnd: true })).toBe('5..>5');
    expect(one({ partialStart: true, partialEnd: true, single: true })).toBe('<5..>5');
  });

  it('round-trips a single fuzzy base, alone, complemented and inside a join (#255)', () => {
    for (const text of [
      '<23',
      '>30',
      'complement(<23)',
      'complement(>30)',
      'join(<5,10..20)',
      'join(10..20,>30)',
      'complement(join(<5,10..20,>30))',
      '<23..23',
      '30..>30',
      'complement(<23..23)',
      'join(<5..5,10..20)',
    ]) {
      const parsed = parseLocation(text, L, 'linear');
      expect(formatLocation(parsed, L, 'linear')).toBe(text);
    }
    const p = parseLocation('complement(<23)', L, 'linear');
    expect(p.segments).toEqual([rangeSegment(22, 23, { partialStart: true, single: true })]);
  });

  it('clamps sites GenBank cannot express', () => {
    expect(formatLocation(f([siteSegment(0)]), L, 'linear')).toBe('1^2');
    expect(formatLocation(f([siteSegment(100)]), L, 'linear')).toBe('99^100');
    expect(formatLocation(f([siteSegment(0)]), L, 'circular')).toBe('100^1');
  });

  it.each([
    ['gap(10)', 'gap', /gap\(\.\.\.\)/],
    ['gap()', 'gap', /gap\(\.\.\.\)/],
    ['?', 'uncertain', /unknown position/],
    ['?..?', 'uncertain', /unknown position/],
    ['?5..9', 'uncertain', /unknown position/],
    ['(5.10)^11', 'uncertain', /unknown position/],
    ['one-of(1..5,7..9)', 'one-of', /one-of\(\.\.\.\) of ranges/],
    ['5.12>', 'marker', /"<" or ">"/],
    ['<5>..12', 'marker', /"<" or ">"/],
    ['5>.12>', 'marker', /"<" or ">"/],
    ['5..<(8.12)', 'marker', /"<" or ">"/],
    ['-5', 'negative', /negative coordinate/],
    ['-5^6', 'negative', /negative coordinate/],
    ['complement(-41..-3)', 'negative', /negative coordinate/],
    ['join(-27..-26,AB1.1:3..9)', 'negative', /negative coordinate/],
    ['5..-3', 'negative', /negative coordinate/],
    ['<-5..8', 'negative', /negative coordinate/],
    ['join(-5..8,120..90)', 'negative', /negative coordinate/],
    ['AB1.1:3..9', 'remote', /only remote/],
    ['join(AB1.1:3..9,gap(5))', 'remote', /only remote/],
  ] as const)('names the unsupported syntax of %s', (text, syntax, message) => {
    let thrown: unknown;
    try {
      parseLocation(text, L, 'linear');
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(UnsupportedLocationError);
    expect((thrown as UnsupportedLocationError).syntax).toBe(syntax);
    expect((thrown as UnsupportedLocationError).message).toMatch(message);
    expect((thrown as UnsupportedLocationError).message).not.toMatch(/offset/);
  });

  it('still reads the forms that parse, without naming them unsupported', () => {
    for (const text of ['<1..>5', '1^2', '5', '<5', '>5', 'order(1..3,7..9)', '5.9']) {
      expect(() => parseLocation(text, L, 'linear')).not.toThrow();
    }
  });

  it('reads "<" and ">" in the old places (#476)', () => {
    // After its number a mark means what it means before it.
    expect(segs('5..12>')).toEqual({
      strand: 'forward',
      segments: [[4, 12, '', '>']],
      warnings: [],
    });
    expect(segs('5<..12')).toMatchObject({ segments: [[4, 12, '<', '']], warnings: [] });
    expect(segs('<5..12>')).toMatchObject({ segments: [[4, 12, '<', '>']], warnings: [] });
    expect(parseLocation('5>', L, 'linear').segments).toEqual(
      parseLocation('>5', L, 'linear').segments,
    );
    expect(parseLocation('5<', L, 'linear').segments).toEqual(
      parseLocation('<5', L, 'linear').segments,
    );
    // ">" at a start and "<" at an end put that end inside the range: the
    // written bounds, and no partial mark.
    for (const text of ['5..<12', '5>..12', '>5..12', '5..12<']) {
      expect(segs(text)).toEqual({
        strand: 'forward',
        segments: [[4, 12, '', '']],
        warnings: [INWARD_MARK_WARNING],
      });
    }
    expect(segs('complement(join(79..<80,81..90))')).toMatchObject({
      strand: 'reverse',
      segments: [
        [78, 80, '', ''],
        [80, 90, '', ''],
      ],
    });
    expect(isKeptAsReadWarning(INWARD_MARK_WARNING)).toBe(true);
  });

  it('reads ">5..12" to the feature it always did (#476)', () => {
    // It parsed before, its mark dropped: the same segments, now with a layout.
    expect(segs('>5..12').segments).toEqual(segs('5..12').segments);
    expect(segs('>5..>12').segments).toEqual(segs('5..>12').segments);
    // Meeting the next piece across the origin, it is kept: the two stay
    // separate segments, so the mark is written where it was read (#492).
    const merged = parseLocation('join(>95..100,1..3)', L, 'circular');
    expect(merged.segments).toEqual([rangeSegment(94, 100), rangeSegment(0, 3)]);
    expect(merged.layout).toBeDefined();
    expect(formatLocation(merged, L, 'circular')).toBe('join(>95..100,1..3)');
    expect(merged.warnings.every(isKeptAsReadWarning)).toBe(true);
    expect(
      formatLocation(
        parseLocation('join(complement(1..3),complement(>95..100))', L, 'circular'),
        L,
        'circular',
      ),
    ).toBe('join(complement(1..3),complement(>95..100))');
    // The forms that were never read keep their pieces apart.
    expect(parseLocation('join(95..100,1..3>)', L, 'circular').segments).toHaveLength(2);
  });

  it('reads a negative coordinate on a linear sequence as off the record (#477)', () => {
    expect(segs('complement(-41..73)')).toEqual({
      strand: 'reverse',
      segments: [[0, 73, '<', '']],
      warnings: [OFF_RECORD_WARNING],
    });
    // Beside a negative coordinate, one past the last base is read the same way.
    expect(segs('-41..173')).toMatchObject({ segments: [[0, 100, '<', '>']] });
    expect(segs('-5..>8')).toMatchObject({ segments: [[0, 8, '<', '>']] });
    expect(segs('-5..(8.12)')).toMatchObject({ segments: [[0, 12, '<', '']] });
    // Zero is a position in such a location; alone it is the error it was.
    expect(segs('join(-9..0,5..8)')).toMatchObject({ segments: [[4, 8, '', '']] });
    expect(() => parseLocation('0..5', L, 'linear')).toThrow(/outside/);
    // Whole pieces off the record are not segments.
    const cds = segs('complement(join(-27..-26,-5..8,20..30,120..130))');
    expect(cds).toEqual({
      strand: 'reverse',
      segments: [
        [0, 8, '<', ''],
        [19, 30, '', ''],
      ],
      warnings: [OFF_RECORD_WARNING],
    });
    // Without a negative coordinate nothing changes.
    expect(() => parseLocation('join(5..8,120..130)', L, 'linear')).toThrow(/outside/);
    expect(isKeptAsReadWarning(OFF_RECORD_WARNING)).toBe(true);
  });

  it('reads a negative coordinate on a circular sequence back across the origin (#477)', () => {
    expect(segs('-4..7', 'circular')).toEqual({
      strand: 'forward',
      segments: [[95, 107, '', '']],
      warnings: [NEGATIVE_WARNING],
    });
    expect(parseLocation('-4..7', L, 'circular').segments).toEqual(
      parseLocation('join(96..100,1..7)', L, 'circular').segments,
    );
    expect(segs('complement(-9..-3)', 'circular')).toMatchObject({
      strand: 'reverse',
      segments: [[90, 97, '', '']],
    });
    expect(segs('-9..0', 'circular')).toMatchObject({ segments: [[90, 100, '', '']] });
    expect(segs('-4..>7', 'circular')).toMatchObject({ segments: [[95, 107, '', '>']] });
    // Once round at most, and no end past the last base.
    for (const text of ['-150..7', '-4..97', '-4..120', '-3..-9', '5..-3']) {
      expect(() => parseLocation(text, L, 'circular')).toThrow(UnsupportedLocationError);
    }
    expect(() => parseLocation('0..5', L, 'circular')).toThrow(/outside/);
    expect(isKeptAsReadWarning(NEGATIVE_WARNING)).toBe(true);
  });

  it('reads an unknown end as the one known base, and says so (#475)', () => {
    expect(segs('1..?')).toEqual({
      strand: 'forward',
      segments: [[0, 1, '', '']],
      warnings: [UNKNOWN_END_WARNING],
    });
    expect(segs('?..5')).toMatchObject({ segments: [[4, 5, '', '']] });
    expect(segs('complement(?..5)')).toMatchObject({
      strand: 'reverse',
      segments: [[4, 5, '', '']],
    });
    expect(segs('<7..?')).toMatchObject({ segments: [[6, 7, '<', '']] });
    expect(segs('?..>7')).toMatchObject({ segments: [[6, 7, '', '>']] });
    // The known end may itself be uncertain: the range it spans is what is known.
    expect(segs('(5.10)..?')).toMatchObject({ segments: [[4, 10, '', '']] });
    expect(segs('?..one-of(12,15)')).toMatchObject({ segments: [[11, 15, '', '']] });
    const joined = segs('join((1.5)..9,20..?)');
    expect(joined.segments).toEqual([
      [0, 9, '', ''],
      [19, 20, '', ''],
    ]);
    expect(joined.warnings).toEqual([UNKNOWN_END_WARNING]);
    expect(() => parseLocation('101..?', L, 'linear')).toThrow(/outside the sequence/);
  });

  it('reads a whole uncertain position as the range it lies in, and says so (#475)', () => {
    expect(segs('(5.10)')).toEqual({
      strand: 'forward',
      segments: [[4, 10, '', '']],
      warnings: [UNCERTAIN_POSITION_WARNING],
    });
    expect(segs('(10.5)')).toMatchObject({ segments: [[4, 10, '', '']] });
    expect(segs('one-of(9,3,5)')).toMatchObject({ segments: [[2, 9, '', '']] });
    expect(segs('complement((5.10))')).toMatchObject({ strand: 'reverse' });
    expect(isKeptAsReadWarning(UNKNOWN_END_WARNING)).toBe(true);
    expect(isKeptAsReadWarning(UNCERTAIN_POSITION_WARNING)).toBe(true);
    expect(isKeptAsReadWarning('fuzzy location 5.9 treated as 5..9')).toBe(false);
  });
});
