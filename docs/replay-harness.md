# Replay harness

Records the hand landmarks of a real session once, then re-measures finger judgement in Node
without a camera or MediaPipe.

## Record, export, label, measure

1. Write the script first, as `plan.json`: one entry per keystroke, naming the finger you will
   actually use (including the deliberately wrong ones).

   ```json
   [{ "code": "KeyF", "finger": "LeftIndex" }, { "code": "KeyE", "finger": "LeftIndex" }]
   ```

   Fingers are `Left` or `Right` followed by `Thumb`, `Index`, `Middle`, `Ring` or `Pinky`.
2. Open the app with `?replay=1`, calibrate, type the script, and let the analysis finish.
3. On the dashboard, press **Export Replay Data** (`spartan-replay-<time>.json`). Do it before
   leaving the dashboard: the capture is kept only while that screen is open.
4. Attach the labels, then edit `description` to say the camera angle, lighting and keyboard:

   ```bash
   npm run replay:label -- spartan-replay-123.json plan.json labelled.json
   ```

   It stops at the first keystroke whose code differs from the plan, and never overwrites a file.
5. Measure:

   ```bash
   npm run replay:metrics -- labelled.json
   npm run -s replay:metrics -- labelled.json --json
   ```

## Approach frames

With `?replay=1` the analyzer also infers, for every keystroke that has one, the frame from about
100 ms before the keydown (both hands). The fixture stores them as `approachFrames`
(`keystrokeIndex`, `timestamp`, `pressTimestamp`, `hands` before matching to the press hands) with
`calibrationQuality`, so the judgement constants (`JUDGEMENT` in `domain/fingerAnalysis.ts`) can be
re-tuned without recording again. The app's verdict only reads them for ambiguous keystrokes.
Older captures have neither field and replay without approach and with an unmeasured residual.
A `stills` capture has no frame before most keydowns: only a neighbouring keystroke's still that
falls within that 100 ms can serve. To tune the approach constants, record a capture whose
`frameSource` is `video` (for example by analysing a saved `.spartan-pending` file).

## Clock

`frames[].timestamp` and `keystrokes[].timestamp` are both in session time (ms, 0 = session start).
`frameSource` says which images the landmarks came from: `stills` (one JPEG per keystroke, already
in session time) or `video` (the recording). Absent means `video`.

For video, the analyzer converts video time once: `sessionMs = videoMs + videoOriginOffsetMs`.

`videoOriginOffsetMs` is (video t=0) − (session start). It is signed and normally negative,
because recording starts before the session does. It is already applied to `frames`, so replay
only validates it. A `stills` capture never has the field. For `video`, its absence means the offset was **not measured** (older captures, or
the first draw was skipped); 0 was assumed and those captures cannot be corrected afterwards.

## Privacy

A capture contains every keystroke. `spartan-replay-*.json` is git-ignored. Commit only scripted,
non-personal text, as a fixture under a different, deliberate name.

## Output

| Output | Definition |
|---|---|
| finger actually used x predicted | Is the detector right? |
| expected finger x predicted | What the app should see. Space is one `LeftThumb\|RightThumb` row |
| undetermined rate | strokes without a verdict / all strokes |
| attribution accuracy | predicted = label, over judged strokes |
| sensitivity | wrong-finger strokes judged wrong / all wrong-finger strokes, undetermined included |
| false reject rate | correct-finger strokes judged wrong / all correct-finger strokes, undetermined included |
| false accept rate | wrong-finger strokes judged correct / all wrong-finger strokes, undetermined included |
| undetermined reasons | out of reach / ambiguous / other (no matching frame, key not in the layout) |
| unresolved expectation | the key is not in the layout, or has no finger rule; excluded from both rates |

The expectation comes from the layout and key code, so a lost frame cannot shrink a denominator.
The app marks a "no finger rule" key (for example Delete) as wrong when a fingertip is within
reach (at most 1.5U), so such strokes count against the app-visible accuracy but not the rates above.

## Limits

- Frames are stored after crop selection and hand merging. Replay re-measures side assignment,
  homography, frame matching, finger judgement and aggregation. A change to frame targeting,
  cropping, `needsOtherHandInference` or the MediaPipe running mode needs a new capture.
- The fixtures in `src/domain/__tests__/fixtures/replay/` are **synthetic**. They guard against
  regressions and say nothing about real-world accuracy.
