import { describe, expect, it } from 'vitest';
import { type Topology } from '../range';
import { createFeature } from './feature';
import {
  type LocationLayout,
  flipLayout,
  hasOffRecord,
  isApproximate,
  isLocationLayout,
  isUnplaced,
  layoutEqual,
  layoutFits,
  layoutForStrand,
  leavingRecord,
} from './layout';
import { UNPLACED_WARNING, formatLocation, isKeptAsReadWarning, parseLocation } from './location';
import { type Segment, rangeSegment, shiftSegmentBy, siteSegment } from './segment';

const L = 400;

function roundTrip(text: string, topology: Topology = 'linear', length = L): string {
  return formatLocation(parseLocation(text, length, topology), length, topology);
}

function layoutOf(text: string, topology: Topology = 'linear'): LocationLayout {
  const layout = parseLocation(text, L, topology).layout;
  if (layout === undefined) throw new Error(`no layout for ${text}`);
  return layout;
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
    // "<" and ">" in the old places (#476)
    '5..<12',
    '>5..12',
    '5>..12',
    '5..12<',
    '5<..12',
    '5..12>',
    '<5..12>',
    '5<..12>',
    '5>..12<',
    '>5..<12',
    '5>',
    '5<',
    '5..5>',
    '>5..5',
    'complement(join(79..<80,81..90))',
    'complement(200..<287)',
    'join(5>..12,AF032048.1:67..345)',
    'join(1..5>,20..30)',
    '(5.10)..<20',
    '5>..?',
    // coordinates off a linear record (#477)
    'complement(-41..73)',
    '-2..392',
    '-41..473',
    '-41..400',
    'join(-9..0,5..8)',
    'complement(join(-27..-26,-5..8))',
    'complement(join(-2781..-2655,-316..275,334..392,586..645))',
    'join(-5..8,AB1.1:3..9)',
    '-5..>8',
    '-5..(8.12)',
    '-5..<8',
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

  it.each([
    '-4..7',
    'complement(-4..7)',
    '-9..-3',
    '-9..0',
    '-4..>7',
    'join(-4..7,20..30)',
    '-4..(5.7)',
    '-392..7',
  ])('round-trips %s on a circular sequence (#477)', (text) => {
    const parsed = parseLocation(text, L, 'circular');
    expect(parsed.layout).toBeDefined();
    expect(formatLocation(parsed, L, 'circular')).toBe(text);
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

describe('"<" and ">" in the old places follow edits (#476)', () => {
  function written(text: string, segments: readonly Segment[]): string {
    return formatLocation({ ...parseLocation(text, L, 'linear'), segments }, L, 'linear');
  }

  it('moves with the segment', () => {
    expect(written('5..<12', [rangeSegment(14, 22)])).toBe('15..<22');
    expect(written('5>..12', [rangeSegment(14, 22)])).toBe('15>..22');
    expect(written('5..12>', [rangeSegment(14, 22, { partialEnd: true })])).toBe('15..22>');
    expect(written('5<..12', [rangeSegment(14, 22, { partialStart: true })])).toBe('15<..22');
    expect(written('5>', [rangeSegment(14, 15, { partialEnd: true, single: true })])).toBe('15>');
  });

  it('writes an end inside the range plainly once the segment has another length or a partial mark', () => {
    expect(written('5..<12', [rangeSegment(4, 13)])).toBe('5..13');
    expect(written('5>..12', [rangeSegment(3, 12)])).toBe('4..12');
    expect(written('5..<12', [rangeSegment(4, 12, { partialEnd: true })])).toBe('5..>12');
    expect(written('5>..12', [rangeSegment(4, 12, { partialStart: true })])).toBe('<5..12');
    // The other end keeps its spelling when only one stops holding.
    expect(written('5>..12<', [rangeSegment(4, 12, { partialStart: true })])).toBe('<5..12<');
  });

  it('writes a trailing partial mark while the segment has the mark, whatever its length', () => {
    expect(written('5..12>', [rangeSegment(4, 20, { partialEnd: true })])).toBe('5..20>');
    expect(written('5..12>', [rangeSegment(4, 12)])).toBe('5..12');
    expect(written('5<..12', [rangeSegment(4, 12)])).toBe('5..12');
    expect(written('5>', [rangeSegment(4, 5)])).toBe('5');
    // One base that is no longer a single position is written as a range.
    expect(written('5>', [rangeSegment(4, 5, { partialEnd: true })])).toBe('5..5>');
    expect(written('5>', [rangeSegment(4, 5, { partialStart: true, single: true })])).toBe('<5');
  });

  it('spells the marks across the origin when a rotation makes the segment wrap', () => {
    const p = parseLocation('5>..12<', L, 'circular');
    expect(formatLocation({ ...p, segments: [rangeSegment(396, 404)] }, L, 'circular')).toBe(
      'join(397>..400,1..4<)',
    );
  });

  it('is not an outline: the segments are the written range', () => {
    expect(isApproximate(layoutOf('5..<12'))).toBe(false);
  });
});

describe('coordinates off the record follow edits (#477)', () => {
  function written(
    text: string,
    segments: readonly Segment[],
    topology: Topology = 'linear',
    length = L,
  ): string {
    return formatLocation({ ...parseLocation(text, L, topology), segments }, length, topology);
  }
  const partial = { partialStart: true };

  it('keeps an end off a linear record while the segment reaches that edge with its mark', () => {
    // An edit inside the feature: it still starts 42 bases before the record.
    expect(written('-41..73', [rangeSegment(0, 80, partial)], 'linear', L + 7)).toBe('-41..80');
    // Bases put before it: the feature no longer runs off the record there.
    expect(written('-41..73', [rangeSegment(5, 78, partial)], 'linear', L + 5)).toBe('<6..78');
    expect(written('-41..73', [rangeSegment(0, 73)])).toBe('1..73');
    // The far end follows the length of the record.
    const both = { partialStart: true, partialEnd: true };
    expect(written('-41..473', [rangeSegment(0, L + 5, both)], 'linear', L + 5)).toBe('-41..478');
    expect(written('-41..473', [rangeSegment(0, L, both)], 'linear', L + 5)).toBe('-41..>400');
  });

  it('keeps a piece off the record where it is, measured from its own end', () => {
    const text = 'join(-27..-26,-5..8,20..30,420..430)';
    const p = parseLocation(text, L, 'linear');
    expect(p.segments).toEqual([rangeSegment(0, 8, partial), rangeSegment(19, 30)]);
    // Ten bases put in at 15: the pieces before the record stay, the one past it moves.
    const moved = { ...p, segments: [rangeSegment(0, 8, partial), rangeSegment(29, 40)] };
    expect(formatLocation(moved, L + 10, 'linear')).toBe('join(-27..-26,-5..8,30..40,430..440)');
    // A circle has no ends for a piece to be off.
    expect(formatLocation(p, L, 'circular')).toBe('join(<1..8,20..30)');
    // A part gone: written from the segments.
    expect(formatLocation({ ...p, segments: [rangeSegment(19, 30)] }, L, 'linear')).toBe('20..30');
  });

  it('is only an outline of the feature, and is left behind on another sequence', () => {
    for (const text of ['-41..73', 'join(-27..-26,5..8)']) {
      const p = parseLocation(text, L, 'linear');
      expect(isApproximate(layoutOf(text))).toBe(true);
      expect(hasOffRecord(layoutOf(text))).toBe(true);
      expect(leavingRecord(p).layout).toBeUndefined();
      expect(leavingRecord(p).segments).toBe(p.segments);
    }
    const kept = parseLocation('5..<12', L, 'linear');
    expect(leavingRecord(kept)).toBe(kept);
    const plain = parseLocation('5..12', L, 'linear');
    expect(leavingRecord(plain)).toBe(plain);
    const circular = parseLocation('-4..7', L, 'circular');
    expect(isApproximate(layoutOf('-4..7', 'circular'))).toBe(false);
    expect(leavingRecord(circular)).toBe(circular);
  });

  it('writes a negative start on a circle while the segment crosses the origin', () => {
    // Rotated by two: still across the origin.
    expect(written('-4..7', [rangeSegment(393, 405)], 'circular')).toBe('-6..5');
    // A zero is read as a position only beside a negative one.
    expect(written('-4..7', [rangeSegment(399, 411)], 'circular')).toBe('join(400,1..11)');
    expect(
      written('join(-4..7,-20..-9)', [rangeSegment(399, 411), rangeSegment(379, 391)], 'circular'),
    ).toBe('join(0..11,-20..-9)');
    // Rotated clear of the origin, resized, or marked partial: written plainly.
    expect(written('-4..7', [rangeSegment(100, 112)], 'circular')).toBe('101..112');
    expect(written('-4..7', [rangeSegment(388, 400)], 'circular')).toBe('389..400');
    expect(written('-4..7', [rangeSegment(395, 408)], 'circular')).toBe('join(396..400,1..8)');
    expect(written('-4..7', [rangeSegment(395, 407, partial)], 'circular')).toBe(
      'join(<396..400,1..7)',
    );
    // Opened into a line, the segment cannot cross anything.
    expect(written('-4..7', [rangeSegment(100, 112)], 'linear')).toBe('101..112');
  });

  it('writes two negative ends on a circle while the segment stops before the origin', () => {
    // Bases put in before it: as far from the origin as it was.
    expect(written('-9..-3', [rangeSegment(400, 407)], 'circular', L + 10)).toBe('-9..-3');
    expect(written('-9..0', [rangeSegment(400, 410)], 'circular', L + 10)).toBe('-9..0');
    // Anywhere else it is an ordinary range.
    expect(written('-9..-3', [rangeSegment(380, 387)], 'circular')).toBe('381..387');
    expect(written('-9..-3', [rangeSegment(393, 400)], 'circular')).toBe('394..400');
    expect(written('-9..-3', [rangeSegment(396, 403)], 'circular')).toBe('join(397..400,1..3)');
    expect(written('-9..-3', [rangeSegment(390, 398)], 'circular')).toBe('391..398');
    expect(written('-9..-3', [rangeSegment(390, 397, { partialEnd: true })], 'circular')).toBe(
      '391..>397',
    );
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

describe('pieces of a nesting that meet across the origin are kept as listed (#492)', () => {
  const C = 100;
  const circular = (text: string) => roundTrip(text, 'circular', C);

  it.each([
    // the pieces lie in different lists
    'order(join(50..60,95..100),1..3)',
    'join(order(50..60,95..100),1..3)',
    'order(join(50..60,95..100),join(1..3,20..30))',
    'complement(order(join(50..60,95..100),1..3))',
    // a mark that only a layout can write, on a piece that meets the next
    'join(>95..100,1..3)',
    'join(95..<100,1..3)',
    'order(5..8,>95..100,1..3)',
    'complement(join(>95..100,1..3))',
    'join(>95..100,1..3,20..30)',
    // listed complemented, in transcript order
    'join(complement(order(1..3,95..100)),complement(50..60))',
    'join(complement(1..3),complement(>95..100))',
    // already written as read: nothing changes
    'order(join(90..100,1..5),20..22)',
    'order(join(95..100,1..3),50..60)',
    'join(<95..100,1..>3)',
  ])('writes %s back as read on a circular sequence', (text) => {
    expect(circular(text)).toBe(text);
  });

  it('keeps each piece as a segment of its own and the operator the outer one', () => {
    const split = parseLocation('order(join(50..60,95..100),1..3)', C, 'circular');
    expect(split.segments).toEqual([
      rangeSegment(49, 60),
      rangeSegment(94, 100),
      rangeSegment(0, 3),
    ]);
    expect(split.joining).toBe('order');
    expect(split.layout).toBeDefined();
    expect(split.warnings).toEqual([
      'join(...) inside order(...): handled as one order(...), saved as read',
    ]);
    const marked = parseLocation('join(>95..100,1..3)', C, 'circular');
    expect(marked.segments).toEqual([rangeSegment(94, 100), rangeSegment(0, 3)]);
    expect(marked.layout).toBeDefined();
    expect(marked.warnings.every(isKeptAsReadWarning)).toBe(true);
  });

  it('keeps the strand and the partial marks', () => {
    const rev = parseLocation('complement(order(join(50..60,<95..100),1..>3))', C, 'circular');
    expect(rev.strand).toBe('reverse');
    expect(rev.segments).toEqual([
      rangeSegment(49, 60),
      rangeSegment(94, 100, { partialStart: true }),
      rangeSegment(0, 3, { partialEnd: true }),
    ]);
    expect(circular('complement(order(join(50..60,<95..100),1..>3))')).toBe(
      'complement(order(join(50..60,<95..100),1..>3))',
    );
  });

  it('is written plainly, as a wrapped segment, once the layout stops fitting', () => {
    const split = parseLocation('order(join(50..60,95..100),1..3)', C, 'circular');
    const { layout: _layout, ...bare } = split;
    expect(formatLocation(bare, C, 'circular')).toBe('order(50..60,95..100,1..3)');
  });

  it('turns over with the sequence and back', () => {
    for (const text of [
      'order(join(50..60,95..100),1..3)',
      'join(>95..100,1..3)',
      'complement(order(join(50..60,95..100),1..3))',
    ]) {
      const p = parseLocation(text, C, 'circular');
      const layout = p.layout;
      if (layout === undefined) throw new Error(`no layout for ${text}`);
      const n = p.segments.length;
      expect(flipLayout(flipLayout(layout, n), n)).toEqual(layout);
    }
  });

  it('changes nothing on a linear sequence', () => {
    const linear = parseLocation('order(join(50..60,95..100),1..3)', C, 'linear');
    expect(linear.segments).toHaveLength(3);
    expect(formatLocation(linear, C, 'linear')).toBe('order(join(50..60,95..100),1..3)');
    expect(roundTrip('join(>95..100,1..3)', 'linear', C)).toBe('join(>95..100,1..3)');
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

  it('turns "<" and ">" in the old places over (#476)', () => {
    // Before a base on one strand is after it on the other.
    expect(flipped('5..<12')).toBe('complement(>389..396)');
    expect(flipped('5>..12')).toBe('complement(389..396<)');
    expect(flipped('5..12>')).toBe('complement(389<..396)');
    expect(flipped('5<..12')).toBe('complement(389..396>)');
    expect(flipped('complement(join(79..<80,81..90))')).toBe('join(311..320,>321..322)');
    for (const text of ['5..<12', '5>..12', '<5..12>', '5>', 'join(1..5>,20..<30)']) {
      const p = parseLocation(text, L, 'linear');
      if (p.layout === undefined) throw new Error('no layout');
      const n = p.segments.length;
      expect(flipLayout(flipLayout(p.layout, n), n)).toEqual(p.layout);
    }
  });

  it('turns coordinates off the record to its other end (#477)', () => {
    expect(flipped('-41..473')).toBe('complement(-72..442)');
    expect(flipped('join(-27..-26,-5..8,20..30,420..430)')).toBe(
      'complement(join(-29..-19,371..381,393..406,427..428))',
    );
    // A position past the last base is read back only beside a negative
    // one, so alone it is not written: the segments are.
    expect(flipped('-41..73')).toBe('complement(328..>400)');
    expect(flipped('complement(join(-27..-26,-5..8,20..30))')).toBe('join(371..381,393..>400)');
    const p = parseLocation('join(-27..-26,-5..8,420..430)', L, 'linear');
    if (p.layout === undefined) throw new Error('no layout');
    expect(flipLayout(flipLayout(p.layout, 1), 1)).toEqual(p.layout);
  });

  it('keeps a negative start on a circle where it is (#477)', () => {
    const turn = (text: string): string => {
      const p = parseLocation(text, L, 'circular');
      if (p.layout === undefined) throw new Error('no layout');
      const segments = [...p.segments].reverse().map((s) => {
        if (s.kind !== 'range') return s;
        const start = (((L - s.end) % L) + L) % L;
        return rangeSegment(start, start + s.end - s.start, {
          partialStart: s.partialEnd,
          partialEnd: s.partialStart,
        });
      });
      const strand = p.strand === 'forward' ? 'reverse' : 'forward';
      return formatLocation(
        { strand, segments, layout: flipLayout(p.layout, segments.length) },
        L,
        'circular',
      );
    };
    expect(turn('-4..7')).toBe('complement(-6..5)');
    expect(turn('complement(-9..-3)')).toBe('4..10');
    expect(turn('-9..-3')).toBe('complement(4..10)');
    // The end that becomes the start has a spelling of its own: that one is kept.
    expect(turn('-4..(5.7)')).toBe('complement(join((394.396)..400,1..5))');
    const p = parseLocation('-4..7', L, 'circular');
    if (p.layout === undefined) throw new Error('no layout');
    expect(flipLayout(flipLayout(p.layout, 1), 1)).toEqual(p.layout);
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
      '5>..12<',
      '5>',
      'join(-27..-26,-5..8,420..430)',
      '-41..473',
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
    expect(isLocationLayout(parseLocation('-9..-3', L, 'circular').layout)).toBe(true);
    const marker = { kind: 'marker', mark: '<', trailing: true, offsets: [] };
    expect(isLocationLayout(leaf({ start: marker }))).toBe(true);
    expect(isLocationLayout(leaf({ start: { ...marker, mark: '!' } }))).toBe(false);
    expect(isLocationLayout(leaf({ start: { ...marker, trailing: 1 } }))).toBe(false);
    expect(isLocationLayout(leaf({ start: { ...marker, offsets: [1] } }))).toBe(false);
    expect(isLocationLayout(leaf({ start: { kind: 'negative', offsets: [] } }))).toBe(true);
    expect(isLocationLayout(leaf({ end: { kind: 'negative', offsets: [3] } }))).toBe(true);
    expect(isLocationLayout(leaf({ end: { kind: 'negative', offsets: [1, 2] } }))).toBe(false);
    expect(isLocationLayout(leaf({ end: { kind: 'negative', offsets: [-1] } }))).toBe(false);
    expect(isLocationLayout(leaf({ start: { kind: 'off-record', offsets: [42] } }))).toBe(true);
    expect(isLocationLayout(leaf({ start: { kind: 'off-record', offsets: [0] } }))).toBe(false);
    expect(isLocationLayout(leaf({ start: { kind: 'off-record', offsets: [1, 2] } }))).toBe(false);
    expect(isLocationLayout(leaf({ start: { kind: 'off-record' } }))).toBe(false);
    const piece = (extra: Record<string, unknown>): unknown => ({
      strand: 'forward',
      root: {
        kind: 'list',
        operator: 'join',
        parts: [
          { kind: 'off-record', side: 'before', near: 2, far: 5, ...extra },
          { kind: 'segment', index: 0, segment: 'range' },
        ],
      },
    });
    expect(isLocationLayout(piece({}))).toBe(true);
    expect(isLocationLayout(piece({ side: 'after', near: 5 }))).toBe(true);
    expect(isLocationLayout(piece({ side: 'above' }))).toBe(false);
    expect(isLocationLayout(piece({ near: 0 }))).toBe(false);
    expect(isLocationLayout(piece({ near: 6 }))).toBe(false);
    expect(isLocationLayout(piece({ far: '5' }))).toBe(false);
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
