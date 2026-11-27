'use strict';
// Offline parser, dependency inspector, and hygiene auditor for Quarto (.qmd) and _quarto.yml/.yaml files.

const SECRET_KEY_RE = /(api[_-]?key|secret|token|password|passwd|access[_-]?key|private[_-]?key|client[_-]?secret|bearer|auth[_-]?token|dsn)/i;
const SECRET_VAL_RE = /(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{16,})/i;
const SHELL_DANGER_RE = /(curl\s+[^|\n]+\|\s*(ba)?sh|wget\s+[^|\n]+\|\s*(ba)?sh|os\.system\s*\(|subprocess\.(Popen|run|call)\s*\([^)]*shell\s*=\s*True|\beval\s*\(|system2?\s*\()/i;
const LOCAL_PATH_RE = /(\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\[A-Za-z0-9._-]+\\)/;

function cleanScalar(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s.replace(/\s+#.*$/, '').trim();
}

function isPlaceholder(val) {
  const v = String(val || '').trim().toLowerCase();
  if (!v) return true;
  if (/^\$\{?[a-z0-9_.-]+\}?$/i.test(v)) return true;
  if (/^(env|os\.environ|sys\.getenv|process\.env)/i.test(v)) return true;
  if (/^(changeme|example|placeholder|redacted|none|null|false|true|your[_-]?key|xxx+|dummy|test)$/i.test(v)) return true;
  return false;
}

function parseSimpleYamlLines(lines, startLineOffset) {
  const entries = [];
  const stack = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const lineNo = startLineOffset + i + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = rawLine.search(/\S/);
    while (stack.length && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    const listMatch = trimmed.match(/^-\s+(.+)$/);
    if (listMatch) {
      const parentPath = stack.length ? stack.map((s) => s.key).join('.') : 'root';
      const itemText = listMatch[1].trim();
      const kv = itemText.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (kv) {
        const key = `${parentPath}[].${kv[1]}`;
        entries.push({ line: lineNo, scope: parentPath, key, name: kv[1], value: cleanScalar(kv[2]), raw: rawLine });
        stack.push({ indent: indent + 2, key: kv[1] });
      } else {
        entries.push({ line: lineNo, scope: parentPath, key: `${parentPath}[]`, name: parentPath.split('.').pop() || 'item', value: cleanScalar(itemText), raw: rawLine });
      }
      continue;
    }
    const kvMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      const k = kvMatch[1];
      const v = cleanScalar(kvMatch[2]);
      const scope = stack.length ? stack.map((s) => s.key).join('.') : 'root';
      const fullKey = stack.length ? `${scope}.${k}` : k;
      if (!v) {
        stack.push({ indent, key: k });
        entries.push({ line: lineNo, scope, key: fullKey, name: k, value: '(section)', raw: rawLine, isSection: true });
      } else {
        entries.push({ line: lineNo, scope, key: fullKey, name: k, value: v, raw: rawLine, isSection: false });
      }
    }
  }
  return entries;
}

function extractImports(lang, codeLines, startLine) {
  const imports = [];
  const l = (lang || '').toLowerCase();
  for (let i = 0; i < codeLines.length; i += 1) {
    const ln = codeLines[i];
    const t = ln.trim();
    const lineNo = startLine + i;
    if (!t || t.startsWith('#')) continue;
    if (l === 'python' || l === 'py') {
      const m1 = t.match(/^import\s+([A-Za-z0-9_.,\s]+)/);
      const m2 = t.match(/^from\s+([A-Za-z0-9_.]+)\s+import\s+/);
      if (m1) {
        for (const mod of m1[1].split(',')) {
          const pkg = mod.trim().split(/\s+as\s+/i)[0].trim().split('.')[0];
          if (pkg) imports.push({ line: lineNo, lang: 'python', pkg, raw: ln });
        }
      } else if (m2) {
        imports.push({ line: lineNo, lang: 'python', pkg: m2[1].split('.')[0], raw: ln });
      }
    } else if (l === 'r') {
      const mr = t.match(/^(?:library|require)\s*\(\s*["']?([A-Za-z0-9_.]+)["']?/);
      if (mr) imports.push({ line: lineNo, lang: 'r', pkg: mr[1], raw: ln });
    } else if (l === 'julia') {
      const mj = t.match(/^(?:using|import)\s+([A-Za-z0-9_.,\s]+)/);
      if (mj) {
        for (const mod of mj[1].split(',')) {
          const pkg = mod.trim().split(':')[0].trim();
          if (pkg) imports.push({ line: lineNo, lang: 'julia', pkg, raw: ln });
        }
      }
    } else if (l === 'ojs' || l === 'js' || l === 'javascript') {
      const mo = t.match(/^import\s+.*?\s+from\s+["']([^"']+)["']/);
      if (mo) imports.push({ line: lineNo, lang: l, pkg: mo[1], raw: ln });
    }
  }
  return imports;
}

function parseQuartoFile(input, fileName = 'document.qmd') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const lower = String(fileName || '').toLowerCase();
  const isConfig = /^_quarto\.ya?ml$/i.test(lower) || lower.endsWith('.yml') || lower.endsWith('.yaml');
  const format = isConfig ? 'Quarto Project Config' : 'Quarto Document (.qmd)';

  const rows = [];
  const ruleItems = [];
  const runtimeItems = [];
  const hygieneItems = [];
  const findings = [];
  let idx = 0;

  function addFinding(severity, rule, target, line, message, rowRef) {
    const f = { severity, rule, target, line, message };
    findings.push(f);
    hygieneItems.push({ line, check: rule, target, status: severity, detail: message });
    if (rowRef) {
      rowRef.findings.push(f);
      if (severity === 'error') rowRef.errorCount += 1;
      else rowRef.warningCount += 1;
      rowRef.risk = rowRef.errorCount > 0 ? 'high' : 'medium';
    }
  }

  function pushRow(obj) {
    idx += 1;
    const r = {
      index: idx,
      line: obj.line || 1,
      name: obj.name || '',
      scope: obj.scope || 'root',
      kind: obj.kind || 'rule',
      value: obj.value || '',
      badge: obj.badge || 'entry',
      risk: 'low',
      errorCount: 0,
      warningCount: 0,
      raw: obj.raw || '',
      findings: [],
      attrs: obj.attrs || {},
    };
    rows.push(r);
    return r;
  }

  if (isConfig) {
    const yamlEntries = parseSimpleYamlLines(lines, 0);
    let hasFreeze = false;
    let hasProjectType = false;
    for (const e of yamlEntries) {
      if (e.isSection) continue;
      const isRuntime = /(^|\.)(pre-render|post-render|execute|freeze|cache|profile|site-url|output-dir)/i.test(e.key);
      const r = pushRow({
        line: e.line,
        name: e.key,
        scope: e.scope,
        kind: isRuntime ? 'runtime' : 'rule',
        value: e.value,
        badge: isRuntime ? 'runtime' : 'config',
        raw: e.raw,
        attrs: { key: e.key, scope: e.scope, value: e.value },
      });
      if (isRuntime) {
        runtimeItems.push({ line: e.line, group: e.scope, name: e.key, value: e.value, status: 'ok', detail: 'Project runtime or build setting' });
      } else {
        ruleItems.push({ line: e.line, group: e.scope, name: e.key, value: e.value, status: 'ok', detail: 'Quarto project configuration key' });
      }
      if (/execute\.freeze$/i.test(e.key) || e.key === 'freeze') hasFreeze = true;
      if (/project\.type$/i.test(e.key)) hasProjectType = true;

      if ((SECRET_KEY_RE.test(e.name) && !isPlaceholder(e.value)) || SECRET_VAL_RE.test(e.value)) {
        addFinding('error', 'QCFG-SEC-001', e.key, e.line, `Possible hardcoded secret or token in "${e.key}". Use environment variables instead.`, r);
      }
      if (/(pre-render|post-render)/i.test(e.key)) {
        addFinding('warning', 'QCFG-SEC-002', e.key, e.line, `Render hook "${e.value}" executes during quarto render; verify script integrity.`, r);
      }
      if (/^http:\/\//i.test(e.value) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(e.value)) {
        addFinding('warning', 'QCFG-CFG-002', e.key, e.line, `Insecure HTTP URL "${e.value}" in project config; prefer HTTPS.`, r);
      }
      if (/output-dir$/i.test(e.key) && e.value.includes('..')) {
        addFinding('warning', 'QCFG-CFG-003', e.key, e.line, `Output directory "${e.value}" traverses outside project root.`, r);
      }
    }
    if (!hasFreeze) {
      hygieneItems.push({ line: 1, check: 'QCFG-CFG-001', target: 'execute.freeze', status: 'warning', detail: 'No execute.freeze setting found; set freeze: auto for reproducible multi-file builds.' });
      findings.push({ severity: 'warning', rule: 'QCFG-CFG-001', target: 'execute.freeze', line: 1, message: 'No execute.freeze setting found; set freeze: auto for reproducible multi-file builds.' });
    }
    if (!hasProjectType) {
      hygieneItems.push({ line: 1, check: 'QCFG-CFG-003', target: 'project.type', status: 'warning', detail: 'No project.type defined (e.g. website, book, manuscript, default).' });
      findings.push({ severity: 'warning', rule: 'QCFG-CFG-003', target: 'project.type', line: 1, message: 'No project.type defined (e.g. website, book, manuscript, default).' });
    }
  } else {
    // Parse .qmd: frontmatter, headings, fenced chunks, imports, cross-refs
    let bodyStart = 0;
    let hasFreeze = false;
    if (lines[0] && lines[0].trim() === '---') {
      let endIdx = -1;
      for (let i = 1; i < lines.length; i += 1) {
        const t = lines[i].trim();
        if (t === '---' || t === '...') { endIdx = i; break; }
      }
      if (endIdx > 0) {
        const fmLines = lines.slice(1, endIdx);
        const fmEntries = parseSimpleYamlLines(fmLines, 1);
        for (const e of fmEntries) {
          if (e.isSection) continue;
          const isParamOrExec = /(^|\.)(params|execute|jupyter|engine|freeze|cache)/i.test(e.key);
          const r = pushRow({
            line: e.line,
            name: e.key,
            scope: 'frontmatter',
            kind: isParamOrExec ? 'runtime' : 'rule',
            value: e.value,
            badge: isParamOrExec ? 'param/exec' : 'frontmatter',
            raw: e.raw,
            attrs: { section: 'frontmatter', key: e.key, value: e.value },
          });
          if (isParamOrExec) {
            runtimeItems.push({ line: e.line, group: 'frontmatter', name: e.key, value: e.value, status: 'ok', detail: 'Execution or parameter setting' });
          } else {
            ruleItems.push({ line: e.line, group: 'frontmatter', name: e.key, value: e.value, status: 'ok', detail: 'YAML frontmatter metadata' });
          }
          if (/freeze$/i.test(e.key)) hasFreeze = true;
          if ((SECRET_KEY_RE.test(e.name) && !isPlaceholder(e.value)) || SECRET_VAL_RE.test(e.value)) {
            addFinding('error', 'QMD-SEC-001', e.key, e.line, `Possible hardcoded secret in frontmatter "${e.key}". Move credentials to environment variables.`, r);
          }
          if (LOCAL_PATH_RE.test(e.value)) {
            addFinding('warning', 'QMD-REP-001', e.key, e.line, `Machine-specific local path "${e.value}" reduces notebook reproducibility.`, r);
          }
          if (/(embed-resources|self-contained)$/i.test(e.name) && /^false$/i.test(e.value)) {
            addFinding('warning', 'QMD-FMT-001', e.key, e.line, `"${e.key}: false" requires external asset directories when sharing rendered HTML.`, r);
          }
        }
        bodyStart = endIdx + 1;
      }
    }

    const seenLabels = new Map();
    let chunkCount = 0;
    let unlabeledChunks = 0;

    for (let i = bodyStart; i < lines.length; i += 1) {
      const line = lines[i];
      const lineNo = i + 1;

      const fence = line.match(/^(`{3,}|~{3,})\s*\{([A-Za-z0-9_+-]+)(?:[\s,]+([^}]*))?\}\s*$/);
      if (fence) {
        const delim = fence[1];
        const lang = fence[2];
        const headerOpts = (fence[3] || '').trim();
        const chunkLines = [];
        const chunkOpts = {};
        let j = i + 1;
        while (j < lines.length && !lines[j].trim().startsWith(delim)) {
          const cl = lines[j];
          chunkLines.push(cl);
          const optM = cl.match(/^\s*#\|\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
          if (optM) chunkOpts[optM[1]] = cleanScalar(optM[2]);
          j += 1;
        }
        chunkCount += 1;
        const label = chunkOpts.label || (headerOpts && !headerOpts.includes('=') ? headerOpts.split(/[,\s]+/)[0] : '') || `chunk-${chunkCount}`;
        const hasExplicitLabel = Boolean(chunkOpts.label || (headerOpts && !headerOpts.includes('=')));
        if (!hasExplicitLabel) unlabeledChunks += 1;

        const r = pushRow({
          line: lineNo,
          name: `${lang}:${label}`,
          scope: `chunk:${lang}`,
          kind: 'rule',
          value: `${chunkLines.length} lines${chunkOpts.eval ? ` · eval=${chunkOpts.eval}` : ''}${chunkOpts.echo ? ` · echo=${chunkOpts.echo}` : ''}`,
          badge: lang,
          raw: [line, ...chunkLines.slice(0, 20), lines[j] || delim].join('\n'),
          attrs: { language: lang, label, lines: chunkLines.length, options: chunkOpts, headerOptions: headerOpts },
        });
        ruleItems.push({
          line: lineNo,
          group: `chunk:${lang}`,
          name: label,
          value: `${chunkLines.length} lines`,
          status: 'ok',
          detail: Object.keys(chunkOpts).length ? Object.entries(chunkOpts).map(([k, v]) => `${k}=${v}`).join(', ') : 'Executable code chunk',
        });

        if (hasExplicitLabel) {
          if (seenLabels.has(label)) {
            addFinding('error', 'QMD-DUP-001', label, lineNo, `Duplicate chunk label "${label}" (first declared at line ${seenLabels.get(label)}).`, r);
          } else {
            seenLabels.set(label, lineNo);
          }
        }

        const chunkBody = chunkLines.join('\n');
        for (let k = 0; k < chunkLines.length; k += 1) {
          const cl = chunkLines[k];
          const clNo = lineNo + 1 + k;
          const assignSecret = cl.match(/\b([A-Za-z0-9_]*(?:api_?key|secret|token|password|passwd|bearer)[A-Za-z0-9_]*)\s*(?:=|<-)\s*["']([^"']{4,})["']/i);
          if ((assignSecret && !isPlaceholder(assignSecret[2])) || SECRET_VAL_RE.test(cl)) {
            addFinding('error', 'QMD-SEC-001', `${lang}:${label}`, clNo, `Hardcoded credential or API key detected in chunk "${label}".`, r);
          }
          if (SHELL_DANGER_RE.test(cl)) {
            addFinding('error', 'QMD-SEC-002', `${lang}:${label}`, clNo, `Potentially unsafe shell/eval call detected in chunk "${label}".`, r);
          }
          if (LOCAL_PATH_RE.test(cl)) {
            addFinding('warning', 'QMD-REP-001', `${lang}:${label}`, clNo, `Absolute local filesystem path in chunk "${label}" breaks portability.`, r);
          }
        }

        const imps = extractImports(lang, chunkLines, lineNo + 1);
        for (const imp of imps) {
          pushRow({
            line: imp.line,
            name: imp.pkg,
            scope: `import:${imp.lang}`,
            kind: 'runtime',
            value: `in ${label}`,
            badge: 'import',
            raw: imp.raw,
            attrs: { language: imp.lang, package: imp.pkg, chunk: label },
          });
          runtimeItems.push({
            line: imp.line,
            group: `import:${imp.lang}`,
            name: imp.pkg,
            value: label,
            status: 'ok',
            detail: `${imp.lang} package dependency`,
          });
        }

        void chunkBody;
        i = j;
        continue;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const level = heading[1].length;
        const title = heading[2].trim();
        pushRow({
          line: lineNo,
          name: title,
          scope: `heading:h${level}`,
          kind: 'rule',
          value: `H${level}`,
          badge: `h${level}`,
          raw: line,
          attrs: { level, title },
        });
      }
    }

    if (chunkCount > 0 && !hasFreeze) {
      hygieneItems.push({ line: 1, check: 'QMD-REP-002', target: 'execute.freeze', status: 'warning', detail: `Document has ${chunkCount} executable chunk(s) without execute.freeze set in frontmatter.` });
      findings.push({ severity: 'warning', rule: 'QMD-REP-002', target: 'execute.freeze', line: 1, message: `Document has ${chunkCount} executable chunk(s) without execute.freeze set in frontmatter.` });
    }
    if (unlabeledChunks > 0) {
      hygieneItems.push({ line: 1, check: 'QMD-REP-002', target: 'chunk labels', status: 'warning', detail: `${unlabeledChunks} executable chunk(s) are missing an explicit #| label: identifier.` });
      findings.push({ severity: 'warning', rule: 'QMD-REP-002', target: 'chunk labels', line: 1, message: `${unlabeledChunks} executable chunk(s) are missing an explicit #| label: identifier.` });
    }
  }

  if (!hygieneItems.length) {
    hygieneItems.push({ line: 1, check: 'QUARTO-HYGIENE', target: fileName, status: 'ok', detail: 'No security or reproducibility findings detected.' });
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    meta: { format, fileName },
    totalLines: lines.length,
    rows,
    ruleItems,
    runtimeItems,
    hygieneItems,
    findings,
    stats: {
      rowCount: rows.length,
      ruleCount: ruleItems.length,
      runtimeCount: runtimeItems.length,
      hygieneCount: hygieneItems.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function buildAuditMarkdown(entries) {
  const out = ['# Quarto QMD & Config Audit', ''];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const e of entries) {
    const p = e.parsed;
    totalErrors += p.stats.findingErrors;
    totalWarnings += p.stats.findingWarnings;
    out.push(`## ${e.fileName}`);
    out.push('');
    out.push(`- Format: ${p.meta.format}`);
    out.push(`- Entries: ${p.stats.rowCount} | Chunks & Rules: ${p.stats.ruleCount} | Imports & Runtime: ${p.stats.runtimeCount}`);
    out.push(`- Findings: ${p.stats.findingErrors} error(s), ${p.stats.findingWarnings} warning(s)`);
    out.push('');
    if (p.findings.length) {
      out.push('| Line | Severity | Rule | Target | Message |');
      out.push('|---:|---|---|---|---|');
      for (const f of p.findings) {
        out.push(`| ${f.line} | ${f.severity.toUpperCase()} | \`${f.rule}\` | \`${f.target}\` | ${f.message.replace(/\|/g, '\\|')} |`);
      }
      out.push('');
    } else {
      out.push('No static findings detected.', '');
    }
  }
  out.push(`**Total across ${entries.length} file(s):** ${totalErrors} error(s), ${totalWarnings} warning(s).`);
  return out.join('\n');
}

function buildDiffMarkdown(leftName, leftParsed, rightName, rightParsed) {
  const toMap = (p) => {
    const m = new Map();
    for (const r of p.rows) m.set(`${r.scope}:${r.name}`, r.value);
    return m;
  };
  const lm = toMap(leftParsed);
  const rm = toMap(rightParsed);
  const keys = Array.from(new Set([...lm.keys(), ...rm.keys()])).sort();
  const added = [];
  const removed = [];
  const changed = [];
  for (const k of keys) {
    if (!lm.has(k)) added.push({ k, v: rm.get(k) });
    else if (!rm.has(k)) removed.push({ k, v: lm.get(k) });
    else if (lm.get(k) !== rm.get(k)) changed.push({ k, a: lm.get(k), b: rm.get(k) });
  }
  const out = [
    `# Quarto Diff: ${leftName} vs ${rightName}`,
    '',
    `- Added entries: ${added.length}`,
    `- Removed entries: ${removed.length}`,
    `- Changed entries: ${changed.length}`,
    '',
  ];
  if (changed.length) {
    out.push('## Changed', '', '| Entry | Left | Right |', '|---|---|---|');
    for (const c of changed) out.push(`| \`${c.k}\` | \`${c.a}\` | \`${c.b}\` |`);
    out.push('');
  }
  if (added.length) {
    out.push('## Added', '', '| Entry | Value |', '|---|---|');
    for (const a of added) out.push(`| \`${a.k}\` | \`${a.v}\` |`);
    out.push('');
  }
  if (removed.length) {
    out.push('## Removed', '', '| Entry | Value |', '|---|---|');
    for (const r of removed) out.push(`| \`${r.k}\` | \`${r.v}\` |`);
    out.push('');
  }
  if (!changed.length && !added.length && !removed.length) {
    out.push('No structural differences found between the two Quarto files.');
  }
  return out.join('\n');
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildInventoryCsv(parsed) {
  const lines = ['line,badge,scope,name,value,errors,warnings'];
  for (const r of parsed.rows) {
    lines.push([r.line, r.badge, r.scope, r.name, r.value, r.errorCount, r.warningCount].map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function buildInventoryMarkdown(parsed, fileName) {
  const out = [
    `# Quarto Inventory: ${fileName}`,
    '',
    `- Format: ${parsed.meta.format}`,
    `- Total entries: ${parsed.stats.rowCount}`,
    `- Errors: ${parsed.stats.findingErrors} | Warnings: ${parsed.stats.findingWarnings}`,
    '',
    '| Line | Type | Section | Name | Value | Status |',
    '|---:|---|---|---|---|---|',
  ];
  for (const r of parsed.rows) {
    const st = r.errorCount > 0 ? `${r.errorCount} err` : r.warningCount > 0 ? `${r.warningCount} warn` : 'ok';
    out.push(`| ${r.line} | \`${r.badge}\` | \`${r.scope}\` | \`${r.name}\` | \`${String(r.value).replace(/\|/g, '\\|')}\` | ${st} |`);
  }
  return `${out.join('\n')}\n`;
}

module.exports = {
  parseQuartoFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
};
