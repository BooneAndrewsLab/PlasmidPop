/**
 * The MIME-type keys and extensions the web manifest's `file_handlers` and
 * `share_target` accept (#493). Chrome drops any key that is not a valid
 * `type/subtype` token, so the `chemical/seq-*` types that once stood here
 * logged "Manifest: invalid MIME type". Sequence files are matched by
 * extension; the MIME type is only the key the extensions hang under, and
 * `text/plain` is what a mail app or file manager says of a `.gb` anyway.
 */

/** The extensions of text sequence formats (GenBank, GenPept, FASTA). */
export const TEXT_SEQUENCE_EXTENSIONS = [
  '.gb',
  '.gbk',
  '.genbank',
  '.gbff',
  '.ape',
  '.gp',
  '.gpff',
  '.fa',
  '.fasta',
  '.fna',
  '.faa',
  '.seq',
];

/** The extensions of SnapGene's binary formats. */
export const SNAPGENE_EXTENSIONS = ['.dna', '.prot', '.rna'];

/** `file_handlers[0].accept`: a double-clicked file opens in the app. */
export const FILE_HANDLER_ACCEPT: Record<string, string[]> = {
  'text/plain': TEXT_SEQUENCE_EXTENSIONS,
  'application/vnd.snapgene': SNAPGENE_EXTENSIONS,
};

/** `share_target.params.files[0].accept`: MIME types, then extensions. */
export const SHARE_TARGET_ACCEPT: string[] = [
  'text/plain',
  'application/vnd.snapgene',
  'application/octet-stream',
  'application/gzip',
  'application/x-gzip',
  ...TEXT_SEQUENCE_EXTENSIONS,
  '.txt',
  ...SNAPGENE_EXTENSIONS,
  '.ab1',
  '.abi',
  '.fastq',
  '.fq',
  '.gz',
];
