// part: 39-styles-transfers -- transfer queue panel: row cards, progress bar, meta line
    // ── transfer queue (0.6.0 W4b) ─────────────────────────────────────────
    // Only the box model and the weight hierarchy are declared here: every
    // colour, radius and font comes from a --dsw-* token so the sheet follows the
    // host light/dark themes. The progress fill reads its width from the inline
    // --sshR-progress variable the row sets; when the Host has no total yet the
    // row marks the bar indeterminate and this sheet slides a muted stub instead
    // of pretending 0%.
    const TRANSFERS_CSS = `
.sshR-transfers{display:flex;flex-direction:column;gap:10px;min-width:0}
.sshR-transfers-head{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-transfers-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-transfers-count{min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-transfers-actions{display:flex;align-items:center;gap:4px;margin-left:auto}
.sshR-transfers-body{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-transfers-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-transfers-loading{display:flex;align-items:center;gap:8px;padding:8px 0;color:var(--dsw-alias-label-secondary)}
.sshR-transfers-error{width:100%}

/* ── row card ──────────────────────────────────────────────────────────── */
.sshR-transfer-row{display:flex;align-items:flex-start;gap:10px;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;transition:border-color .12s ease}
.sshR-transfer-row:hover{border-color:var(--dsw-alias-border-l4)}
.sshR-transfer-row[data-state=failed]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent)}
.sshR-transfer-op{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.sshR-transfer-main{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0}
.sshR-transfer-head{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-transfer-name{flex:1;min-width:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
/* One progress bar for the whole plugin: \`.rem-progress-bar\` (30-styles.js) is
   the design-system bar at 4px with a full pill radius, so the queue copy must
   not drift to 6px/radius-sm. */
.sshR-transfer-bar{position:relative;overflow:hidden;width:100%;height:4px;border-radius:999px;background:var(--dsw-alias-bg-layer-3)}
.sshR-transfer-bar-fill{height:100%;width:var(--sshR-progress,0%);border-radius:inherit;background:var(--dsw-alias-state-business-primary);transition:width .2s ease}
.sshR-transfer-bar[data-state=done] .sshR-transfer-bar-fill{background:var(--dsw-alias-state-success-primary)}
.sshR-transfer-bar[data-state=failed] .sshR-transfer-bar-fill{background:var(--dsw-alias-state-error-primary)}
.sshR-transfer-bar[data-indeterminate=true] .sshR-transfer-bar-fill{width:35%;background:var(--dsw-alias-label-tertiary)}
.sshR-transfer-bar[data-state=running][data-indeterminate=true] .sshR-transfer-bar-fill{animation:sshR-transfer-slide 1.2s ease-in-out infinite}
@keyframes sshR-transfer-slide{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}
.sshR-transfer-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.sshR-transfer-meta-item{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-transfer-error{width:100%}
.sshR-transfer-cancel{flex:none;align-self:center}
/* Retry of a failed/cancelled task (0.6.0 W4c-2b). The declarations mirror the
   compact button the upload row already uses, so the queue gains no second
   visual; only the box model lives here, every colour is a --dsw-* token. */
.sshR-transfer-retry{flex:none;align-self:center;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.sshR-transfer-retry:hover{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-transfer-retry:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.sshR-transfer-retry:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}

/* A narrow pane (settings side panel) stacks the cancel action under the row. */
@media (max-width:560px){
  .sshR-transfer-row{flex-wrap:wrap}
  .sshR-transfer-cancel{margin-left:34px}
  .sshR-transfer-retry{margin-left:34px}
}
@container (max-width:560px){
  .sshR-transfer-row{flex-wrap:wrap}
  .sshR-transfer-cancel{margin-left:34px}
  .sshR-transfer-retry{margin-left:34px}
}

/* ── upload entry + panel (0.6.0 W4b-2) ────────────────────────────────── */
/* The entry button sits above the remote-files tree and the panel opens under
   it. Both are declared in this sheet rather than the files sheet because this
   part owns the 0.6.0 transfer surface; every colour is still a --dsw-* token. */
.sshR-files-actions{display:flex;flex:none;align-items:center;gap:6px;padding:0 6px 6px}
.sshR-files-upload-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.sshR-files-upload-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-files-upload-btn:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.sshR-files-upload-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-files-upload-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.sshR-upload-panel{display:flex;flex:none;flex-direction:column;gap:10px;min-width:0;margin:0 6px 10px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.sshR-upload-head{display:flex;align-items:flex-start;gap:8px;min-width:0}
.sshR-upload-head-main{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.sshR-upload-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-upload-target{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-upload-head-actions{display:flex;flex:none;align-items:center;gap:4px}
.sshR-upload-browse{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-upload-label{flex:none;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);font-weight:500;color:var(--dsw-alias-label-secondary)}
.sshR-upload-files{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-upload-bar{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-upload-bar> :last-child{margin-left:auto}
.sshR-upload-count{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-upload-list{display:flex;flex-direction:column;gap:2px;max-height:180px;overflow:auto;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}
.sshR-upload-row{display:flex;align-items:center;gap:8px;min-width:0;padding:2px 4px}
.sshR-upload-size{flex:none;margin-left:auto;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sshR-upload-state{display:flex;align-items:center;gap:8px;padding:6px 0;color:var(--dsw-alias-label-secondary)}
.sshR-upload-error{width:100%}
.sshR-upload-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.sshR-upload-conflict{display:flex;align-items:center;gap:6px;min-width:0}
.sshR-upload-actions{display:flex;align-items:center;gap:8px;margin-left:auto}

@media (max-width:560px){
  .sshR-upload-actions{width:100%;justify-content:flex-end;margin-left:0}
}
@container (max-width:560px){
  .sshR-upload-actions{width:100%;justify-content:flex-end;margin-left:0}
}
`
    addCss(TRANSFERS_CSS, 'sshR-transfers')
