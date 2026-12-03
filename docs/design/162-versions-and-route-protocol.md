# 162. Named versions and a route protocol

Steps 1 and 2 of #365 (cloning routes), as #479 and #480. Step 3, plans that
pin to a version, is #481 and is not built here; what these two steps settle for it is at
the end.

#365 was written before items 5, 51, 22 and 78 were read, and reading them
changed both steps. A user-named snapshot already exists: a History step can
be named (#4, item 5), a named state outlives the 200-step limit and is the
last thing the stored history's budget gives up (item 51). And **Protocol…**
already walks the whole lineage, not one level, and lists each oligo once
(item 78). So neither step starts from nothing, and neither adds a data
model. What each adds is below.

## 1. Named versions (#479)

**A named version is a named state of the History.** No second kind of
snapshot, no store of its own: a tag that lived beside the history would
have to answer every question item 51 already answers for a named state
(when it is written, what a reload brings back, what the budget drops, what
**Remove** deletes), and could then disagree with it. The panel keeps its
words (**Name…**, a named state); the guide says a named state is a version
of the document, which is what the new actions make of it.

What was missing for a name to work as a version something else can refer to:

- **A name is no longer lost with the redo steps.** `History.push` discarded
  every undone step, named or not: name a state, undo past it, type, and the
  version was gone without a word. A named step leaving at that end now goes
  into `kept` exactly as one leaving past the limit does, so it is listed
  below the steps, can be brought back, and is stored. `kept` was "oldest
  first"; it is now in the order the states left the steps, which is all the
  codec relies on (it gives up `kept[0]` first). The heading under the list
  becomes **Named states no longer in the list**.
- **Open as a new document** (any row, named or not): the state in a tab of
  its own, named after the document and the state (`pUC19-GFP (v2)`,
  `pUC19-GFP (step 12)`), with no file behind it and a history of its own. A
  jump moves the document, and **Bring back** adds a change; neither lets
  the two be looked at side by side or the old one be used as a part. It is
  an unkept document (item 110) until edited, renamed, downloaded or kept:
  the program made it from something the browser still holds.
- **Compare with now** (any row but the current one): the review that
  **What changed** shows for one step, of that state against the present.
  **Mark changes since this** stays for marks in the views.
- **A named state shows its checksum**, the short form the status bar and
  the Made from tree show, in full on hover. That is the thing a route can
  point at: a name is what the user called it, the checksum is which
  molecule it is. Worked out for named states only, once per state (states
  are immutable; `cachedChecksum`).

### What happens to a version when the history is trimmed (#365, question 5)

The history has three ways of shedding states, and a named state survives
the first two:

1. **The 200-step limit** (old end): kept, since #4.
2. **A new change after an undo** (redo end): kept, since this item.
3. **The stored copy's 4 MiB budget** (item 51): named states are what it
   gives up last, after the steps and both baselines. Only on a document of
   megabases can that be reached; a plasmid never is.

A version goes for good when its name is cleared or it is forgotten, when
the document is removed from the browser, or under (3). Nothing else trims
one, and nothing renumbers or moves one: the state under a name is
immutable, so its checksum cannot change.

### Does a version resolve to a sequence (#365, question 1)

Yes, in the browser that holds the document. Item 51 stores a named state
with the history: as a delta inside the stored window, whole outside it. So
a pin to a named version can be opened as long as the document is stored
here and the name stands. Item 22's stored origin is the other stored
ancestor, and stays out: it is the file a working copy came from, which the
user can open again as itself.

**Finding one by checksum.** Item 52 looks a lineage's molecules up in the
open tabs and in the stored documents' indexed `checksum`, and left the undo
history out because hashing 200 states per document was too much. Named
states are few and chosen, so they are now looked in:

- **Open tabs:** the named steps and kept states of every tab's history,
  from the cached checksums.
- **Stored documents:** a multi-entry index, `versions`, on the `documents`
  row (Dexie version 15): the checksums of the document's named states,
  written with every save that writes the history. The upgrade adds the
  index and rewrites no row, so it cannot fail on a row and costs nothing;
  a document that already had named states is found once it is next saved
  (any change to it or its history). Decoding every stored history in an
  upgrade to fill the field in was the alternative, and is the kind of
  upgrade that can strand a database.
- A tab's present wins over a stored document, which wins over a named
  version: the first two are the molecule as a document of its own.
- **Open** on a version opens it as a new document, as above. If the stored
  history no longer has the state (the budget dropped it, or the row does
  not read), it says so and the document is not opened in its place.
- Every undo state is still not hashed. A pin to an unnamed intermediate
  state does not resolve; naming is how the user says a state is worth
  keeping, and step 3 should name the state it pins rather than ask for
  more.

### Edited since, made actionable

The root of the Made from tree said **edited since** and left it there. It
now has **What changed**: the molecule as made against the document now, in
the same review. The as-made state is looked for in the document's own
history by the root's checksum: named and kept states first, then the
steps, oldest first, of the root's length and topology only, and no more
than 4 Mb of bases hashed in one search (a megabase document checks its
named states and a few steps, not two hundred). Usually it is the row the
history starts from, or the first step for a mutagenesis. Not found (the
steps went past the limit, the document was read from a file), it says the
version as made is not in this history, and nothing is guessed.

Found on the way: the tree called a root with no checksum **edited since**
(a SnapGene history, which keeps none), though `editedSinceMade` already
answered false for one. It now reads **this document**, and has no
**What changed**.

### What does not travel

Versions are not written to GenBank files or share links. A file and a link
carry one molecule; a version is a second whole sequence, a link has a size
limit item 52 already budgets against, and a name is a private note that
would be published by sharing the present. They do travel in a backup
(item 88), which carries the history rows. What a later route would put in a
file is a pin: a checksum and a display name, no bases.

### Usage events (item 38)

`history / open-state` and `history / compare-now`, each named `named` or
`step` (whether the state had a name, never the name); `history /
made-from-changed`, named `found` or `missing`; `made-from-open` gains the
name `version`. A name is user text and is never sent.

## 2. Route protocol (#480)

**Protocol…** stays as it is: one product, its reactions as one list. For a
tree with more than one construct in it, **Route protocol…** beside it
writes the same record as a route (`src/core/cloning/route.ts`):

- **A stage is a construct made and checked before the next step uses it:**
  the document itself, and every circular molecule in the tree that a
  reaction made. Linear intermediates (a PCR product, a fragment) belong to
  the stage that uses them. Stages come out parents first, so each one's
  inputs are leaves or the products of stages above it. A tree with one
  stage has no route, and the button is not shown.
- **A molecule made once is a stage once.** Two branches that name the same
  molecule (the same checksum) share the stage; the flat protocol lists its
  reactions twice.
- **Each stage has its reactions**, from the per-product code
  (`protocolStepFor`, factored out of `collectSteps`), **and its own
  diagnostic digest**
  (`diagnosticDigests`) when the browser holds that exact molecule: an open
  tab, a stored document or a named version, matched by checksum as the
  tree's **Open** is. The lineage holds no sequences, so a stage nobody
  holds gets a sentence saying its bases are not in this browser and no
  digest can be suggested, with its checksum. A molecule without a checksum
  (SnapGene's histories keep none) says that instead. Nothing is invented:
  no digest from a sequence rebuilt by re-running the reactions, which would
  need every leaf and would be a simulation presented as a record.
- **An input edited after it was made** (an `edited` node) is named as such
  in the stage that uses it: the record does not say what the edit was, and
  the stage that made the molecule describes it as made. **A pruned branch**
  (`elided`) is a caveat, as in the protocol.
- **One oligo list for the route.** Identical bases are one oligo, under
  the first name the record gives them, and the reactions call it by that
  name everywhere. Two different oligos under one name (every PCR's
  `Forward`) are told apart by the product they make (`Forward (GFP PCR)`),
  numbered if that is still not unique. Names are derived from the record
  alone, in tree order, so the same record gives the same names every time.
- **The last stage is the document**, with what the protocol gives it: the
  wrong-clone lanes and the colony PCR check, and the caveat when it has
  been edited since it was made.
- **Delivered as the protocol is:** the same dialog (`ProtocolDialog` with
  `route`), previewed in the sandboxed frame, downloaded as HTML or
  Markdown (`<name>_route.html`), on the same block model. The stored
  documents and versions the stages need (`routeStageChecksums`, so only
  those) are read when the dialog opens (`persistence.loadHeld`); until
  they answer, and where they do not, a stage reads as not held.

Usage event: `cloning / route-protocol`, named `html` or `md`.

Not done: stages for the Bench product dialog (it opens **Protocol…**; a
product still on the Bench is one stage of whatever is open); a merged
order list across several routes (the batch protocol of item 141 does that
for constructs).

## What this settles for step 3 (plans that pin)

- A pin is a checksum plus a display name; a named version is what makes
  one resolvable, and only in the browser that holds the history.
- Trimming does not move or drop a named version except under the size
  budget on very large documents; a plan must cope with "not in this
  browser" anyway, as the tree does.
- Derived products (question 2) are still not documents. The route protocol
  deliberately does not recompute them; a plan would have to.
- Open: how staleness is shown (3), the size of a plan in a link (4), and
  the name (6: route, not plan).
