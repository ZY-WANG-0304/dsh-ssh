// part: 35-styles-files -- file preview toolbar / edit bar / conflict box CSS (38 verbatim)
// 文件预览工具栏、本机编辑状态栏、冲突盒与 notice 的样式。CSS 文本逐字来自
// 聚合 lib/client/38-styles-files.js（L8-69 一个字符不改）；声明行按 S4 规格
// 改名 FILES_EXTRA_CSS → CSS_FILES，删掉末尾 addCss(FILES_EXTRA_CSS, …) 调用。
// ---- verbatim copy below ----
    const CSS_FILES = `
.dsh-ssh-file-preview .sshR-files-toolbar{display:flex;flex:none;align-items:center;gap:10px;height:36px;box-sizing:border-box;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-toolbar-path{display:flex;flex:1;min-width:0;align-items:center;gap:6px}
.sshR-files-toolbar-icon{display:inline-flex;flex:none;align-items:center;color:var(--dsw-alias-label-tertiary)}
.sshR-files-toolbar-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rem-mono);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-files-toolbar-meta{display:flex;flex:none;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.sshR-files-toolbar-size{color:var(--dsw-alias-label-secondary)}
.sshR-files-toolbar-dot{opacity:.6}
.sshR-files-toolbar-time{font-variant-numeric:tabular-nums}
.sshR-files-toolbar-actions{display:flex;flex:none;align-items:center;gap:2px}
.dsh-ssh-file-preview .sshR-files-tool-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.dsh-ssh-file-preview .sshR-files-tool-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-ssh-file-preview .sshR-files-tool-btn:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.dsh-ssh-file-preview .sshR-files-tool-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-files-tool-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-editbar{display:flex;flex:none;flex-direction:column;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-editbar-main{display:flex;flex:none;align-items:center;gap:8px;min-width:0}
.sshR-files-editbar-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.sshR-files-editbar[data-state="saved"] .sshR-files-editbar-text{color:var(--dsw-alias-state-success-primary)}
.sshR-files-editbar[data-state="conflict"] .sshR-files-editbar-text{color:var(--dsw-alias-state-warn-label)}
.sshR-files-editbar[data-state="error"] .sshR-files-editbar-text{color:var(--dsw-alias-state-error-primary)}
.sshR-files-editbar-time{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sshR-files-editbar-local{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
.sshR-files-editbar-actions{display:flex;flex:none;align-items:center;gap:6px;margin-left:auto}
.sshR-files-conflict{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent);border-radius:var(--dsw-radius-sm);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent)}
.sshR-files-conflict-row{display:flex;gap:8px;min-width:0;color:var(--dsw-alias-label-secondary)}
.sshR-files-conflict-label{flex:none;color:var(--dsw-alias-label-tertiary)}
.sshR-files-conflict-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rem-mono)}
.sshR-files-conflict-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:2px}
.sshR-files-edit-error{display:flex;flex:none;align-items:flex-start;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
/* B-06 conflict diff: a line-level panel inside the conflict box. The toggle
   borrows the compact toolbar-button look (.sshR-files-tool-btn) and only
   adjusts its box; rows are a three-column flex line (before line, after line,
   text) in the markdown code-block mono face, so the numbers stay aligned with
   the text at every width. Op tones come from the same tokens the edit bar
   already uses: success for a remote addition, error for a remote deletion. */
.sshR-files-diff{display:flex;flex:none;flex-direction:column;gap:4px;margin-top:4px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-files-diff-toggle{flex:none}
.sshR-files-conflict-actions .sshR-files-diff-toggle{height:24px;padding:0 6px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-hint{color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-note{padding:4px 2px;color:var(--dsw-alias-label-secondary)}
.sshR-files-diff-hunks{max-height:16rem;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-row{display:flex;align-items:flex-start;width:max-content;min-width:100%;box-sizing:border-box}
.sshR-files-diff-no{flex:none;width:3rem;box-sizing:border-box;padding:0 6px;text-align:right;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;user-select:none}
.sshR-files-diff-text{flex:1;min-width:0;padding:0 8px 0 4px;white-space:pre;color:var(--dsw-alias-label-primary)}
.sshR-files-diff-row[data-op="add"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.sshR-files-diff-row[data-op="add"] .sshR-files-diff-text{color:var(--dsw-alias-state-success-primary)}
.sshR-files-diff-row[data-op="del"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.sshR-files-diff-row[data-op="del"] .sshR-files-diff-text{color:var(--dsw-alias-state-error-primary)}
.sshR-files-diff-row[data-op="ctx"]{background:transparent}
.sshR-files-settings-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.sshR-files-notice{position:fixed;right:16px;bottom:16px;z-index:60;box-sizing:border-box;max-width:min(360px,calc(100vw - 32px));padding:10px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);pointer-events:none}
/* Narrow preview tab: the right-side panel can be 272px wide while the window
   stays wide, so key off the preview container instead of the viewport. */
@container (max-width: 560px){
  .dsh-ssh-file-preview .sshR-files-toolbar{gap:6px;padding:0 6px}
  .sshR-files-toolbar-meta{display:none}
  .dsh-ssh-file-preview .sshR-files-tool-btn{padding:0 5px}
  .sshR-files-tool-label{display:none}
  .sshR-files-editbar{padding:6px}
  .sshR-files-editbar-local{display:none}
}
`
