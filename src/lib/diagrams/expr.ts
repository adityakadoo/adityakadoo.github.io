export type CompiledExpr = (x: number) => number;

const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'exp', 'ln', 'log', 'sqrt', 'abs']);

type TokKind = 'num' | 'ident' | 'op' | 'lparen' | 'rparen';

interface Tok {
  kind: TokKind;
  value: string;
}

export class ExprError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExprError';
  }
}

function takeGrouped(src: string, start: number, open: string, close: string): { inner: string; end: number } {
  if (src[start] !== open) throw new ExprError(`Expected ${open}`);
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === open) depth += 1;
    else if (src[i] === close) {
      depth -= 1;
      if (depth === 0) return { inner: src.slice(start + 1, i), end: i + 1 };
    }
  }
  throw new ExprError(`Unbalanced ${open}${close}`);
}

function replaceFrac(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    if (src.startsWith('\\frac', i)) {
      i += 5;
      while (src[i] === ' ') i += 1;
      const a = takeGrouped(src, i, '{', '}');
      i = a.end;
      while (src[i] === ' ') i += 1;
      const b = takeGrouped(src, i, '{', '}');
      i = b.end;
      out += `((${a.inner})/(${b.inner}))`;
    } else {
      out += src[i];
      i += 1;
    }
  }
  return out;
}

function replaceSqrt(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    if (src.startsWith('\\sqrt', i)) {
      i += 5;
      while (src[i] === ' ') i += 1;
      if (src[i] === '{') {
        const g = takeGrouped(src, i, '{', '}');
        out += `sqrt(${g.inner})`;
        i = g.end;
      } else {
        out += 'sqrt';
      }
    } else {
      out += src[i];
      i += 1;
    }
  }
  return out;
}

function replaceCommandBraces(src: string, command: string, wrap: (inner: string) => string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    if (src.startsWith(command, i)) {
      i += command.length;
      while (src[i] === ' ') i += 1;
      if (src[i] === '{') {
        const g = takeGrouped(src, i, '{', '}');
        out += wrap(g.inner);
        i = g.end;
      } else {
        out += command;
      }
    } else {
      out += src[i];
      i += 1;
    }
  }
  return out;
}

function replaceExp(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const expLike =
      (src[i] === 'e' || src[i] === 'E') &&
      (i === 0 || !/[A-Za-z\\]/.test(src[i - 1])) &&
      src[i + 1] === '^';
    if (src.startsWith('\\mathrm{e}^', i) || src.startsWith('\\operatorname{e}^', i)) {
      const caret = src.indexOf('^', i);
      i = caret + 1;
      if (src[i] === '{') {
        const g = takeGrouped(src, i, '{', '}');
        out += `exp(${g.inner})`;
        i = g.end;
      } else {
        out += `exp(${src[i]})`;
        i += 1;
      }
    } else if (expLike) {
      i += 2;
      if (src[i] === '{') {
        const g = takeGrouped(src, i, '{', '}');
        out += `exp(${g.inner})`;
        i = g.end;
      } else {
        out += `exp(${src[i] ?? '1'})`;
        i += 1;
      }
    } else {
      out += src[i];
      i += 1;
    }
  }
  return out;
}

function replaceCarets(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    if (src[i] === '^' && src[i + 1] === '{') {
      const g = takeGrouped(src, i + 1, '{', '}');
      out += `^(${g.inner})`;
      i = g.end;
    } else {
      out += src[i];
      i += 1;
    }
  }
  return out;
}

const LATEX_FUNCS: Record<string, string> = {
  '\\sin': 'sin',
  '\\cos': 'cos',
  '\\tan': 'tan',
  '\\exp': 'exp',
  '\\ln': 'ln',
  '\\log': 'log',
  '\\sqrt': 'sqrt',
  '\\abs': 'abs',
};

export function unwrapLatex(input: string): string {
  let s = input.trim();
  s = s.replaceAll('$$', '').replaceAll('$', '');
  s = s.replace(/^\s*(?:y|f(?:\s*\(\s*x\s*\))?)\s*=\s*/i, '');
  s = replaceFrac(s);
  s = replaceSqrt(s);
  s = replaceCommandBraces(s, '\\mathrm', (inner) => inner);
  s = replaceCommandBraces(s, '\\operatorname', (inner) => inner);
  s = replaceCommandBraces(s, '\\mathcal', (inner) => inner);
  s = replaceCommandBraces(s, '\\mathbf', (inner) => inner);
  s = replaceCommandBraces(s, '\\text', (inner) => inner);
  s = replaceExp(s);
  s = replaceCarets(s);
  for (const [cmd, name] of Object.entries(LATEX_FUNCS)) {
    s = s.replaceAll(cmd, name);
  }
  s = s.replaceAll('\\left', '').replaceAll('\\right', '');
  s = s.replaceAll('\\cdot', '*').replaceAll('\\times', '*').replaceAll('\\,', '');
  s = s.replaceAll('\\pi', 'pi').replaceAll('\\e', 'e');
  s = s.replaceAll('{', '(').replaceAll('}', ')');
  s = s.replaceAll('\\', '');
  return s.replace(/\s+/g, ' ').trim();
}

function tokenize(src: string): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = src.slice(i).match(/^\d*\.?\d+(?:e[+-]?\d+)?/i);
      if (!m) throw new ExprError(`Bad number near "${src.slice(i, i + 8)}"`);
      tokens.push({ kind: 'num', value: m[0] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      const m = src.slice(i).match(/^[A-Za-z]+/);
      tokens.push({ kind: 'ident', value: m![0].toLowerCase() });
      i += m![0].length;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: ch });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ch });
      i += 1;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new ExprError(`Unexpected "${ch}" in expression`);
  }
  return insertImplicitMul(tokens);
}

function insertImplicitMul(tokens: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const prev = out[out.length - 1];
    const cur = tokens[i];
    if (prev && shouldMul(prev, cur)) {
      out.push({ kind: 'op', value: '*' });
    }
    out.push(cur);
  }
  return out;
}

function shouldMul(left: Tok, right: Tok): boolean {
  const leftAtom = left.kind === 'num' || left.kind === 'ident' || left.kind === 'rparen';
  const rightAtom = right.kind === 'num' || right.kind === 'ident' || right.kind === 'lparen';
  if (!leftAtom || !rightAtom) return false;
  if (left.kind === 'ident' && FUNCTIONS.has(left.value) && right.kind === 'lparen') return false;
  if (left.kind === 'ident' && FUNCTIONS.has(left.value) && right.kind === 'ident') return false;
  return true;
}

type Node =
  | { kind: 'num'; value: number }
  | { kind: 'var' }
  | { kind: 'const'; value: number }
  | { kind: 'call'; name: string; arg: Node }
  | { kind: 'unary'; op: '-'; arg: Node }
  | { kind: 'bin'; op: string; left: Node; right: Node };

function parseTokens(tokens: Tok[]): Node {
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];

  function parseExpr(): Node {
    let left = parseTerm();
    while (peek()?.kind === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = take().value;
      left = { kind: 'bin', op, left, right: parseTerm() };
    }
    return left;
  }

  function parseTerm(): Node {
    let left = parsePower();
    while (peek()?.kind === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = take().value;
      left = { kind: 'bin', op, left, right: parsePower() };
    }
    return left;
  }

  function parsePower(): Node {
    const left = parseUnary();
    if (peek()?.kind === 'op' && peek().value === '^') {
      take();
      return { kind: 'bin', op: '^', left, right: parsePower() };
    }
    return left;
  }

  function parseUnary(): Node {
    if (peek()?.kind === 'op' && peek().value === '+') {
      take();
      return parseUnary();
    }
    if (peek()?.kind === 'op' && peek().value === '-') {
      take();
      return { kind: 'unary', op: '-', arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): Node {
    const tok = peek();
    if (!tok) throw new ExprError('Unexpected end of expression');
    if (tok.kind === 'num') {
      take();
      return { kind: 'num', value: Number(tok.value) };
    }
    if (tok.kind === 'ident') {
      take();
      if (tok.value === 'x') return { kind: 'var' };
      if (tok.value === 'pi') return { kind: 'const', value: Math.PI };
      if (tok.value === 'e') return { kind: 'const', value: Math.E };
      if (FUNCTIONS.has(tok.value)) {
        if (peek()?.kind === 'lparen') {
          take();
          const arg = parseExpr();
          if (peek()?.kind !== 'rparen') throw new ExprError(`Missing ) after ${tok.value}`);
          take();
          return { kind: 'call', name: tok.value, arg };
        }
        return { kind: 'call', name: tok.value, arg: parsePrimary() };
      }
      throw new ExprError(`Unknown name "${tok.value}"`);
    }
    if (tok.kind === 'lparen') {
      take();
      const inner = parseExpr();
      if (peek()?.kind !== 'rparen') throw new ExprError('Missing )');
      take();
      return inner;
    }
    throw new ExprError(`Unexpected token "${tok.value}"`);
  }

  const node = parseExpr();
  if (i < tokens.length) throw new ExprError(`Unexpected "${tokens[i].value}"`);
  return node;
}

function evalNode(node: Node, x: number): number {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'var':
      return x;
    case 'const':
      return node.value;
    case 'unary':
      return -evalNode(node.arg, x);
    case 'call': {
      const a = evalNode(node.arg, x);
      switch (node.name) {
        case 'sin':
          return Math.sin(a);
        case 'cos':
          return Math.cos(a);
        case 'tan':
          return Math.tan(a);
        case 'exp':
          return Math.exp(a);
        case 'ln':
        case 'log':
          return Math.log(a);
        case 'sqrt':
          return Math.sqrt(a);
        case 'abs':
          return Math.abs(a);
        default:
          return Number.NaN;
      }
    }
    case 'bin': {
      const l = evalNode(node.left, x);
      const r = evalNode(node.right, x);
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return l / r;
        case '^':
          return l ** r;
        default:
          return Number.NaN;
      }
    }
  }
}

export function compileExpr(source: string): CompiledExpr {
  const unwrapped = unwrapLatex(source);
  if (!unwrapped) throw new ExprError('Empty expression');
  const ast = parseTokens(tokenize(unwrapped));
  return (x: number) => evalNode(ast, x);
}

export function evalExpr(source: string, x: number): number {
  return compileExpr(source)(x);
}
