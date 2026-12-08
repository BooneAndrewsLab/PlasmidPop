import { type Sheet, readTableFile } from './spreadsheet';
import {
  type XlsxCell,
  columnLetters,
  crc32,
  sheetName,
  writeXlsx,
  xmlText,
  zipStored,
} from './xlsxWriter';

async function read(bytes: Uint8Array): Promise<readonly Sheet[]> {
  const file = await readTableFile(bytes);
  if (file.kind !== 'workbook') throw new Error(`read as ${file.kind}`);
  return file.sheets;
}

describe('writeXlsx (#510)', () => {
  it('round-trips text and numbers through the reader, cell by cell', async () => {
    const rows: XlsxCell[][] = [
      ['Name', 'Value', 'Note'],
      ['a & b', 1.5, '<tag> "quoted" \'single\''],
      ['  padded  ', -3, 'naïve Δ ′ 日本'],
      ['', 0, 'ACGT'],
      ['first', 1e-7, 'x'],
    ];
    const [sheet] = await read(writeXlsx([{ name: 'Data', rows, headerRow: true }]));
    expect(sheet?.name).toBe('Data');
    expect(sheet?.rows).toEqual(rows.map((r) => r.map((c) => String(c))));
  });

  it('leaves null and non-finite cells empty and keeps later columns in place', async () => {
    const [sheet] = await read(writeXlsx([{ name: 'S', rows: [[null, 'b', NaN, 'd'], ['x']] }]));
    expect(sheet?.rows).toEqual([['', 'b', '', 'd'], ['x']]);
  });

  it('keeps numbers numeric in the XML and text as preserved inline strings', () => {
    const text = new TextDecoder().decode(writeXlsx([{ name: 'S', rows: [[' a ', 2.5]] }]));
    expect(text).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve"> a </t></is></c>');
    expect(text).toContain('<c r="B1"><v>2.5</v></c>');
  });

  it('writes several sheets in order, with names cleaned and made unique', async () => {
    const sheets = await read(
      writeXlsx([
        { name: 'A/B:C*D?[E]\\F', rows: [['1']] },
        { name: 'results', rows: [['2']] },
        { name: 'RESULTS', rows: [['3']] },
        { name: 'x'.repeat(40), rows: [['4']] },
        { name: '', rows: [['5']] },
      ]),
    );
    expect(sheets.map((s) => s.name)).toEqual([
      'A B C D  E  F',
      'results',
      'RESULTS (2)',
      'x'.repeat(31),
      'Sheet',
    ]);
    expect(sheets.map((s) => s.rows[0]?.[0])).toEqual(['1', '2', '3', '4', '5']);
  });

  it('writes a workbook with no sheets as one empty sheet', async () => {
    expect((await read(writeXlsx([]))).length).toBe(1);
  });

  it('marks the header row bold and sets column widths', () => {
    const text = new TextDecoder().decode(
      writeXlsx([{ name: 'S', headerRow: true, widths: [10, 20], rows: [['h'], ['d']] }]),
    );
    expect(text).toContain('<c r="A1" s="1"');
    expect(text).toContain('<c r="A2" t="inlineStr"');
    expect(text).toContain('<col min="2" max="2" width="20" customWidth="1"/>');
    expect(text).toContain('<b/>');
  });

  it('truncates a cell at the 32 767 characters Excel allows', async () => {
    const [sheet] = await read(writeXlsx([{ name: 'S', rows: [['a'.repeat(40000)]] }]));
    expect(sheet?.rows[0]?.[0]?.length).toBe(32767);
  });
});

describe('sheetName', () => {
  it('drops the characters Excel forbids, edge apostrophes and anything past 31', () => {
    expect(sheetName('a[b]c:d*e?f/g\\h')).toBe('a b c d e f g h');
    expect(sheetName("'quoted'")).toBe('quoted');
    expect(sheetName('😀'.repeat(40))).toBe('😀'.repeat(31));
    expect(sheetName('   ')).toBe('Sheet');
  });
});

describe('xmlText', () => {
  it('escapes markup and drops characters XML forbids', () => {
    expect(xmlText('a&b<c>"d\'e')).toBe('a&amp;b&lt;c&gt;&quot;d&apos;e');
    expect(xmlText('a\u0000b\u0008c\u000bd￾e\tf\ng')).toBe('abcde\tf\ng');
  });
});

describe('columnLetters', () => {
  it('counts A to Z, AA and on', () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetters)).toEqual([
      'A',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });
});

describe('zipStored', () => {
  it('checks out against the CRC-32 of a known string', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('writes local headers, a central directory and an end record that agree', () => {
    const bytes = zipStored([
      ['a.txt', 'hello'],
      ['dir/b.txt', 'wörld'],
    ]);
    const v = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    let at = v.getUint32(end + 16, true);
    const seen: string[] = [];
    for (let i = 0; i < 2; i++) {
      expect(v.getUint32(at, true)).toBe(0x02014b50);
      const size = v.getUint32(at + 24, true);
      expect(v.getUint32(at + 20, true)).toBe(size);
      const nameLength = v.getUint16(at + 28, true);
      seen.push(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)));
      const local = v.getUint32(at + 42, true);
      expect(v.getUint32(local, true)).toBe(0x04034b50);
      const start = local + 30 + v.getUint16(local + 26, true);
      expect(v.getUint32(local + 14, true)).toBe(v.getUint32(at + 16, true));
      expect(crc32(bytes.subarray(start, start + size))).toBe(v.getUint32(at + 16, true));
      at += 46 + nameLength;
    }
    expect(seen).toEqual(['a.txt', 'dir/b.txt']);
    expect(at).toBe(end);
  });

  it('is reproducible', () => {
    const rows: XlsxCell[][] = [['a', 1]];
    expect(writeXlsx([{ name: 'S', rows }])).toEqual(writeXlsx([{ name: 'S', rows }]));
  });
});
