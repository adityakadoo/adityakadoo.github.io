/**
 * Type-checking, as a derivation rather than a verdict.
 *
 * The rules. Barendregt's for a pure type system, plus the one this language adds for a
 * constant:
 *
 *   (sort)   Γ ⊢ * : $
 *   (var)    Γ ⊢ x : σ                                if x:σ ∈ Γ
 *   (appl)   Γ ⊢ M : &x:σ.τ   Γ ⊢ N : σ    ⟹   Γ ⊢ M N : τ[x := N]
 *   (abst)   Γ, x:σ ⊢ M : τ               ⟹   Γ ⊢ λx:σ.M : &x:σ.τ
 *   (form)   Γ ⊢ σ : s₁   Γ, x:σ ⊢ τ : s₂ ⟹   Γ ⊢ &x:σ.τ : s₂
 *   (conv)   Γ ⊢ M : σ    σ ≃ τ           ⟹   Γ ⊢ M : τ
 *   (const)  Γ ⊢ a₁ : σ₁ … Γ ⊢ aₙ : σₙ    ⟹   Γ ⊢ @F(a₁…aₙ) : τ
 *                                             if F was declared `: τ` with params p₁:σ₁ … pₙ:σₙ
 *
 * Conversion is the triple (weak), (form), (conv) in `term.ts`: both sides are reduced to
 * weak-head normal form, their outer constructors are matched, and the pieces convert.
 * Weakening is silent — Γ is a list the rules append to, so a judgement under a longer
 * context needs no step of its own.
 *
 * One set of rules for every level, which is what a pure type system is. What a system of
 * the λ-cube *is* is then the pairs of sorts (form) will take, and this one takes all four —
 * the Calculus of Constructions:
 *
 *   (*,*)   a term from a term    `Nat -> Nat`, and `&n : Nat (Vec n)` when the binder is live
 *   ($,*)   a term from a type    `ΠX.X -> X`
 *   ($,$)   a type from a type    `* -> *`
 *   (*,$)   a type from a term    `Nat -> *`, and `&n : Nat *`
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
 * Plain data and plain functions, like `term.ts`: this runs in the browser.
 */

import {
  at,
  conv,
  isKind,
  isSort,
  levelOf,
  normaliseAt,
  pi,
  sameTerm,
  showTerm,
  subst,
  substMany,
  weak,
  BOX,
  type Delta,
  type Param,
  type Path,
  type Sort,
  type Term,
  type Type,
} from './term';

export type Rule = 'sort' | 'var' | 'appl' | 'abst' | 'form' | 'const' | 'conv';

/** The pairs of sorts a `&` may be built over: every edge of the cube, which is CoC. */
const BINDS: ReadonlySet<string> = new Set(['*,*', '$,*', '$,$', '*,$']);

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
  | { k: 'bind'; param: Param; path: Path }
  /** A subterm settled: the rule, the subterm as it stood, where it stood, and its type. */
  | { k: 'typed'; rule: Rule; term: Term; path: Path; type: Type }
  /** The term in normal form, under the type it kept. No rule, because reduction is none. */
  | { k: 'done'; term: Term; type: Type };

/**
 * One line of a trace: the term as it stands, and the step about to be applied to it.
 *
 * Reading across says "from this term, apply that". The left is the term *before* the step;
 * the next line's left is what applying it produced. `focus` is the subterm the step
 * concerns, so the renderer can mark it on the left. A closed term has no opening context
 * line; a term that reduced at the root ends on a `done` line that carries the normal form.
 */
export interface Line {
  term?: Term;
  step?: Derived;
  /** Where in `term` the step is acting, when the step is about a subterm. */
  focus?: Path;
  /**
   * Mark only the binder head `x:σ` at `focus`, not the whole binder — what a (var) from
   * opening a lambda is about.
   */
  focusAnn?: boolean;
  /** Binders whose annotation has moved into Γ by this line, by path. */
  bare: ReadonlySet<string>;
  /** Constants whose type is settled by this line. */
  known: ReadonlySet<string>;
  /** Names standing for types, which is the face they are set in. */
  types: ReadonlySet<string>;
}

export interface Trace {
  lines: Line[];
  /** A reduction somewhere hit a bound, so the term on the last line is not normal. */
  cut: boolean;
}

/** Every constant named in a term, however deep. */
function constsIn(t: Term | undefined, into = new Set<string>()): Set<string> {
  if (!t) return into;
  switch (t.t) {
    case 'lam':
      constsIn(t.type, into);
      constsIn(t.body, into);
      break;
    case 'pi':
      constsIn(t.from, into);
      constsIn(t.to, into);
      break;
    case 'app':
      constsIn(t.fn, into);
      constsIn(t.arg, into);
      break;
    case 'const':
      into.add(t.name);
      for (const a of t.args) constsIn(a, into);
      break;
  }
  return into;
}

/**
 * Every name standing for a type, anywhere this line can reach.
 *
 * One syntax means a name alone does not say which level it is at, and the face it is set
 * in does: a type is italic where a term is upright. The answer is in the annotations and
 * in Δ, so it is collected once and the renderer is handed the set.
 */
function typeNames(ctx: Param[], t: Term, delta: Delta, into = new Set<string>()): Set<string> {
  for (const p of ctx) if (isKind(p.type)) into.add(p.name);
  const walk = (x: Term) => {
    switch (x.t) {
      case 'lam':
        if (isKind(x.type)) into.add(x.param);
        walk(x.type);
        walk(x.body);
        break;
      case 'pi':
        if (isKind(x.from)) into.add(x.param);
        walk(x.from);
        walk(x.to);
        break;
      case 'app':
        walk(x.fn);
        walk(x.arg);
        break;
      case 'const':
        for (const a of x.args) walk(a);
        break;
    }
  };
  walk(t);
  // A name that arrives by unfolding was never written here, so Δ is read as well as the term.
  for (const [name, def] of Object.entries(delta)) {
    if (isKind(def.type)) into.add(name);
    walk(def.type);
    if (def.body) walk(def.body);
  }
  return into;
}

/**
 * A derivation as a column of terms beside a column of reasons.
 *
 * The left is the whole term, once per line, as it stands *before* the step on the right.
 * The right is the rule about to be applied. Reading across says "from this term, apply
 * that"; the next line's left is what applying it produced. The subterm the rule concerns
 * is named by `focus`, so the renderer can mark it on the left.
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
 * Nor does anything standing above the root. A term's derivation says nothing about the
 * types in it, for the same reason it says nothing about their sorts: a judgement one level
 * up is a different judgement, and showing it here would interleave two derivations. The
 * rule is the same at every level, so a type's own derivation leaves out the kinds in it.
 *
 * The walk is leftmost-outermost, so the lines read in the order the term reads, and a
 * subterm is settled only once its own parts are.
 *
 * (conv) re-types the same term, so its premise keeps the path: an extra index would point
 * into a child the term does not have, and every rule below it would land one level too deep.
 */
export function trace(d: Deriv, delta: Delta): Trace {
  const lines: Line[] = [];
  const bare = new Set<string>();
  const known = new Set<string>();
  const types = typeNames(d.ctx, d.term, delta);
  const level = levelOf(d.type);
  let current = d.term;
  let cut = false;

  const line = (term: Term | undefined, step?: Derived, focus?: Path, focusAnn?: boolean) =>
    lines.push({
      term,
      step,
      focus,
      focusAnn,
      bare: new Set(bare),
      known: new Set(known),
      types,
    });

  // Free-variable typings open the column when there are any; a closed term has nothing to
  // state, so it starts on the first binder or the first settled subterm instead.
  if (d.ctx.length > 0) line(current, { k: 'ctx', ctx: d.ctx });

  const visit = (node: Deriv, path: Path, root: boolean) => {
    if (node.term.t === 'lam') {
      // Left still carries the annotation; only `x:σ` is marked, matching the (var) on the right.
      line(
        current,
        { k: 'bind', param: { name: node.term.param, type: node.term.type }, path },
        path,
        true,
      );
      bare.add(path.join('.'));
    }
    node.premises.forEach((p, i) => {
      // (conv) concludes about the same term its premise did, so the path does not deepen.
      visit(p, node.rule === 'conv' ? path : [...path, i], false);
    });

    // A variable's type came from Γ, and what stands above this derivation belongs to the
    // one a level up. Neither says anything a line here could carry.
    if (node.rule === 'var' || levelOf(node.type) > level) return;
    // A definition written as a bare name is a constant like any other, and settles once.
    const named = node.term.t === 'const' || node.rule === 'const' ? nameOf(node.term) : undefined;
    const repeat = named !== undefined && known.has(named);

    // What the rule concluded about, as it stands now: its own parts are settled, it is not.
    const shown = at(current, path) ?? node.term;
    const done = normaliseAt(current, path, delta);
    cut ||= done.cut;
    // The path comes along because the subterm is written against what has been settled,
    // and what has been settled is named by where it is in the whole term.
    const step: Derived = { k: 'typed', rule: node.rule, term: shown, path, type: node.type };

    // Typing a subterm and contracting it are one event, so they are one line: the left is
    // the term before, the reason names what was settled, and the next left is what it became.
    const before = current;
    const moved = JSON.stringify(done.term) !== JSON.stringify(current);
    current = done.term;
    // A constant met twice is the variable case again: its type was stated the first time,
    // and if it did not unfold either then the line would change neither column. Only (const)
    // itself is skipped — a (conv) wrapping the same name still has something new to say.
    // The root is written whatever it does, since it is where the type of the whole term is given.
    if (!root && node.rule === 'const' && repeat && !moved) return;
    // Known is updated after the line: the left still shows brackets on the call being settled.
    line(before, step, path);
    if (named !== undefined) known.add(named);
    // Unfolding brings in constants the derivation never walked over. They arrive settled,
    // having been checked where they were defined, so they are written as names from here.
    for (const name of constsIn(at(done.term, path))) known.add(name);
    // Reduction preserves the type, so the normal form can be put under it with nothing to
    // justify. The left carries the form; the right repeats the typing for the column's end.
    if (root && moved) line(current, { k: 'done', term: current, type: node.type });
  };

  visit(d, [], true);
  return { lines, cut };
}

const nameOf = (t: Term): string | undefined =>
  t.t === 'const' || t.t === 'var' ? t.name : undefined;

/**
 * What the root of a derivation has to come out as.
 *
 * A type a definition declared, which is compared once the tree is complete; or `'type'`,
 * which is a declared type being checked and asks only that it stand somewhere on the
 * ladder. Nothing at all asks for a term, because a line with no type written over it is
 * one, and `= Nat` is a type where a term belongs.
 */
export type Want = Type | 'type';

/**
 * Derive a type for `term` under Γ.
 *
 * `expect` is the last thing a descriptive definition has to get right: the term it was
 * defined by has to have the type it was declared with.
 */
export function check(ctx: Param[], term: Term, delta: Delta, expect?: Want): Checked {
  let deriv: Deriv;
  try {
    deriv = infer(ctx, term, delta);
  } catch (e) {
    if (e instanceof Stuck) return { ok: false, fault: e.fault };
    throw e;
  }
  if (expect === undefined || expect === 'type') {
    // One grammar writes a type and a term alike, so what a line came out as is checked
    // here rather than being read off its shape.
    const level = levelOf(deriv.type);
    if (expect === 'type' ? !isSort(deriv.type) : level > 0) {
      const is = level === 2 ? 'a kind' : level === 1 ? 'a type' : 'a term';
      const belongs = expect === 'type' ? 'a type belongs' : 'a term belongs';
      return { ok: false, deriv, fault: { message: `this is ${is}, where ${belongs}`, ctx, term } };
    }
    return { ok: true, deriv };
  }
  if (!conv(deriv.type, expect, delta)) {
    return {
      ok: false,
      deriv,
      fault: {
        message: `declared ${showTerm(expect)}, but the term it is defined by has type ${showTerm(deriv.type)}`,
        ctx,
        term,
      },
    };
  }
  // The body and the declaration may only agree up to conversion, so the last step says so.
  if (!sameTerm(deriv.type, expect)) {
    deriv = { rule: 'conv', ctx, term, type: expect, premises: [deriv] };
  }
  return { ok: true, deriv };
}

/**
 * Re-type a term at `want`, when what was derived converts to it.
 *
 * No step at all when the two are already the same writing: (conv) is only worth a line
 * when something actually moved. The term is unchanged; only the type beside it is.
 */
function byConv(ctx: Param[], term: Term, got: Deriv, want: Type, delta: Delta, why: string): Deriv {
  if (sameTerm(got.type, want)) return got;
  if (!conv(got.type, want, delta)) stuck(ctx, term, why);
  return { rule: 'conv', ctx, term, type: want, premises: [got] };
}

function infer(ctx: Param[], term: Term, delta: Delta): Deriv {
  switch (term.t) {
    // `*` has a type and `$` has none: the ladder has to stop somewhere, and because it
    // stops here nothing can be bound over `$`, which is what keeps this λω.
    case 'sort': {
      if (term.s === '$') stuck(ctx, term, 'this is the sort of a kind, and nothing is above it');
      return { rule: 'sort', ctx, term, type: BOX, premises: [] };
    }

    case 'var': {
      const type = lookup(ctx, term.name);
      if (type) return { rule: 'var', ctx, term, type, premises: [] };
      // A bare name is a definition of no params as readily as a variable: that is how a
      // declared type is written, and how a type operator is used.
      const def = delta[term.name];
      if (def && def.params.length === 0) {
        if (def.faulty) {
          stuck(ctx, term, `"${term.name}" does not have the type it declares, so it has none here`);
        }
        return { rule: 'const', ctx, term, type: def.type, premises: [] };
      }
      return stuck(ctx, term, `"${term.name}" has no type in this context`);
    }

    case 'pi': {
      const from = infer(ctx, term.from, delta);
      sortIn(ctx, term.from, from.type);
      const inner = [...ctx, { name: term.param, type: term.from }];
      const to = infer(inner, term.to, delta);
      sortIn(inner, term.to, to.type);
      // The sorts are what the premises derived, not a guess from the shape: a kind can be
      // an application now (`Vec n : *`, `F zero : * -> *`), and only checking sees that.
      const s = binds(ctx, term, asSort(from.type), asSort(to.type));
      return { rule: 'form', ctx, term, type: { t: 'sort', s }, premises: [from, to] };
    }

    case 'lam': {
      // Γ, x:σ — appended, so it shadows an earlier x and reads left to right.
      const annot = infer(ctx, term.type, delta);
      sortIn(ctx, term.type, annot.type);
      const inner = [...ctx, { name: term.param, type: term.type }];
      const body = infer(inner, term.body, delta);
      // (abst) builds a `&`, so the same pairs (form) takes have to allow it — and the sort
      // of the body's type is checked, not guessed, for the same reason as above.
      const ofBody = infer(inner, body.type, delta);
      sortIn(inner, body.type, ofBody.type);
      binds(ctx, term, asSort(annot.type), asSort(ofBody.type));
      return {
        rule: 'abst',
        ctx,
        term,
        type: pi(term.param, term.type, body.type),
        premises: [body],
      };
    }

    case 'app': {
      const fn = infer(ctx, term.fn, delta);
      // The type has to *be* a `&`, which it may only be once it has been weakened to a
      // head form: a type can be written as an operator applied to something now.
      const over = weak(fn.type, delta);
      if (over.t !== 'pi') {
        return stuck(
          ctx,
          term.fn,
          `this has type ${showTerm(fn.type)}, which is not a function, so it cannot be applied`,
        );
      }
      const fnAt = byConv(
        ctx,
        term.fn,
        fn,
        over,
        delta,
        `this has type ${showTerm(fn.type)}, which is not a function, so it cannot be applied`,
      );
      const arg = infer(ctx, term.arg, delta);
      // A level apart is a different mistake from a type apart, and reads as one: what was
      // handed over is not the wrong type so much as the wrong sort of thing.
      const why = isKind(over.from)
        ? `this is a term, where the type ${showTerm(over.from)} was wanted`
        : isKind(arg.type)
          ? `this is a type, where a term of type ${showTerm(over.from)} was wanted`
          : `this has type ${showTerm(arg.type)}, where an argument of type ${showTerm(over.from)} was wanted`;
      const argAt = byConv(ctx, term.arg, arg, over.from, delta, why);
      // Substituting is what dependency is: the argument reaches every annotation the
      // codomain wrote in terms of the binder. A dead binder is still substituted, which
      // changes nothing and keeps one rule for arrows and for `&n : Nat (Vec n)` alike.
      return {
        rule: 'appl',
        ctx,
        term,
        type: subst(over.to, over.param, term.arg),
        premises: [fnAt, argAt],
      };
    }

    case 'const': {
      const def = delta[term.name];
      if (!def) return stuck(ctx, term, `"@${term.name}" has no type here`);
      // A definition that does not have the type it declared says nothing about the type of
      // a call to it, so the call is as stuck as the definition is. Reporting it here is what
      // keeps one bad definition from being spent in every term that calls it.
      if (def.faulty) {
        stuck(ctx, term, `"@${term.name}" does not have the type it declares, so it has none here`);
      }
      const premises: Deriv[] = [];
      // A param may be written in terms of the ones before it, and so may the declared type,
      // so what is put in is carried along and each argument is checked against the param as
      // the ones before it left it.
      const put = new Map<string, Term>();
      for (let i = 0; i < term.args.length; i++) {
        const arg = term.args[i];
        const got = infer(ctx, arg, delta);
        const param = def.params[i];
        const want = substMany(param.type, put);
        premises.push(
          byConv(
            ctx,
            arg,
            got,
            want,
            delta,
            `this has type ${showTerm(got.type)}, where "${param.name}" of "@${term.name}" is ${showTerm(want)}`,
          ),
        );
        put.set(param.name, arg);
      }
      return { rule: 'const', ctx, term, type: substMany(def.type, put), premises };
    }
  }
}

/** That something written as a type is one: what it has has to be a sort. */
function sortIn(ctx: Param[], term: Term, type: Type): void {
  if (type.t !== 'sort') {
    stuck(ctx, term, `this has type ${showTerm(type)}, so it is a term, where a type belongs`);
  }
}

/** The sort a checked premise came out at, or nothing if it was not a sort at all. */
const asSort = (type: Type): Sort | undefined => (type.t === 'sort' ? type.s : undefined);

/**
 * That a `&` over these two sorts is one this system builds.
 *
 * A sort of nothing is `$` standing where a type belongs, which is the top of the ladder
 * being asked for something above it. Every other pair is on the cube.
 */
function binds(ctx: Param[], term: Term, s1: Sort | undefined, s2: Sort | undefined): Sort {
  if (!s1 || !s2) {
    return stuck(ctx, term, 'this is the sort of a kind, and nothing is above it');
  }
  if (!BINDS.has(`${s1},${s2}`)) {
    return stuck(ctx, term, `no rule builds a type over ${s1} and ${s2}`);
  }
  return s2;
}
