/**
 * The structure viewer behind our own interface (#363, item 304). 3Dmol.js
 * (BSD-3-Clause) is loaded by a dynamic `import()` when the panel first
 * needs it, so it is a chunk of its own and the main bundle does not grow.
 * Only this file names it; the panel talks to `StructureViewer`.
 */

import { plddtColour } from './plddt';

export interface StructureViewer {
  /** Shows a model (PDB text) as a cartoon coloured by pLDDT. */
  show(pdb: string): void;
  /** Marks the residues (the model's own numbers) as sticks; none clears it. */
  highlight(residues: readonly number[]): void;
  /** Frames the whole model again, as it was when first shown. */
  fit(): void;
  /** Fits the canvas to its container again. */
  resize(): void;
  dispose(): void;
}

/** The colour the marked residues are drawn in. */
export const HIGHLIGHT_COLOUR = '#e6007e';

interface Atom {
  readonly b: number;
}

export async function createStructureViewer(container: HTMLElement): Promise<StructureViewer> {
  const $3Dmol = await import('3dmol');
  const viewer = $3Dmol.createViewer(container, { backgroundAlpha: 0 });
  let marked: readonly number[] = [];

  const restyle = (): void => {
    viewer.setStyle({}, { cartoon: { colorfunc: (atom: Atom) => plddtColour(atom.b) } });
    if (marked.length > 0) {
      viewer.addStyle(
        { resi: [...marked] },
        { stick: { color: HIGHLIGHT_COLOUR, radius: 0.3 }, cartoon: { color: HIGHLIGHT_COLOUR } },
      );
    }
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

  // The canvas follows its box (a window resize, a phone turned over), so the
  // model is never drawn at one size and cropped by another.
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
      restyle();
      frame();
    },
    fit() {
      frame();
    },
    highlight(residues) {
      marked = residues;
      restyle();
    },
    resize() {
      viewer.resize();
      viewer.render();
    },
    dispose() {
      observer?.disconnect();
      viewer.clear();
    },
  };
}
