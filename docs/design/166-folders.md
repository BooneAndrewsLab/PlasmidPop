# 166. Folders, selection and bulk actions in Browse all files (#491, stages A and B)

Asked (#491, point 1): after a long project (a cloning series, a library of
parts) Browse all files is one flat list. The issue left open whether a
document has one folder or free tags. Decided: **plain folders, one per
document.** Tags overlap and need a way to say "all of these", plain folders
read at a glance, and a document can still be found by search. Stage A (this
item's first sections) is the folders; stage B, at the end, is selection at
scale and the actions on a selection.

## What a folder is

A name on the stored document: `folder?: string` on `StoredDocument` and on
`StoredSummary`. There is no folders table. Rename and delete find a
folder's documents by an index on the field, which is cheap, and a folder
exists exactly while it holds a document. The cost: an empty folder cannot
be kept, so "New folder…" exists only inside Move to… (name it and put the
ticked documents in it), and moving the last document out ends the folder. A
table would have allowed empty folders at the price of a second place that
has to agree with the documents on rename, delete, backup and restore; the
user asked for a note about storage, not a tree to build in advance.

A folder is a note about this browser's storage, like a name in History. It
is **not** in the GenBank text, a download or a share link (`documentRow`
writes it to the row only, and the document model does not know it), and a
document opened from a file starts Unfiled. It does survive saving: `write`
passes the existing row's folder on, so an autosave or a rename does not
unfile anything.

Moving does not touch `updatedAt` or `kind`: it is not an edit, so "Last
updated" keeps meaning the last time the content changed, and an unkept
document stays unkept (and still goes after its 30 days).

Names (`src/storage/folders.ts`, pure): white space is folded and trimmed,
60 characters at most, an empty name is no name. Two names that differ only
in case are the same folder (`resolveFolderName` gives the spelling already
there), so "parts" cannot make a second "Parts".

## Storage

Dexie **version 16** adds `folder` to the indexes of `documents` and
`summaries`. No upgrade function: a row with no `folder` is Unfiled, and an
index simply leaves such rows out, so a version 15 database opens with every
document unfiled and nothing rewritten (`folders.persistence.test.ts` builds
a real version 15 database and opens it). Repository: `setFolder(ids, folder
| null)` and `assignFolders([id, folder][])` (both give back what each
document had), `renameFolder(from, to)` (an existing name joins), `deleteFolder`
(its documents become Unfiled; nothing is removed) and `inFolder`. Each
writes the document row and its summary in one transaction, like every other
place that writes both (item 111). Setting a folder to none takes the field
off both rows.

## Undo

Move follows Remove: made at once, with a toast and an Undo for
`REMOVAL_HOLD_MS`. It shares the toast stack and the `held` map of
`removeStoredWithUndo` (#322), as an entry with a `revert` and no ids, so the
stack, the fold and Undo all work unchanged. The difference is that a removal
is only marked until its hold ends, where a move is written first and Undo
writes the previous folders back (`assignFolders` with what `setFolder`
returned, each document going back to its own). Delete folder is held the
same way, so deleting a folder by mistake is one click to undo. Rename folder
has no Undo: renaming it back is the undo. The fold's text still says
"earlier removals", which is slightly off for a move; moves rarely pile up
past three.

## Backup and restore

The folder is a field of the document row, and a backup carries rows as they
are, so it travels with no change to the format: `BACKUP_VERSION` stays 1
(the field is optional both ways: an older build restoring a newer backup
keeps the unknown field on the row and ignores it, and a newer build
restoring an older backup finds none, which is Unfiled). Restore reads the
name through `normalizeFolderName`, so a value that is not a usable name
(wrong type, blank) is Unfiled rather than a rejected document. Restore keeps
its rule of replacing a local document only with a strictly newer copy, so a
document whose local copy is the same or newer stays in the folder it has
here, whatever the backup says: a folder is not an edit, and adopting the
backup's would undo a deliberate move.

## The panel

`BrowseFilesDialog`: a row of toggle chips (the type filter's look) shown once
a folder exists: **All**, **Unfiled** and each folder, with counts. A folder
that has gone (deleted, or its last document moved out) is looked at as All.
With a folder open, Rename folder and Delete folder appear; rename is the
in-place field used for documents. **Move to…** is a native select (Unfiled,
each folder, New folder…), which is accessible and works the same on a
phone; New folder… swaps it for the in-place name field. Changing the
folder in view and moving both clear the selection, so a Remove selected
cannot reach documents the folder filter has hidden. Rows show their folder
as a quiet badge in All and Unfiled. Products grouped by parent still group,
within the documents in view; ticking a group ticks all of its documents in
view, so Move puts a made-from family in one folder.

Not done: drag and drop (the select is the one route, which also works on a
touch screen), and folders on Recent files and the Unkept list on the start
screen.

## Stage B: selection at scale and actions on a selection

Asked (#491, points 3 and 4): a count, range select, invert, "unkept" and
"old" selections, Download as ZIP and Open in tabs.

**What counts as selected.** Only rows the panel is showing. Stage A cleared
ticks when the folder in view changed so Remove could not reach hidden
documents; a search hides documents just as well and did not, so a tick on a
row the search hid was still removed. The selection set still holds those
ticks (they come back when the search is cleared), but `chosen`, which every
button acts on and the count reports, is the ticked rows of `shown`, in the
order the list displays them. "12 of 87 selected" is therefore of the 87
shown. This also gives Open in tabs and the ZIP the order the user sees.

**Pure logic** is `src/storage/selection.ts`: `displayOrder` (the ids in list
order, products of a group where the group is), `idsBetween` (a range, either
way round, the target alone when the anchor is not in view), `invertWithin`
(flips what is shown, leaves ticks outside it alone), `unkeptIds`, `staleIds`
and `capOpen`.

**Shift-click** ticks from the last single row ticked (the anchor, a ref in the
panel) to the clicked row in display order, to the state of the clicked box,
so it unticks a range as well. A group's box does not move the anchor, a row's
does, and changing the folder in view forgets it. The checkbox reads the Shift
key off the click that changed it; a Shift mouse-down is cancelled so the
browser does not also select the text between the rows.

**Select unkept** and **Select not updated in 30 days** add to the ticks
rather than replace them, so they combine. There is **no last-opened
timestamp** in storage: the summary has `updatedAt` only, and opening a
document does not write it (nor should it: "Last updated" means the content
changed, and an unkept document is removed 30 days after it was last
touched). So the age selection is by last update and says so in its tip and
in the guide. Tracking opens would be a write on every open and a Dexie
index; not done, and not needed for the use that matters (clearing out old
unkept products).

**Download as ZIP.** `storedZip` in `src/app/storedZip.ts`, over the existing
`writeZip` in `src/io/zip.ts` (fflate, MIT, already what the backup and the
ZIP reader use), so no new dependency. One GenBank file per document, `.gp`
for a protein as a download of it is named, the file names made safe and
unique by `uniqueFileNames` (taken out of the cloning zip's `constructFileNames`,
which now calls it, so both agree). The text is the stored text (the GenBank
writer's output when the document was last saved), except a document open in
a tab, which is written with `writeGenBank` from the tab's present so unsaved
edits are not missed. Folders are not in the archive (as they are not in any
download) and entries are flat. It is downloaded with `downloadBlob`, never a
kept file handle; nothing is uploaded. The round trip is tested with
`readZip` and `parseGenBank`.

**Open selected in tabs.** `persistence.openStoredMany` calls `openStored` for
each id in order (so a document already in a tab is just activated) and
leaves the first in front. Capped at `MAX_OPEN_AT_ONCE` = 10: the cap opens
the first 10 in display order rather than refusing, because a refusal makes
the user untick by hand to do what the button says; the button's name
changes to "Open first 10 in tabs" and a line says how many are left out
before the click, since once a tab is open the start screen, and with it the
panel, goes away and could say nothing after.

## Stage C: group actions and filters

Asked (#491, points 2 and 5).

**Group actions.** A group (the unkept products of one parent, two or more)
already had Keep all and Remove all, with Remove's Undo. It gains **Open all**
and **Put in a folder**, shown in the browse panel only (the start screen's
Unkept list passes neither handler, since it has no folders and no cap
messaging). All four act on the group's rows as shown: a search or filter that
leaves two of three products leaves two in every action, the stage B rule.
Open all goes through `capOpen` with `MAX_OPEN_AT_ONCE`, and the button says
"Open first 10 of 14" before the click, as the selection's does (the group has
no separate "left out" line: the label carries both numbers). **Put in a
folder** is one click, so it names the folder itself: the parent's name, joining
an existing folder of that name whatever the case (`resolveFolderName`), then
`onMove`, which is stage A's move with its Undo. The family that moves is the
group, i.e. its unkept products in view; kept members of the same family are
rows of their own. Tick them with the Made from filter (below) and Move to…
when they should come along. The moved ids leave the selection.

**Filters** are `src/storage/browseFilters.ts` (pure, tested), behind a
**Filters** button (a count in its label while any is on) so a phone shows
the search and sort first and the menus on request; at phone width each menu
takes a line.

- **Molecule** (DNA, protein) and **Topology** (circular, linear). The issue's
  "plasmid / linear / protein" mixes two axes, since a plasmid is circular DNA
  and a protein is a molecule; they are two menus, the summary having
  `alphabet` and `topology`. A protein has no topology, so a circular or
  linear choice leaves proteins out rather than counting their stored
  `linear`.
- **Last updated** (past day, 7 days, 30 days, older than 30). The summary has
  **no creation time**: `createdAt` is on the row but not in `StoredSummary`,
  and adding it means a Dexie version and a backfill, which is new tracking
  the issue asked not to add. "Past 30 days" and "Older than 30 days" do not
  overlap. The reference time is the moment the panel opened, as for the age
  selection.
- **Made from**: documents sharing a `parentChecksum`, kept and unkept alike,
  listed as "parent (count)" for families of two or more. A chosen family
  whose documents have since gone (removed, or down to one) is looked at as
  none, as a vanished folder is, instead of an empty list with a menu that
  cannot be reset.

They apply after the folder and before search and sort. The folder chips and
their counts, and the "N documents of M" line, still count the whole library.
**Clear filters** (shown while anything narrows) resets the search, the
filters and the folder in view; the folder part goes through the same path as
a folder change, which clears the ticks. Changing a filter does not clear
ticks, as a search does not: `chosen` is the ticked rows of what is shown, so
a tick on a filtered-out row waits and nothing acts on it.
