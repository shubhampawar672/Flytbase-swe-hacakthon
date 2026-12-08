import fs from 'node:fs';

const file = 'report/results.json';
if (!fs.existsSync(file)) {
  console.error('No report/results.json. Run: npx playwright test');
  process.exit(2);
}
const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const strip = (s = '') => s.replace(/\u001b\[[0-9;]*m/g, '');
const rows = [];

function walk(suite, trail) {
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests ?? []) {
      const last = t.results?.[t.results.length - 1] ?? {};
      rows.push({
        title: [...trail, spec.title].join(' > '),
        status: t.status, // expected | unexpected | flaky | skipped
        error: strip(last.error?.message ?? '').split('\n').filter(Boolean).slice(0, 4).join(' | '),
        notes: (t.annotations ?? []).map((a) => `${a.type}: ${a.description}`),
        evidence: (last.attachments ?? []).filter((a) => a.path).map((a) => a.path),
      });
    }
  }
  for (const s of suite.suites ?? []) walk(s, [...trail, s.title].filter(Boolean));
}
for (const s of j.suites ?? []) walk(s, [s.title].filter(Boolean));

const count = (s) => rows.filter((r) => r.status === s).length;
const failed = rows.filter((r) => r.status === 'unexpected');
const flaky = rows.filter((r) => r.status === 'flaky');
const skipped = rows.filter((r) => r.status === 'skipped');
const verdict = failed.length === 0 && flaky.length === 0 ? 'HEALTHY' : 'PROBLEMS FOUND';

let md = `# Test report\n\nVerdict: **${verdict}**\n\n`;
md += `- passed: ${count('expected')}\n- failed: ${failed.length}\n- flaky (passed only on retry): ${flaky.length}\n- skipped: ${skipped.length}\n\n`;
for (const r of [...failed, ...flaky]) {
  md += `## ${r.status === 'flaky' ? 'FLAKY' : 'FAIL'}: ${r.title}\n\n${r.error}\n\n`;
  for (const n of r.notes) md += `- ${n}\n`;
  for (const e of r.evidence) md += `- evidence: ${e}\n`;
  md += '\n';
}
if (skipped.length) {
  md += '## Skipped\n\n';
  for (const r of skipped) md += `- ${r.title}\n`;
}
fs.writeFileSync('report/report.md', md);
console.log(md);
process.exit(verdict === 'HEALTHY' ? 0 : 1);
