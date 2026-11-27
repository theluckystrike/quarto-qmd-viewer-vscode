'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseQuartoFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
} = require('../src/quartoview');
const { QuartoViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const sampleQmd = fs.readFileSync(path.join(__dirname, '..', 'samples', 'analysis.qmd'));
const sampleCfg = fs.readFileSync(path.join(__dirname, '..', 'samples', '_quarto.yml'));

test('parses .qmd frontmatter, chunks, imports, and findings', () => {
  const parsed = parseQuartoFile(sampleQmd, 'analysis.qmd');
  assert.equal(parsed.meta.format, 'Quarto Document (.qmd)');
  assert.ok(parsed.rows.length >= 10);
  assert.ok(parsed.ruleItems.some((r) => r.name === 'load-data'));
  assert.ok(parsed.runtimeItems.some((r) => r.name === 'pandas'));
  assert.ok(parsed.runtimeItems.some((r) => r.name === 'ggplot2'));
  assert.ok(parsed.findings.some((f) => f.rule === 'QMD-SEC-001'));
  assert.ok(parsed.findings.some((f) => f.rule === 'QMD-DUP-001'));
  assert.ok(parsed.findings.some((f) => f.rule === 'QMD-REP-001'));
  assert.ok(parsed.findings.some((f) => f.rule === 'QMD-FMT-001'));
});

test('parses _quarto.yml config and flags pre-render hook and HTTP site-url', () => {
  const parsed = parseQuartoFile(sampleCfg, '_quarto.yml');
  assert.equal(parsed.meta.format, 'Quarto Project Config');
  assert.ok(parsed.rows.length >= 6);
  assert.ok(parsed.findings.some((f) => f.rule === 'QCFG-SEC-002'));
  assert.ok(parsed.findings.some((f) => f.rule === 'QCFG-CFG-002'));
});

test('clean .qmd has zero error findings', () => {
  const clean = [
    '---',
    'title: "Clean Report"',
    'execute:',
    '  freeze: auto',
    '---',
    '',
    '```{python}',
    '#| label: calc',
    'import math',
    'x = math.sqrt(9)',
    '```',
  ].join('\n');
  const parsed = parseQuartoFile(clean, 'clean.qmd');
  assert.equal(parsed.stats.findingErrors, 0);
  assert.equal(parsed.stats.findingWarnings, 0);
});

test('view model filters by kind, findings, and text', () => {
  const parsed = parseQuartoFile(sampleQmd, 'analysis.qmd');
  const vm = new QuartoViewModel(parsed, 'analysis.qmd', sampleQmd.length);
  assert.equal(vm.totalCount(), parsed.rows.length);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 2);
  assert.ok(vm.setFilter({ text: 'pandas' }) >= 1);
  assert.ok(vm.detail(1));
});

test('markdown audit, diff, and CSV/MD inventory export work', () => {
  const p1 = parseQuartoFile(sampleQmd, 'analysis.qmd');
  const p2 = parseQuartoFile(sampleCfg, '_quarto.yml');
  const audit = buildAuditMarkdown([{ fileName: 'analysis.qmd', parsed: p1 }]);
  assert.match(audit, /QMD-SEC-001/);
  const diff = buildDiffMarkdown('analysis.qmd', p1, '_quarto.yml', p2);
  assert.match(diff, /Quarto Diff:/);
  const csv = buildInventoryCsv(p1);
  assert.match(csv, /^line,badge,scope,name,value,errors,warnings/);
  const md = buildInventoryMarkdown(p1, 'analysis.qmd');
  assert.match(md, /Quarto Inventory: analysis\.qmd/);
});

test('editorHtml emits strict CSP with nonce', () => {
  const html = editorHtml({
    cspSource: 'vscode-webview://test',
    script: 'vscode-webview://test/viewer.js',
    styleUri: 'vscode-webview://test/viewer.css',
    title: 'analysis.qmd',
    nonce: 'abc123',
  });
  assert.match(csp('vscode-webview://test', 'abc123'), /default-src 'none'/);
  assert.match(html, /nonce="abc123"/);
});
