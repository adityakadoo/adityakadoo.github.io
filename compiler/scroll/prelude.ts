/**
 * The inductives every document starts with, written in the language itself.
 *
 *   Unit   `()`, the one value
 *   Void   none; `absurd` eliminates it into any sort
 *   Prod   `A*B`, `(a, b)`, `.0`/`.1` and `.fst`/`.snd`
 *   Sum    `A+B`, `inl`/`inr`, and the case `|`
 *   Sigma  `(a: A)*B` and `(x: A, t)`
 *   True   `true`, a proposition
 *   False  empty; inherits `absurd` from Void
 *
 * They are keywords (§1). A term has syntax for each (see `TermParser`); short constructor
 * names are not kept, except `inl`/`inr` which a sum is written with.
 *
 * Prod and Sigma are structure-like (one constructor, no indices, no recursive fields): their
 * field projections are generated from the named binders, and conversion has structure η.
 */
export const PRELUDE = `Unit_u: Sort_u
  unit = _

Void_u: Sort_u
  _

  absurd<a: Sort_v>: Void_u -> a
    = (x: Void_u) => x.rec<(z: Void_u) => a>

Prod<a: Type_u, b: Type_v>: Type_max<u,v>
  pair: (fst: a) -> (snd: b) -> Prod<a, b> = _

Sum<a: Type_u, b: Type_v>: Type_max<u,v>
  inl: a -> Sum<a, b> = _
  inr: b -> Sum<a, b> = _

Sigma<a: Type_u, b: a -> Type_v>: Type_max<u,v>
  sigma: (fst: a) -> (snd: b fst) -> Sigma<a, b> = _

True: Prop = Unit_0
  true = ()

False: Prop = Void_0
`;
