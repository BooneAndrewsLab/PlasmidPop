# 166. Folders in Browse all files (#491, stage A)

Asked (#491, point 1): after a long project (a cloning series, a library of
parts) Browse all files is one flat list. The issue left open whether a
document has one folder or free tags. Decided: **plain folders, one per
document.** Tags overlap and need a way to say "all of these", plain folders
read at a glance, and a document can still be found by search. The rest of
#491 (range select, bulk actions, ZIP) is later stages; this item is the
folders only.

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
screen. Folder-level Keep, Remove and Open all are a later stage of #491.
