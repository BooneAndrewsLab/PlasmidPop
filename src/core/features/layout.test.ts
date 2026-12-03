import { describe, expect, it } from 'vitest';
import { type Topology } from '../range';
import { createFeature } from './feature';
import {
  type LocationLayout,
  flipLayout,
  isApproximate,
  isLocationLayout,
  isUnplaced,
  layoutEqual,
  layoutFits,
  layoutForStrand,
} from './layout';
import { UNPLACED_WARNING, formatLocation, isKeptAsReadWarning, parseLocation } from './location';
import { type Segment, rangeSegment, shiftSegmentBy, siteSegment } from './segment';

const L = 400;

function roundTrip(text: string, topology: Topology = 'linear', length = L): string {
  return formatLocation(parseLocation(text, length, topology), length, topology);
}

describe('location layouts round-trip (item 161)', () => {
  it.each([
    // bond/site on protein records
    'bond(24)',
    'bond(268,272)',
    'join(bond(84),bond(115),bond(118),bond(238))',
    'site(5)',
    'order(bond(3),bond(7))',
    // remote pieces beside local ones
    'join(136..202,AF032048.1:67..345,AF032049.1:1..9)',
    'complement(join(10..20,J00194.1:100..202))',
    'join(complement(AB1.1:3..9),30..40)',
    'join(<1..20,AF032048.1:<67..>345)',
    // gaps
    'join(1..5,gap(10),20..30)',
    'join(1..5,gap(),20..30)',
    'join(1..5,gap(unk100),20..30)',
    // trans-splicing
    'join(complement(69..72),139..150)',
    'join(complement(69..72),139..150,complement(200..210))',
    'complement(join(complement(1..10),20..30))',
    'order(complement(1..10),20..30)',
    // uncertain ends
    '(10.20)..30',
    '10..(20.30)',
    '(20.10)..30',
    'one-of(1,5)..20',
    'one-of(5,1,3)..20',
    '10..one-of(15,20)',
    'complement((10.20)..30)',
    'join((1.5)..20,30..40)',
    'join(1..(5.9),30..one-of(38,40))',
    // a remote piece with an uncertain end of its own
    'join(1..5,X1.1:(1.4)..9)',
    // a join inside an order and the reverse (#478)
    'order(join(1..3,7..9),20..22)',
    'join(order(1..3,7..9),20..22)',
    'order(join(1..3,7..9),join(20..22,30..40))',
    'order(5,join(<10..20,30..>40),50^51)',
    'complement(order(join(1..3,7..9),20..22))',
    'order(complement(join(1..3,7..9)),complement(20..22))',
    'join(order(join(1..3,7..9),20..22),30..40)',
    'order(join(1..3,AB1.1:3..9),20..22)',
    // unknown ends (#475)
    '1..?',
    '?..5',
    '<1..?',
    '?..>5',
    'complement(7..?)',
    '(5.10)..?',
    '?..one-of(12,15)',
    'join(1..?,20..30)',
    'join(?..5,AF032048.1:67..345)',
    // a position uncertain as a whole (#475)
    '(5.10)',
    '(10.5)',
    '(7.7)',
    'one-of(5,10)',
    'one-of(9,3,5)',
    'complement((5.10))',
    'join((5.10),20..30)',
    'order((5.10),one-of(20,22))',
  ])('%s', (text) => {
    const parsed = parseLocation(text, L, 'linear');
    expect(parsed.layout).toBeDefined();
    expect(formatLocation(parsed, L, 'linear')).toBe(text);
  });

  it('keeps the geometry the model draws', () => {
    expect(parseLocation('bond(268,272)', L, 'linear')).toMatchObject({
      strand: 'forward',
      joining: 'order',
      segments: [rangeSegment(267, 268), rangeSegment(271, 272)],
    });
    expect(parseLocation('join(bond(84),bond(115))', L, 'linear').joining).toBe('order');
    expect(parseLocation('join(136..202,AF032048.1:67..345)', L, 'linear')).toMatchObject({
      strand: 'forward',
      segments: [rangeSegment(135, 202)],
    });
    expect(parseLocation('complement(join(10..20,J00194.1:100..202))', L, 'linear').strand).toBe(
      'reverse',
    );
    expect(parseLocation('(10.20)..30', L, 'linear').segments).toEqual([rangeSegment(9, 30)]);
    expect(parseLocation('10..(20.30)', L, 'linear').segments).toEqual([rangeSegment(9, 30)]);
    expect(parseLocation('one-of(5,1)..20', L, 'linear').segments).toEqual([rangeSegment(0, 20)]);
    const trans = parseLocation('join(complement(69..72),139..150)', L, 'linear');
    expect(trans.strand).toBe('forward');
    expect(trans.segments).toEqual([rangeSegment(68, 72), rangeSegment(138, 150)]);
    expect(trans.warnings).toEqual([expect.stringMatching(/saved as read/)]);
  });

  it('attaches no layout to a location the plain writer spells', () => {
    for (const text of [
      '5',
      '<1..>5',
      '1^2',
      'complement(join(1..5,8..10))',
      'join(complement(8..10),complement(1..5))',
      'order(1..3,7..9)',
      '5.9',
    ]) {
      expect(parseLocation(text, L, 'linear').layout).toBeUndefined();
    }
  });

  it('round-trips on a circular sequence, merging only plain pieces of one list', () => {
    expect(roundTrip('join(390..400,1..10,AB1.1:1..5)', 'circular')).toBe(
      'join(390..400,1..10,AB1.1:1..5)',
    );
    const merged = parseLocation('join(390..400,1..10,AB1.1:1..5)', L, 'circular');
    expect(merged.segments).toEqual([rangeSegment(389, 410)]);
    // Listed in transcript order on the other strand: kept apart, so written as listed.
    expect(roundTrip('join(complement(join(1..10,390..400)),AB1.1:1..5)', 'circular')).toBe(
      'join(complement(join(1..10,390..400)),AB1.1:1..5)',
    );
    // Different strands: two segments, as written.
    const apart = parseLocation('join(complement(390..400),1..10)', L, 'circular');
    expect(apart.segments).toHaveLength(2);
    expect(formatLocation(apart, L, 'circular')).toBe('join(complement(390..400),1..10)');
  });

  it('still refuses a location with no part on this sequence, unless asked', () => {
    expect(() => parseLocation('AB1.1:3..9', L, 'linear')).toThrow(/only remote/);
    expect(() => parseLocation('gap(100)', L, 'linear')).toThrow(/gap\(\.\.\.\)/);
    expect(() => parseLocation('join(gap(10),AB1.1:3..9)', L, 'linear')).toThrow(/only remote/);
  });

  it.each([
    'AF032048.1:67..345',
    'AF032048.1:<67..>345',
    'gap(100)',
    'gap()',
    'gap(unk100)',
    'join(gap(10),AB1.1:3..9)',
    'complement(J00194.1:100..202)',
    'join(complement(AB1.1:3..9),AB2.1:1..5)',
    'order(AB1.1:3..9,AB2.1:1..5)',
    'join(AB1.1:(3.5)..9,AB2.1:1..?)',
  ])('reads %s with no segment when asked, and writes it back (#478)', (text) => {
    const parsed = parseLocation(text, L, 'linear', { unplaced: true });
    expect(parsed.segments).toEqual([]);
    expect(parsed.warnings).toEqual([UNPLACED_WARNING]);
    expect(isKeptAsReadWarning(UNPLACED_WARNING)).toBe(true);
    const layout = parsed.layout;
    if (layout === undefined) throw new Error('no layout');
    expect(isUnplaced(layout)).toBe(true);
    expect(isLocationLayout(JSON.parse(JSON.stringify(layout)))).toBe(true);
    expect(formatLocation(parsed, L, 'linear')).toBe(text);
    // The same on a sequence of any length and shape: nothing of it is here.
    expect(formatLocation(parsed, 7, 'circular')).toBe(text);
  });

  it('asking changes nothing for a location with a part here', () => {
    for (const text of ['5..9', 'join(1..5,AB1.1:3..9)', 'bond(3,7)', '1..?']) {
      expect(parseLocation(text, L, 'linear', { unplaced: true })).toEqual(
        parseLocation(text, L, 'linear'),
      );
      const layout = parseLocation(text, L, 'linear').layout;
      expect(layout !== undefined && isUnplaced(layout)).toBe(false);
    }
  });
});

describe('a layout follows edits that move segments, and only while it fits', () => {
  const bond = parseLocation('join(bond(84),bond(115))', L, 'linear');

  it('writes moved segments in the read spelling', () => {
    const moved = {
      ...bond,
      segments: [rangeSegment(93, 94), rangeSegment(124, 125)],
    };
    expect(formatLocation(moved, L, 'linear')).toBe('join(bond(94),bond(125))');
  });

  it('is ignored once a segment is dropped, added or of another kind', () => {
    expect(formatLocation({ ...bond, segments: [rangeSegment(83, 84)] }, L, 'linear')).toBe('84');
    expect(
      formatLocation(
        { ...bond, segments: [...bond.segments, rangeSegment(200, 201)] },
        L,
        'linear',
      ),
    ).toBe('order(84,115,201)');
    expect(
      formatLocation({ ...bond, segments: [siteSegment(83), rangeSegment(114, 115)] }, L, 'linear'),
    ).toBe('order(83^84,115)');
  });

  it('is ignored on the other strand or with another joining', () => {
    expect(formatLocation({ ...bond, strand: 'reverse' }, L, 'linear')).toBe(
      'complement(order(84,115))',
    );
    expect(formatLocation({ ...bond, joining: undefined }, L, 'linear')).toBe('join(84,115)');
  });

  it('drops a spelled end once the segment changes length or gets a partial mark', () => {
    const p = parseLocation('(10.20)..30', L, 'linear');
    expect(formatLocation({ ...p, segments: [rangeSegment(14, 35)] }, L, 'linear')).toBe(
      '(15.25)..35',
    );
    expect(formatLocation({ ...p, segments: [rangeSegment(9, 31)] }, L, 'linear')).toBe('10..31');
    expect(
      formatLocation(
        { ...p, segments: [rangeSegment(9, 30, { partialStart: true })] },
        L,
        'linear',
      ),
    ).toBe('<10..30');
  });

  it('spells an end across the origin when a rotation makes the segment wrap', () => {
    const p = parseLocation('(10.20)..30', L, 'circular');
    // The same 21 bases, now starting 5 before the end of the circle.
    expect(formatLocation({ ...p, segments: [rangeSegment(395, 416)] }, L, 'circular')).toBe(
      'join((396.6)..400,1..16)',
    );
  });

  it('layoutFits checks every leaf once', () => {
    const layout: LocationLayout = {
      strand: 'forward',
      root: {
        kind: 'list',
        operator: 'join',
        parts: [
          { kind: 'segment', index: 0, segment: 'range' },
          { kind: 'segment', index: 0, segment: 'range' },
        ],
      },
    };
    const two = { strand: 'forward' as const, segments: [rangeSegment(0, 5), rangeSegment(9, 12)] };
    expect(layoutFits(layout, two)).toBe(false);
  });
});

describe('unknown ends and whole uncertain positions follow edits (#475)', () => {
  function written(text: string, segments: readonly Segment[]): string {
    const parsed = parseLocation(text, L, 'linear');
    return formatLocation({ ...parsed, segments }, L, 'linear');
  }

  it('moves with the segment', () => {
    expect(written('1..?', [rangeSegment(10, 11)])).toBe('11..?');
    expect(written('?..5', [rangeSegment(14, 15)])).toBe('?..15');
    expect(written('(5.10)..?', [rangeSegment(14, 20)])).toBe('(15.20)..?');
    expect(written('(5.10)', [rangeSegment(14, 20)])).toBe('(15.20)');
    expect(written('(10.5)', [rangeSegment(14, 20)])).toBe('(20.15)');
    expect(written('one-of(9,3,5)', [rangeSegment(12, 19)])).toBe('one-of(19,13,15)');
  });

  it('is written plainly once the segment is not the one that was read', () => {
    // A base added inside or beside the known end: no longer one known base.
    expect(written('1..?', [rangeSegment(0, 2)])).toBe('1..2');
    expect(written('?..5', [rangeSegment(3, 5)])).toBe('4..5');
    // An edit inside the window of a whole uncertain position.
    expect(written('(5.10)', [rangeSegment(4, 9)])).toBe('5..9');
    expect(written('(5.10)', [rangeSegment(4, 11)])).toBe('5..11');
    expect(written('one-of(5,10)', [rangeSegment(4, 9)])).toBe('5..9');
    // A trim marks the end partial: nothing is claimed about it any more.
    expect(written('(5.10)', [rangeSegment(4, 10, { partialStart: true })])).toBe('<5..10');
    expect(written('(5.10)', [rangeSegment(4, 10, { partialEnd: true })])).toBe('5..>10');
    expect(written('1..?', [rangeSegment(0, 1, { partialEnd: true })])).toBe('1..>1');
    expect(written('?..5', [rangeSegment(4, 5, { partialStart: true })])).toBe('<5..5');
    // The other end keeps its spelling.
    expect(written('<1..?', [rangeSegment(3, 4, { partialStart: true })])).toBe('<4..?');
  });

  it('is ignored when the segments are not the ones it was read with', () => {
    const p = parseLocation('join(1..?,20..30)', L, 'linear');
    const layout = p.layout;
    if (layout === undefined) throw new Error('no layout');
    expect(layoutFits(layout, { ...p, segments: [rangeSegment(19, 30)] })).toBe(false);
    expect(formatLocation({ ...p, segments: [rangeSegment(19, 30)] }, L, 'linear')).toBe('20..30');
    expect(formatLocation({ ...p, strand: 'reverse' }, L, 'linear')).toBe(
      'complement(join(1,20..30))',
    );
  });

  it('does not spell a whole position across the origin', () => {
    const p = parseLocation('(395.400)', L, 'circular');
    expect(formatLocation(p, L, 'circular')).toBe('(395.400)');
    expect(formatLocation({ ...p, segments: [rangeSegment(397, 403)] }, L, 'circular')).toBe(
      'join(398..400,1..3)',
    );
  });

  it('says which layouts are only an outline of the location', () => {
    const approximate = (text: string): boolean => {
      const layout = parseLocation(text, L, 'linear').layout;
      return layout !== undefined && isApproximate(layout);
    };
    expect(approximate('1..?')).toBe(true);
    expect(approximate('?..5')).toBe(true);
    expect(approximate('join(1..3,(5.10))')).toBe(true);
    expect(approximate('(5.10)..20')).toBe(false);
    expect(approximate('bond(1,5)')).toBe(false);
  });
});

describe('a nested join or order follows edits (#478)', () => {
  const nested = parseLocation('order(join(1..3,7..9),20..22)', L, 'linear');

  it('moves with its segments', () => {
    const moved = { ...nested, segments: nested.segments.map((s) => shiftSegmentBy(s, 10)) };
    expect(formatLocation(moved, L, 'linear')).toBe('order(join(11..13,17..19),30..32)');
  });

  it('is written flat once a part is gone or the operator changed', () => {
    const cut = { ...nested, segments: nested.segments.slice(1) };
    expect(formatLocation(cut, L, 'linear')).toBe('order(7..9,20..22)');
    const { joining: _joining, ...joined } = nested;
    expect(formatLocation(joined, L, 'linear')).toBe('join(1..3,7..9,20..22)');
    expect(formatLocation({ ...nested, strand: 'reverse' }, L, 'linear')).toBe(
      'complement(order(1..3,7..9,20..22))',
    );
  });
});

describe('flipLayout', () => {
  function flipped(text: string): string {
    const p = parseLocation(text, L, 'linear');
    const layout = p.layout;
    if (layout === undefined) throw new Error('no layout');
    const segments = [...p.segments].reverse().map((s) =>
      s.kind === 'range'
        ? rangeSegment(L - s.end, L - s.start, {
            partialStart: s.partialEnd,
            partialEnd: s.partialStart,
          })
        : s,
    );
    const strand = p.strand === 'forward' ? 'reverse' : 'forward';
    return formatLocation(
      { strand, segments, joining: p.joining, layout: flipLayout(layout, segments.length) },
      L,
      'linear',
    );
  }

  it('turns unknown ends and whole uncertain positions over (#475)', () => {
    expect(flipped('1..?')).toBe('complement(?..400)');
    expect(flipped('?..5')).toBe('complement(396..?)');
    expect(flipped('(5.10)..?')).toBe('complement(?..(391.396))');
    expect(flipped('(5.10)')).toBe('complement((391.396))');
    expect(flipped('(10.5)')).toBe('complement((396.391))');
    expect(flipped('one-of(9,3,5)')).toBe('complement(one-of(396,398,392))');
    expect(flipped('complement((5.10))')).toBe('(391.396)');
    for (const text of ['1..?', '(5.10)..?', '(10.5)', 'one-of(9,3,5)', 'join((5.10),20..?)']) {
      const layout = parseLocation(text, L, 'linear').layout;
      if (layout === undefined) throw new Error('no layout');
      const n = parseLocation(text, L, 'linear').segments.length;
      expect(flipLayout(flipLayout(layout, n), n)).toEqual(layout);
    }
  });

  it('turns a nested join or order over (#478)', () => {
    expect(flipped('order(join(1..3,7..9),20..22)')).toBe(
      'complement(order(379..381,join(392..394,398..400)))',
    );
    expect(flipped('complement(order(join(1..3,7..9),20..22))')).toBe(
      'order(379..381,join(392..394,398..400))',
    );
    // Read back, the turned text is the turned feature.
    expect(
      parseLocation('complement(order(379..381,join(392..394,398..400)))', L, 'linear'),
    ).toMatchObject({
      strand: 'reverse',
      joining: 'order',
      segments: [rangeSegment(378, 381), rangeSegment(391, 394), rangeSegment(397, 400)],
    });
    const layout = parseLocation('order(join(1..3,7..9),20..22)', L, 'linear').layout;
    if (layout === undefined) throw new Error('no layout');
    expect(flipLayout(flipLayout(layout, 3), 3)).toEqual(layout);
  });

  it('complements local pieces where they stand and leaves remote ones', () => {
    expect(flipped('join(complement(69..72),139..150)')).toBe(
      'join(329..332,complement(251..262))',
    );
    expect(flipped('join(136..202,AF032048.1:67..345)')).toBe(
      'join(complement(199..265),AF032048.1:67..345)',
    );
    expect(flipped('complement(join(10..20,gap(5),30..40))')).toBe(
      'join(361..371,gap(5),381..391)',
    );
    expect(flipped('join(10..20,gap(5),30..40)')).toBe(
      'complement(join(361..371,gap(5),381..391))',
    );
    expect(flipped('(10.20)..30')).toBe('complement(371..(381.391))');
  });

  it('gives back the original text when flipped twice', () => {
    for (const text of [
      'join(complement(69..72),139..150)',
      'join(136..202,AF032048.1:67..345)',
      'complement(join(10..20,J00194.1:100..202))',
      '10..(20.30)',
      'one-of(5,1,3)..20',
      'join(12..15,gap(10),40..45)',
      'complement(join(12..15,gap(10),40..45))',
      'join(bond(84),bond(115))',
    ]) {
      const p = parseLocation(text, L, 'linear');
      const layout = p.layout;
      if (layout === undefined) throw new Error('no layout');
      const n = p.segments.length;
      expect(flipLayout(flipLayout(layout, n), n)).toEqual(layout);
    }
  });
});

describe('layoutForStrand', () => {
  it('wraps and unwraps the outer complement, or gives up', () => {
    const fwd = parseLocation('join(10..20,AB1.1:1..5)', L, 'linear').layout;
    if (fwd === undefined) throw new Error('no layout');
    const rev = layoutForStrand(fwd, 'reverse');
    expect(rev?.strand).toBe('reverse');
    expect(
      formatLocation(
        { strand: 'reverse', segments: [rangeSegment(9, 20)], layout: rev },
        L,
        'linear',
      ),
    ).toBe('complement(join(10..20,AB1.1:1..5))');
    expect(rev === undefined ? undefined : layoutForStrand(rev, 'forward')).toEqual(fwd);
    const allComplemented = parseLocation(
      'join(complement(AB1.1:1..5),complement(10..20))',
      L,
      'linear',
    ).layout;
    if (allComplemented === undefined) throw new Error('no layout');
    expect(layoutForStrand(allComplemented, 'forward')).toBeUndefined();
  });
});

describe('stored layouts', () => {
  it('accepts what the parser makes and refuses malformed data', () => {
    for (const text of [
      'join(bond(84),bond(115))',
      'join(1..5,gap(10),20..30)',
      'one-of(1,5)..(18.20)',
      '1..?',
      '?..(18.20)',
      '(5.10)',
      'join(one-of(3,9),20..?)',
    ]) {
      const layout = parseLocation(text, L, 'linear').layout;
      expect(isLocationLayout(JSON.parse(JSON.stringify(layout)))).toBe(true);
    }
    expect(isLocationLayout(null)).toBe(false);
    expect(
      isLocationLayout({ strand: 'forward', root: { kind: 'list', operator: 'join', parts: [] } }),
    ).toBe(false);
    expect(isLocationLayout({ strand: 'up', root: { kind: 'verbatim', text: 'x' } })).toBe(false);
    expect(
      isLocationLayout({
        strand: 'forward',
        root: {
          kind: 'segment',
          index: 0,
          segment: 'range',
          start: { kind: 'between', offsets: [1] },
        },
      }),
    ).toBe(false);
    expect(isLocationLayout({ strand: 'forward', root: { kind: 'verbatim', text: '' } })).toBe(
      false,
    );
    expect(
      isLocationLayout({
        strand: 'forward',
        joining: 'join',
        root: { kind: 'verbatim', text: 'x' },
      }),
    ).toBe(false);
    const leaf = (extra: Record<string, unknown>): unknown => ({
      strand: 'forward',
      root: { kind: 'segment', index: 0, segment: 'range', ...extra },
    });
    expect(isLocationLayout(leaf({ end: { kind: 'unknown', offsets: [] } }))).toBe(true);
    expect(isLocationLayout(leaf({ end: { kind: 'unknown', offsets: [1] } }))).toBe(false);
    expect(isLocationLayout(leaf({ end: { kind: 'unknown' } }))).toBe(false);
    const whole = { kind: 'between', offsets: [0, 5] };
    expect(isLocationLayout(leaf({ whole, length: 6 }))).toBe(true);
    // A whole position needs its length, fits inside it, and has no spelled end.
    expect(isLocationLayout(leaf({ whole }))).toBe(false);
    expect(isLocationLayout(leaf({ whole, length: 5 }))).toBe(false);
    expect(isLocationLayout(leaf({ whole: { kind: 'unknown', offsets: [] }, length: 6 }))).toBe(
      false,
    );
    expect(
      isLocationLayout(leaf({ whole, length: 6, start: { kind: 'unknown', offsets: [] } })),
    ).toBe(false);
    expect(
      isLocationLayout({
        strand: 'forward',
        root: { kind: 'segment', index: 0, segment: 'site', whole, length: 6 },
      }),
    ).toBe(false);
    let deep: unknown = { kind: 'segment', index: 0, segment: 'range' };
    for (let i = 0; i < 40; i++) deep = { kind: 'complement', inner: deep };
    expect(isLocationLayout({ strand: 'forward', root: deep })).toBe(false);
  });

  it('layoutEqual compares trees', () => {
    const a = parseLocation('bond(1,5)', L, 'linear').layout;
    const b = parseLocation('bond(1,5)', L, 'linear').layout;
    const c = parseLocation('bond(1,6)', L, 'linear').layout;
    expect(layoutEqual(a, b)).toBe(true);
    expect(layoutEqual(a, undefined)).toBe(false);
    expect(layoutEqual(undefined, undefined)).toBe(true);
    // Same tree: the segments differ, not the layout.
    expect(layoutEqual(a, c)).toBe(true);
    const d = parseLocation('site(1,5)', L, 'linear').layout;
    expect(layoutEqual(a, d)).toBe(false);
  });

  it('a feature carries its layout', () => {
    const p = parseLocation('bond(3)', L, 'linear');
    const f = createFeature({
      type: 'Bond',
      segments: p.segments,
      joining: p.joining,
      layout: p.layout,
    });
    expect(formatLocation(f, L, 'linear')).toBe('bond(3)');
  });
});
