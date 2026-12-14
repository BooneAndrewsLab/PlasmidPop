# 160. Secondary PCR products from partial annealing sites

Issue #364, built 2026-12-02. Follow-up to #351, where a designed pair gave
a second band the specificity rule had not seen. #351 was closed by making
the designers use `pcr`'s own annealing rule (`annealsElsewhere`, item 124).
That rule is a length rule: 15 or more 3′ bases, two mismatches at most. A
primer is held down by less, so a pair the designers call specific and
`pcr` gives one band for can still prime elsewhere. This item adds a check
for that. It is a report: it changes no site, no product and no design that
`pcr`, `annealsElsewhere`, `findPrimerBindingSites` or the designers give,
and the `requireSpecific` rule is as it was.

Code: `src/core/primers/secondary.ts` (the scan and the products),
`secondary.oracle.test.ts` (the reference scan), `secondary.test.ts` (known
cases), the `secondaryProducts` request of the analysis worker,
`src/app/components/secondaryProducts.ts` (the hook and the wording),
`SecondaryReport.tsx`, and the three panels that show it: `PrimerCandidates`
(Results), `CloneCheckPage`, `PcrPanel`. `Gel` learnt to draw a lane's
secondary bands.

## What a partial site is

A gapless alignment of the primer's 3′ end on either strand:

1. the last `exactThreePrime` bases pair exactly;
2. walking back from there, the annealed part is the longest stretch that
   ends on a pair and holds at most `maxMismatches` mismatches, and it is
   at least `minAnneal` bases;
3. the duplex of that part with the template strand under it has a ΔG at
   or below `maxDg`.

Steps 1 and 2 are `findAnnealingSites`' own walk with looser bounds, so the
index of 3′ anchors (`buildAnnealIndex`, item 56) serves this scan as it
serves `pcr`'s. Step 3 is `dimerEnergy` (item 124) of the primer's annealed
part against the template strand it lies on: the model the hairpin and
dimer checks already use, which scores a mismatch as the interior loop it
makes. No new thermodynamics is introduced and no parameter of the model is
touched. A site that `pcr`'s rule primes at is always kept, whatever its
ΔG, and marked `standard`, so the products are those of every site either
rule finds and the `standard` ones are exactly what `pcr` draws.

A product is a site priming rightwards and one priming leftwards, facing
each other, with at most `maxProduct` bases from one primer's 5′ end to the
other's. One primer may make both sites. On a circle the two always face
each other one way round, so back-to-back sites give the long product, as
in `pcr`; two sites on top of one another (each 3′ end inside the other's
annealed part) give nothing. Coordinates are 0-based half-open, unrolled
past the origin as everywhere else; a site is identified by its 3′ end
(`threePrimeEnd`), which is how the wanted product of a designed pair is
told from the others (`isIntendedProduct`).

Ambiguity codes: a primer's code pairs as in `findAnnealingSites` and takes
the template's base for the ΔG. A template N pairs only with a primer N in
the walk and with nothing in the ΔG, which errs towards not reporting.

## The thresholds

Named constants, `SECONDARY_DEFAULTS`. Measured on `ridiculousbuild` with
ad-hoc scripts (not committed), seeded.

| Constant          | Value        | Why                                                                                                      |
| ----------------- | ------------ | -------------------------------------------------------------------------------------------------------- |
| `exactThreePrime` | 5            | `pcr`'s own anchor (`ANNEAL_DEFAULTS`). The two rules then differ only in what holds the rest down.      |
| `maxMismatches`   | 4            | A bound on the walk; ΔG is the test. Raising it to 5 changes the chance rate by a fifth, see below.      |
| `minAnneal`       | 10           | A floor of its own: a G/C-only 9-mer can score under −11, and nine bases are not taken to hold a primer. |
| `maxDg`           | −11 kcal/mol | See below.                                                                                               |
| `maxProduct`      | 5,000 bp     | See below.                                                                                               |
| `maxProducts`     | 12           | `pcr`'s own cap on what is listed.                                                                       |

**`maxDg`.** Three measurements placed it.

- _What a perfect 3′ match is worth._ `dimerEnergy` of random k-mers with
  their complements, 300 each, median (range): k = 10, −7.5 (−11.5 to
  −3.3); 12, −9.7 (−15.3 to −4.3); 13, −10.8 (−16.8 to −6.0); 15, −12.8
  (−19.7 to −6.6); 18, −16.0. A designed primer at its own site: −22.3 to
  −20.2, median −21.1 (610 sites of the 305 pairs below).
- _What chance gives._ 1,000 random primers of 18 to 25 nt on 200 kb of
  random template (400 kb of strand): 75 partial sites that `pcr`'s rule
  does not find at −11, that is one per primer in 5.3 Mb of strand, or
  0.4 % of primers on a 10 kb plasmid. (`pcr`'s own rule found 140 chance
  sites in the same run, so the check adds about half again to what
  `pcr` already calls a site.) From a first run with 200 primers, sites per
  primer per 400 kb at `maxMismatches` 4: 0.57 at −9, 0.21 at −10, 0.07 at
  −11, 0.04 at −12, none at −13; at −11 the figure is 0.045, 0.060, 0.070
  and 0.085 for 2, 3, 4 and 5 mismatches.
- _What designed pairs do._ `designPrimers` with default settings, five
  pairs for each of six targets on pUC19 and ten tutorial plasmids (0.5 to
  2.9 kb), 305 pairs. Pairs with any product but the wanted one: 6 at −9,
  0 at −10 and below (`maxMismatches` 4). The strongest unwanted products
  sat at −10.0, −10.0, −9.8, −9.5.

−11 is a perfect 3′ match of 13 or 14 bases of even composition, about
half of a designed primer's own site, one step below where designed pairs
on these plasmids start to light up, and rare by chance on a plasmid. −10
would also have passed the designed-pair test, with three times the chance
rate and no margin; −12 asks for 14 or 15 perfect bases, which is `pcr`'s
rule again. The
second site of #351's pair scores −10.0 here (20 bases, 4 mismatches). It
is a `standard` site, 15 bases with two mismatches by `pcr`'s rule, so it
is reported regardless; the ΔG rule alone would have missed it by a
hair, which is the honest size of the uncertainty in this number.

**`maxProduct`.** A circle pairs every forward site with every reverse
one, so the cap decides how often a stray site becomes a band. The
extension time of a run is set for the wanted product, and a weakly primed
long product is doubly disfavoured. 5,000 bp is Taq's routine reach in
item 36. A caller that knows a longer wanted product passes its length
(`secondaryReach`), since that is copied in the same extension time: the
Results and Clone check pages pass the pair's product length, the PCR
panel the longest product `pcr` lists, not past the polymerase's reach.

**What the number is not.** ΔG at 37 °C and 50 mM Na⁺ of one duplex is not
a yield. The check says where a primer could be extended; how much product
that makes depends on annealing temperature, polymerase, cycles and
template amount, none of which the app knows. The guide says so.

## The reference (the open question of #364)

Primer3 has no such check, and neither Biopython nor pydna scores partial
sites with a nearest-neighbour model, so there is no tool to record answers
from. Settled as the issue suggested:

**A scan of every window as the oracle of the indexed scan.**
`secondary.oracle.test.ts` writes the definition above the slow way and
shares no search code with `findPartialSites`: every 3′ position of both
strands is tried; the bottom strand is read by reverse-complementing the
whole template instead of the primer; positions are plain modular
arithmetic instead of `foldPosition` and the anchor index; pairing is its
own table of the IUPAC codes instead of `codeMask`. The two must agree
exactly, site for site (strand, start, annealed length, mismatches, ΔG,
`standard`), on:

- random templates of 40 to 1,500 bases, linear and circular, with damaged
  copies of the primer planted in them (short clean 3′ ends, long copies
  with a few or many mismatches, some under the anchor, some across the
  origin): 200 rounds, 876 sites, 102 of them partial only;
- other bounds than the defaults, drawn at random (142 sites);
- tandem repeats, base runs, a palindrome, templates shorter than the
  primer, sites ending at a line's tips (873 sites);
- ambiguity codes in primer and template (67 sites).

The products have their own slow version (the circle unrolled three times,
the nearest copy of each reverse site taken) compared on 150 planted
templates (312 products) and on two sites slid over each other a base at a
time on a small circle, through apart, overlapping, on top of one another
and back to back (186 refusals, 92 products).

Only `dimerEnergy` is common to both sides. That is deliberate: the model
is item 124's, validated there against Primer3, and is not what this item
adds. What the oracle proves is that the indexed scan finds exactly the
sites and products the definition says, wraparound and strands included;
it does not prove the definition predicts a gel. Four hand-made faults were
tried against it before it was trusted (the "on top" bound off by one, the
`standard` exemption dropped, the reverse strand's target not
complemented, tails left out of the length): each failed at least one test,
the first only after the sliding-sites case was added.

**Known cases** (`secondary.test.ts`):

- The pair of #351 on the ligation tutorial's clone: the 1,310 bp band the
  forward primer makes with itself is reported, beside the wanted 363 bp
  one, and the `standard` products are exactly the bands `pcr` draws.
- pUC19 (L09137) with the forward primer's last 14 bases written on the
  other strand at 1,500 and the bases before them changed: `pcr` gives one
  band, the check adds one of the predicted size (1,122 bp); with 9 bases
  it adds none; with 12 it is kept or dropped by `maxDg` alone.
- The same on the circle renumbered from four origins, and cut open
  between the sites.
- Designed pairs on pUC19 and pLig-Vector stay quiet: a slice of the
  305-pair measurement, which is too slow to run on every push.

**Not done: published double bands.** The issue asked for a few published
cases as fixtures. None is committed. A fixture needs the template and
both primers from a paper that shows the second band and says where it
comes from, in a sequence that may be redistributed (third-party data
policy), and it would test the definition, not the code. I did not find
one I could verify to that standard in this pass and did not want to
commit a case from memory. #351's is the one bench-relevant case on file.
Worth an issue of its own; candidates are best taken from the lab's own
gels.

## Where it shows

- **Results** (primer workspace): the selected pair's detail says "No
  secondary product predicted on this document." or lists each product.
  The wanted product is left out by its two 3′ ends; everything else is
  listed, `standard` or not, since Results draws no gel of its own.
- **Clone check**: the same line in the selected pair's detail, on the
  clone, which holds the vector backbone. Products `pcr` already draws are
  in the pair's bands and are not repeated; the others are added to the
  Clone lane as secondary bands. The empty-vector and flipped lanes are not
  scanned: the backbone is all in the clone, and a second scan per lane
  would mostly repeat it.
- **PCR panel**: under the product list, a warning for each product `pcr`
  does not list, and the gel draws them. Nothing is said when there is
  none, as the panel says nothing of dimers when there are none. A
  secondary band is not a product to show, shelve or open.
- **Gel**: `GelLane.secondary` names the lengths that are secondary. A
  band made only of those is drawn with its fill at 0.45 of its brightness
  and a full-strength 1-unit outline dashed 4 on, 2.5 off (#496: at 0.6
  opacity on the whole rect, with a 0.5 outline dashed 2/1.5, the dashes
  were lost on a 3.4-unit band; only the fill is dimmed now, the slab is
  dark in both themes). A line under the gel with a swatch explains the
  dashes when any lane has one. The band is named "predicted secondary product" on hover and "(secondary)" in
  the gel's accessible name, and is not a button.

Wording of a product: `1,310 bp: Forward → 3,230–3,253 (24 of 24 nt, ΔG
−22.5) and Forward ← 1,075–1,094 (20 of 24 nt, 4 mismatches, ΔG −10.0)`.
Every report ends by saying that only this document is searched and that a
genome needs Primer-BLAST (#298's link is beside it on Results).

No analytics event: the check runs by itself, and item 38 catalogues
actions the user takes.

## Where it runs

`docs/perf-notes.md` has the numbers: 0.2 ms for a pair on pUC19, 0.6 ms at
10 kb, 2.6 ms at 50 kb once the template is indexed (10 ms the first time),
11 ms and 42 ms at 200 kb. `pcr` itself runs in a memo in its panel at 2 ms
for a plasmid and 11 ms at 50 kb (item 36). So `useSecondaryProducts` scans
a template of up to `SECONDARY_INLINE_LIMIT` (50,000 bases) in a memo, at
once, and sends anything longer to the analysis worker
(`secondaryProducts` request, cancelled when the primers or the document
change), showing "Checking for secondary products…" meanwhile. The design
of pairs was and stays in the worker; this is only the report on the pair
selected.

An all-worker version was built first and given up. Every panel test that
renders a pair then gets a state update after it returns, and the
act-warning budget (#324) is not to be raised. More to the point, a
plasmid's answer would flicker through "Checking…" for a scan that takes a
fifth of a millisecond.

## Left open

- Published double-band fixtures, above.
- The Results table has no column for it; the warning is in the detail of
  the selected pair. A column would need a scan of every pair on every
  design (cheap) and a place in a table that is already wide.
- A secondary product is not drawn on the map. The sites are in the
  warning's text; a preview would need the PCR panel's product index to
  tell two kinds of product apart.
- The cloning-end designers' `notSpecific` advice (item 108) still counts
  whole-annealing-part sites only.
- The batch page's pool check does not run it.
