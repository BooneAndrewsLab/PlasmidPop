// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { SeqDocument, reverseComplement } from '@/core';

import { recallWorkspace } from '../primerWorkspace';
import { editorStore } from '../state/editorStore';
import { recallPanel } from '../state/panelMemory';
import { PcrPanel } from './PcrPanel';

/** A fixed pseudo-random plasmid, so a primer site is never a coincidence. */
function template(length: number, seed = 31337): string {
  let x = seed;
  let out = '';
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out += 'ACGT'.charAt((x >> 16) & 3);
  }
  return out;
}

const TEXT = template(2000);
const doc = SeqDocument.create({ name: 'pTest', sequence: TEXT, topology: 'circular' });

const FWD = TEXT.slice(200, 222);
const REV = reverseComplement(TEXT.slice(700, 722));
/**
 * An EcoRI site and a clamp, chosen so that none of its last three bases
 * pairs with the template just before the primer's site: a tail that happens
 * to match is a longer site, not a tail (`anneal.ts`).
 */
const TAIL = 'GAATTCGGC';

function setup() {
  act(() => {
    editorStore.openDocument(doc);
  });
  return render(<PcrPanel doc={doc} />);
}

/** The Options drawer: closed until its summary is clicked. */
function openOptions(): HTMLDetailsElement {
  const drawer = document.querySelector<HTMLDetailsElement>('details.panel__options');
  if (drawer === null) throw new Error('no Options drawer');
  act(() => {
    fireEvent.click(within(drawer).getByText('Options'));
  });
  return drawer;
}

function type(label: string, value: string): void {
  act(() => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  });
}

const preview = () => editorStore.getState().preview;

describe('PcrPanel', () => {
  afterEach(() => {
    // A product opened by a test is a tab of its own, so close them all.
    act(() => {
      while (editorStore.getState().documents.length > 0) editorStore.closeDocument();
    });
  });

  it('hands a box to the primer workspace\u2019s Check page, as typed', () => {
    setup();
    const id = editorStore.getState().documentId;
    // Nothing to check in an empty box.
    expect(screen.queryByRole('button', { name: 'Check ›' })).toBeNull();
    type('Forward primer', TAIL + FWD);
    type('Reverse primer', REV);
    const doors = screen.getAllByRole('button', { name: 'Check ›' });
    expect(doors).toHaveLength(2);
    const [fwdDoor, revDoor] = doors;
    if (fwdDoor === undefined || revDoor === undefined) throw new Error('no doors');
    act(() => {
      fireEvent.click(revDoor);
    });
    expect(recallPanel('primers.probe', id, '')).toBe(REV);
    expect(recallWorkspace(id).page).toBe('check');
    act(() => {
      fireEvent.click(fwdDoor);
    });
    expect(recallPanel('primers.probe', id, '')).toBe(TAIL + FWD);
  });

  it('puts a product on the shelf, blunt and with its primers', () => {
    setup();
    type('Forward primer', TAIL + FWD);
    type('Reverse primer', REV);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Shelve' }));
    });
    const shelf = editorStore.getState().shelf;
    expect(shelf).toHaveLength(1);
    const part = shelf[0]?.fragment;
    expect(part?.sequence.length).toBe(522 + TAIL.length);
    expect(part?.sequence.startsWith(TAIL)).toBe(true);
    expect(part?.left.kind).toBe('blunt');
    expect(part?.right.kind).toBe('blunt');
    expect(part?.source).toBe('pTest PCR product');
    expect(part?.features.filter((f) => f.type === 'primer_bind')).toHaveLength(2);
    // Oligos carry no 5′ phosphate unless ordered with one, and the
    // product's 5′ ends are theirs.
    expect(part?.dephosphorylated).toBe(true);
    // It remembers what it was amplified from, and with which primers (#67).
    expect(part?.lineage?.step).toMatchObject({
      op: 'pcr',
      forward: { name: 'Forward', sequence: (TAIL + FWD).toUpperCase() },
      polymerase: 'proofreading',
    });
    expect(part?.lineage?.step?.parents[0]?.name).toBe('pTest');
    openOptions();
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: '5′-phosphorylated primers' }));
      fireEvent.click(screen.getByRole('button', { name: 'Shelve' }));
    });
    expect(editorStore.getState().shelf[1]?.fragment.dephosphorylated).toBeUndefined();
    act(() => {
      editorStore.clearShelf();
    });
  });

  it('A-tails the product with Taq, and warns of primer dimers', () => {
    setup();
    const template = editorStore.getState().documentId;
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    openOptions();
    act(() => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Polymerase' }), {
        target: { value: 'taq' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    });
    expect(editorStore.document?.ends?.right).toEqual({ kind: "3'", overhang: 'A', enzyme: null });
    expect(editorStore.document?.metadata.lineage?.step).toMatchObject({
      op: 'pcr',
      polymerase: 'taq',
    });
    // The primers belong to the template: the product's tab starts empty, and
    // going back finds them where they were (#32).
    expect(screen.getByLabelText('Forward primer')).toHaveValue('');
    act(() => {
      if (template !== null) editorStore.activateDocument(template);
    });
    expect(screen.getByLabelText('Forward primer')).toHaveValue(FWD);
    // A reverse primer ending in the forward primer's own 3′ end, turned
    // around, pairs with it.
    type('Reverse primer', REV + reverseComplement(FWD.slice(-8)));
    expect(
      within(screen.getByRole('list', { name: 'Primer dimers' })).getByText(
        /last 8 bases of the reverse primer pair with the forward primer/,
      ),
    ).toBeInTheDocument();
  });

  it('says what to paste in one sentence, until there are primers (#392)', () => {
    setup();
    expect(
      screen.getByText(
        'Paste the two oligos, written 5′ to 3′; only their 3′ ends have to match pTest.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    expect(screen.queryByText(/Paste the two oligos/)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('One product:');
  });

  it('keeps Polymerase and the 5′ phosphate in a drawer that starts closed (#392)', () => {
    setup();
    const drawer = document.querySelector<HTMLDetailsElement>('details.panel__options');
    expect(drawer?.open).toBe(false);
    // The summary says what the drawer holds now, so a closed one hides nothing.
    expect(drawer?.querySelector('summary')).toHaveTextContent('Options');
    expect(drawer?.querySelector('summary')).toHaveTextContent('Proofreading');
    // The two primer boxes are outside it, with the report lines.
    expect(drawer).not.toContainElement(screen.getByLabelText('Forward primer'));
    expect(drawer).not.toContainElement(screen.getByLabelText('Reverse primer'));

    openOptions();
    expect(drawer?.open).toBe(true);
    const polymerase = screen.getByRole('combobox', { name: 'Polymerase' });
    expect(drawer).toContainElement(polymerase);
    expect(drawer).toContainElement(
      screen.getByRole('checkbox', { name: '5′-phosphorylated primers' }),
    );
    expect(screen.getByText(/Q5, Phusion, Pfu: blunt ends, products up to/)).toBeInTheDocument();
    act(() => {
      fireEvent.change(polymerase, { target: { value: 'taq' } });
      fireEvent.click(screen.getByRole('checkbox', { name: '5′-phosphorylated primers' }));
    });
    // Closed again, the summary still reads as the choices.
    act(() => {
      fireEvent.click(within(drawer as HTMLElement).getByText('Options'));
    });
    expect(drawer?.open).toBe(false);
    expect(drawer?.querySelector('summary')).toHaveTextContent('Taq, 5′-phosphorylated');
  });

  it('keeps the gel always, one lane even for one product, and none without a product (#392)', () => {
    setup();
    expect(screen.queryByRole('group', { name: /^PCR:/ })).toBeNull();
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    expect(screen.getByRole('group', { name: /^PCR: 522 bp/ })).toBeInTheDocument();
    // A pair that gives nothing says why instead, with no gel.
    type('Reverse primer', TEXT.slice(700, 722));
    expect(screen.queryByRole('group', { name: /^PCR:/ })).toBeNull();
  });

  it('adds the band a partial annealing site would give, and names its two sites (#364)', () => {
    // The forward primer written at 1,200 on the other strand: its last 14
    // bases as they are, the eight before them changed, so pcr's own rule
    // (15 bases) does not prime there and the ΔG rule does.
    const swap: Readonly<Record<string, string>> = { A: 'C', C: 'A', G: 'T', T: 'G' };
    const head = FWD.slice(0, 8)
      .split('')
      .map((b) => swap[b] ?? b)
      .join('');
    const copy = reverseComplement(head + FWD.slice(8));
    const planted = SeqDocument.create({
      name: 'pPlanted',
      sequence: TEXT.slice(0, 1200) + copy + TEXT.slice(1200 + copy.length),
      topology: 'circular',
    });
    act(() => {
      editorStore.openDocument(planted);
    });
    render(<PcrPanel doc={planted} />);
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    // One product by pcr, as before.
    expect(
      within(screen.getByRole('list', { name: 'PCR products' })).getAllByRole('listitem'),
    ).toHaveLength(1);
    expect(screen.getByText('A secondary product is predicted:')).toBeInTheDocument();
    const listed = within(screen.getByRole('list', { name: 'Secondary products' })).getAllByRole(
      'listitem',
    );
    expect(listed).toHaveLength(1);
    // From 201 to the planted site's last base, 1,214, and the primer's other eight bases.
    expect(listed[0]).toHaveTextContent(
      /^1,022 bp: Forward → 201–222 \(22 of 22 nt, ΔG −\d+\.\d\) and Forward ← 1,201–1,214 \(14 of 22 nt, ΔG −\d+\.\d\)$/,
    );
    expect(screen.getByText(/Only this document is searched/)).toBeInTheDocument();
    // On the gel it is a band of its own, marked.
    const gel = screen.getByRole('group', { name: /^PCR: 1,022 \(secondary\), 522 bp/ });
    expect(gel.querySelectorAll('.gel__band--secondary')).toHaveLength(1);
    expect(gel.querySelector('[data-secondary="true"]')).toHaveAttribute(
      'data-tip',
      '1,022 bp: predicted secondary product',
    );
  });

  it('says nothing of secondary products when there are none (#364)', () => {
    setup();
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    expect(screen.queryByText(/secondary product/i)).toBeNull();
    expect(document.querySelector('.gel__band--secondary')).toBeNull();
  });

  it('amplifies from another open tab, without drawing on this one', () => {
    const other = SeqDocument.create({
      name: 'pOther',
      sequence: template(1500, 4242) + TEXT.slice(200, 722) + template(500, 99),
      topology: 'linear',
    });
    act(() => {
      editorStore.openDocument(other);
      editorStore.openDocument(doc);
    });
    render(<PcrPanel doc={doc} />);
    act(() => {
      fireEvent.change(screen.getByLabelText('Template'), {
        target: { value: editorStore.getState().documents[0]?.documentId },
      });
    });
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    // The same 522 bp stretch, where it sits in the other molecule.
    expect(screen.getByText('522 bp')).toBeInTheDocument();
    expect(screen.getByText('1,501–2,022')).toBeInTheDocument();
    // The views show pTest, so nothing is drawn and nothing offers to be.
    expect(preview()?.items ?? []).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
    expect(
      screen.getByText(/products of pOther are listed here but not drawn/),
    ).toBeInTheDocument();
    // Back to this tab's own template.
    act(() => {
      fireEvent.change(screen.getByLabelText('Template'), { target: { value: '' } });
    });
    expect(screen.getByText('201–722')).toBeInTheDocument();
    expect(preview()?.items.length).toBeGreaterThan(0);
  });

  it('amplifies what the two primers sit between', () => {
    setup();
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    expect(screen.getByText('522 bp')).toBeInTheDocument();
    expect(screen.getByText('201–722')).toBeInTheDocument();
    expect(screen.getByText(/exact match/)).toBeInTheDocument();
  });

  it('reports a tail rather than refusing it', () => {
    setup();
    type('Forward primer', `${TAIL}${FWD}`);
    // The tail is nowhere on the template, so the site is where the rest of
    // the primer pairs and the report says the tail is there too.
    expect(screen.getByText(/31 nt, 9 of them a 5′ tail/)).toBeInTheDocument();
    type('Reverse primer', REV);
    expect(screen.getByText('531 bp')).toBeInTheDocument();
    expect(screen.getByText(/9 bp of tail/)).toBeInTheDocument();
  });

  it('marks where a primer does not pair with the template on its arrow (#32)', () => {
    setup();
    // The forward primer's 4th base changed: inside the annealing part and
    // clear of the 3′ anchor, so it still primes, carrying the change.
    const base = FWD.charAt(3);
    const changed = `${FWD.slice(0, 3)}${base === 'A' ? 'C' : 'A'}${FWD.slice(4)}`;
    type('Forward primer', changed);
    type('Reverse primer', REV);
    const forward = preview()?.items.find((s) => s.label === 'Forward');
    expect(forward?.marks).toEqual([203]);
    const reverse = preview()?.items.find((s) => s.label === 'Reverse');
    expect(reverse?.marks).toBeUndefined();
  });

  it('draws every product and every site until one is picked', () => {
    setup();
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    expect(preview()?.owners).toEqual(['pcr']);
    expect(preview()?.items.map((s) => s.shape)).toEqual(['span', 'arrow', 'arrow']);

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    });
    const shown = preview()?.items ?? [];
    expect(shown[0]?.label).toBe('Product 522 bp');
    expect(shown[0]?.range).toEqual({ start: 200, end: 722 });
    // Only the product is clickable; clicking a primer arrow in a view would
    // mean nothing.
    expect(shown.map((s) => s.clickable === true)).toEqual([true, false, false]);
  });

  it('opens the product, primers and all, when a previewed span is clicked', () => {
    setup();
    type('Forward primer', `${TAIL}${FWD}`);
    type('Reverse primer', REV);
    const id = preview()?.items[0]?.id;
    if (id === undefined) throw new Error('nothing previewed');
    act(() => {
      editorStore.activatePreview(id);
    });
    const opened = editorStore.document;
    expect(opened?.name).toBe('pTest PCR product');
    expect(opened?.length).toBe(531);
    expect(
      opened?.features
        .all()
        .filter((f) => f.type === 'primer_bind')
        .map((f) => f.name),
    ).toEqual(['Forward', 'Reverse']);
  });

  it('says what went wrong rather than nothing', () => {
    setup();
    type('Forward primer', FWD);
    type('Reverse primer', TEXT.slice(700, 722));
    // Both read along the top strand, so neither can meet the other.
    expect(screen.getByText(/same strand of pTest/)).toBeInTheDocument();
    type('Reverse primer', 'ACGTACGT');
    expect(screen.getByText(/shorter than the 15 bases/)).toBeInTheDocument();
  });

  it('takes its preview off the views when the tab is left', () => {
    const view = setup();
    type('Forward primer', FWD);
    type('Reverse primer', REV);
    expect(preview()).not.toBeNull();
    act(() => {
      view.unmount();
    });
    expect(preview()).toBeNull();
  });
});
