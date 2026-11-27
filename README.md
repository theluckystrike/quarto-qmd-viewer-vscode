# Quarto QMD & Config Viewer for VS Code

Inspect `.qmd` notebooks, `_quarto.yml` and `_quarto.yaml` project configs offline without running `quarto`, `pandoc`, `python`, `R` or signing in to any cloud service. Quarto notebooks often carry hardcoded API keys inside `params:` or code cells, duplicate `#| label:` tags, absolute local file paths, `curl | bash` commands, or unpinned `pre-render` hooks in `_quarto.yml`. This extension parses those files locally in plain JavaScript with zero network or CLI calls.

![Quarto QMD & Config Viewer showing YAML frontmatter, executable code chunks, package imports and hygiene findings](images/screenshot.png)

## Works in VS Code, Cursor, Windsurf and VSCodium

Install from Open VSX in Cursor, Windsurf, VSCodium, Positron or any VS Code-compatible editor. Everything runs locally on your machine with no telemetry and no Quarto, Jupyter or R runtime required.

## What it opens

- `*.qmd`: YAML frontmatter (`title`, `author`, `format`, `execute`, `jupyter`, `engine`, `params`, `bibliography`), executable code chunks (`python`, `r`, `julia`, `ojs`, `bash`, `sql`) with `#|` chunk options, Markdown headings, cross-references, and imported packages.
- `_quarto.yml` and `_quarto.yaml`: `project` (`type`, `output-dir`, `render`, `pre-render`, `post-render`), `website` and `book` metadata, `format` targets (`html`, `pdf`, `docx`, `revealjs`), `execute` defaults (`freeze`, `cache`, `echo`, `eval`), and `profile` settings.
- Any matching file via the Command Palette or Explorer context menu, with nothing to install and zero cloud or CLI calls.

## The free part

- Summary bar: shows format (`Quarto Document (.qmd)` or `Quarto Project Config`), line count, total entries, frontmatter/config keys, code chunks and imports, hygiene checks, and static findings.
- Entries table: lists every frontmatter key, code chunk, heading, import, or `_quarto.yml` setting with section, value, and finding status.
- Chunks & Rules view: lists executable code chunks with language, `#| label`, line count, execution flags (`eval`, `echo`, `cache`), and project render targets.
- Imports & Env view: lists detected Python, R, Julia, and OJS library imports, frontmatter `params`, and project `pre-render` / `post-render` hooks.
- Hygiene Audit view: flags hardcoded API keys or passwords, duplicate `#| label:` identifiers, dangerous shell commands (`curl | bash`, `eval`, `os.system`), non-reproducible local paths (`/Users/`, `/home/`, `C:\`), missing `execute.freeze`, and insecure `http://` site URLs.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown Quarto document and config audit for one file or a folder, compare two `.qmd` or `_quarto.yml` files in Markdown, or export Markdown and CSV inventories locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Quarto notebooks mix YAML frontmatter, prose, fenced Python/R/Julia chunks, and `#|` comment options in one file. Reading raw text makes it easy to miss a leaked token in a cell, a duplicate figure label, or an unpinned render hook. A local viewer puts frontmatter, chunks, imports and hygiene checks in one table.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-quarto-qmd-viewer/](https://vscode.zovo.one/extensions/zovo-quarto-qmd-viewer/), browse all Open VSX tools at [vscode.zovo.one/open-vsx/](https://vscode.zovo.one/open-vsx/), or see team and air-gapped licensing at [vscode.zovo.one/enterprise/](https://vscode.zovo.one/enterprise/).
