/**
 * What the Structure panel is about (#363, item 304): the protein of the
 * selected CDS, or of a protein document, the UniProt accession its
 * features already carry, and the residues the selection covers.
 */

import { isCodingFeature, translateCds } from '../core/analysis/cdsTranslation';
import type { SeqDocument } from '../core/document';
import { type Feature, type FeatureId, firstQualifier } from '../core/features';
import type { Range } from '../core/range';

import { uniProtAccessionOf } from './accession';
import type { LookupHints } from './lookup';
import { proteinOf, residuesInProteinSelection, residuesInSelection } from './residues';

export interface StructureTarget {
  readonly kind: 'cds' | 'protein';
  /** The CDS this is the protein of; `null` for a protein document. */
  readonly featureId: FeatureId | null;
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
  /** What the record says of the protein, for the explicit UniProt lookup (#504). */
  readonly hints: LookupHints;
  /**
   * The feature's own name for the autocomplete box (its `/gene`, else
   * `/product`, else its name), or `null`. Prefilled, and searched as the
   * panel opens (#504; user decision 2026-12-05, item 304).
   */
  readonly searchText: string | null;
  /** The feature's `/product`, searched along with the name while the box is unedited. */
  readonly product: string | null;
}

/** The text the autocomplete box starts with: `/gene`, else `/product`, else the name. */
function searchTextOf(feature: Feature | undefined): string | null {
  if (feature === undefined) return null;
  return hintOf(feature, 'gene') ?? hintOf(feature, 'product') ?? (feature.name.trim() || null);
}

/** Organism names that name no species: a boost on them would rank nothing. */
const NOT_A_SPECIES = /synthetic|construct|vector|plasmid|unidentified|unclassified|artificial/i;
/** A binomial: Genus species, optionally followed by a strain. */
const BINOMIAL = /^[A-Z][a-z]+ [a-z][a-z-]+(?: |$)/;

function hintOf(feature: Feature | undefined, name: string): string | null {
  const value = feature === undefined ? undefined : firstQualifier(feature, name)?.trim();
  return value === undefined || value === '' ? null : value;
}

/** The record's organism: its metadata, else a `source` feature's `/organism`. */
function organismOf(doc: SeqDocument, features: readonly Feature[]): string | null {
  const real = (name: string | null): string | null =>
    name === null || NOT_A_SPECIES.test(name) || !BINOMIAL.test(name) ? null : name;
  const meta = real(doc.metadata.organism.trim() || null);
  if (meta !== null) return meta;
  for (const f of features) {
    const fromSource = real(hintOf(f, 'organism'));
    if (fromSource !== null) return fromSource;
  }
  return null;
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
    featureId: feature.id,
    label: featureLabel(feature),
    protein,
    accession: uniProtAccessionOf(feature),
    residues: covered.length >= protein.length ? [] : covered,
    hints: {
      proteinId: hintOf(feature, 'protein_id'),
      gene: hintOf(feature, 'gene'),
      organism: organismOf(doc, doc.features.all()),
    },
    searchText: searchTextOf(feature),
    product: hintOf(feature, 'product'),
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
    const withHint = (name: string): Feature | undefined =>
      picked !== undefined && hintOf(picked, name) !== null
        ? picked
        : features.find((f) => hintOf(f, name) !== null);
    const covered = selection === null ? [] : residuesInProteinSelection(selection, protein.length);
    return {
      kind: 'protein',
      featureId: null,
      label: doc.name,
      protein,
      accession,
      residues: covered.length >= protein.length ? [] : covered,
      hints: {
        proteinId: hintOf(withHint('protein_id'), 'protein_id'),
        gene: hintOf(withHint('gene'), 'gene'),
        organism: organismOf(doc, features),
      },
      searchText: searchTextOf(
        picked !== undefined && searchTextOf(picked) !== null
          ? picked
          : features.find((f) => searchTextOf(f) !== null),
      ),
      product: hintOf(withHint('product'), 'product'),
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
