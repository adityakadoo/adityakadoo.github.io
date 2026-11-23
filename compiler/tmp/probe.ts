import { parseScroll } from '../scroll/parse';
import { check } from '../scroll/check';
import { showTerm } from '../scroll/term';

const src = `@Nat : *
  The naturals.

@zero : Nat
  A zero.

@Pair : *
  Both of two at once, as the thing that takes what to do with them.

  X : *, Y : * = &R : * (X -> Y -> R) -> R

@List : * -> *
  A list, as its own fold.

  = \\X : * &R : * R -> (X -> R -> R) -> R

@both : @Pair(Nat, Nat)
  X : *, x : X = \\R : * \\f : Nat -> Nat -> R f @zero() @zero()

= @both() (\\a : Nat \\b : Nat a)

@nil : &X : * List X
  = \\X : * \\R : * \\e : R \\c : X -> R -> R e

= @nil() Nat
`;

const doc = parseScroll(src);
for (const b of doc.blocks) {
  if (b.kind === 'term') {
    const r = check(b.params, b.term, b.delta, b.expect);
    console.log(showTerm(b.term), '==>', r.ok ? showTerm(r.deriv.type) : `FAULT ${r.fault.message}`);
  }
}

for (const bad of [
  '@Nat : *\n\n@P : Nat -> *\n',
  '@Nat : *\n\n@P : * -> *\n  = \\x : Nat Nat\n',
  '@Nat : *\n\n@P : * -> *\n  = \\X : * X\n\n= P Nat\n',
]) {
  try {
    const d = parseScroll(bad);
    const last = d.blocks[d.blocks.length - 1];
    if (last.kind === 'term') {
      const r = check(last.params, last.term, last.delta, last.expect);
      console.log('ok?', r.ok ? showTerm(r.deriv.type) : `FAULT ${r.fault.message}`);
    } else console.log('ok, parsed');
  } catch (e) {
    console.log('threw', (e as { code?: string }).code, (e as Error).message);
  }
}
