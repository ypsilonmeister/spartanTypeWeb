import type { KeyboardLayout, Key } from '../types/kle';
import type { Point } from './homography';
import type { HandSide } from '../types/session';

export type { HandSide } from '../types/session';

/**
 * キャリブレーションの新方式 (配列選択 + ホームポジション + コーナー) で使う
 * 「指 → キー」の対応定義。
 *
 * 設計の要点:
 * - 配列の種類 (row-staggered / column-staggered / split) の違いは、選択された
 *   KLE データが各キーの正しい (x, y) を持っているため、ここでアンカーキーの
 *   論理座標を引くだけで自動的に反映される。明示的な配列タイプ分岐は不要。
 * - ホーム8指 (FDSA / JKL;) と縦アンカー (Q,Z / P,/) を集約し、
 *   computeHomographyLS で過剰決定系を最小二乗で解く。
 */

/** MediaPipe HandLandmarker の指先ランドマーク index。 */
export const FINGERTIP_LANDMARK = {
  Thumb: 4,
  Index: 8,
  Middle: 12,
  Ring: 16,
  Pinky: 20,
} as const;

export type FingerName = keyof typeof FINGERTIP_LANDMARK;

/** ひとつのアンカーキー (どの手のどの指でどのキーを押さえるか)。 */
export interface AnchorSpec {
  /** KLE ラベル小文字での検索キー (例: 'f', ';', '/')。 */
  searchLabel: string;
  /** 標準タッチタイピングでそのキーを担当する手。 */
  hand: HandSide;
  /** 担当する指 (指先ランドマーク選択に使用)。 */
  finger: FingerName;
  /** UI 表示用ラベル。 */
  display: string;
}

/** ホームポジション8指。左右それぞれ 小指→人差し指の順。 */
export const HOME_ANCHORS: AnchorSpec[] = [
  { searchLabel: 'a', hand: 'Left', finger: 'Pinky', display: 'A' },
  { searchLabel: 's', hand: 'Left', finger: 'Ring', display: 'S' },
  { searchLabel: 'd', hand: 'Left', finger: 'Middle', display: 'D' },
  { searchLabel: 'f', hand: 'Left', finger: 'Index', display: 'F' },
  { searchLabel: 'j', hand: 'Right', finger: 'Index', display: 'J' },
  { searchLabel: 'k', hand: 'Right', finger: 'Middle', display: 'K' },
  { searchLabel: 'l', hand: 'Right', finger: 'Ring', display: 'L' },
  { searchLabel: ';', hand: 'Right', finger: 'Pinky', display: ';' },
];

/** 左コーナー: 左手小指で Q(上), Z(下)。縦方向アンカー。 */
export const LEFT_CORNER_ANCHORS: AnchorSpec[] = [
  { searchLabel: 'q', hand: 'Left', finger: 'Pinky', display: 'Q' },
  { searchLabel: 'z', hand: 'Left', finger: 'Pinky', display: 'Z' },
];

/** 右コーナー: 右手小指で P(上), /(下)。縦方向アンカー。 */
export const RIGHT_CORNER_ANCHORS: AnchorSpec[] = [
  { searchLabel: 'p', hand: 'Right', finger: 'Pinky', display: 'P' },
  { searchLabel: '/', hand: 'Right', finger: 'Pinky', display: '/' },
];

/** KLE レイアウトからラベル一致するキーを探し、その中心の論理座標を返す。 */
export function findKeyCenter(layout: KeyboardLayout, searchLabel: string): Point | null {
  const target = searchLabel.toLowerCase();
  let found: Key | undefined = layout.keys.find((k) =>
    k.label.toLowerCase().split('\n').includes(target)
  );
  if (!found) {
    // フォールバック: 部分一致 (記号キーで legend が複合の場合に拾う)
    found = layout.keys.find((k) => k.label.toLowerCase().includes(target));
  }
  if (!found) return null;
  return { x: found.x + found.w / 2, y: found.y + found.h / 2 };
}

export interface ResolvedAnchor extends AnchorSpec {
  /** KLE 論理座標 (見つからなければ null)。 */
  target: Point | null;
}

/** アンカー定義群をレイアウトに解決し、KLE 座標を付与する。 */
export function resolveAnchors(layout: KeyboardLayout, specs: AnchorSpec[]): ResolvedAnchor[] {
  return specs.map((spec) => ({ ...spec, target: findKeyCenter(layout, spec.searchLabel) }));
}

/** 1 つのアンカーを識別するキー (分割配列は左右に同じラベルの Space を持つ)。 */
export function anchorId(anchor: AnchorSpec): string {
  return `${anchor.hand}:${anchor.finger}:${anchor.searchLabel}`;
}

const keyCenter = (k: Key): Point => ({ x: k.x + k.w / 2, y: k.y + k.h / 2 });

const hasExactLabel = (k: Key, label: string): boolean =>
  k.label.toLowerCase().split('\n').includes(label);

/**
 * 分割配列で片手ぶんに追加するアンカー (上段の人差し指・数字段・親指) を含めた並び。
 * 追加分は完全一致で、その手の側にあるキーだけを採用する。無いキーは飛ばす。
 */
function splitSideAnchors(layout: KeyboardLayout, hand: HandSide): ResolvedAnchor[] {
  const isLeft = hand === 'Left';
  const corners = resolveAnchors(layout, isLeft ? LEFT_CORNER_ANCHORS : RIGHT_CORNER_ANCHORS);

  const f = findKeyCenter(layout, 'f');
  const j = findKeyCenter(layout, 'j');
  if (!f || !j) return corners;
  const middle = (f.x + j.x) / 2;
  const sideKeys = layout.keys.filter((k) => (isLeft ? keyCenter(k).x < middle : keyCenter(k).x > middle));

  const extras: ResolvedAnchor[] = [];
  for (const label of isLeft ? ['r', '4'] : ['u', '7']) {
    const key = sideKeys.find((k) => hasExactLabel(k, label));
    if (!key) continue;
    extras.push({
      searchLabel: label,
      hand,
      finger: 'Index',
      display: label.toUpperCase(),
      target: keyCenter(key),
    });
  }

  const bottom = corners[1]?.target;
  if (bottom) {
    const indexX = (isLeft ? f : j).x;
    const thumbKeys = sideKeys.filter((k) => k.label.trim() !== '' && keyCenter(k).y > bottom.y + 0.5);
    const thumb =
      thumbKeys.find((k) => hasExactLabel(k, 'space')) ??
      [...thumbKeys].sort((a, b) => Math.abs(keyCenter(a).x - indexX) - Math.abs(keyCenter(b).x - indexX))[0];
    if (thumb) {
      const display = thumb.label.split('\n')[0];
      extras.push({
        searchLabel: display.toLowerCase(),
        hand,
        finger: 'Thumb',
        display,
        target: keyCenter(thumb),
      });
    }
  }

  return [...corners, ...extras];
}

/** ホームの次に 1 キーずつ取得するアンカーの順番。手ごとにまとめて移動を減らす。 */
export function buildStepAnchors(layout: KeyboardLayout): ResolvedAnchor[] {
  if (!layout.isSplit) {
    return resolveAnchors(layout, [...LEFT_CORNER_ANCHORS, ...RIGHT_CORNER_ANCHORS]);
  }
  return [...splitSideAnchors(layout, 'Left'), ...splitSideAnchors(layout, 'Right')];
}
