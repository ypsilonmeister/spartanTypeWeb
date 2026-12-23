/**
 * Finger-judgement metrics from labelled replay fixtures (docs/replay-harness.md).
 *
 *   node scripts/replay_metrics.mjs metrics <fixture.json>... [--json]
 *   node scripts/replay_metrics.mjs label <capture.json> <plan.json> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const USAGE = `usage:
  npm run replay:metrics -- <fixture.json>... [--json]
  npm run replay:label -- <capture.json> <plan.json> <out.json>`;

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
};

const format = ({ numerator, denominator, rate }) =>
  `${rate === null ? 'n/a' : `${(rate * 100).toFixed(1)}%`} (${numerator}/${denominator})`;

function printMatrix(replay, title, matrix) {
  const { FINGER_NAMES, UNDETERMINED, UNRESOLVED } = replay;
  const order = [...FINGER_NAMES, 'LeftThumb|RightThumb', UNRESOLVED];
  const rank = (row) => (order.indexOf(row) + 1 || order.length + 1);
  const rows = Object.keys(matrix).sort((a, b) => rank(a) - rank(b));
  const columns = [...FINGER_NAMES, UNDETERMINED].filter((c) => rows.some((r) => matrix[r][c]));
  console.log(`\n${title} (rows) x predicted finger (columns)`);
  console.table(
    Object.fromEntries(
      rows.map((r) => [r, Object.fromEntries(columns.map((c) => [c, matrix[r][c] ?? 0]))])
    )
  );
}

function printReport(replay, path, m) {
  console.log(`\n=== ${path} ===`);
  console.log(`provenance: ${m.provenance}`);
  if (m.provenance === 'synthetic') {
    console.log('NOTE: synthetic data guards against regressions; this is not real-world accuracy.');
  }
  console.log(`description: ${m.description}`);
  console.log(`keystrokes: ${m.keystrokes} (judged ${m.app.judged})`);
  console.log(
    `app-visible accuracy: ${m.app.accuracy === null ? 'n/a' : `${m.app.accuracy.toFixed(1)}%`}`
  );
  printMatrix(replay, 'finger actually used', m.labelMatrix);
  printMatrix(replay, 'expected finger', m.expectedMatrix);
  console.log(`undetermined rate:    ${format(m.undeterminedRate)}`);
  console.log(`attribution accuracy: ${format(m.attributionAccuracy)}`);
  console.log(`sensitivity:          ${format(m.sensitivity)}`);
  console.log(`false reject rate:    ${format(m.falseRejectRate)}`);
  console.log(`false accept rate:    ${format(m.falseAcceptRate)}`);
  const { outOfReach, ambiguous, other } = m.undeterminedReasons;
  console.log(`undetermined reasons: out of reach ${outOfReach}, ambiguous ${ambiguous}, other ${other}`);
  const { correctFinger, wrongFinger, unresolved } = m.groups;
  console.log(
    `undetermined per group: correct-finger ${correctFinger.undetermined}/${correctFinger.total}, ` +
      `wrong-finger ${wrongFinger.undetermined}/${wrongFinger.total}, ` +
      `unresolved ${unresolved.undetermined}/${unresolved.total}`
  );
  const { keyNotInLayout, noFingerRule } = m.unresolved;
  console.log(
    `unresolved expectation: ${unresolved.total} ` +
      `(key not in layout ${keyNotInLayout}, no finger rule ${noFingerRule})`
  );
  if (noFingerRule > 0) {
    console.log(
      'NOTE: the app marks "no finger rule" strokes as wrong when a fingertip is within reach, ' +
        'so they count against app-visible accuracy while being excluded from the rates above.'
    );
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const json = args.includes('--json');
  const paths = args.filter((a) => a !== '--json');
  const valid =
    (command === 'metrics' && paths.length > 0) || (command === 'label' && paths.length === 3);
  if (!valid) throw new Error(USAGE);

  // Vite resolves the extensionless TypeScript imports, so app, tests and script share one module.
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const replay = await server.ssrLoadModule('/src/domain/replay.ts');
    const load = (path) => {
      const data = readJson(path);
      try {
        return replay.parseReplayFixture(data);
      } catch (error) {
        throw new Error(`${path}: ${error.message}`);
      }
    };

    if (command === 'label') {
      const [capture, plan, out] = paths;
      const labelled = replay.applyLabels(load(capture), readJson(plan));
      writeFileSync(out, `${JSON.stringify(labelled)}\n`, { flag: 'wx' });
      console.log(`Wrote ${labelled.labels.length} labels to ${out}`);
      return;
    }

    // Measure everything first, so one bad file cannot leave a partial report behind.
    const reports = paths.map((path) => {
      const fixture = load(path);
      if (!fixture.labels) throw new Error(`${path}: fixture is unlabelled`);
      return { path, ...replay.summarizeReplay(fixture, replay.replaySession(fixture)) };
    });
    if (json) console.log(JSON.stringify(reports, null, 2));
    else for (const report of reports) printReport(replay, report.path, report);
  } finally {
    await server.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
