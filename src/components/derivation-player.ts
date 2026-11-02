const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
const HOP_MS = 400;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

function morphId(el: Element): string | null {
  for (const cls of el.classList) {
    if (
      cls.startsWith('d-morph-') &&
      cls !== 'd-morph-keep' &&
      cls !== 'd-morph-replace' &&
      cls !== 'd-morph-exit' &&
      cls !== 'd-morph-enter'
    ) {
      return cls.slice('d-morph-'.length);
    }
  }
  return null;
}

function topMorphs(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.d-morph')].filter((el) => !el.parentElement?.closest('.d-morph'));
}

function relativeRect(el: HTMLElement, origin: DOMRect): { left: number; top: number; width: number; height: number } {
  const r = el.getBoundingClientRect();
  return { left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const t = window.setTimeout(() => resolve(), ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

function animateEl(el: HTMLElement, keyframes: Keyframe[], duration: number, signal: AbortSignal): Promise<void> {
  if (duration <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const anim = el.animate(keyframes, { duration, easing: EASE, fill: 'forwards' });
    const done = () => resolve();
    anim.addEventListener('finish', done, { once: true });
    anim.addEventListener('cancel', done, { once: true });
    signal.addEventListener(
      'abort',
      () => {
        anim.cancel();
        resolve();
      },
      { once: true },
    );
  });
}

async function playHop(
  stage: HTMLElement,
  hop: Element,
  duration: number,
  signal: AbortSignal,
  reverse = false,
): Promise<void> {
  const fromSrc = hop.querySelector(reverse ? '.derivation-to' : '.derivation-from');
  const toSrc = hop.querySelector(reverse ? '.derivation-from' : '.derivation-to');
  if (!fromSrc || !toSrc) return;

  stage.replaceChildren();
  const from = fromSrc.cloneNode(true) as HTMLElement;
  const to = toSrc.cloneNode(true) as HTMLElement;
  from.classList.add('derivation-frame', 'is-from');
  to.classList.add('derivation-frame', 'is-to');
  const overlay = document.createElement('div');
  overlay.className = 'derivation-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  stage.append(from, to, overlay);

  from.style.visibility = 'hidden';
  to.style.visibility = 'hidden';

  if (duration <= 0) {
    to.style.visibility = 'visible';
    overlay.remove();
    return;
  }

  const origin = stage.getBoundingClientRect();
  const fromMap = new Map<string, HTMLElement>();
  const toMap = new Map<string, HTMLElement>();
  for (const el of topMorphs(from)) {
    const id = morphId(el);
    if (id) fromMap.set(id, el);
  }
  for (const el of topMorphs(to)) {
    const id = morphId(el);
    if (id) toMap.set(id, el);
  }

  const ids = new Set([...fromMap.keys(), ...toMap.keys()]);
  const pending: Promise<void>[] = [];

  const fly = (
    el: HTMLElement,
    fromRect: { left: number; top: number; width: number; height: number },
    toRect: { left: number; top: number; width: number; height: number },
    fromOp: number,
    toOp: number,
  ) => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.classList.add('derivation-flyer');
    const fx = fromRect.left + fromRect.width / 2;
    const fy = fromRect.top + fromRect.height / 2;
    const tx = toRect.left + toRect.width / 2;
    const ty = toRect.top + toRect.height / 2;
    clone.style.position = 'absolute';
    clone.style.left = '0';
    clone.style.top = '0';
    clone.style.margin = '0';
    clone.style.transformOrigin = '50% 50%';
    overlay.append(clone);
    const cw = clone.getBoundingClientRect().width || fromRect.width;
    const ch = clone.getBoundingClientRect().height || fromRect.height;
    pending.push(
      animateEl(
        clone,
        [
          { transform: `translate(${fx - cw / 2}px, ${fy - ch / 2}px)`, opacity: fromOp },
          { transform: `translate(${tx - cw / 2}px, ${ty - ch / 2}px)`, opacity: toOp },
        ],
        duration,
        signal,
      ),
    );
  };

  for (const id of ids) {
    const a = fromMap.get(id);
    const b = toMap.get(id);
    if (a && b) {
      const ra = relativeRect(a, origin);
      const rb = relativeRect(b, origin);
      const replace = a.classList.contains('d-morph-replace') || b.classList.contains('d-morph-replace');
      if (replace) {
        fly(a, ra, rb, 1, 0);
        fly(b, ra, rb, 0, 1);
      } else {
        fly(a, ra, rb, 1, 1);
      }
    } else if (a) {
      const ra = relativeRect(a, origin);
      fly(a, ra, ra, 1, 0);
    } else if (b) {
      const rb = relativeRect(b, origin);
      fly(b, rb, rb, 0, 1);
    }
  }

  if (!ids.size) {
    from.style.visibility = 'visible';
    to.style.visibility = 'visible';
    pending.push(animateEl(from, [{ opacity: 1 }, { opacity: 0 }], duration, signal));
    pending.push(animateEl(to, [{ opacity: 0 }, { opacity: 1 }], duration, signal));
  }

  await Promise.all(pending);
  overlay.remove();
  from.style.visibility = 'hidden';
  to.style.visibility = 'visible';
}

function announce(figure: HTMLElement, text: string) {
  const live = figure.querySelector('.derivation-status');
  if (live) live.textContent = text;
}

function settleRow(row: HTMLElement) {
  row.classList.remove('is-active', 'is-pending');
  row.classList.add('is-settled');
  const stage = row.querySelector<HTMLElement>('.derivation-stage');
  if (stage) stage.replaceChildren();
}

function pendingRow(row: HTMLElement) {
  row.classList.remove('is-active', 'is-settled');
  row.classList.add('is-pending');
  const stage = row.querySelector<HTMLElement>('.derivation-stage');
  if (stage) stage.replaceChildren();
}

async function playRow(
  figure: HTMLElement,
  row: HTMLElement,
  reduced: boolean,
  signal: AbortSignal,
  reverse: boolean,
): Promise<void> {
  if (signal.aborted) return;
  row.classList.remove('is-settled', 'is-pending');
  row.classList.add('is-active');
  void row.offsetHeight;
  const hops = [...row.querySelectorAll('.derivation-hop')];
  const duration = reduced ? 0 : HOP_MS;
  let stage = row.querySelector<HTMLElement>('.derivation-stage');
  if (!stage) {
    stage = document.createElement('div');
    stage.className = 'derivation-stage';
    stage.setAttribute('aria-hidden', 'true');
    row.append(stage);
  }

  const seq = reverse ? [...hops].reverse() : hops;
  if (!seq.length || reduced) {
    const change = reverse
      ? (row.dataset.reverse ?? 'Reverted.')
      : (row.dataset.change ?? row.dataset.speech ?? '');
    if (change) announce(figure, change);
    if (reverse) pendingRow(row);
    else settleRow(row);
    return;
  }

  for (const hop of seq) {
    if (signal.aborted) return;
    const el = hop as HTMLElement;
    const change = reverse ? (el.dataset.reverse ?? '') : (el.dataset.change ?? '');
    if (change) announce(figure, change);
    await playHop(stage, hop, duration, signal, reverse);
    if (signal.aborted) return;
    await wait(reduced ? 0 : 50, signal);
  }
  if (reverse) pendingRow(row);
  else settleRow(row);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function computeTarget(figure: HTMLElement, rows: HTMLElement[]): number {
  const beats = Math.max(rows.length - 1, 0);
  if (!beats) return 0;
  const pad = figure.querySelector<HTMLElement>('.derivation-scroll-pad');
  const trigger = window.innerHeight * 0.58;
  if (pad && pad.offsetHeight > 0) {
    const segment = pad.offsetHeight / beats;
    const raw = (trigger - pad.getBoundingClientRect().top) / segment;
    return clamp(Math.floor(raw + 1e-4), 0, beats);
  }
  let target = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].getBoundingClientRect().top < trigger) target = i;
  }
  return target;
}

function ensureScrollPad(figure: HTMLElement, stack: HTMLElement, beats: number): HTMLElement {
  const existing = figure.querySelector<HTMLElement>('.derivation-scroll-pad');
  if (existing) {
    figure.style.setProperty('--derivation-beats', String(Math.max(beats, 1) + 1));
    return existing;
  }
  const track = document.createElement('div');
  track.className = 'derivation-track';
  const pin = document.createElement('div');
  pin.className = 'derivation-pin';
  const pad = document.createElement('div');
  pad.className = 'derivation-scroll-pad';
  pad.setAttribute('aria-hidden', 'true');
  const caption = figure.querySelector(':scope > figcaption');
  stack.replaceWith(track);
  pin.append(stack);
  if (caption) pin.append(caption);
  track.append(pin, pad);
  figure.style.setProperty('--derivation-beats', String(Math.max(beats, 1) + 1));
  return pad;
}

export function initDerivations(root: ParentNode = document): void {
  const figures = [...root.querySelectorAll<HTMLElement>('.block-derivation')];
  if (!figures.length) return;

  for (const figure of figures) {
    if (figure.dataset.derivationReady) continue;
    figure.dataset.derivationReady = '1';
    figure.classList.add('derivation-js');
    const rows = [...figure.querySelectorAll<HTMLElement>('.derivation-row')];
    if (!rows.length) continue;
    const stack = figure.querySelector<HTMLElement>('.derivation-stack');
    if (!stack) continue;
    ensureScrollPad(figure, stack, rows.length - 1);

    settleRow(rows[0]);
    for (let i = 1; i < rows.length; i++) pendingRow(rows[i]);

    let revealed = 0;
    let desired = 0;
    let gen = 0;
    let ctrl = new AbortController();

    const markNext = (index: number) => {
      for (let i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('is-next', i === index + 1);
      }
    };

    const snapTo = (target: number) => {
      for (let i = 0; i < rows.length; i++) {
        if (i <= target) settleRow(rows[i]);
        else pendingRow(rows[i]);
      }
      revealed = target;
      markNext(target);
    };

    const playToward = async (myGen: number) => {
      const reduced = REDUCED.matches;
      while (desired !== revealed && myGen === gen) {
        const signal = ctrl.signal;
        if (signal.aborted) return;
        if (reduced) {
          snapTo(desired);
          const text = rows[desired].dataset.change ?? rows[desired].dataset.speech ?? '';
          if (text) announce(figure, text);
          return;
        }
        const dir = desired > revealed ? 1 : -1;
        const from = revealed;
        const to = revealed + dir;
        const row = dir > 0 ? rows[to] : rows[from];
        markNext(to);
        await playRow(figure, row, false, signal, dir < 0);
        if (myGen !== gen || signal.aborted) return;
        revealed = to;
        markNext(revealed);
      }
      if (myGen === gen) snapTo(revealed);
    };

    const run = (target: number) => {
      if (target === desired) return;
      desired = target;
      gen += 1;
      ctrl.abort();
      ctrl = new AbortController();
      if (desired === revealed) {
        snapTo(revealed);
        return;
      }
      void playToward(gen);
    };

    const sync = () => {
      run(computeTarget(figure, rows));
    };

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        sync();
      });
    };

    snapTo(computeTarget(figure, rows));
    desired = revealed;
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('hashchange', onScroll);
    requestAnimationFrame(sync);
  }
}
