/**
 * What the Structure panel is about (#363, item 304): the protein of the
 * selected CDS, or of a protein document, the UniProt accession its
 * features already carry, and the residues the selection covers.
 */

import { isCodingFeature, translateCds } from '../core/analysis/cdsTranslation';
import type { SeqDocument } from '../core/document';
import type { Feature, FeatureId } from '../core/features';
import type { Range } from '../core/range';

import { uniProtAccessionOf } from './accession';
import { proteinOf, residuesInProteinSelection, residuesInSelection } from './residues';

export interface StructureTarget {
  readonly kind: 'cds' | 'protein';
  /** The CDS's name, or the protein document's. */
  readonly label: string;
  /** The protein's residues, one letter each, without a stop. */
  readonly protein: string;
  /** The accession in a `db_xref`, when there is one. */
  readonly accession: string | null;
  /**
   * Residues (1-based, in this protein) the selection covers. Empty when
   * nothing, or the whole protein, is selected: marking every residue says
   * nothing.
   */
  readonly residues: readonly number[];
}

function featureLabel(feature: Feature): string {
  return feature.name !== '' ? feature.name : feature.type;
}

function cdsTarget(doc: SeqDocument, feature: Feature, selection: Range | null): StructureTarget {
  const translation = translateCds(doc, feature);
  const protein = proteinOf(translation);
  const covered = selection === null ? [] : residuesInSelection(translation, selection, doc.length);
  return {
    kind: 'cds',
    label: featureLabel(feature),
    protein,
    accession: uniProtAccessionOf(feature),
    residues: covered.length >= protein.length ? [] : covered,
  };
}

/**
 * The target for the document as it stands, or `null` when there is no
 * protein to show: a DNA document with no CDS selected or under the
 * selection.
 */
export function structureTarget(
  doc: SeqDocument,
  selection: Range | null,
  selectedFeatureId: FeatureId | null,
): StructureTarget | null {
  const features = doc.features.all();
  if (doc.isProtein) {
    const protein = doc.sequence.toString().replace(/\*$/, '');
    const picked = features.find((f) => f.id === selectedFeatureId);
    const accession =
      (picked === undefined ? null : uniProtAccessionOf(picked)) ??
      features.map(uniProtAccessionOf).find((a) => a !== null) ??
      null;
    const covered = selection === null ? [] : residuesInProteinSelection(selection, protein.length);
    return {
      kind: 'protein',
      label: doc.name,
      protein,
      accession,
      residues: covered.length >= protein.length ? [] : covered,
    };
  }
  const picked = features.find((f) => f.id === selectedFeatureId);
  if (picked !== undefined && isCodingFeature(picked)) return cdsTarget(doc, picked, selection);
  if (selection === null) return null;
  // A selection inside a CDS (a mutation site, say) names that CDS; the first
  // whose codons the selection touches.
  for (const f of features) {
    if (!isCodingFeature(f)) continue;
    if (residuesInSelection(translateCds(doc, f), selection, doc.length).length > 0) {
      return cdsTarget(doc, f, selection);
    }
  }
  return null;
}
