// part: 31-styles-panel -- panel layout: list page, device detail, settings surface
    // B.4/B.5/B.6/B.9/B.10 styles. Everything here only paints the `sshR-panel-*`
    // skeleton on top of the A.7 base classes and the 35 primitives; every colour
    // is a --dsw-* token and every transition stays in the 120-150ms band.
    addCss(String.raw`
/* ── panel shell ───────────────────────────────────────────────────────── */
.sshR-panel-root{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.sshR-panel-root[data-surface="settings"]{height:auto;min-height:0;max-width:880px;margin:0 auto}
.sshR-panel-main{position:relative;display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0}
.sshR-panel-surface{display:block;min-width:0;padding:4px 0 16px}
.sshR-panel-page{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;container-type:inline-size}
.sshR-panel-head{flex:0 0 auto;display:flex;flex-direction:column;gap:2px;padding:8px 12px 6px}
.sshR-panel-head-row{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-panel-title{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap}
.sshR-panel-head-count{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-head-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto}
.sshR-panel-spacer{flex:1 1 auto;min-width:0}
.sshR-panel-body{flex:1 1 auto;min-height:0;overflow:auto;padding:2px 8px 8px}
.sshR-panel-flash{position:absolute;left:50%;bottom:44px;transform:translateX(-50%);z-index:5;max-width:min(340px,calc(100% - 24px));padding:6px 10px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-panel-root :where(button,input:not(.sshR-fieldInput),select,textarea,[tabindex]):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}

/* ── toolbar: search + sort ────────────────────────────────────────────── */
.sshR-panel-toolbar{display:flex;align-items:center;gap:6px;padding:2px 4px 8px}
.sshR-panel-search{position:relative;display:flex;align-items:center;flex:1 1 auto;min-width:0;gap:2px}
.sshR-panel-search .sshR-input,.sshR-panel-search .sshR-fieldInput input,.sshR-panel-search input{flex:1 1 auto;min-width:0}
.sshR-panel-search-icon{display:inline-flex;align-items:center;justify-content:center;width:24px;flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-search-input{padding-left:4px}
/* Sort trigger sizes to its current label instead of clipping it at 108px
   (w7a U-01); 50% keeps the search field usable at the 272px sidebar width. */
.sshR-panel-sort{flex:0 0 auto;width:max-content;min-width:108px;max-width:min(200px,50%)}

/* ── loading / empty ───────────────────────────────────────────────────── */
.sshR-panel-loading{display:flex;align-items:center;justify-content:center;gap:8px;padding:24px 12px;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-loading-text{font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-panel-empty-wrap{display:flex;flex-direction:column;gap:12px;padding:8px 4px}

/* ── needs attention ───────────────────────────────────────────────────── */
.sshR-panel-attention{display:flex;flex-direction:column;gap:4px;margin:2px 4px 8px;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sshR-panel-attention-head{display:flex;align-items:center;gap:6px}
.sshR-panel-attention-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-secondary)}
.sshR-panel-attention-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size)}
.sshR-panel-attention-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.sshR-panel-attention-item{display:flex;align-items:center;gap:6px;min-width:0;border-radius:var(--dsw-radius-sm)}
.sshR-panel-attention-dot{flex:0 0 auto}
.sshR-panel-attention-main{display:flex;flex-direction:column;align-items:flex-start;gap:1px;flex:1 1 auto;min-width:0;padding:4px 2px;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer;font:inherit;border-radius:var(--dsw-radius-xs)}
.sshR-panel-attention-main:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-attention-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-panel-attention-reason{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-attention-action{flex:0 0 auto;display:inline-flex;align-items:center;padding-right:2px}
.sshR-panel-attention-more{align-self:flex-start;margin:2px 0 0 2px}
.sshR-panel-linkbtn{display:inline-flex;align-items:center;min-height:28px;padding:0 6px;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;border-radius:var(--dsw-radius-sm);transition:background-color 130ms ease}
.sshR-panel-linkbtn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-linkbtn:active{background:var(--dsw-alias-interactive-bg-active)}

/* ── device rows ───────────────────────────────────────────────────────── */
.sshR-panel-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0 0 4px;list-style:none}
.sshR-panel-li{display:block;min-width:0}
.sshR-panel-row{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 28px;grid-template-areas:"top menu" "addr menu" "meta menu";column-gap:6px;row-gap:2px;align-items:start;min-height:56px;padding:8px 8px 8px 10px;border:1px solid transparent;border-radius:var(--dsw-radius-md);cursor:pointer;transition:background-color 130ms ease,border-color 130ms ease}
.sshR-panel-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-row:active{background:var(--dsw-alias-interactive-bg-active)}
.sshR-panel-row.is-selected{border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-active)}
.sshR-panel-row-top{grid-area:top;display:flex;align-items:center;gap:6px;min-width:0}
.sshR-panel-row-addr{grid-area:addr;display:flex;align-items:baseline;gap:6px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-panel-row-meta{grid-area:meta;display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;min-width:0;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:1.5}
.sshR-panel-name{min-width:0;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-panel-default-tag{flex:0 0 auto}
.sshR-panel-state{display:inline-flex;align-items:center;gap:3px;flex:0 1 auto;min-width:0;margin-left:auto;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-panel-state-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-panel-state-time{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-routes{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-field{display:inline-flex;align-items:baseline;gap:3px}
.sshR-panel-field-label{color:var(--dsw-alias-label-dimmed)}
.sshR-panel-field-value{color:var(--dsw-alias-label-secondary)}
.sshR-panel-row-menu{grid-area:menu;display:flex;align-items:flex-start;justify-content:flex-end;min-width:28px}
.sshR-panel-row-menu button{min-width:28px;min-height:28px}

/* two-line grid once the surface is wide enough (settings page, wide panel) */
@container (min-width:360px){
.sshR-panel-row{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"top menu" "addr menu" "meta meta";row-gap:2px;min-height:48px;padding:6px 8px 6px 10px}
.sshR-panel-row-top .sshR-panel-state{margin-left:0}
.sshR-panel-row-addr{font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-panel-row-meta{flex-wrap:nowrap;overflow:hidden}
.sshR-panel-row-meta .sshR-panel-field{min-width:0;overflow:hidden;white-space:nowrap}
.sshR-panel-row-meta .sshR-panel-field-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-panel-row-menu{grid-area:auto;grid-row:1/-1;grid-column:2;align-self:start}
}

/* tone colours (rows, attention, header) */
.sshR-panel-root :where([data-tone="success"]){color:var(--dsw-alias-state-success-primary)}
.sshR-panel-root :where([data-tone="warn"]){color:var(--dsw-alias-state-warn-primary)}
.sshR-panel-root :where([data-tone="error"]){color:var(--dsw-alias-state-error-primary)}
.sshR-panel-root :where([data-tone="progress"]){color:var(--dsw-alias-state-business-primary)}
.sshR-panel-root :where([data-tone="idle"]),.sshR-panel-root :where([data-tone="neutral"]){color:var(--dsw-alias-label-tertiary)}
.sshR-panel-state :where([data-tone="success"]){color:var(--dsw-alias-state-success-primary)}

/* ── bottom bar ────────────────────────────────────────────────────────── */
.sshR-panel-bottom{flex:0 0 auto;display:flex;align-items:center;gap:4px;min-height:36px;padding:4px 10px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.sshR-panel-footer-btn{display:inline-flex;align-items:center;gap:4px;min-height:28px;padding:0 6px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;border-radius:var(--dsw-radius-sm);transition:background-color 130ms ease}
.sshR-panel-footer-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-panel-footer-btn:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}

/* ── settings-only preferences ─────────────────────────────────────────── */
.sshR-panel-prefs{display:flex;flex-direction:column;gap:2px;margin:12px 4px 0;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-panel-prefs-title{margin:0 0 2px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:600;color:var(--dsw-alias-label-secondary)}
.sshR-panel-pref{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:6px 0}
.sshR-panel-pref-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.sshR-panel-pref-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}

/* ── host form modal body ──────────────────────────────────────────────── */
.sshR-panel-form{display:flex;flex-direction:column;gap:12px;min-width:0}
.sshR-panel-form-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.sshR-panel-form-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;min-width:0}
/* A port holds at most 5 digits, so the host/port pair is not an equal-weight
   grid: match the wizard's .rem-grid-host and give the address the rest. The
   WSL and key/passphrase pairs stay on the equal-weight base rule. */
.sshR-panel-form-grid-port{grid-template-columns:minmax(0,1fr) 6rem}
.sshR-panel-modal-desc{margin:0 0 4px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}

/* ── device detail ─────────────────────────────────────────────────────── */
.sshR-panel-detail-body{flex:1 1 auto;min-height:0;overflow:auto;padding:2px 8px 16px}
.sshR-panel-backrow{flex:0 0 auto;display:flex;align-items:center;padding:2px 8px 0}
.sshR-panel-device{display:flex;flex-direction:column;gap:12px;padding:8px 4px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-panel-device-row{display:flex;min-width:0;flex-wrap:wrap;align-items:center;gap:8px}
/* The glyph is bare and takes its colour from the shared [data-tone] map below,
   exactly like the state chip — no tile, no background. */
.sshR-panel-device-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;height:16px}
.sshR-panel-device-name{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;font-weight:500}
.sshR-panel-device-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.sshR-panel-device-line{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-panel-device-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.sshR-panel-device-actions button{min-height:28px}
.sshR-panel-anchor{position:relative;padding:2px 0;border-radius:var(--dsw-radius-md);scroll-margin-top:8px}
.sshR-panel-anchor[data-target="true"]{animation:sshR-panel-highlight 600ms ease-out}
@keyframes sshR-panel-highlight{from{background-color:var(--dsw-alias-interactive-bg-active)}to{background-color:transparent}}
.sshR-panel-anchor-title{margin:0;padding:8px 4px 2px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-secondary)}
.sshR-panel-anchor-stack{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-panel-section{display:flex;flex-direction:column;gap:4px;padding:6px 4px;min-width:0}
.sshR-panel-placeholder{display:flex;align-items:center;gap:6px;margin:4px;padding:8px;border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}

/* projects */
.sshR-panel-project-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.sshR-panel-project{display:flex;align-items:center;gap:2px;min-width:0;border-radius:var(--dsw-radius-md);transition:background-color 130ms ease}
.sshR-panel-project:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-project-main{display:flex;flex-direction:column;align-items:flex-start;gap:1px;flex:1 1 auto;min-width:0;padding:6px 4px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;border-radius:var(--dsw-radius-sm)}
.sshR-panel-project-name{display:flex;align-items:center;gap:4px;min-width:0;max-width:100%;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-panel-project-path{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-panel-project-meta{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;max-width:100%;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:1.5}
.sshR-panel-project-actions{display:flex;align-items:center;gap:0;flex:0 0 auto;opacity:.55;transition:opacity 130ms ease}
.sshR-panel-project:hover .sshR-panel-project-actions,.sshR-panel-project:focus-within .sshR-panel-project-actions{opacity:1}
.sshR-panel-project-actions button{min-width:28px;min-height:28px}

/* disclosure (logs, danger zone) */
.sshR-panel-logs-wrap{margin-top:2px;min-width:0}
.sshR-panel-disclosure{display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sshR-panel-disclosure-head{display:flex;align-items:center;gap:6px;width:100%;min-height:32px;padding:4px 8px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;text-align:left;cursor:pointer;border-radius:var(--dsw-radius-md);transition:background-color 130ms ease}
.sshR-panel-disclosure-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-disclosure-title{flex:1 1 auto;min-width:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600}
.sshR-panel-disclosure-count{flex:0 0 auto;padding:0 4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size)}
.sshR-panel-disclosure-body{display:flex;flex-direction:column;gap:4px;min-width:0;padding:2px 8px 8px}
.sshR-panel-log-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none;max-height:180px;overflow:auto}
.sshR-panel-log{display:flex;align-items:baseline;gap:6px;min-width:0;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:1.5;color:var(--dsw-alias-label-secondary)}
.sshR-panel-log[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.sshR-panel-log[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}
.sshR-panel-log-time{flex:0 0 auto;color:var(--dsw-alias-label-dimmed)}
.sshR-panel-log-text{min-width:0;overflow-wrap:anywhere}

/* danger zone */
.sshR-panel-danger{margin-top:8px;padding:0}
.sshR-panel-danger .sshR-panel-disclosure{border-color:var(--dsw-alias-border-l2)}
.sshR-panel-danger-body{display:flex;flex-direction:column;gap:8px;padding:8px}
.sshR-panel-danger-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-danger-actions{display:flex;align-items:center;gap:6px}

@media (prefers-reduced-motion:reduce){
.sshR-panel-row,.sshR-panel-project,.sshR-panel-linkbtn,.sshR-panel-footer-btn,.sshR-panel-project-actions,.sshR-panel-disclosure-head{transition:none}
.sshR-panel-anchor[data-target="true"]{animation:none}
}
`, 'sshR-panel')