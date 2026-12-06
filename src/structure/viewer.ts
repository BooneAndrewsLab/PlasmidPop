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

  return {
    show(pdb) {
      viewer.removeAllModels();
      viewer.addModel(pdb, 'pdb');
      restyle();
      viewer.zoomTo();
      viewer.render();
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
      viewer.clear();
    },
  };
}
