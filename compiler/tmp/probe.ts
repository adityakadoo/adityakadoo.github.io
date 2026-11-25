import { parseScroll } from '../scroll/parse';
import { check } from '../scroll/check';
import { showTerm } from '../scroll/term';

const src = `@Nat : Type<0>

@zero : Nat

@succ : Nat -> Nat

@id<u> : &X : Sort<u> X -> X
  = \\X : Sort<u> \\x : X x

@id1 : &X : Type<1> X -> X
  = \\X : Type<1> \\x : X x

@idP : &X : Prop X -> X
  = \\X : Prop \\x : X x

= @id<1>() Nat @zero()

= @id1() Nat @zero()

= @idP() (&X : Prop X -> X) @idP()
`;

const doc = parseScroll(src);
for (const b of doc.blocks) {
  if (b.kind === 'term') {
    const r = check(b.params, b.term, b.delta, b.expect);
    console.log(showTerm(b.term), '==>', r.ok ? showTerm(r.deriv.type) : `FAULT ${r.fault.message}`);
  }
  if (b.kind === 'defn' && b.declared) {
    console.log(`@${b.name}${b.levels.length ? '<' + b.levels.join(', ') + '>' : ''}`, 'ok');
  }
}
