/** AnalysisPhase の effect を jsdom 無しで流し、中止 → やり直しでワーカーが替わることを見る。 */
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisPhase } from '../AnalysisPhase';
import { AnalysisStatusView } from '../AnalysisStatusView';
import { runOfflineAnalysis } from '../../../infra/offlineAnalyzer';

const harness = vi.hoisted(() => ({
  react: null as unknown as { renderOnce<T>(hook: () => T): T },
  worker: {} as Worker,
  restartWorker: vi.fn(),
}));

vi.mock('react', async (importOriginal) => {
  const { createReactStandIn } = await import('../../../hooks/__tests__/reactStandIn');
  const standIn = createReactStandIn();
  harness.react = standIn;
  return {
    ...(await importOriginal<typeof import('react')>()),
    ...standIn,
    // DOM が無いので、要素の ref には空のオブジェクトを入れておく。
    useRef: <T,>(value: T) => standIn.useRef(value ?? ({} as T)),
    useReducer: <S, A>(reducer: (state: S, action: A) => S, initial: S) => {
      const [state, set] = standIn.useState(initial);
      return [state, (action: A) => set((previous: S) => reducer(previous, action))];
    },
  };
});
vi.mock('../../../hooks/useWorker', () => ({
  useWorker: () => ({
    worker: harness.worker,
    isWorkerReady: true,
    workerError: null,
    isWorkerSlow: false,
    delegate: 'GPU',
    restartWorker: harness.restartWorker,
  }),
  getWorkerSnapshot: () => ({ worker: harness.worker }),
}));
vi.mock('../../../hooks/useLanguage', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));
vi.mock('../../../infra/offlineAnalyzer', () => ({ runOfflineAnalysis: vi.fn() }));

type ViewProps = Parameters<typeof AnalysisStatusView>[0];

describe('cancelling a stills run', () => {
  it('starts again with a new worker once analysing was reported', () => {
    const cancel = vi.fn();
    vi.mocked(runOfflineAnalysis).mockImplementation((options) => {
      // The stills attempt reports this from its source's onLoaded.
      options.onProgress({ status: 'analyzing' });
      return { cancel };
    });
    const unanalyzedData = { blob: new Blob(['v']), keystrokes: [], homography: [] };
    const props = {
      unanalyzedData: unanalyzedData as never,
      layout: {} as never,
      onAnalysisComplete: vi.fn(),
      onDiscard: vi.fn(),
    };
    const render = () => {
      const tree = harness.react.renderOnce(() => AnalysisPhase(props)) as ReactElement<{
        children: ReactElement<ViewProps>[];
      }>;
      return tree.props.children.find((child) => child && child.type === AnalysisStatusView)!.props;
    };

    render().onCancel();
    render().onStartAgain();
    expect(harness.restartWorker).not.toHaveBeenCalled();
    render();
    expect(cancel).toHaveBeenCalled();
    expect(harness.restartWorker).toHaveBeenCalledOnce();
    expect(runOfflineAnalysis).toHaveBeenCalledOnce();
  });
});
