import { parseScroll } from '../scroll/parse';
import { check } from '../scroll/check';
import { showTerm, normalForm } from '../scroll/term';

const NAT = '$Nat : Type<0>\n  @Nat.zero : $Nat\n  @Nat.succ : $Nat -> $Nat\n\n';
const VEC =
  '$Vec<u> (A : Type<u>) : $Nat -> Type<u>\n' +
  '  @Vec.nil : $Vec<u>(A, @Nat.zero())\n' +
  '  @Vec.cons : A -> &n : $Nat $Vec<u>(A, n) -> $Vec<u>(A, @Nat.succ() n)\n\n';
const EQ = '$Eq<u> (A : Sort<u>) (a : A) : A -> Prop\n  @Eq.refl : $Eq<u>(A, a, a)\n\n';

const cases: [string, string][] = [
  ['U:Type in Type (expect S044)', '$U : Type<0>\n  @U.mk : Type<0> -> $U\n'],
  ['negative occurrence (expect S043)', `${NAT}$Bad : Type<0>\n  @Bad.mk : ($Bad -> $Nat) -> $Bad\n`],
  ['bad ctor result (expect S042)', `${NAT}$T : Type<0>\n  @T.mk : $Nat\n`],
  ['ill-typed ctor index (expect error)', `${NAT}${VEC}$W<u> (A : Type<u>) : $Nat -> Type<u>\n  @W.bad : $W<u>(A, A)\n`],
  ['Vec.cons typed', `${NAT}${VEC}= @Vec.cons<0>() Nat @Nat.zero() @Nat.zero() (@Vec.nil<0>() Nat)\n`],
  ['Vec missing level (expect error)', `${NAT}${VEC}= @Vec.nil() Nat\n`],
  ['Vec length via rec', `${NAT}${VEC}= @Vec<0,1>(Nat, \\n : Nat \\v : $Vec<0>(Nat, n) Nat, @Nat.zero(), \\a : Nat \\n : Nat \\v : $Vec<0>(Nat, n) \\ih : Nat @Nat.succ() ih, @Nat.succ() @Nat.zero(), @Vec.cons<0>() Nat @Nat.zero() @Nat.zero() (@Vec.nil<0>() Nat))\n`],
  ['Eq refl', `${EQ}= @Eq.refl<1>() Nat @Nat.zero()\n`],
  ['Eq into Type (expect error)', `${NAT}${EQ}= @Eq<1>(Nat, @Nat.zero(), \\y : Nat \\p : $Eq<1>(Nat, @Nat.zero(), y) Nat, @Nat.zero(), @Nat.zero(), @Eq.refl<1>() Nat @Nat.zero())\n`],
];

for (const [label, src] of cases) {
  try {
    const doc = parseScroll(src);
    const t = [...doc.blocks].reverse().find((b) => b.kind === 'term');
    if (!t || t.kind !== 'term') {
      console.log(`OK    ${label}: parsed, no term line`);
      continue;
    }
    const r = check(t.params, t.term, t.delta, t.expect);
    console.log(
      r.ok
        ? `OK    ${label}: ${showTerm(r.deriv.type)}  nf=${showTerm(normalForm(t.term, t.delta).term)}`
        : `FAULT ${label}: ${r.fault.message}`,
    );
  } catch (e) {
    console.log(`ERR   ${label}: ${(e as { code?: string }).code} ${(e as Error).message}`);
  }
}
