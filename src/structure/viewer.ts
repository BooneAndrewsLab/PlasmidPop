/**
 * The structure viewer behind our own interface (#363, item 304). 3Dmol.js
 * (BSD-3-Clause) is loaded by a dynamic `import()` when the panel first
 * needs it, so it is a chunk of its own and the main bundle does not grow.
 * Only this file names it; the panel talks to `StructureViewer`.
 */

import type { PickedResidue } from './describe';
import { plddtColour } from './plddt';

export interface StructureViewer {
  /** Shows a model (PDB text) as a cartoon coloured by pLDDT. */
  show(pdb: string): void;
  /**
   * Marks residues (the model's own numbers) as sticks: the selected ones in
   * one colour, the ones the edit changed in another (which wins where both
   * apply); none clears them.
   */
  highlight(selected: readonly number[], changed: readonly number[]): void;
  /** Frames the whole model again, as it was when first shown. */
  fit(): void;
  /** Centres on the residues (the model's own numbers) and zooms to hold them. */
  frameResidues(residues: readonly number[]): void;
  /** While on, dragging pans instead of turning (for a trackpad or a finger). */
  setPan(on: boolean): void;
  /**
   * Turns the model slowly about the centre of the view (the marks, after
   * Centre on marks) while on. A press, touch or scroll on the view stops it
   * and calls `onStop`, so the caller's switch follows. It does nothing when
   * the system asks for reduced motion.
   */
  setSpin(on: boolean, onStop?: () => void): void;
  /** Fits the canvas to its container again. */
  resize(): void;
  dispose(): void;
}

/** The colour the marked residues are drawn in. */
export const HIGHLIGHT_COLOUR = '#e6007e';
/** The colour of the residues an edit changed: green, which neither the pLDDT bands nor the selection use. */
export const CHANGED_COLOUR = '#00a651';

interface Atom {
  readonly b: number;
  readonly resi: number;
  readonly resn: string;
}

/** How long the view takes to move to a residue, in milliseconds. */
const MOVE_MS = 400;
/** 3Dmol's spin speed multiplier: 1 is 40 degrees a second, this is one turn in 30 s. */
const SPIN_SPEED = 0.3;
/** Residues either side of the marks that Centre on marks keeps in view. */
const CONTEXT = 8;

/**
 * The marked residues and a few either side of each, and nothing between
 * marks that lie far apart: filling the whole span from the first mark to the
 * last would frame (and centre on) most of the model.
 */
export function residuesWithContext(residues: readonly number[]): number[] {
  const keep = new Set<number>();
  for (const residue of residues) {
    for (let r = Math.max(1, residue - CONTEXT); r <= residue + CONTEXT; r++) keep.add(r);
  }
  return [...keep].sort((a, b) => a - b);
}

/**
 * `onPick` hears a click on a residue, and the view moves to centre on it
 * (the zoom is kept): a plain press and release on the
 * model with the main button. A drag (3Dmol requires the pointer not to have
 * moved), a click on the background and a click of another button say
 * nothing.
 */
export async function createStructureViewer(
  container: HTMLElement,
  onPick: (residue: PickedResidue) => void = () => undefined,
): Promise<StructureViewer> {
  const $3Dmol = await import('3dmol');
  const viewer = $3Dmol.createViewer(container, { backgroundAlpha: 0 });
  let marked: readonly number[] = [];
  let changed: readonly number[] = [];
  let panning = false;

  const restyle = (): void => {
    viewer.setStyle({}, { cartoon: { colorfunc: (atom: Atom) => plddtColour(atom.b) } });
    const mark = (residues: readonly number[], colour: string): void => {
      if (residues.length === 0) return;
      viewer.addStyle(
        { resi: [...residues] },
        { stick: { color: colour, radius: 0.3 }, cartoon: { color: colour } },
      );
    };
    mark(marked, HIGHLIGHT_COLOUR);
    mark(changed, CHANGED_COLOUR);
    viewer.render();
  };

  // 3Dmol's zoomTo fits the model to the height of the view; in a box taller
  // than wide (a phone) that crops the sides, so step back by the aspect.
  const frame = (): void => {
    viewer.zoomTo();
    const { clientWidth: width, clientHeight: height } = container;
    if (width > 0 && height > width) viewer.zoom(width / height);
    viewer.render();
  };

  // Pan mode: a drag moves the model, whatever the pointer (3Dmol's own
  // gestures, Ctrl-drag and middle-drag, stay available). Captured before
  // 3Dmol sees the press, which then never starts a turn.
  const point = (e: MouseEvent | TouchEvent): { x: number; y: number } | null => {
    const p = 'touches' in e ? e.touches[0] : e;
    return p === undefined ? null : { x: p.clientX, y: p.clientY };
  };
  let last: { x: number; y: number } | null = null;
  const down = (e: MouseEvent | TouchEvent): void => {
    if (!panning || ('touches' in e && e.touches.length > 1)) return;
    if (!('touches' in e) && e.button !== 0) return;
    last = point(e);
    e.stopPropagation();
    e.preventDefault();
  };
  const move = (e: MouseEvent | TouchEvent): void => {
    if (last === null) return;
    const now = point(e);
    if (now === null) return;
    // 3Dmol counts y upwards.
    viewer.translate(now.x - last.x, last.y - now.y, 0);
    viewer.render();
    last = now;
    e.stopPropagation();
    e.preventDefault();
  };
  const up = (): void => {
    last = null;
  };
  container.addEventListener('mousedown', down, true);
  container.addEventListener('touchstart', down, { capture: true, passive: false });
  container.addEventListener('mousemove', move, true);
  container.addEventListener('touchmove', move, { capture: true, passive: false });
  window.addEventListener('mouseup', up);
  window.addEventListener('touchend', up);

  // The canvas follows its box (a window resize, a phone turned over), so the
  // model is never drawn at one size and cropped by another.
  let onSpinStop: (() => void) | undefined;
  const stopSpin = (): void => {
    viewer.spin(false);
    const done = onSpinStop;
    onSpinStop = undefined;
    done?.();
  };
  container.addEventListener('mousedown', stopSpin, true);
  container.addEventListener('touchstart', stopSpin, { capture: true, passive: true });
  container.addEventListener('wheel', stopSpin, { capture: true, passive: true });

  const observer =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          viewer.resize();
          viewer.render();
        });
  observer?.observe(container);

  return {
    show(pdb) {
      viewer.removeAllModels();
      viewer.addModel(pdb, 'pdb');
      // The box may have been laid out since the viewer was made.
      viewer.resize();
      viewer.setClickable({}, true, (atom: Atom, _v: unknown, event: MouseEvent) => {
        if (event.button !== 0 || panning) return;
        viewer.center({ resi: [atom.resi] }, MOVE_MS);
        onPick({ name: atom.resn, number: atom.resi, plddt: atom.b });
      });
      restyle();
      frame();
    },
    frameResidues(residues) {
      if (residues.length === 0) return;
      // Fitting the marks alone would crop their side chains and show no
      // surroundings, so the fit takes in a few residues each side.
      // zoomTo centres on the middle of the fitted atoms' box, which for
      // marks with context is not where the marks are (it fell on a residue
      // between two marks). Fit the zoom to the context, then centre on the
      // marks themselves.
      viewer.zoomTo({ resi: residuesWithContext(residues) }, 0);
      viewer.center({ resi: [...residues] }, MOVE_MS);
    },
    setPan(on) {
      panning = on;
      last = null;
    },
    fit() {
      frame();
    },
    highlight(selected, edited) {
      marked = selected;
      changed = edited;
      restyle();
    },
    setSpin(on, onStop) {
      if (!on) {
        onSpinStop = undefined;
        viewer.spin(false);
        return;
      }
      if (
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
      )
        return;
      onSpinStop = onStop;
      viewer.spin('y', SPIN_SPEED, true);
    },
    resize() {
      viewer.resize();
      viewer.render();
    },
    dispose() {
      onSpinStop = undefined;
      viewer.spin(false);
      container.removeEventListener('mousedown', stopSpin, true);
      container.removeEventListener('touchstart', stopSpin, true);
      container.removeEventListener('wheel', stopSpin, true);
      observer?.disconnect();
      container.removeEventListener('mousedown', down, true);
      container.removeEventListener('touchstart', down, true);
      container.removeEventListener('mousemove', move, true);
      container.removeEventListener('touchmove', move, true);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('touchend', up);
      viewer.clear();
    },
  };
}
