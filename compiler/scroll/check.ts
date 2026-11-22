/**
 * Type-checking, as a derivation rather than a verdict.
 *
 * The four rules. The first three are Barendregt's for λ→; the fourth is the one this
 * language adds, for a constant:
 *
 *   (var)    Γ ⊢ x : σ                              if x:σ ∈ Γ
 *   (appl)   Γ ⊢ M : σ→τ   Γ ⊢ N : σ   ⟹   Γ ⊢ M N : τ
 *   (abst)   Γ, x:σ ⊢ M : τ            ⟹   Γ ⊢ λx:σ.M : σ→τ
 *   (const)  Γ ⊢ a₁ : σ₁ … Γ ⊢ aₙ : σₙ ⟹   Γ ⊢ @F(a₁…aₙ) : τ
 *                                           if F was declared `: τ` with params p₁:σ₁ … pₙ:σₙ
 *
 * The point of returning a tree rather than a type is that the derivation is the thing a
 * reader is shown, so Γ growing as the checker goes under a binder is visible rather than
 * implied. `trace` below writes the tree out as the column of lines that fits down a page.
 *
 * There are two ways to fail, and they are not shown the same way. A term the rules get stuck
 * on has no tree at all — the premises derived before the failure are dropped, because a node
 * whose subterm has no type is not a derivation of anything — so the reader gets the goal and
 * the reason. A term that derives a type the definition did not declare keeps its tree, since
 * there is nothing wrong with it except the last comparison.
 *
 * The context is a list and not a map because (abst) appends to it and the order is what a
 * reader follows. A later entry shadows an earlier one of the same name, which is why it is
 * searched from the right.
 *
 * Plain data and plain functions, like `term.ts` and `type.ts`: this runs in the browser.
 */

import { at, normaliseAt, type Delta, type Param, type Path, type Term } from './term';
import { isStar, sameType, showType, substType, substTypes, STAR, type Type } from './type';

export type Rule = 'var' | 'appl' | 'abst' | 'const';

/** One node: the judgement it concludes, the rule that concluded it, and what it rests on. */
export interface Deriv {
  rule: Rule;
  ctx: Param[];
  term: Term;
  type: Type;
  premises: Deriv[];
}

/** Why the term has no type, and the judgement that was being attempted when that was found. */
export interface Fault {
  message: string;
  ctx: Param[];
  term: Term;
}

export type Checked =
  /** `deriv` is present on a failure only when the tree was built and the final type was wrong. */
  { ok: true; deriv: Deriv } | { ok: false; fault: Fault; deriv?: Deriv };

class Stuck {
  constructor(readonly fault: Fault) {}
}

const stuck = (ctx: Param[], term: Term, message: string): never => {
  throw new Stuck({ message, ctx, term });
};

/** The type given to `name` by the nearest entry of Γ, searching from the right. */
export function lookup(ctx: Param[], name: string): Type | undefined {
  for (let i = ctx.length - 1; i >= 0; i--) if (ctx[i].name === name) return ctx[i].type;
  return undefined;
}

/** What a line of a trace derived. */
export type Derived =
  /** The free variables the term line declared, which is Γ before anything is derived. */
  | { k: 'ctx'; ctx: Param[] }
  /** A binder opened: its name entering Γ, which is where its annotation went. */
  | { k: 'bind'; param: Param }
  /** A subterm settled: the rule, the subterm as it stood, where it stood, and its type. */
  | { k: 'typed'; rule: Rule; term: Term; path: Path; type: Type }
  /** The term in normal form, under the type it kept. No rule, because reduction is none. */
  | { k: 'done'; term: Term; type: Type };

/**
 * One line of a trace: what was derived, and what the term became because of it.
 *
 * Both can be absent, and each absence means something. The first line of a closed term has
 * no `step`, since there is no context to state; the last has no `term`, since its `step`
 * already carries the whole of it.
 */
export interface Line {
  term?: Term;
  step?: Derived;
  /** Binders whose annotation has moved into Γ by this line, by path. */
  bare: ReadonlySet<string>;
  /** Constants whose type is settled by this line. */
  known: ReadonlySet<string>;
}

export interface Trace {
  lines: Line[];
  /** A reduction somewhere hit a bound, so the term on the last line is not normal. */
  cut: boolean;
}

/**
 * A derivation as a column of terms beside a column of reasons.
 *
 * The left is the whole term, once per line, as it stands. The right is the one thing that
 * line derived. They are a pair: each line's term is what the term became *because of* that
 * line's step, so reading across says "the term is now this, because that".
 *
 * Three kinds of step move the term along, and between them they take it from what was
 * written to its normal form:
 *
 *   a binder opened    its annotation leaves the term and arrives in Γ
 *   a constant settled a call of no arguments drops its brackets, being a name by then
 *   a redex settled    the subterm is replaced by what it reduces to
 *
 * A variable gets no line at all. Its type came from Γ, and Γ was stated — by the opening
 * line, or by the binder that put it there — so a line for it would repeat something the
 * reader has already been told. That is the whole of what the two columns are for.
 *
 * The walk is leftmost-outermost, so the lines read in the order the term reads, and a
 * subterm is settled only once its own parts are.
 */
/** Every constant named in a term, however deep. */
function constsIn(t: Term | undefined, into = new Set<string>()): Set<string> {
  if (!t) return into;
  if (t.t === 'lam') constsIn(t.body, into);
  if (t.t === 'app') {
    constsIn(t.fn, into);
    constsIn(t.arg, into);
  }
  if (t.t === 'const') {
    into.add(t.name);
    for (const a of t.args) constsIn(a, into);
  }
  return into;
}

export function trace(d: Deriv, delta: Delta): Trace {
  const lines: Line[] = [];
  const bare = new Set<string>();
  const known = new Set<string>();
  let current = d.term;
  let cut = false;

  const line = (term: Term | undefined, step?: Derived) =>
    lines.push({ term, step, bare: new Set(bare), known: new Set(known) });

  line(current, d.ctx.length > 0 ? { k: 'ctx', ctx: d.ctx } : undefined);

  const visit = (node: Deriv, path: Path, root: boolean) => {
    if (node.term.t === 'lam') {
      bare.add(path.join('.'));
      line(current, { k: 'bind', param: { name: node.term.param, type: node.term.type } });
    }
    node.premises.forEach((p, i) => visit(p, [...path, i], false));

    // Neither says anything a line could carry: a variable's type came from Γ, and a type
    // is not a term and has none.
    if (node.term.t === 'var' || node.term.t === 'type') return;
    const repeat = node.term.t === 'const' && known.has(node.term.name);
    if (node.term.t === 'const') known.add(node.term.name);

    // What the rule concluded about, as it stands now: its own parts are settled, it is not.
    const shown = at(current, path) ?? node.term;
    const done = normaliseAt(current, path, delta);
    cut ||= done.cut;
    // Unfolding brings in constants the derivation never walked over. They arrive settled,
    // having been checked where they were defined, so they are written as names from here.
    for (const name of constsIn(at(done.term, path))) known.add(name);
    // The path comes along because the subterm is written against what has been settled,
    // and what has been settled is named by where it is in the whole term.
    const step: Derived = { k: 'typed', rule: node.rule, term: shown, path, type: node.type };

    // Typing a subterm and contracting it are one event, so they are one line: the reason
    // names the call it settled, and the term beside it is what that call became.
    const moved = JSON.stringify(done.term) !== JSON.stringify(current);
    current = done.term;
    // A constant met twice is the variable case again: its type was stated the first time,
    // and if it did not unfold either then the line would change neither column. The root
    // is written whatever it does, since it is where the type of the whole term is given.
    if (!root && repeat && !moved) return;
    // The last reason carries the whole term already, so repeating it on the left would say
    // nothing — unless the root was itself a redex, where the left is the only place the
    // normal form can appear at all.
    line(root && !moved ? undefined : current, step);
    // A reason is about the subterm the rule was applied to, so where the root contracted it
    // is about the term before. Reduction preserves the type, so the normal form can be put
    // under it with nothing to justify, and the column still ends on what the term now is.
    if (root && moved) line(undefined, { k: 'done', term: current, type: node.type });
  };

  visit(d, [], true);
  return { lines, cut };
}

/**
 * Derive a type for `term` under Γ.
 *
 * `expect`, when given, is the type a definition declared for its own body. It is compared
 * once the tree is complete, which is the last thing a descriptive definition has to get
 * right: the term it was defined by has to have the type it was declared with.
 */
export function check(ctx: Param[], term: Term, delta: Delta, expect?: Type): Checked {
  let deriv: Deriv;
  try {
    deriv = infer(ctx, term, delta);
  } catch (e) {
    if (e instanceof Stuck) return { ok: false, fault: e.fault };
    throw e;
  }
  // A type is allowed to stand inside a term, as the argument a `Π` is waiting for, but
  // not to be the whole of one: `*` is its sort, and a term line is for terms.
  if (isStar(deriv.type)) {
    return { ok: false, fault: { message: 'this is a type, where a term belongs', ctx, term } };
  }
  if (expect && !sameType(deriv.type, expect)) {
    return {
      ok: false,
      deriv,
      fault: {
        message: `declared ${showType(expect)}, but the term it is defined by has type ${showType(deriv.type)}`,
        ctx,
        term,
      },
    };
  }
  return { ok: true, deriv };
}

function infer(ctx: Param[], term: Term, delta: Delta): Deriv {
  switch (term.t) {
    case 'var': {
      const type = lookup(ctx, term.name);
      if (!type) stuck(ctx, term, `"${term.name}" has no type in this context`);
      if (isStar(type!)) {
        stuck(ctx, term, `"${term.name}" is a type, and a term is what belongs here`);
      }
      return { rule: 'var', ctx, term, type: type!, premises: [] };
    }

    // A type is not a term and has no type: `*` is its sort, and a sort is not something
    // anything here has. It stands in a term only as what a `Π` is waiting for, so (appl)
    // reads it where it stands rather than asking for its type.
    case 'type':
      return { rule: 'var', ctx, term, type: STAR, premises: [] };

    case 'lam': {
      // Γ, x:σ — appended, so it shadows an earlier x and reads left to right. A binder
      // annotated `*` puts a type variable there instead, which is the whole difference.
      const inner = [...ctx, { name: term.param, type: term.type }];
      const body = infer(inner, term.body, delta);
      return {
        rule: 'abst',
        ctx,
        term,
        type: isStar(term.type)
          ? { k: 'all', param: term.param, body: body.type }
          : { k: 'arrow', from: term.type, to: body.type },
        premises: [body],
      };
    }

    case 'app': {
      const fn = infer(ctx, term.fn, delta);

      // Over a type: what is applied has to be a `Π`, and what it is applied to has to be a
      // type. Instantiating is substituting, and the result is the body with it put in.
      if (term.arg.t === 'type') {
        if (fn.type.k !== 'all') {
          stuck(
            ctx,
            term.fn,
            `this has type ${showType(fn.type)}, which is not a "&" over a type, so a type cannot be put in it`,
          );
        }
        const over = fn.type as Extract<Type, { k: 'all' }>;
        const arg = infer(ctx, term.arg, delta);
        return {
          rule: 'appl',
          ctx,
          term,
          type: substType(over.body, over.param, term.arg.type),
          premises: [fn, arg],
        };
      }

      if (fn.type.k !== 'arrow') {
        const why =
          fn.type.k === 'all'
            ? `this has type ${showType(fn.type)}, which wants a type before it wants a term`
            : `this has type ${showType(fn.type)}, which is not a function, so it cannot be applied`;
        stuck(ctx, term.fn, why);
      }
      const arrow = fn.type as Extract<Type, { k: 'arrow' }>;
      const arg = infer(ctx, term.arg, delta);
      if (!sameType(arg.type, arrow.from)) {
        stuck(
          ctx,
          term.arg,
          `this has type ${showType(arg.type)}, where an argument of type ${showType(arrow.from)} was wanted`,
        );
      }
      return { rule: 'appl', ctx, term, type: arrow.to, premises: [fn, arg] };
    }

    case 'const': {
      const def = delta[term.name];
      if (!def || def.sort !== 'term') {
        stuck(ctx, term, `"@${term.name}" has no type here`);
      }
      const d = def as Extract<typeof def, { sort: 'term' }>;
      // A definition that does not have the type it declared says nothing about the type of
      // a call to it, so the call is as stuck as the definition is. Reporting it here is what
      // keeps one bad definition from being spent in every term that calls it.
      if (d.faulty) {
        stuck(ctx, term, `"@${term.name}" does not have the type it declares, so it has none here`);
      }
      const premises: Deriv[] = [];
      // A param annotated `*` takes a type, and every param after it — and the declared
      // type itself — may be written in terms of it. So what is put in is carried along,
      // and each argument is checked against the param as the ones before it left it.
      const put = new Map<string, Type>();
      for (let i = 0; i < term.args.length; i++) {
        const arg = term.args[i];
        const got = infer(ctx, arg, delta);
        const param = d.params[i];
        const want = substTypes(param.type, put);
        if (!sameType(got.type, want)) {
          stuck(
            ctx,
            arg,
            `this has type ${showType(got.type)}, where "${param.name}" of "@${term.name}" is ${showType(want)}`,
          );
        }
        if (arg.t === 'type') put.set(param.name, arg.type);
        premises.push(got);
      }
      return { rule: 'const', ctx, term, type: substTypes(d.type, put), premises };
    }
  }
}
