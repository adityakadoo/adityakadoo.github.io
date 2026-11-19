/**
 * Beta reduction, driven by the wheel.
 *
 * The compiler renders the first line of a derivation and leaves the term behind as JSON.
 * Everything after that happens here: a notch of scroll over the block reduces the term once
 * and appends the result, scrolling back takes the last line off again, and once there is
 * nothing left to do the wheel is let go so the page scrolls as it always did.
 *
 * Reduction is unbounded, because a term that has a normal form should always be allowed to
 * reach it. Two things are bounded instead, so that an unbounded one cannot take the tab
 * down with it:
 *
 *   MAX_NODES  a single step can square the size of a term. Past this the derivation stops,
 *              rather than spending the next minute allocating and typesetting.
 *   MAX_KEPT   lines are dropped off the top once there are this many, so the DOM and the
 *              history stay a fixed size however long you scroll. Rewinding reaches back as
 *              far as what is kept, and no further. It also keeps the block from growing
 *              taller than the window, which matters: the wheel is only taken while the
 *              pointer is over the block, so there has to be page left around it.
 *
 * The reducer and KaTeX are loaded on the first hover, so a page with no term on it, and a
 * reader who never touches one, pay nothing.
 */
import type { Delta, Term } from '../../compiler/scroll/term';

/** Pixels of wheel per reduction step. */
const WHEEL_STEP = 90;
const MAX_NODES = 50_000;
const MAX_KEPT = 16;

interface Engine {
  reduceOnce: (t: Term, delta: Delta) => Term | undefined;
  size: (t: Term) => number;
  renderStep: (t: Term, first: boolean) => string;
}

let engine: Promise<Engine> | undefined;

function loadEngine(): Promise<Engine> {
  engine ??= Promise.all([import('../../compiler/scroll/term'), import('../../compiler/scroll/tex')]).then(
    ([term, tex]) => ({ reduceOnce: term.reduceOnce, size: term.size, renderStep: tex.renderStep }),
  );
  return engine;
}

class Derivation {
  /** The derivation, oldest kept line first. Index 0 is the original term unless trimmed. */
  private terms: Term[];
  /** The constants this term can reach, so a call unfolds here exactly as it would at build. */
  private readonly delta: Delta;
  /** Lines dropped off the top. Only used to put the `⋮` marker there once. */
  private trimmed = 0;
  /** Set once the last term has no redex left, or is too big to keep going. */
  private done = false;
  private stopped = false;
  private engine: Engine | undefined;
  /**
   * The next term, computed as soon as the current one is shown. Reducing a step ahead costs
   * nothing — each step is still computed once — and it is what lets the block know it has
   * reached a normal form before a reader spends a notch of scroll finding out.
   */
  private ahead: Term | undefined;
  /** Whether `ahead` was computed for the term currently at the end. */
  private known = false;
  /** Wheel distance not yet spent on a step. */
  private acc = 0;

  constructor(private readonly el: HTMLElement) {
    this.terms = [JSON.parse(el.dataset.term!) as Term];
    this.delta = JSON.parse(el.dataset.delta || '{}') as Delta;

    const wake = () =>
      void loadEngine().then((e) => {
        this.engine = e;
        this.lookahead();
      });
    el.addEventListener('pointerenter', wake, { once: true });
    el.addEventListener('focusin', wake, { once: true });
    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    el.addEventListener('keydown', (e) => this.onKey(e));
  }

  private canForward(): boolean {
    return this.known && !this.done && !this.stopped;
  }

  /** Reduce the last term once and hold the result, so the next notch only has to show it. */
  private lookahead() {
    if (this.known || !this.engine) return;
    const next = this.engine.reduceOnce(this.terms[this.terms.length - 1], this.delta);
    this.ahead = next;
    this.known = true;
    if (!next) this.done = true;
    // One step can square a term, so the size is checked before it is ever shown.
    else if (this.engine.size(next) > MAX_NODES) this.stopped = true;
  }

  private canBack(): boolean {
    return this.terms.length > 1;
  }

  private onWheel(e: WheelEvent) {
    // A line or a page of scroll in the units the browser chose; 16px a line is close enough.
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
    if (dy === 0) return;
    if (!(dy > 0 ? this.canForward() : this.canBack())) {
      // Nothing left to do in that direction, so the page gets the scroll back.
      this.acc = 0;
      if (dy > 0) void loadEngine().then((en) => (this.engine = en));
      return;
    }
    e.preventDefault();
    if (Math.sign(dy) !== Math.sign(this.acc)) this.acc = 0;
    this.acc += dy;
    while (Math.abs(this.acc) >= WHEEL_STEP) {
      const dir = Math.sign(this.acc);
      if (!(dir > 0 ? this.forward() : this.back())) break;
      this.acc -= dir * WHEEL_STEP;
    }
  }

  private onKey(e: KeyboardEvent) {
    const forward = e.key === 'ArrowDown' || e.key === 'PageDown';
    const back = e.key === 'ArrowUp' || e.key === 'PageUp';
    if (!forward && !back) return;
    if (!(forward ? this.canForward() : this.canBack())) return;
    e.preventDefault();
    if (forward) this.forward();
    else this.back();
  }

  private forward(): boolean {
    if (!this.canForward()) return false;
    const next = this.ahead!;
    this.terms.push(next);
    const line = document.createElement('div');
    line.className = 'derivation-step';
    line.innerHTML = this.engine!.renderStep(next, false);
    this.el.append(line);
    this.trim();
    this.known = false;
    this.lookahead();
    return true;
  }

  private back(): boolean {
    if (!this.canBack()) return false;
    this.terms.pop();
    this.steps().pop()?.remove();
    // Undoing a step always leaves room for it to be taken again.
    this.done = false;
    this.stopped = false;
    this.known = false;
    this.lookahead();
    return true;
  }

  /** The rendered lines, one per kept term and in the same order. */
  private steps(): HTMLElement[] {
    return [...this.el.querySelectorAll<HTMLElement>('.derivation-step')];
  }

  private trim() {
    if (this.terms.length <= MAX_KEPT) return;
    this.terms.shift();
    this.steps()[0]?.remove();
    if (this.trimmed++ === 0) {
      const marker = document.createElement('div');
      marker.className = 'derivation-elided';
      marker.textContent = '\u22ee';
      this.el.prepend(marker);
    }
  }
}

export function initLambdaTerms(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('.derivation[data-term]')) {
    if (!el.dataset.ready) {
      el.dataset.ready = '1';
      new Derivation(el);
    }
  }
}
