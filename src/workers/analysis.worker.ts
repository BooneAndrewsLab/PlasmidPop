import {
  type FeatureLibrary,
  type LibraryPart,
  SeqDocument,
  activeEnzymes,
  alignEitherStrand,
  alignMultiple,
  alignPairwise,
  type CloningInsert,
  designCloningEnds,
  designGoldenGatePart,
  designMultiOverlapPrimers,
  designMutagenesis,
  designPrimers,
  findCollectionPrimers,
  findCrisprGuides,
  designCheckPrimers,
  detectFeatures,
  enzymeDigest,
  findCutSites,
  findOrfs,
  gcProfile,
  loadFeatureLibrary,
  moleculeChecksum,
  moleculeChecksumAsync,
  recodeSlots,
  resolveVectorRegion,
  scanSecondaryProducts,
  scanForCloningNow,
  setActiveEnzymeSet,
} from '@/core';

import { type DocumentSnapshot, documentOf, snapshotOf } from './saveProtocol';
import {
  type AnalysisRequest,
  type AnalysisResponse,
  type CloningAnswer,
  type CloningInsertRequest,
  type CloningRequest,
  type DetectedPart,
  packCutSites,
  packEnzymeDigest,
} from './analysisProtocol';

/** The feature library once loaded; Detect features loads it on first use. */
let library: FeatureLibrary | null = null;

/** The last library searched with the user's parts, so an unchanged My parts is indexed once. */
let combined: { readonly key: string; readonly library: FeatureLibrary } | null = null;

/**
 * The bundled library with the user's parts (#210) ahead of it, so that when
 * a hit of theirs and a bundled one tie the user's name is the one kept.
 */
function libraryWith(
  base: FeatureLibrary,
  userParts: readonly LibraryPart[] | undefined,
): FeatureLibrary {
  if (userParts === undefined || userParts.length === 0) return base;
  const key = userParts
    .map((p) =>
      [p.name, p.type, p.sequence, p.protein ?? '', p.origin ?? '', p.note ?? ''].join('\u0000'),
    )
    .join('\u0001');
  if (
    combined?.key !== key ||
    combined.library.parts.length !== userParts.length + base.parts.length
  ) {
    combined = { key, library: { parts: [...userParts, ...base.parts] } };
  }
  return combined.library;
}

function cloningInsert(insert: CloningInsertRequest): CloningInsert {
  return {
    name: insert.name,
    document: documentOf(insert.template),
    range: insert.range,
    strand: insert.strand,
  };
}

const snapshotOrNull = (doc: SeqDocument | null): DocumentSnapshot | null =>
  doc === null ? null : snapshotOf(doc);

/**
 * One construct of a cloning batch: the same calls the Cloning workspace
 * makes, then its simulation, run here because it is a closure and its
 * documents are classes (item 141).
 */
function designCloning(req: CloningRequest): CloningAnswer {
  switch (req.recipe) {
    case 'restriction': {
      const vector = documentOf(req.vector);
      const insert = cloningInsert(req.insert);
      const { simulate, ...design } = designCloningEnds(
        {
          vector,
          region: resolveVectorRegion(vector, req.region),
          insert,
          flipped: req.flipped,
          scans: scanForCloningNow(vector, insert),
        },
        { forward: req.forward, reverse: req.reverse },
        req.settings,
      );
      const { amplicon, product, ...simulation } = simulate();
      return {
        recipe: 'restriction',
        design,
        simulation: {
          ...simulation,
          amplicon: snapshotOrNull(amplicon),
          product: snapshotOrNull(product),
        },
      };
    }
    case 'golden-gate': {
      const { simulate, ...design } = designGoldenGatePart(
        { insert: cloningInsert(req.insert), destination: documentOf(req.destination) },
        req.settings,
      );
      const { amplicon, product, ...simulation } = simulate();
      return {
        recipe: 'golden-gate',
        design,
        simulation: {
          ...simulation,
          amplicon: snapshotOrNull(amplicon),
          product: snapshotOrNull(product),
        },
      };
    }
    case 'homology': {
      const insert = cloningInsert(req.insert);
      const { inserts, product, ...design } = designMultiOverlapPrimers(
        documentOf(req.vector),
        [
          {
            template: insert.document,
            region: insert.range,
            reverse: (insert.strand === 'reverse') !== req.flipped,
          },
        ],
        req.kit,
        req.overlap === undefined ? {} : { overlap: req.overlap },
      );
      const made = inserts[0];
      return {
        recipe: 'homology',
        design: {
          ...design,
          primers: made === undefined ? null : { forward: made.forward, reverse: made.reverse },
          amplicon: snapshotOrNull(made?.amplicon ?? null),
          product: snapshotOrNull(product),
        },
      };
    }
  }
}

/**
 * Pure function so the same code runs inline where Workers are unavailable
 * (tests). A long request reports how far it has got to `onProgress`.
 */
export function handleAnalysisRequest(
  req: AnalysisRequest,
  onProgress?: (fraction: number) => void,
): AnalysisResponse {
  try {
    switch (req.kind) {
      case 'setEnzymes':
        setActiveEnzymeSet(req.set);
        return { id: req.id, kind: 'setEnzymes' };
      case 'cutSites': {
        const all = activeEnzymes();
        const enzymes =
          req.enzymes === undefined
            ? all
            : all.filter((e) => req.enzymes?.includes(e.name) === true);
        const found = findCutSites(req.sequence, req.topology, enzymes);
        const sites = packCutSites(found);
        if (req.digest !== true) return { id: req.id, kind: 'cutSites', sites };
        return {
          id: req.id,
          kind: 'cutSites',
          sites,
          digest: packEnzymeDigest(enzymeDigest(found, req.sequence, req.topology), sites.enzymes),
        };
      }
      case 'orfs':
        return {
          id: req.id,
          kind: 'orfs',
          orfs: findOrfs(req.sequence, req.topology, req.options),
        };
      case 'crispr':
        return {
          id: req.id,
          kind: 'crispr',
          guides: findCrisprGuides(req.sequence, req.topology, req.nuclease, {
            ...req.options,
            ...(onProgress === undefined ? {} : { onProgress }),
          }),
        };
      case 'gcProfile':
        return {
          id: req.id,
          kind: 'gcProfile',
          profile: gcProfile(req.sequence, req.window, req.circular),
        };
      case 'recode':
        return {
          id: req.id,
          kind: 'recode',
          result: recodeSlots(req.slots, req.options),
        };
      case 'msa':
        return {
          id: req.id,
          kind: 'msa',
          alignment: alignMultiple(req.sequences, {
            ...req.options,
            ...(onProgress === undefined ? {} : { onProgress }),
          }),
        };
      case 'checksum':
        return { id: req.id, kind: 'checksum', checksum: moleculeChecksum(req.molecule) };
      case 'checkPrimers':
        return {
          id: req.id,
          kind: 'checkPrimers',
          design: designCheckPrimers(SeqDocument.create(req.product), req.geometry, {
            ...req.options,
            empty: req.empty === null ? null : SeqDocument.create(req.empty),
          }),
        };
      case 'designPrimers':
        return {
          id: req.id,
          kind: 'designPrimers',
          pairs: designPrimers(req.sequence, req.topology, req.target, req.options),
        };
      case 'secondaryProducts':
        return {
          id: req.id,
          kind: 'secondaryProducts',
          scans: scanSecondaryProducts(req.sequence, req.topology, req.queries),
        };
      case 'designMutagenesis': {
        const { mutant, ...rest } = designMutagenesis(
          documentOf(req.template),
          req.range,
          req.replacement,
          req.method,
          req.options,
        );
        return {
          id: req.id,
          kind: 'designMutagenesis',
          design: { ...rest, mutant: snapshotOf(mutant) },
        };
      }
      case 'designCloning':
        return { id: req.id, kind: 'designCloning', answer: designCloning(req.cloning) };
      case 'align':
        return { id: req.id, kind: 'align', alignment: alignPairwise(req.a, req.b, req.options) };
      case 'alignEitherStrand':
        return {
          id: req.id,
          kind: 'alignEitherStrand',
          result: alignEitherStrand(req.a, req.b, req.options, onProgress),
        };
      case 'findPrimers':
        return {
          id: req.id,
          kind: 'findPrimers',
          result: findCollectionPrimers(req.sequence, req.topology, req.primers, req.options),
        };
      case 'detectFeatures': {
        const lib = library;
        if (lib === null) throw new Error('The feature library is not loaded');
        const searched = libraryWith(lib, req.userParts);
        const hits = detectFeatures(req.sequence, req.topology, searched, {
          // Segments the rules drop come back flagged, for the list to show on request (#289).
          hidden: true,
          ...(req.minIdentity === undefined ? {} : { minIdentity: req.minIdentity }),
          ...(onProgress === undefined ? {} : { onProgress }),
        });
        return {
          id: req.id,
          kind: 'detectFeatures',
          detections: hits.flatMap((hit) => {
            const found = searched.parts[hit.part];
            if (found === undefined) return [];
            const { sequence: _bases, protein: _protein, ...part } = found;
            return [{ hit, part: part satisfies DetectedPart }];
          }),
        };
      }
    }
  } catch (e) {
    return { id: req.id, kind: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * `handleAnalysisRequest`, with what a request needs loaded first: the
 * feature library, a chunk of its own fetched the first time Detect features
 * runs, so no other request waits for it. A checksum is taken here too, by
 * the browser's own SHA-1, which only comes asynchronously.
 */
export async function handleAnalysisRequestAsync(
  req: AnalysisRequest,
  onProgress?: (fraction: number) => void,
): Promise<AnalysisResponse> {
  // The digest by `crypto.subtle`, where the context has one (#276).
  if (req.kind === 'checksum') {
    try {
      return { id: req.id, kind: 'checksum', checksum: await moleculeChecksumAsync(req.molecule) };
    } catch (e) {
      return { id: req.id, kind: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }
  if (req.kind === 'detectFeatures' && library === null) {
    try {
      library = await loadFeatureLibrary();
    } catch (e) {
      return { id: req.id, kind: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }
  return handleAnalysisRequest(req, onProgress);
}

const scope = globalThis as {
  onmessage?: ((ev: MessageEvent<AnalysisRequest>) => void) | null;
  postMessage?: (m: AnalysisResponse, transfer?: Transferable[]) => void;
};
if (typeof scope.postMessage === 'function' && typeof document === 'undefined') {
  scope.onmessage = (ev: MessageEvent<AnalysisRequest>) => {
    const { id } = ev.data;
    void handleAnalysisRequestAsync(ev.data, (fraction) => {
      scope.postMessage?.({ id, kind: 'progress', fraction });
    }).then((res) => {
      // The packed sites and digest are handed over rather than copied.
      if (res.kind === 'cutSites') {
        const d = res.digest;
        scope.postMessage?.(
          res,
          d === undefined
            ? [res.sites.data.buffer]
            : [
                res.sites.data.buffer,
                d.host.buffer,
                d.lengths.buffer,
                d.offsets.buffer,
                d.counts.buffer,
              ],
        );
      } else if (res.kind === 'gcProfile') scope.postMessage?.(res, [res.profile.buffer]);
      else scope.postMessage?.(res);
    });
  };
}
