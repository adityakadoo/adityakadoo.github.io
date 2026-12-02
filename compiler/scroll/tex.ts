/**
 * Names, types, terms and derivations, as TeX.
 *
 * A name is set by what it looks like:
 *
 *   l_1       one character   an italic variable          l_1
 *   lamb_1    anything else   upright text                \text{lamb}_1
 *
 * A **face** is then laid over that without changing the shape: a constant is bold and a
 * type is italic, so the three sorts of name in a judgement tell themselves apart at a
 * glance while each still reads as the name it is.
 *
 * There is a third rule, and it applies in **prose only**: a `\name` whose base is a LaTeX
 * command is set as the symbol that command stands for, so `\lambda` is λ. Nothing inside a
 * term or a type is looked up that way. A `\name` in prose is a request for a symbol; a name
 * in a term is a name somebody declared or bound, and it has to come back spelt as written.
 * Without that split `@succ` is a bold ≻, which is nobody's idea of a successor.
 *
 * A single character is never looked up either way, which is deliberate: `\P` is a command in
 * LaTeX, but a variable called `P` is far more likely than a pilcrow. Everything after the
 * first underscore is a subscript, set by the same rules, so the `x_1` that reduction invents
 * when it has to rename a binder reads as the `x` it came from.
 */
import katex from 'katex';
import type { Derived, Rule } from './check';
import { REC, isBuiltinType } from './tokens';
import {
  callOf,
  isArrow,
  isKind,
  normalizeLevel,
  predecessor,
  sugarOf,
  type Call,
  type Level,
  type Param,
  type Path,
  type Term,
  type Type,
} from './term';

/** Weight and slope over the three name rules. A type is italic, a constant bold. */
export type Face = 'plain' | 'bold' | 'italic';

const KNOWN = new Map<string, boolean>();

/** Does KaTeX have a command of this name? Asked once per name, then remembered. */
function isCommand(name: string): boolean {
  const seen = KNOWN.get(name);
  if (seen !== undefined) return seen;
  let known: boolean;
  try {
    katex.renderToString(`\\${name}`, { throwOnError: true, output: 'html' });
    known = true;
  } catch {
    known = false;
  }
  KNOWN.set(name, known);
  return known;
}

/**
 * A name as TeX.
 *
 * `bold` adds weight without changing the shape, so a constant is set exactly as the same
 * name would be as a variable, only bold — which is the weight `@name` already carries in
 * prose. It applies to the subscript too, because the subscript is part of the name.
 *
 * `lookup` is what separates a symbol from a name, and only prose passes it (see `texOfSymbol`).
 */
export function texOfName(name: string, face: Face = 'plain', lookup = false): string {
  // After an underscore is a subscript, which a name after a sigil may have; and so are trailing digits.
  const cut = name.indexOf('_');
  const digits = cut < 0 ? /^(.*[A-Za-z])(\d+)$/.exec(name) : null;
  const base = cut >= 0 ? name.slice(0, cut) : digits ? digits[1] : name;
  const sub = cut >= 0 ? name.slice(cut + 1) : digits ? digits[2] : '';
  const head =
    base.length === 0
      ? '\\_'
      : base.length === 1
        ? face === 'bold'
          ? `\\boldsymbol{${base}}`
          : base
        : lookup && isCommand(base)
          ? face === 'bold'
            ? `\\boldsymbol{\\${base}}`
            : `\\${base}`
          : face === 'bold'
            ? `\\textbf{${base}}`
            : face === 'italic'
              ? `\\textit{${base}}`
              : `\\text{${base}}`;
  return sub === '' ? head : `${head}_{${texOfName(sub, face, lookup)}}`;
}

/**
 * A keyword (`Prop`, `max`, `rec`, `Unit`, …) in the face every keyword has, which is upright
 * sans-serif, so it cannot be taken for a variable and is the same wherever it is written.
 */
export const texOfKeyword = (word: string) => `\\mathsf{${word}}`;

/** A `\name` written in prose, which is the one place a name may name a symbol instead. */
export const texOfSymbol = (name: string) => texOfName(name, 'plain', true);

/** A level as TeX, for subscripts on Type/Sort and inside max/imax. */
export function texOfLevel(level: Level): string {
  const n = normalizeLevel(level);
  switch (n.l) {
    case 'num':
      return String(n.n);
    case 'param':
      return texOfName(n.name, 'italic');
    case 'add':
      return `${texOfLevel(n.base)}+${n.n}`;
    case 'max':
      return `${texOfKeyword('max')}(${texOfLevel(n.a)}, ${texOfLevel(n.b)})`;
    case 'imax':
      return `${texOfKeyword('imax')}(${texOfLevel(n.a)}, ${texOfLevel(n.b)})`;
  }
}

/** Prefer Prop / Type_ℓ / Sort_ℓ spellings for maths. */
export function texOfSort(level: Level): string {
  const n = normalizeLevel(level);
  if (n.l === 'num' && n.n === 0) return texOfKeyword('Prop');
  const pred = predecessor(n);
  return pred ? `${texOfKeyword('Type')}_{${texOfLevel(pred)}}` : `${texOfKeyword('Sort')}_{${texOfLevel(n)}}`;
}

/**
 * A name called, `A_u,v<B, C: D>` written as `A_{u,v}⟨B, C: D⟩`: the levels are one subscript and
 * the arguments go between angle brackets, which is how a constant or a type former is written
 * in maths. The name is braced first, so one that already carries a subscript of its own gains
 * a second rather than a clash.
 */
const texOfCall = (name: string, levels: string[], args: string[]): string =>
  levels.length === 0 && args.length === 0
    ? name
    : `{${name}}${levels.length === 0 ? '' : `_{${levels.join(',\\,')}}`}${
        args.length === 0 ? '' : `\\left\\langle ${args.join(',\\,')}\\right\\rangle`
      }`;

/**
 * How much of a term the derivation has settled, which is what decides how it is written.
 *
 * A binder whose annotation is in Γ does not carry it any more, since writing it twice is
 * the repetition the two columns exist to remove. A constant whose type is settled is
 * remembered for the trace, which gives it no second line.
 *
 * `types` is the other thing one grammar costs: a name no longer says what level it is at,
 * so the set of names standing for types comes along and the face is read off it.
 */
export interface Display {
  /** Binders whose annotation has moved into Γ, by path. */
  bare: ReadonlySet<string>;
  /** Constants whose type is settled. */
  known: ReadonlySet<string>;
  /** Names standing for types, which are the ones set in italics. */
  types: ReadonlySet<string>;
  /** Subterm the current step is acting on; the printer marks it for the reader. */
  focus?: Path;
  /** Mark only the binder head `x:σ` at `focus`, not the whole binder. */
  focusAnn?: boolean;
}

/**
 * A term, bracketed only where the reading would otherwise change.
 *
 * A binder is loosest, its body running to the end of whatever holds it; then the arrow,
 * which groups to the right; then application, which groups to the left. So `(\x : A x) y z`
 * keeps one pair of brackets, `\x : A f x` needs none, and only a domain that is itself an
 * arrow gets a pair put round it.
 *
 * An annotation is written one step in, at the level that admits an arrow but not a binder:
 * `\f : A -> B f` reads as everyone writes it, and `\f : (&X : * X) f` says where it ends.
 *
 * The two readings of `&` are written apart, because they are different things. One whose
 * binder the body never uses is the arrow it has always been a way of writing; one the body
 * uses is a `Π`, and its domain is always written — `Prop`, `Type_ℓ` and `Sort_ℓ` are
 * different types.
 *
 * @param prec 0 admits a binder, 1 an arrow, 2 an application, 3 an atom only
 * @param d what has been settled; without it every name is a type, which is what printing
 *          a type on its own wants
 * @param path where this subterm sits, which is how `d.bare` names a binder
 */
const NONE: ReadonlySet<string> = new Set();

const bareless = (d?: Display): Display | undefined =>
  d && { ...d, bare: NONE, focus: undefined, focusAnn: undefined };

const atFocus = (path: Path, d?: Display) =>
  !!d?.focus && d.focus.join('.') === path.join('.');

/** Mark the focused subterm so KaTeX can paint it; `trust` lets `\htmlClass` through. */
const mark = (tex: string, path: Path, d?: Display): string =>
  atFocus(path, d) && !d?.focusAnn ? `\\htmlClass{term-focus}{${tex}}` : tex;

const markAnn = (tex: string, path: Path, d?: Display): string =>
  atFocus(path, d) && d?.focusAnn ? `\\htmlClass{term-focus}{${tex}}` : tex;

/**
 * A call, written as it is read: the name with its levels as a subscript and its params in
 * angle brackets, set on its receiver if it has one, and what is applied beside it. A former
 * is a type, so italic; a constructor or a member is a constant, so bold; the recursor has a
 * font of its own.
 */
function texOfCallTerm(c: Call, prec: number, d?: Display): string {
  const sugar = sugarOf(c);
  if (sugar) {
    switch (sugar.k) {
      case 'prod': {
        const both = `${texOfTerm(sugar.a.term, 1.75, d, sugar.a.path)} \\times ${texOfTerm(sugar.b.term, 1.5, d, sugar.b.path)}`;
        return prec > 1.5 ? `(${both})` : both;
      }
      case 'sum': {
        const both = `${texOfTerm(sugar.a.term, 1.6, d, sugar.a.path)} + ${texOfTerm(sugar.b.term, 1.5, d, sugar.b.path)}`;
        return prec > 1.5 ? `(${both})` : both;
      }
      case 'sigma':
        return `\\Sigma ${texOfName(sugar.name, 'italic')}{:}${texOfTerm(sugar.from.term, 1, d, sugar.from.path)}.\,${texOfTerm(sugar.to.term, 1.5, d, sugar.to.path)}`;
      case 'dpair':
        return `\\left(${texOfName(sugar.name)}{:}${texOfTerm(sugar.from.term, 0, d, sugar.from.path)},\\, ${texOfTerm(sugar.second.term, 0, d, sugar.second.path)}\\right)`;
      case 'tuple':
        return `\\left(${sugar.parts.map((i) => texOfTerm(i.term, 0, d, i.path)).join(',\\,')}\\right)`;
      case 'unit':
        return sugar.level ? `\\left(\\right)_{${texOfLevel(sugar.level)}}` : '\\left(\\right)';
    }
  }
  const face: Face = c.kind === 'former' || (c.kind === 'const' && d?.types.has(c.key)) ? 'italic' : 'bold';
  // A keyword is set as one; so is the recursor, which is only ever called `rec`.
  const keyword = (c.kind === 'former' && isBuiltinType(c.name)) || (c.kind === 'member' && c.name === REC);
  const name = keyword ? texOfKeyword(c.name) : texOfName(c.name, face);
  const head = texOfCall(
    name,
    c.levels.map(texOfLevel),
    c.union.map((i) => texOfTerm(i.term, 0, d, i.path)),
  );
  const body = c.recv ? `${texOfTerm(c.recv.term, 3, d, c.recv.path)}.${head}` : head;
  if (c.rest.length === 0) return body;
  const applied = `${body}\\,${c.rest.map((r) => texOfTerm(r.term, 3, d, r.path)).join('\\,')}`;
  return prec > 2 ? `(${applied})` : applied;
}

export function texOfTerm(t: Term, prec = 0, d?: Display, path: Path = []): string {
  const down = (i: number) => [...path, i];
  const wrap = (s: string, at: number) => (prec > at ? `(${s})` : s);
  const face = (name: string): Face => (!d || d.types.has(name) ? 'italic' : 'plain');
  let out: string;
  switch (t.t) {
    // Ordinary rather than binary, or KaTeX spaces it as though something were either side.
    case 'sort':
      out = texOfSort(t.level);
      break;
    case 'var':
      out = texOfName(t.name, face(t.name));
      break;
    case 'lam': {
      // The annotation is not on the path, so it is written with none: the binders `bare`
      // names are the ones in the term, and a path from here would land on the wrong one.
      const ann = d?.bare.has(path.join('.')) ? '' : `{:}${texOfTerm(t.type, 1, bareless(d))}`;
      // A (var) from opening the binder marks `x:σ` only, matching the reason on the right.
      const head = markAnn(`${texOfName(t.param, face(t.param))}${ann}`, path, d);
      out = wrap(`\\lambda ${head}.${texOfTerm(t.body, 0, d, down(0))}`, 0);
      break;
    }
    case 'pi': {
      if (isArrow(t)) {
        out = wrap(`${texOfTerm(t.from, 1.5, d, down(0))} \\to ${texOfTerm(t.to, 1, d, down(1))}`, 1);
      } else {
        const ann = `{:}${texOfTerm(t.from, 1, d, down(0))}`;
        const head = markAnn(`${texOfName(t.param, 'italic')}${ann}`, path, d);
        out = wrap(`\\Pi ${head}.${texOfTerm(t.to, 0, d, down(1))}`, 0);
      }
      break;
    }
    case 'const':
    case 'app': {
      const c = callOf(t, path, true);
      if (c) {
        out = texOfCallTerm(c, prec, d);
        break;
      }
      const f = t as Extract<Term, { t: 'app' }>;
      out = wrap(`${texOfTerm(f.fn, 2, d, down(0))}\\,${texOfTerm(f.arg, 3, d, down(1))}`, 2);
      break;
    }
  }
  return mark(out, path, d);
}

/**
 * A line of a derivation, as HTML.
 *
 * Inline rather than display mode, although the line is display maths: `displayMode` wraps
 * the output in a `.katex-display`, which both themes give a border, a background and
 * padding. A derivation is one box with several lines in it, not several boxes, so the box
 * belongs to the block and each line is plain. Throwing here would lose the whole note, so
 * KaTeX is told never to.
 */
const inline = (tex: string) =>
  katex.renderToString(tex, {
    displayMode: false,
    output: 'html',
    throwOnError: false,
    // `\htmlClass{term-focus}{…}` marks the subterm the current step is acting on.
    trust: (ctx) => ctx.command === '\\htmlClass' && ctx.class === 'term-focus',
    strict: (code: string) => (code === 'htmlExtension' ? 'ignore' : 'warn'),
  });

/** The head of a definition: `name_{levels}⟨x: T⟩` and the type declared for it. */
export const renderHead = (name: string, declared?: Type, levels: string[] = [], params: Param[] = []) =>
  inline(
    texOfCall(
      texOfName(name, 'bold'),
      levels.map((n) => texOfName(n, 'italic')),
      params.map((p) => texOfParam(p.name, p.type)),
    ) + (declared ? ` : ${texOfTerm(declared)}` : ''),
  );

/** The head of an inductive: the type former with its levels and params, and its typing. */
export const renderInductiveHead = (
  name: string,
  typing: Type,
  levels: string[] = [],
  params: Param[] = [],
) =>
  inline(
    `${texOfCall(
      texOfName(name, 'italic'),
      levels.map((n) => texOfName(n, 'italic')),
      params.map((p) => texOfParam(p.name, p.type)),
    )} : ${texOfTerm(typing)}`,
  );

/** Inline maths for a `\name` in prose. */
export const renderName = (name: string) => inline(texOfSymbol(name));

// -- derivations -----------------------------------------------------------------------------

/** Γ, written out in full, because watching it grow is the point of showing the tree. */
export const texOfCtx = (ctx: Param[], d?: Display) =>
  ctx.map((p) => `${texOfParam(p.name, p.type, d)}`).join(',\\; ');

/** A name and its type, with the name set in the face its own type gives it. */
const texOfParam = (name: string, type: Type, d?: Display) =>
  `${texOfName(name, isKind(type) ? 'italic' : 'plain')}{:}${texOfTerm(type, 0, bareless(d))}`;

/** `Γ ⊢ M : σ`, with the type left off while it is still unknown. */
export const texOfJudgement = (ctx: Param[], term: Term, d?: Display, type?: Type) =>
  `${texOfCtx(ctx)} \\vdash ${texOfTerm(term, 0, d)}${type ? ` : ${texOfTerm(type)}` : ''}`;

const RULE: Record<Rule, string> = {
  sort: 'sort',
  var: 'var',
  appl: 'appl',
  abst: 'abst',
  form: 'form',
  const: 'const',
  conv: 'conv',
  cumul: 'cumul',
};

/** The rule, in front of what it concluded, the way a reason is given before a claim. */
const label = (rule: Rule) => `{\\scriptstyle(\\textit{${RULE[rule]}})}\\;\\;`;

/** Γ as the term line declared it: the opening row, and the only one that writes Γ out. */
/**
 * What a line derived: the rule, and then the one thing it added.
 *
 * The rule comes first because it is the reason and the rest is the claim. For a settled
 * subterm the left already marks the term, so the reason carries only the type — except
 * (var), whose claim *is* the typing `x:σ`. The opening context and a binder opened are
 * that case. The closing line of a contracted root is only the type too: the normal form
 * is already on the left.
 */
export function texOfDerived(step: Derived, d: Display): string {
  switch (step.k) {
    case 'ctx':
      return `${label('var')}${texOfCtx(step.ctx, d)}`;
    case 'bind':
      return `${label('var')}${texOfParam(step.param.name, step.param.type, d)}`;
    case 'typed':
      return `${label(step.rule)}${texOfTerm(step.type, 0, bareless(d))}`;
    case 'done':
      return texOfTerm(step.type, 0, bareless(d));
  }
}

export const renderDerived = (step: Derived, d: Display) => inline(texOfDerived(step, d));
export const renderTerm = (t: Term, d: Display) => inline(texOfTerm(t, 0, d));

/** The judgement on its own, with its type left off: a goal nothing has justified. */
export const renderJudgement = (ctx: Param[], term: Term, d?: Display, type?: Type) =>
  inline(texOfJudgement(ctx, term, d, type));
