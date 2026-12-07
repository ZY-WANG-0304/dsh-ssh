// part: 31-styles-base -- additive host-native rules for the primitives wrappers
    // ── design base ────────────────────────────────────────────────────────
    // 30-styles.js owns the plugin's own surfaces (layout, terminal, ports). This
    // part only adds what the DSH primitive wrappers in 35-ui-primitives.js need:
    // the missing danger fill, the wide-dialog cap, host-native dialog chrome for
    // the fallback controls, footer rhythm for the legacy hand-built chrome, and
    // token-styled stand-ins for the read-only atoms (Tag / StateDot / PathLabel /
    // DisclosureRow / SegmentedTabs / Pill / ShortcutKeys).
    //
    // Every value is a --dsw-* token or a color-mix() over one, so the sheet
    // follows the host light and dark themes with no palette of its own. addCss
    // is declared in 30-styles.js and appends this block to the injected sheet.
    const BASE_CSS = `
/* The 0.2 shell Button has no danger variant: a primary fill takes the error
   colour, including the hover state the shell would otherwise repaint blue. */
.rem-primitive-danger{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}
.rem-primitive-danger:hover:not(:disabled){background:var(--dsw-alias-state-error-primary)}
.rem-primitive-danger:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 92%,var(--dsw-alias-label-primary))}

/* Wide dialogs (job log, diagnostics) keep the shell card and only widen it;
   the capped card scrolls its content instead of growing off-screen. */
.rem-primitive-modal{max-height:calc(100vh - 48px)}
.rem-primitive-modal-wide{width:min(760px,100%)}
.rem-primitive-modal-content{min-height:0;overflow-y:auto;overflow-x:hidden}

/* Legacy hand-built buttons inside a shell-dialog footer follow the shell's own
   36px md action row; icon controls keep the 28px hit box. */
.rem-primitive-modal .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-primitive-modal .rem-btn-icon{width:28px;height:28px;padding:0;border-radius:var(--dsw-radius-sm)}
.rem-primitive-modal .rem-btn-icon svg{width:14px;height:14px}

/* Fallback dialog (shell without primitives): mirror the shell card -- panel
   radius, layered dialog fill, prominent elevation, no hairline border -- so the
   degraded path differs in atoms, not in geometry. */
.rem-dialog{border:0;border-radius:var(--dsw-radius-panel)}
.rem-dialog.rem-modal{width:min(380px,calc(100vw - 2rem));max-width:min(380px,calc(100vw - 2rem));max-height:calc(100vh - 48px);padding:0 0 24px}
.rem-dialog.rem-modal.wide{width:min(760px,calc(100vw - 2rem));max-width:min(760px,calc(100vw - 2rem))}
.rem-dialog.rem-modal .rem-body{padding:0;gap:0}
.rem-dialog.rem-modal .rem-head{margin:0;padding:22px 14px 0 24px;gap:0}
.rem-dialog.rem-modal .rem-head-top{gap:8px}
.rem-dialog.rem-modal .rem-head-actions .rem-btn-icon{width:28px;height:28px;border-radius:var(--dsw-radius-sm)}
.rem-dialog.rem-modal .rem-modal-body{margin-top:20px;padding:0 24px}
.rem-dialog.rem-modal .rem-modal-foot{margin-top:20px;border-top:0;padding:0 24px}
.rem-dialog.rem-modal .rem-modal-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}

/* A hand-built dialog rendered straight inside an overlay is the connection
   wizard: center it like the shell Modal instead of pinning it near the top.
   Create/trust dialogs sit in their own centering wrapper and are untouched. */
.rem-overlay>.rem-dialog{top:50%;transform:translate(-50%,-50%)}

/* Hand-built dialogs (connection wizard, create project, trust prompt) use the
   shell header rhythm: 22/14/12/24 title row, 24px body gutters, footer without
   a divider. The negative margin lets the header reach the card edge while the
   body keeps its 24px column. */
.rem-dialog .rem-body{padding:0 24px 20px}
.rem-dialog .rem-head{margin:0 -24px 20px;padding:22px 14px 12px 24px;gap:4px}
.rem-dialog .rem-head-top{gap:8px}
.rem-dialog .rem-title-row{gap:8px}
.rem-form-foot,.rem-connect-foot{margin-top:20px;border-top:0;padding-top:0}
.rem-form-foot .rem-btn,.rem-connect-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}

/* The diagnostics check column is a plain 11px caption; uppercase tracking is
   the one piece of decorative typography the host has no equivalent for. */
.rem-diag-check-state{text-transform:none;letter-spacing:normal}

/* One visible focus ring for every control the plugin still draws by hand. The
   :where() keeps the specificity at one class so the shell primitives keep the
   offsets they own (tabs -2px, close buttons 3px); A.6 asks self-drawn controls
   for this exact 2px ring. The shell Input atom draws its own ring on the
   .sshR-fieldInput element, so only that one opts out to avoid a double ring;
   the raw fallback inputs .rem-input/.sshR-input keep the shared ring. */
.rem-ui :where(:focus-visible){outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-ui .sshR-fieldInput:focus-visible{outline:none}

/* Shell Input wrapper: the shell draws 32px md geometry; the field grid only
   needs the wrapper to take the row width (or share it inside .sshR-inline). */
.sshR-fieldInput{width:100%}
.sshR-inline>.sshR-fieldInput{flex:1 1 12rem;width:auto;min-width:0}

/* Read-only atom fallbacks, matching the shell tokens behind Tag, StateDot,
   PathLabel and ShortcutKeys. */
.rem-tag{display:inline-flex;align-items:center;border-radius:999px;padding:1px 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:17px;font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}
.rem-tag[data-tone=outline]{border:0.5px solid var(--dsw-alias-border-l4);background:transparent;color:var(--dsw-alias-label-tertiary)}
.rem-tag[data-tone=solid]{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.rem-tag[data-tone=quiet]{background:transparent;color:var(--dsw-alias-label-tertiary)}
.rem-tag[data-tone=success]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary)}
.rem-tag[data-tone=info]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary)}
.rem-tag[data-tone=warning]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary)}
.rem-tag[data-tone=danger]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}
.rem-state-dot{display:inline-flex;flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.rem-state-dot[data-state=done]{background:var(--dsw-alias-state-success-primary)}
.rem-state-dot[data-state=warning]{background:var(--dsw-alias-state-warn-primary)}
.rem-state-dot[data-state=ongoing]{background:var(--dsw-alias-state-business-primary)}
.rem-state-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}
.rem-path-label{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
.rem-kbd-keys{display:inline-flex;align-items:center;gap:4px}
.rem-kbd-keys kbd{display:inline-flex;min-width:18px;height:18px;align-items:center;justify-content:center;border-radius:var(--dsw-radius-xs);border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);padding:0 3px;font-family:inherit;font-size:var(--dsw-font-xxxs-11-font-size);line-height:1;color:var(--dsw-alias-label-tertiary)}

/* Interactive atom fallbacks for Pill, SegmentedTabs and DisclosureRow: same
   track/fill tokens the shell uses for those. */
.rem-pillchip{display:inline-flex;height:24px;align-items:center;gap:4px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l3);background:transparent;padding:0 10px;font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary);cursor:pointer}
.rem-pillchip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rem-pillchip[data-active=true]{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.rem-seg-tabs{display:flex;width:fit-content;max-width:100%;gap:2px;padding:4px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
.rem-seg-tab{display:inline-flex;min-height:28px;align-items:center;justify-content:center;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:500;white-space:nowrap;cursor:pointer}
.rem-seg-tab[aria-selected=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary)}
.rem-disclosure{display:flex;min-width:0;flex-direction:column;border-radius:var(--dsw-radius-sm)}
.rem-disclosure-head{display:flex;min-height:24px;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 4px;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer}
.rem-disclosure-head:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rem-disclosure-title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-disclosure-body{padding:4px 4px 4px 28px}

/* UI-A11Y-10: the copy primitive's failure notice. One reused element per
   document, announced as an alert, removed by its own timer. */
.sshR-copy-fail{position:fixed;right:16px;bottom:16px;z-index:70;box-sizing:border-box;max-width:min(360px,calc(100vw - 32px));padding:10px 14px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}

/* ── A.7 shared layout vocabulary ───────────────────────────────────────
   Frozen class names the feature parts compose pages from. Values follow
   B.10 (12px panel gutters, centred 880px content cap) and A.3 tokens only;
   the later definitions win over the legacy .sshR-row in 30. */
.sshR-page{display:flex;flex-direction:column;min-width:0;gap:16px}
.sshR-stack{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-row{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-section{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);padding:12px}
.sshR-section-head{display:flex;align-items:center;gap:8px;min-width:0;margin:0 0 8px}
.sshR-section-head>h2,.sshR-section-head>h3,.sshR-section-head>h4,.sshR-section-head>strong{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-section-head>.sshR-row,.sshR-section-head>.sshR-stack{margin-left:auto}
.sshR-muted{color:var(--dsw-alias-label-secondary)}
.sshR-caption{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-mono{font-family:var(--rem-mono)}
.sshR-truncate{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-scroll{min-height:0;overflow-y:auto;overflow-x:hidden;padding-bottom:12px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent}
.sshR-scroll::-webkit-scrollbar{width:8px;height:8px}
.sshR-scroll::-webkit-scrollbar-track{background:transparent}
.sshR-scroll::-webkit-scrollbar-thumb{border-radius:999px;background:var(--dsw-alias-scrollbar-bg-l2)}
.sshR-scroll::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2)}
.sshR-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.sshR-error-row{display:flex;min-width:0;align-items:flex-start;gap:8px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);padding:8px 10px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-error-icon{flex:none;margin-top:2px;color:var(--dsw-alias-state-error-primary)}
.sshR-error-text{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.sshR-error-detail{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary);word-break:break-word}
.sshR-error-actions{display:flex;flex:none;align-items:center;gap:4px}

/* ── wrapper-only atoms ─────────────────────────────────────────────────
   Controls the host has no primitive for (Radio / Textarea / Select popup /
   Menu fallback / EmptyState / PathLabel copy) still use shell geometry and
   tokens so the degraded path reads as the same product. */
.rem-primitive-invalid{border-color:var(--dsw-alias-state-error-primary)!important}
.rem-primitive-icon-btn{width:28px;height:28px;padding:0}
.rem-spin[data-state=ongoing]{animation:none}
.sshR-radio{display:inline-flex;align-items:center;gap:8px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);cursor:pointer}
.sshR-radio input{margin:0;width:14px;height:14px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sshR-radio input:disabled{cursor:not-allowed}
.sshR-radio:has(input:disabled){cursor:not-allowed;color:var(--dsw-alias-label-tertiary)}
.sshR-textarea{box-sizing:border-box;display:block;width:100%;min-height:72px;resize:vertical;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:6px 8px;font-family:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);outline:none}
.sshR-textarea:focus{border-color:var(--dsw-alias-state-business-primary)}
.sshR-textarea::placeholder{color:var(--dsw-alias-label-dimmed)}
.sshR-textarea.rem-primitive-invalid{border-color:var(--dsw-alias-state-error-primary)}
.sshR-path-copy-wrap{display:inline-flex;min-width:0;max-width:100%;align-items:center;gap:2px}
.sshR-path-copy{display:inline-flex;flex:none;width:20px;height:20px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sshR-path-copy:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-menu{display:flex;min-width:168px;flex-direction:column;gap:2px;padding:4px;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill);box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.sshR-menu-item{display:flex;min-width:0;align-items:center;gap:8px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer;white-space:nowrap}
.sshR-menu-item:hover:not(:disabled),.sshR-menu-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-menu-item:disabled{cursor:not-allowed;opacity:.45}
.sshR-menu-item[data-danger=true]{color:var(--dsw-alias-state-error-primary)}
.sshR-menu-item[data-danger=true]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.sshR-menu-sep{height:0.5px;margin:4px 0;background:var(--dsw-alias-border-l2)}
.sshR-select{position:relative;display:flex;min-width:0;flex-direction:column}
.sshR-select-trigger{display:flex;box-sizing:border-box;width:100%;height:32px;min-width:0;align-items:center;gap:8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:0 8px;font-family:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer}
.sshR-select-trigger:hover:not(:disabled){border-color:var(--dsw-alias-border-l3)}
.sshR-select-trigger[aria-expanded=true]{border-color:var(--dsw-alias-state-business-primary)}
.sshR-select-trigger:disabled{cursor:not-allowed;opacity:.5}
.sshR-select-value{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-select-placeholder{color:var(--dsw-alias-label-dimmed)}
.sshR-select-trigger>svg{flex:none;width:14px;height:14px;margin-left:auto;color:var(--dsw-alias-label-tertiary)}
.sshR-select-popup{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:9;max-height:18rem;overflow-y:auto}
.sshR-select-popup[hidden]{display:none}
.sshR-empty{display:flex;min-width:0;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:24px 16px;text-align:center}
.sshR-empty-icon{display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-dimmed)}
.sshR-empty-title{font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:500;color:var(--dsw-alias-label-secondary)}
.sshR-empty-hint{max-width:22rem;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-empty-actions{display:flex;gap:8px;margin-top:4px}

/* The host Menu paints its own rows; these two classes only matter for the
   fallback listbox and the active row while arrow-walking it. */
.sshR-menu-item.active,.sshR-menu-item[aria-selected=true]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.sshR-menu-item>svg{flex:none;width:14px;height:14px;color:var(--dsw-alias-label-secondary)}

/* Password field: the reveal button floats over the shell Input wrapper, so the
   wrapper needs the same 34px right inset the legacy .rem-input had. */
.rem-pwd{position:relative;display:flex;min-width:0;align-items:center}
.rem-pwd>.sshR-fieldInput{width:100%;padding-right:34px}
.rem-pwd>.rem-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%)}

/* Modal additions: subtitle line under the title, and a middle width bucket for
   the two-pane forms that are too wide for 380px and too narrow for 760px. */
.rem-modal-subtitle{margin:4px 0 0;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-secondary)}
.rem-primitive-modal-medium{width:min(560px,100%)}
.rem-dialog.rem-modal.medium{width:min(560px,calc(100vw - 2rem));max-width:min(560px,calc(100vw - 2rem))}

/* Legacy host forms are taller than the shell's 380px card: while the list pane
   still renders its edit form through the shared Modal, widen that card instead
   of squeezing the two-column host/port grid. */
.rem-primitive-modal:has(.rem-fields),.rem-primitive-modal:has(.rem-grid-host){width:min(640px,calc(100vw - 2rem))}
.rem-dialog.rem-modal:has(.rem-fields),.rem-dialog.rem-modal:has(.rem-grid-host){width:min(640px,calc(100vw - 2rem));max-width:min(640px,calc(100vw - 2rem))}

/* B.9: a primary action is at least 32px tall; the fallback button starts at the
   shell's dense 28px, so only its primary variant grows. */
.sshR-btn.primary{height:32px;padding:0 12px}

/* A.6: plugin surfaces that live outside the shell dialog root -- native sidebar
   rows, the files tab, the file preview, the terminal tab, quick connect and the
   self-drawn dialog overlay -- get the same 2px business ring. Inside .rem-ui the
   shell primitives keep their own ring; local rules may still refine it. */
.dsh-ssh-files :where(button,a,[tabindex]):focus-visible,
.dsh-ssh-file-preview :where(button,a,input,select,textarea,[tabindex]):focus-visible,
[data-dsh-ssh-row] :where(button,a,[tabindex]):focus-visible,
.sshR-terminal :where(button,a,[tabindex]):focus-visible,
.sshR-quick-overlay :where(button,a,input,[tabindex]):focus-visible,
.sshR-dialog-overlay :where(button,a,input,select,textarea,[tabindex]):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
/* The dialog card itself only takes programmatic focus; give it a visible ring. */
.rem-dialog:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}

/* A.6: motion respects the OS preference -- every keyframe animation and hover
   slide the plugin draws stops; state stays visible through colour. The roots
   below cover every surface the plugin renders: dialogs, settings page, panel,
   quick connect, native rows, files tab and file preview. */
@media (prefers-reduced-motion:reduce){
  .rem-ui,.rem-ui *,.rem-ui *::before,.rem-ui *::after,
  .rem-overlay,.rem-overlay *,
  .rem-body,.rem-body *,
  .sshR-panel,.sshR-panel *,
  .sshR-panel-root,.sshR-panel-root *,
  .sshR-quick-overlay,.sshR-quick-overlay *,
  .sshR-dialog-overlay,.sshR-dialog-overlay *,
  .sshR-terminal,.sshR-terminal *,
  .dsh-ssh-files,.dsh-ssh-files *,
  .dsh-ssh-file-preview,.dsh-ssh-file-preview *,
  [data-dsh-ssh-row],[data-dsh-ssh-row] *,
  .sshR-import-row,.sshR-known-row,.sshR-ports-rule,.sshR-ports-portrow,
  .rem-pill,.rem-pill *,.rem-spin{animation:none!important;transition:none!important}
}
`
    addCss(BASE_CSS, 'design-base')
