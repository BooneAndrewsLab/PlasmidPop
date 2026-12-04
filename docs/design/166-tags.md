# 166. Tags, selection and bulk actions in Browse all files (#491, stages A to C)

Asked (#491, point 1): after a long project (a cloning series, a library of
parts) Browse all files is one flat list. The issue left open whether a
document has one folder or free tags. Stage A first built **plain folders,
one per document**, on the argument that tags overlap and need a way to say
"all of these". That was reversed before any release: a plasmid is a part
_and_ belongs to a project, which one folder cannot say, and "all of these"
is cheap to say (the chips combine with AND, below). **A document carries
several tags.** Stage A (the first sections) is the tags, stage B selection
at scale and the actions on a selection, stage C group actions and filters.
Folders were only ever in the development build, which is why Dexie 17 reads
them rather than dropping them (see Storage); no release shipped them.

## What a tag is

A name on the stored document: `tags?: string[]` on `StoredDocument` and on
`StoredSummary`, absent (never an empty array) for a document with none,
which is **Untagged**. There is no tags table. Rename and delete find a tag's
documents by a multi-value index on the field, which is cheap, and a tag
exists exactly while it is on a document. The cost: an empty tag cannot be
kept, so "New tag…" exists only inside Add tag… (name it and put it on the
ticked documents), and taking the last document off ends the tag. A table
would have allowed empty tags at the price of a second place that has to
agree with the documents on rename, delete, backup and restore; the user
asked for a note about storage, not a taxonomy to build in advance.

A tag is a note about this browser's storage, like a name in History. It is
**not** in the GenBank text, a download or a share link (`documentRow` writes
it to the row only, and the document model does not know it), and a document
opened from a file starts Untagged. It does survive saving: `write` passes the
existing row's tags on, so an autosave or a rename does not untag anything.

Tagging does not touch `updatedAt` or `kind`: it is not an edit, so "Last
updated" keeps meaning the last time the content changed, and an unkept
document stays unkept (and still goes after its 30 days).

Names (`src/storage/tags.ts`, pure): white space is folded and trimmed, 60
characters at most, an empty name is no name. Two names that differ only in
case are the same tag (`resolveTagName` gives the spelling already there), so
"parts" cannot make a second "Parts". A document has **at most 20 tags**
(`MAX_TAGS_PER_DOCUMENT`; a count that keeps a row of badges readable and a
document's index entries bounded). Adding to a document that is full leaves it
out and the toast says how many were left out; when no document can take the
tag nothing is held and the status line says so. The tags of a document are
kept **sorted by name** (numbers in names as numbers, case not told apart), not
in the order they were added: the order then does not depend on history, an
Undo that writes a list back writes the same list, and two documents with the
same tags compare equal. `normalizeTags` is the one place that makes a list
storable (names normalised, one of each case, the first 20, sorted); backup
restore and the Dexie upgrade both go through it.

## Storage

Dexie **version 17** replaces the `folder` index with a multi-value `*tags`
index on `documents` and on `summaries`, with an **upgrade function**.
Version 16 (the stage A build: a single `folder` string, indexed) never
shipped in a release, but the maintainer's browser holds folder data from it,
so the upgrade migrates and does not drop: on both tables, a row with a
`folder` gets `tags: [folder]` (through `tagsOfRow`, so the name is
normalised, and a blank one gives no tags) and loses the `folder` field; a row
without one is untouched. Version 16 stays declared in `db.ts` so Dexie can
upgrade from it. The text of a document is not read or changed, and no time
moves. `tags.persistence.test.ts` builds a real version 16 database (and a 15
one) in fake-indexeddb, opens it with the app's `PlasmidPopDb`, and checks the
tags, the absence of `folder` from both tables and from the schema, and that
the multi-value index answers.

Repository, all inside one transaction over the row and its summary, like
every other place that writes both (item 111): `changeTags(ids, change)` is
the primitive (the tags each document has go through `change`, only those that
changed are written, and the tags they had are given back, which is what an
Undo needs); `addTag`, `removeTag`, `renameTag`, `deleteTag` and
`assignTags([id, tags][])` (what Undo does with what `changeTags` gave back)
are built on it. `withTag(tag)` finds a tag's documents by the index with
`equalsIgnoreCase`, so a backup that brought two spellings of one tag still
renames or deletes both. A document left with no tags has the field taken off
both rows.

## Undo

Tagging follows Remove: made at once, with a toast and an Undo for
`REMOVAL_HOLD_MS`. It shares the toast stack and the `held` map of
`removeStoredWithUndo` (#322), as an entry with a `revert` and no ids, so the
stack, the fold and Undo all work unchanged. The difference is that a removal
is only marked until its hold ends, where a tag change is written first and
Undo writes the previous tags back (`assignTags`, each document going back to
its own list). Add tag, Remove tag, Tag family and Delete tag are all held the
same way, so deleting a tag by mistake is one click to undo. Rename tag has no
Undo: renaming it back is the undo. The fold's text still says "earlier
removals", which is slightly off for a tag change; they rarely pile up past
three.

## Backup and restore

The tags are a field of the document row, and a backup carries rows as they
are, so they travel with no change to the format: `BACKUP_VERSION` stays 1
(the field is optional both ways: an older build restoring a newer backup
keeps the unknown field on the row and ignores it, and a newer build
restoring an older backup finds none, which is Untagged). Restore reads the
tags through `tagsOfRow`: `tags` goes through `normalizeTags`, so a value that
is not a usable list (wrong type, blank names) is Untagged rather than a
rejected document; a row with no `tags` but a **`folder`** (a backup made by
the stage A development build) gets that folder as its one tag, and the
`folder` field is not written. A backup with neither restores untagged.
Restore keeps its rule of replacing a local document only with a strictly
newer copy, so a document whose local copy is the same or newer keeps the tags
it has here, whatever the backup says: a tag is not an edit, and adopting the
backup's would undo a deliberate change. The guide says so.

## The panel

`BrowseFilesDialog`: a row of toggle chips (the type filter's look) shown once
a tag exists: **All**, **Untagged** and each tag, with counts of the whole
library. Clicking a tag chip toggles it, and the chosen tags **combine with
AND**: a document must carry every one (`filterByTags`, `toggleTagInFilter`).
**Untagged** replaces any tags chosen (a document with no tags cannot carry
one) and a second click is All; **All** lets go of everything. A chosen tag
that has gone (deleted, or taken off its last document) is left off the choice
(`effectiveTagFilter`) so the rest still narrows and there is never an empty
list with no way back. With **exactly one** tag chosen, Rename tag and Delete
tag appear (with two chosen "which one" has no answer; unchoose one); rename is
the in-place field used for documents, and the tag stays chosen under its new
name. **Add tag…** is a native select (each tag, New tag…) and **Remove
tag…** another (the tags on the ticked documents, each with how many of them
carry it), accessible and the same on a phone; New tag… swaps its select for
the in-place name field. Changing the tags in view clears the selection, so a
Remove selected cannot reach documents the filter has hidden. Add tag and
Remove tag **keep the ticks**, unlike stage A's Move: a move took documents out
of the view they were ticked in, but a tag is added or removed on the same
documents, and putting two tags on one selection is the common case. (The rule
that `chosen` is the ticked rows of what is shown makes a tick on a row an
action hid harmless.) Rows show their tags as quiet badges, except the tags
chosen in the filter, which every row in view has. Products grouped by parent
still group, within the documents in view; ticking a group ticks all of its
documents in view, so Add tag puts a made-from family under one tag.

Not done: drag and drop (the selects are the route, which also works on a
touch screen), and tags on Recent files and the Unkept list on the start
screen.

## Stage B: selection at scale and actions on a selection

Asked (#491, points 3 and 4): a count, range select, invert, "unkept" and
"old" selections, Download as ZIP and Open in tabs.

**What counts as selected.** Only rows the panel is showing. Stage A cleared
ticks when the tags in view changed so Remove could not reach hidden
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
does, and changing the tags in view forgets it. The checkbox reads the Shift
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
edits are not missed. Tags are not in the archive (as they are not in any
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
and **Tag family**, shown in the browse panel only (the start screen's
Unkept list passes neither handler, since it has no tags and no cap
messaging). All four act on the group's rows as shown: a search or filter that
leaves two of three products leaves two in every action, the stage B rule.
Open all goes through `capOpen` with `MAX_OPEN_AT_ONCE`, and the button says
"Open first 10 of 14" before the click, as the selection's does (the group has
no separate "left out" line: the label carries both numbers). **Tag family** is one click, so it names the tag itself: the parent's name,
joining an existing tag of that name whatever the case (`resolveTagName`),
then `onAddTag`, which is Add tag with its Undo. The family that is tagged is
the group, i.e. its unkept products in view; kept members of the same family
are rows of their own. Tick them with the Made from filter (below) and Add
tag… when they should come along. The ticks stay, as for Add tag.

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
  none, as a vanished tag is, instead of an empty list with a menu that
  cannot be reset.

They apply after the tags and before search and sort. The tag chips and
their counts, and the "N documents of M" line, still count the whole library.
**Clear filters** (shown while anything narrows) resets the search, the
filters and every tag chosen; the tag part goes through the same path as a
change of tags, which clears the ticks. Changing a filter does not clear
ticks, as a search does not: `chosen` is the ticked rows of what is shown, so
a tick on a filtered-out row waits and nothing acts on it.
