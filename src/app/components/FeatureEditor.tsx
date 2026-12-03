import { useEffect, useRef, useState } from 'react';

import {
  type Feature,
  type Qualifier,
  type SeqDocument,
  type Strand,
  LocationError,
  isKeptAsReadWarning,
  formatLocation,
  hasTool,
  layoutFits,
  layoutForStrand,
  parseLocation,
  partFromFeature,
  primerFromFeature,
} from '@/core';

import {
  type FeatureThickness,
  THICKNESS_QUALIFIER,
  chosenThickness,
  defaultThickness,
  isFeatureThickness,
} from '@/view/featureShape';

import { editorStore } from '../state/editorStore';
import { sayAddedParts, saveMyParts } from '../state/myParts';
import { savePrimers } from '../state/primerCollection';

const THICKNESS_LABELS: Readonly<Record<FeatureThickness, string>> = {
  thin: 'Thin',
  medium: 'Medium',
  full: 'Full',
};

const COMMON_TYPES = [
  'CDS',
  'gene',
  'promoter',
  'terminator',
  'rep_origin',
  'primer_bind',
  'misc_feature',
  'regulatory',
  'RBS',
  'enhancer',
  'polyA_signal',
  'protein_bind',
  'misc_binding',
  'misc_recomb',
  'LTR',
  'sig_peptide',
  'mRNA',
  'exon',
  'intron',
  'ncRNA',
  'oriT',
  'source',
];

/**
 * The common type `typed` names, in that type's own spelling (`cds` → `CDS`,
 * `PolyA_Signal` → `polyA_signal`), or `typed` as it is when it names none:
 * any other key is the user's to choose.
 */
function commonType(typed: string): string {
  const key = typed.trim().toLowerCase();
  return COMMON_TYPES.find((t) => t.toLowerCase() === key) ?? typed;
}

interface Props {
  readonly doc: SeqDocument;
  readonly feature: Feature;
}

interface QualifierRow {
  readonly key: number;
  name: string;
  value: string;
  flag: boolean;
}

export function FeatureEditor({ doc, feature }: Props) {
  const [name, setName] = useState(feature.name);
  const [type, setType] = useState(feature.type);
  const [strand, setStrand] = useState<Strand>(feature.strand);
  const [shownLocation] = useState(() => {
    const text = formatLocation(feature, doc.length, doc.topology);
    return feature.strand === 'reverse' && text.startsWith('complement(')
      ? text.slice('complement('.length, -1)
      : text;
  });
  const [location, setLocation] = useState(shownLocation);
  // The bar's thickness (#88) is a qualifier of ours, set with its own
  // control rather than typed among the others.
  const [thickness, setThickness] = useState<FeatureThickness | null>(() =>
    chosenThickness(feature),
  );
  const [qualifiers, setQualifiers] = useState<QualifierRow[]>(() =>
    feature.qualifiers
      .map((q, i) => ({
        key: i,
        name: q.name,
        value: q.value ?? '',
        flag: q.value === null,
      }))
      .filter((q) => q.name !== THICKNESS_QUALIFIER),
  );
  const [nextKey, setNextKey] = useState(feature.qualifiers.length);
  /** What saving a primer_bind feature to My primers came to (#64). */
  const [savedPrimer, setSavedPrimer] = useState('');
  const [savedPart, setSavedPart] = useState('');

  // Opening the editor (Edit, or Add feature on a fresh one) brings the
  // whole of it into view, a new feature's at the foot of the list included,
  // and puts the name up to be typed over.
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = formRef.current;
    const item = form?.closest('.feature-item') ?? form;
    // Guarded because jsdom, where the app's tests run, has no scrollIntoView.
    if (typeof item?.scrollIntoView === 'function') item.scrollIntoView({ block: 'nearest' });
    nameRef.current?.focus({ preventScroll: true });
    nameRef.current?.select();
  }, []);

  let locationError: string | null = null;
  let segments = feature.segments;
  let joining = feature.joining;
  let layout = feature.layout;
  if (feature.layout !== undefined && location === shownLocation) {
    // Not retyped: the location stays as it is, spelled as read (item 161),
    // whatever text the layout makes; only the strand selector can turn it.
    layout =
      strand === feature.strand
        ? feature.layout
        : layoutFits(feature.layout, feature)
          ? layoutForStrand(feature.layout, strand)
          : undefined;
  } else {
    try {
      const parsed = parseLocation(location, doc.length, doc.topology);
      segments = parsed.segments;
      // Typing join(…) for an order(…), or the other way round, changes it (#95).
      joining = parsed.joining;
      // What is typed is how it is spelled (item 161), on the strand chosen.
      layout = parsed.layout === undefined ? undefined : layoutForStrand(parsed.layout, strand);
      // A trans-spliced location, or one with an unknown end, is kept as
      // typed, so its warning is no error; one that only a layout can spell
      // may list its parts complemented.
      const warnings = parsed.warnings.filter((w) => !isKeptAsReadWarning(w));
      if (
        parsed.strand === 'reverse' &&
        (parsed.layout === undefined || /^\s*complement\(/.test(location))
      )
        locationError = 'Choose the strand with the selector instead of complement(…).';
      else if (warnings.length > 0) locationError = warnings[0] ?? null;
    } catch (e) {
      locationError =
        e instanceof LocationError
          ? e.message.replace(/^Cannot parse location "[^"]*": /, '')
          : String(e);
    }
  }
  const valid = locationError === null && type.trim() !== '';

  const submit = (e: { preventDefault: () => void }): void => {
    e.preventDefault();
    if (!valid) return;
    const cleaned: Qualifier[] = qualifiers
      .filter((q) => q.name.trim() !== '' && q.name.trim() !== THICKNESS_QUALIFIER)
      .map((q) => ({ name: q.name.trim(), value: q.flag ? null : q.value }));
    if (thickness !== null) cleaned.push({ name: THICKNESS_QUALIFIER, value: thickness });
    editorStore.apply({
      type: 'updateFeature',
      id: feature.id,
      patch: {
        name: name.trim(),
        type: type.trim(),
        strand,
        segments,
        joining,
        layout,
        qualifiers: cleaned,
      },
    });
    editorStore.editFeature(null);
  };

  const update = (key: number, patch: Partial<Omit<QualifierRow, 'key'>>): void => {
    setQualifiers((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  return (
    <form
      ref={formRef}
      className="feature-editor"
      onSubmit={submit}
      onKeyDown={(e) => {
        // Escape is Cancel: a feature just added goes, an existing one keeps what it had.
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        editorStore.cancelFeatureEdit();
      }}
    >
      <label className="feature-editor__field">
        <span>Name</span>
        <input
          ref={nameRef}
          className="panel__search"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </label>
      <label className="feature-editor__field">
        <span>Type</span>
        <input
          className="panel__search"
          list="feature-types"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
          }}
          onBlur={() => {
            setType((t) => commonType(t));
          }}
        />
        <datalist id="feature-types">
          {COMMON_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </label>
      {/* A protein has one strand (#66). */}
      {!doc.isProtein && (
        <label className="feature-editor__field">
          <span>Strand</span>
          <select
            className="panel__select"
            value={strand}
            onChange={(e) => {
              setStrand(e.target.value === 'reverse' ? 'reverse' : 'forward');
            }}
          >
            <option value="forward">Forward (→)</option>
            <option value="reverse">Reverse (←)</option>
          </select>
        </label>
      )}
      <label className="feature-editor__field">
        <span>Thickness</span>
        <select
          className="panel__select"
          value={thickness ?? 'default'}
          data-tip="How thick the feature's bar is drawn in the sequence view and on the map"
          onChange={(e) => {
            const value = e.target.value;
            setThickness(isFeatureThickness(value) ? value : null);
          }}
        >
          <option value="default">
            As its type ({THICKNESS_LABELS[defaultThickness(type.trim())].toLowerCase()})
          </option>
          {(['thin', 'medium', 'full'] as const).map((t) => (
            <option key={t} value={t}>
              {THICKNESS_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="feature-editor__field">
        <span>Location</span>
        <input
          className={`panel__search panel__mono-input${locationError === null ? '' : ' panel__search--invalid'}`}
          spellCheck={false}
          value={location}
          onChange={(e) => {
            setLocation(e.target.value);
          }}
          aria-invalid={locationError !== null}
        />
        <span className="feature-editor__hint">
          {locationError ??
            '1-based, e.g. 100..450 or join(100..200,300..450). Wrap the origin with 4000..120.'}
        </span>
      </label>
      <fieldset className="feature-editor__qualifiers">
        <legend>Qualifiers</legend>
        {qualifiers.map((q) => (
          <div key={q.key} className="feature-editor__qualifier">
            <input
              className="panel__search"
              placeholder="name"
              aria-label="Qualifier name"
              value={q.name}
              onChange={(e) => {
                update(q.key, { name: e.target.value });
              }}
            />
            <input
              className="panel__search"
              placeholder={q.flag ? '(flag)' : 'value'}
              aria-label="Qualifier value"
              disabled={q.flag}
              value={q.flag ? '' : q.value}
              onChange={(e) => {
                update(q.key, { value: e.target.value });
              }}
            />
            <button
              type="button"
              className="button button--quiet button--small"
              aria-label="Remove qualifier"
              onClick={() => {
                setQualifiers((rows) => rows.filter((r) => r.key !== q.key));
              }}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button button--quiet button--small"
          onClick={() => {
            setQualifiers((rows) => [...rows, { key: nextKey, name: '', value: '', flag: false }]);
            setNextKey((k) => k + 1);
          }}
        >
          Add qualifier
        </button>
      </fieldset>
      {hasTool(doc, 'detectFeatures') && (
        <p className="panel__note panel__note--quiet">
          <button
            type="button"
            className="button button--quiet button--small"
            data-tip="Keep this feature's bases in My parts, in this browser, for Detect features to look for in other documents"
            onClick={() => {
              void saveMyParts([partFromFeature(doc, feature)], 'feature').then((r) => {
                setSavedPart(
                  r.added.length > 0
                    ? 'Saved to My parts.'
                    : r.duplicates > 0
                      ? 'Already in My parts.'
                      : sayAddedParts(r),
                );
              });
            }}
          >
            Save to My parts
          </button>{' '}
          {savedPart}
        </p>
      )}
      {feature.type === 'primer_bind' && hasTool(doc, 'primers') && (
        <p className="panel__note panel__note--quiet">
          <button
            type="button"
            className="button button--quiet button--small"
            data-tip="Keep this primer in My primers, in this browser, as it is saved in the document"
            onClick={() => {
              const draft = primerFromFeature(doc, feature);
              if (draft === null) return;
              void savePrimers([draft], 'feature').then((r) => {
                setSavedPrimer(
                  r.added.length === 0 ? 'Already in My primers.' : 'Saved to My primers.',
                );
              });
            }}
          >
            Save to My primers
          </button>{' '}
          {savedPrimer}
        </p>
      )}
      <div className="feature-editor__actions">
        <button type="submit" className="button button--primary button--small" disabled={!valid}>
          Save changes
        </button>
        <button
          type="button"
          className="button button--small"
          onClick={() => {
            editorStore.cancelFeatureEdit();
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          className="button button--quiet button--small feature-editor__remove"
          onClick={() => {
            editorStore.removeEditedFeature();
          }}
        >
          Remove feature
        </button>
      </div>
    </form>
  );
}
