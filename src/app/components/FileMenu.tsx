import { analytics } from '../analytics';
import { type ReactNode, useCallback, useMemo, useState } from 'react';

import { type SeqDocument, extractRange, hasTool, isEmptyRange } from '@/core';

import { backUpAll, pickBackupAndRestore } from '../backup';
import { EXAMPLES } from '../examples';
import { openExample } from '../openFile';
import { cdsProteinFasta, cdsProteinFileName, exportableCds } from '../proteinExport';
import { copyShareLink } from '../share';
import { downloadText, fileNameFor, readSetAside, serialize } from '../saveFile';
import { editDiffOf } from '../state/editDiff';
import { persistence } from '../state/persistence';
import { editorStore } from '../state/editorStore';
import { useEditorState } from '../state/useEditorStore';
import { useBindingLabel } from './useAltKey';
import { ExportFigureDialog } from './ExportFigureDialog';
import { useMenu } from './useMenu';
import { ToolbarContent } from './ToolbarIcon';

interface Props {
  readonly doc: SeqDocument;
  /** Opens the file picker (kept in the toolbar, which owns the fallback input). */
  readonly onOpenFile: () => void;
  /** Compare with…: asks which tab or file, or picks a file the same way. */
  readonly onCompare: () => void;
}

interface ItemProps {
  readonly children: ReactNode;
  readonly shortcut?: string;
  readonly tip?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}

function Item({ children, shortcut, tip, disabled, onClick }: ItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className="menu__item"
      data-tip={tip}
      disabled={disabled}
      onClick={onClick}
    >
      <span>{children}</span>
      {shortcut !== undefined && <span className="menu__shortcut">{shortcut}</span>}
    </button>
  );
}

/** Every file-level action for the open document, behind one "File" button. */
export function FileMenu({ doc, onOpenFile, onCompare }: Props) {
  const shareKey = useBindingLabel('share-link');
  const compareKey = useBindingLabel('compare-with');
  const {
    selection,
    derived,
    scratch,
    documentId,
    showComplement,
    showTranslations,
    translationScope,
    selectedFeatureId,
    hiddenFeatureTypes,
    expandedFeatureGroups,
    transcriptPicks,
    seqBasesPerRow,
    numberComplement,
    residueNumbering,
    colorBases,
    traceSize,
    baseColors,
    history,
    gcWindow,
    showGc,
  } = useEditorState();
  /**
   * The parts of the sequence view's format the export follows. The text
   * size is not one of them: the file keeps the export's own metric so it
   * comes out the same whatever the screen is set to.
   */
  const format = {
    // As the view draws it: a protein has no complement or translations (#66).
    showComplement: showComplement && hasTool(doc, 'complement'),
    showTranslations: showTranslations && hasTool(doc, 'translations'),
    translationScope,
    selectedFeatureId,
    hiddenTypes: hiddenFeatureTypes,
    expandedGroups: expandedFeatureGroups,
    transcriptPicks,
    numberComplement,
    residueNumbering,
    colorBases: colorBases && !doc.isProtein,
    baseColors,
    trace: traceSize,
  };
  const { open, toggle, close, ref } = useMenu();
  /** The Export figure dialog (#240) is open. */
  const [exporting, setExporting] = useState(false);
  const closeExport = useCallback(() => {
    setExporting(false);
  }, []);
  const hasSelection = selection !== null && !isEmptyRange(selection);
  // Translating every CDS is only worth doing while the menu is showing.
  const cdsFeatures = useMemo(() => (open ? exportableCds(doc) : []), [open, doc]);
  const example = EXAMPLES[0];

  const report = (p: Promise<unknown>): void => {
    p.catch((e: unknown) => {
      editorStore.fail(e instanceof Error ? e.message : String(e));
    });
  };
  const stem = fileNameFor(doc, 'genbank').replace(/\.g[bp]$/, '');
  /** Runs an export, showing why it could not be written rather than throwing. */
  const attempt = (fn: () => void): void => {
    try {
      fn();
    } catch (e: unknown) {
      editorStore.fail(e instanceof Error ? e.message : String(e));
    }
  };
  const run = (fn: () => void): (() => void) => {
    return () => {
      close();
      fn();
    };
  };

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className="button"
        aria-label="File"
        data-tip="File: open, save, export and share"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <ToolbarContent icon="file">File</ToolbarContent> <span className="button__caret">▾</span>
      </button>
      {open && (
        <div className="menu__list menu__list--start" role="menu" aria-label="File">
          <Item
            tip="Start an empty sequence to type or paste into"
            onClick={run(() => {
              editorStore.requestNewDocument();
            })}
          >
            New
          </Item>
          <Item onClick={run(onOpenFile)}>Open file…</Item>
          <Item
            tip="Fetch GenBank or GenPept records by accession number. Only the accessions are sent, to NCBI."
            onClick={run(() => {
              editorStore.requestNcbi();
            })}
          >
            Open from NCBI…
          </Item>
          <Item
            tip="Show the predicted structure of the selected CDS or the open protein, from the AlphaFold DB. The feature’s name goes to UniProt to list entries; the AlphaFold DB gets only the accession, when you press Fetch."
            onClick={run(() => {
              analytics.track('structure', 'open', 'menu');
              editorStore.requestStructure();
            })}
          >
            Protein structure…
          </Item>
          <Item
            tip="Check a plate of whole-plasmid sequencing results against the constructs they should be"
            onClick={run(() => {
              editorStore.requestVerifyClones();
            })}
          >
            Verify clones…
          </Item>
          <Item
            tip="Align three to fifty sequences with each other, from a box of records, without opening them"
            onClick={run(() => {
              editorStore.requestMsa();
            })}
          >
            Multiple alignment…
          </Item>
          {example !== undefined && (
            <Item
              onClick={run(() => {
                openExample(example);
              })}
            >
              Open example
            </Item>
          )}
          <div className="menu__separator" role="separator" />
          {scratch && (
            <Item
              tip="This document was made along the way and goes after a while. Keep it under Recent files."
              onClick={run(() => {
                if (documentId !== null) report(persistence.keepStored([documentId]));
              })}
            >
              Keep this document
            </Item>
          )}
          <Item
            shortcut="Ctrl+S"
            tip={
              derived
                ? `Write this copy out as a ${doc.isProtein ? 'GenPept' : 'GenBank'} file, after a look at what changed`
                : `Write this document out as a ${doc.isProtein ? 'GenPept' : 'GenBank'} file`
            }
            onClick={run(() => {
              report(persistence.download());
            })}
          >
            {doc.isProtein ? 'Download GenPept…' : 'Download GenBank…'}
          </Item>
          <Item
            tip={`Write this document out as a SnapGene .${doc.isProtein ? 'prot' : 'dna'} file. What SnapGene cannot hold is listed first.`}
            onClick={run(() => {
              report(persistence.downloadSnapGene());
            })}
          >
            Download SnapGene…
          </Item>
          <Item
            shortcut={shareKey}
            tip="A link that carries this document inside it — nothing is uploaded"
            onClick={run(() => {
              report(copyShareLink(doc));
            })}
          >
            Copy share link
          </Item>
          <Item
            disabled={!hasSelection}
            tip="A link that carries only the selection, as a linear document with its features — shorter than one to the whole"
            onClick={run(() => {
              if (selection === null) return;
              report(copyShareLink(doc, selection));
            })}
          >
            Copy link to selection
          </Item>
          <Item
            shortcut={compareKey}
            tip="Show how this document differs from another open document or a file on disk. Neither is changed and nothing is opened."
            onClick={run(onCompare)}
          >
            Compare with…
          </Item>
          <div className="menu__separator" role="separator" />
          <Item
            tip="Every document with its undo history, and your primers, parts and imported tables, as one ZIP file. Nothing is uploaded."
            onClick={run(() => {
              report(backUpAll());
            })}
          >
            Back up all documents…
          </Item>
          <Item
            tip="Read a backup file back in. Documents are merged by id; a copy here that is as new or newer is kept."
            onClick={run(() => {
              report(pickBackupAndRestore());
            })}
          >
            Restore from backup…
          </Item>
          <div className="menu__separator" role="separator" />
          <Item
            tip="The map or the sequence view as an SVG or PNG file for figures: what is on it, how big, on pages if you like"
            onClick={run(() => {
              setExporting(true);
            })}
          >
            Export figure…
          </Item>
          <Item
            onClick={run(() => {
              analytics.track('file', 'export', 'fasta');
              downloadText(fileNameFor(doc, 'fasta'), serialize(doc, 'fasta'));
            })}
          >
            Export sequence as FASTA
          </Item>
          {doc.read !== null ? (
            <Item
              tip="The read's bases with their base qualities (Phred + 33), as a FASTQ file; the trace and features are left out"
              onClick={run(() => {
                analytics.track('file', 'export', 'fastq');
                attempt(() => {
                  downloadText(fileNameFor(doc, 'fastq'), serialize(doc, 'fastq'));
                });
              })}
            >
              Export read as FASTQ
            </Item>
          ) : (
            readSetAside(doc, history) && (
              <Item
                disabled
                tip="The bases were edited since the read was opened, so its qualities no longer describe them. Undo back to the read to export it as FASTQ."
                onClick={() => undefined}
              >
                Export read as FASTQ
              </Item>
            )
          )}
          <Item
            disabled={cdsFeatures.length === 0}
            tip={
              doc.isProtein
                ? 'A protein document is already residues: use Export sequence as FASTA'
                : cdsFeatures.length === 0
                  ? 'This document has no CDS feature to translate: annotate one, or use an ORF from the ORFs tab'
                  : 'The protein of every CDS feature as one protein FASTA file (.faa)'
            }
            onClick={run(() => {
              analytics.track('file', 'export', 'protein-fasta');
              downloadText(cdsProteinFileName(doc), cdsProteinFasta(doc, cdsFeatures));
            })}
          >
            Download protein FASTA…
          </Item>
          <Item
            disabled={!hasSelection}
            onClick={run(() => {
              if (selection === null) return;
              analytics.track('file', 'export', 'selection-genbank');
              const sub = extractRange(doc, selection);
              downloadText(fileNameFor(sub, 'genbank'), serialize(sub, 'genbank'));
            })}
          >
            {doc.isProtein ? 'Export selection as GenPept' : 'Export selection as GenBank'}
          </Item>
          <Item
            disabled={!hasSelection}
            onClick={run(() => {
              if (selection === null) return;
              analytics.track('file', 'export', 'selection-fasta');
              const sub = extractRange(doc, selection);
              downloadText(fileNameFor(sub, 'fasta'), serialize(sub, 'fasta'));
            })}
          >
            Export selection as FASTA
          </Item>
          <div className="menu__separator" role="separator" />
          <Item
            tip="Go to the list of files stored in this browser (the open tabs stay open)"
            onClick={run(() => {
              editorStore.showFiles();
            })}
          >
            Show files
          </Item>
          <Item
            tip="Close this tab (the document stays stored in this browser)"
            onClick={run(() => {
              editorStore.closeDocument();
            })}
          >
            Close
          </Item>
        </div>
      )}
      {exporting && (
        <ExportFigureDialog
          doc={doc}
          selection={selection}
          basesPerRow={seqBasesPerRow}
          format={format}
          cutSites={editorStore.visibleCutSites()}
          edits={editDiffOf(editorStore.getState())}
          gcWindow={gcWindow}
          showGc={showGc}
          stem={stem}
          onClose={closeExport}
        />
      )}
    </div>
  );
}
