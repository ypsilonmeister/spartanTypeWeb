/** jsdom 無しで hook を動かすための最小限の React 代替。 */
export function createReactStandIn() {
  const slots: unknown[] = [];
  let index = 0;
  let pending: (() => void)[] = [];
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const slot = <T>(init: () => T): T => {
    const i = index++;
    if (!(i in slots)) slots[i] = init();
    return slots[i] as T;
  };
  const memo = <T>(fn: () => T, deps: unknown[]): T => {
    const s = slot(() => ({ deps: undefined as unknown[] | undefined, value: undefined as T }));
    if (!same(s.deps, deps)) Object.assign(s, { deps, value: fn() });
    return s.value;
  };
  type EffectSlot = { deps?: unknown[]; cleanup?: void | (() => void) };

  return {
    useMemo: memo,
    useCallback: <T>(fn: T, deps: unknown[]) => memo(() => fn, deps),
    useRef: <T>(value: T) => slot(() => ({ current: value })),
    useState: <T>(init: T) => {
      const s = slot(() => {
        const state = {
          value: init,
          set: (next: T | ((prev: T) => T)) => {
            state.value = typeof next === 'function' ? (next as (p: T) => T)(state.value) : next;
          },
        };
        return state;
      });
      return [s.value, s.set] as const;
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const s = slot<EffectSlot>(() => ({}));
      if (!same(s.deps, deps)) {
        s.deps = deps;
        pending.push(() => {
          s.cleanup?.();
          s.cleanup = fn();
        });
      }
    },
    /** 1 回だけ描画して effect を流す。 */
    renderOnce<T>(hook: () => T): T {
      index = 0;
      pending = [];
      const result = hook();
      pending.forEach((run) => run());
      return result;
    },
    unmount() {
      for (const s of slots) (s as EffectSlot | undefined)?.cleanup?.();
      slots.length = 0;
    },
    reset() {
      slots.length = 0;
    },
  };
}
