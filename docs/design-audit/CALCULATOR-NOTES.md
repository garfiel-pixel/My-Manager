# Calculator implementation notes

Detailed rationale preserved from calculator-page.js. Each section is referenced beside its implementation.

## MAT-1 (REFINEMENT-DIRECTIVE-2026-10-24): ITEMISED MATERIALS

The owner asked the drywall question: the lump material rate for a trade
covers several things ("Boards, studs, tape, screws") and the user cannot
see or edit them. This is the per-trade list the "Itemise materials"
setting row splits that lump into.

EVERY quantity is an allowance per ONE unit of the priced work (m2, m3, m
or each, per the trade), so the split reconciles at any size the user
types - which is what the T-ACC gate proves. `rule.per` supports
`perimeter` (the run around typed dims), `piece` (the count of a size)
and `fixed` (a whole-job line) for a trade that needs them; the shipped
allowances are all per-unit for the reason above.

Prices are PLANNING ALLOWANCES in US dollars - the same currency the model
rates are quoted in (rule N3: never charge USD as local money; with no
exchange rate the price shows blank and the line is not priced).
`primaryShare` is DERIVED, never guessed: it is 1 minus the accessory cost
per unit over the trade rate, so the itemised total equals the lump at the
default prices and the split can neither invent nor lose money.

## MAT-1 helpers

The saved accessory store: { '<work>|<id>': { on, qty, price } }. One flat
map keyed by BOTH the trade and the line, so editing drywall's screws and
then pricing a wall do not overwrite one another. The user's own lines live
under '@<work>' as an array. An absent entry means "the planning allowance,
switched on" - which is what every estimate saved before this wave carries.

## W2 2026-10-01: COMPANION WORK SUGGESTIONS (the punch-list reality)

Pricing one trade usually implies others (a wall needs lining out, clearing
and carting away; a fence needs the line debrushed). PURE: each suggestion
derives its quantity from the SAME state - no re-typing. Suggestions are
one-tap adds to the bill; nothing is ever priced silently.

MAT-2 (REFINEMENT-DIRECTIVE-2026-10-24 section 4) adds the RELATED TRADES
from the directive's table: a wall gets painted and skirted, a tiled floor
gets a screed, a roof gets gutters and fascia. The materials each rate hides
(lintels, damp-proof course, reinforcement, masking, membrane) are the MAT-1
line list instead - see the material chip in renderCompanions.

## E3 (plan v2 Phase 1): RATE-ENTRY UNIT ADAPTER

The engine's math is metric (m2, m3, m, t, L, each). A work item may
declare the unit its RATES are quoted in (a book-style sheet speaks yd2,
ft2, ft run, lb, dozen). The factor converts a per-entry-unit rate into
a per-engine-unit rate - the math stays metric underneath, exactly as
dimension entry already does. Values: how many ENTRY units make ONE
engine unit (entry-per-engine), because cost = qty(engine) x rate x
(entry per engine): 2204.62262 lb per t; 1/12 dozen per each; 1.19599005
yd2 per m2 (1/0.83612736); 10.7639104 ft2 per m2; 3.2808399 ft per m;
1000 kg per t. Items without a runit convert 1:1, so every trade whose
rates are typed in the engine unit prices exactly as before.
AUDIT FIX (human audit, 2026-10-02): the first cut carried the m2-per-
entry sizes (0.836..., 0.0929..., 0.3048, 0.001) which UNDERPRICED any
rate quoted per yd2/ft2/ft run/kg by 16-99% - a $5.50/yd2 mesh rate
priced $4.60/m2 instead of $6.58/m2. Only lb and dozen were right, so
only the mesh golden case moved with the fix.

## W2 (owner 2026-09-30): ELEMENT INSTANCES - measure by element

Instead of one generic L x W, dimension-driven trades take repeated named
rows ("Wall 1" x2 identical, "Wall 2") - the add-a-wall pattern. Rows sum
through the trade's OWN q() formula (same conversions as typed dims), so
block counts, waste and piece pricing all still apply. A total-override
field ("type the total instead") bypasses rows when the sum is known.
---- E2 (plan v2 Phase 1): VARIANT ENGINE --------------------------------
One work item, many priced versions (block 6 vs 8 inch, pipe by
diameter, scaffolding by height band): an optional variants list on a
WORK entry, each { id, label, rate: {mat, lab}, runit? }. The form shows
ONE selector; the active variant's rates feed the model prefill and the
engine fallback. A legacy save (or a state with no variant) resolves to
the FIRST variant, whose rates must equal the pre-conversion model - so
old recalls reproduce the same total (Phase 1 exit gate). Phase 2 fills
the real book variant sets from the official sheet; no invented numbers.

## E3 companion (owner directive 2026-10-01): UNIT-SLIP GUARD

"Flag any dimension outside a plausible band for that item and ask 'did
you mean 150 mm?'" - the classic slips are a metric thickness typed as
metres (0.15), inches in a millimetre box (6), feet in a metre box, or
a wildly large count. PURE: returns [{ field, msg, fix }] - empty on
plausible input; the 45 golden cases must ALL pass with zero flags
(zero false positives). A flag explains itself and offers a one-tap
fix; nothing is ever changed silently.

## MAT-1 (REFINEMENT-DIRECTIVE-2026-10-24): THE ITEMISED MATERIAL LIST

The drawer behind the "Itemise materials" setting row. Every line is
editable (quantity and price), every line has its own switch, and the
quantities come from the ENGINE's own context (r.accCtx), never from a
second derivation here - two copies of the same arithmetic is how a screen
and a total start disagreeing.

## Owner 2026-10-12 (G1): the headline follows the split

Editing either side of the split recomputes the all-in HEADLINE straight
away (all-in = material + labour), and a sum that no longer equals the
book's own figure drops the prefill marker - so the line then reads as
the user's rate, never as the published one. A sum that still equals the
book's figure LEAVES the marker alone, so an untouched split keeps the
"came from a published book" note.
Both functions write .value programmatically, which fires no input event,
so they can never call each other into a loop.

## Owner 2026-10-12 (G1): the split is a FORM-layer view, not book data

The published book publishes ONE figure, so there is no stored material/labour
pair to show. The breakdown under the all-in headline is derived HERE,
only while the all-in basis is chosen, from the trade's own mat/lab share
(matShareFor) of that headline: mat = headline x share, lab = the REMAINDER,
which is what makes the two sides add up to the figure above them exactly,
at any figure and on any row.

DELIBERATELY not inside bookPayload: a split stored in the book would
travel through modelRatesFor into the MEASURED basis too and re-price every
covered trade away from its WORK model. Measured pricing must keep working
exactly as it did before this feature - which is why a value this function
wrote is dropped again the moment the basis leaves all-in.

Untouched is decided by ADDING THE TWO SIDES UP, never by a remembered
marker: a snapshot recall restores the values without any bookkeeping, so
a marker-based test leaves a stale pair on screen that nothing can ever
re-derive. If the pair already adds up to the headline it is a split of
that headline (the user's own edit stays, because their edit re-derives
the headline first - see syncAllinFromSplit). If it does not, the pair is
stale and gets re-derived.
