import { animate, stagger } from 'animejs';

export function reduceMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 页面进入：卡片依次淡入，进度条填充，数字增长，关系线绘制 */
export function revealPage(root: HTMLElement | null): void {
  if (!root) return;
  const items = root.querySelectorAll<HTMLElement>('.stagger-in');
  if (reduceMotion()) {
    items.forEach((el) => {
      el.style.opacity = '1';
      el.style.transform = 'none';
    });
  } else {
    animate(items, {
      opacity: [0, 1],
      translateY: [10, 0],
      duration: 240,
      delay: stagger(24),
      ease: 'outCubic',
    });
  }
  animateBars(root);
  animateCounts(root);
  animateGraph(root);
}

export function animateBars(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('.meter-fill[data-progress]').forEach((el) => {
    const target = `${el.dataset.progress ?? 0}%`;
    if (reduceMotion()) {
      el.style.width = target;
      return;
    }
    el.style.width = '0%';
    animate(el, { width: target, duration: 420, ease: 'outCubic' });
  });
}

export function animateCounts(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count ?? 0);
    if (reduceMotion()) {
      el.textContent = String(target);
      return;
    }
    const proxy = { value: 0 };
    animate(proxy, {
      value: target,
      duration: 460,
      ease: 'outCubic',
      onUpdate: () => {
        el.textContent = String(Math.round(proxy.value));
      },
    });
  });
}

export function animateGraph(root: HTMLElement): void {
  const edges = Array.from(root.querySelectorAll<SVGPathElement>('.graph-edge'));
  if (!edges.length) return;
  edges.forEach((edge) => {
    const length = edge.getTotalLength();
    edge.style.strokeDasharray = String(length);
    edge.style.strokeDashoffset = String(length);
  });
  if (reduceMotion()) {
    edges.forEach((edge) => {
      edge.style.strokeDashoffset = '0';
    });
    return;
  }
  animate(edges, {
    strokeDashoffset: 0,
    duration: 920,
    delay: stagger(72),
    ease: 'inOutQuad',
  });
  animate(root.querySelectorAll('.graph-node'), {
    opacity: [0, 1],
    duration: 560,
    delay: stagger(50, { start: 160 }),
    ease: 'outQuint',
  });
}

export function toastIn(el: HTMLElement): void {
  if (reduceMotion()) {
    el.style.opacity = '1';
    el.style.transform = 'none';
    return;
  }
  el.style.opacity = '0';
  el.style.transform = 'translateY(8px)';
  animate(el, { opacity: 1, translateY: 0, duration: 220, ease: 'outCubic' });
}

export function toastOut(el: HTMLElement): void {
  if (reduceMotion()) {
    el.style.opacity = '0';
    return;
  }
  animate(el, { opacity: 0, duration: 180, ease: 'outQuad' });
}

export function modalIn(backdrop: HTMLElement): void {
  if (reduceMotion()) return;
  animate(backdrop, { opacity: [0, 1], duration: 140, ease: 'outQuad' });
  const panel = backdrop.querySelector<HTMLElement>('.modal');
  if (panel) animate(panel, { opacity: [0, 1], translateY: [6, 0], duration: 200, ease: 'outCubic' });
}

export function checkDraw(el: SVGPathElement): void {
  const length = el.getTotalLength();
  el.style.strokeDasharray = String(length);
  el.style.strokeDashoffset = String(length);
  if (reduceMotion()) {
    el.style.strokeDashoffset = '0';
    return;
  }
  animate(el, { strokeDashoffset: 0, duration: 700, ease: 'inOutQuad' });
}
