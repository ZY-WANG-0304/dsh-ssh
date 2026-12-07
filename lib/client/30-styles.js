// part: 30-styles -- injected CSS for the ssh-remote surfaces
    // ── styles ─────────────────────────────────────────────────────────────
    // The sheet has two layers: CSS below owns the rules declared by this part,
    // and CSS_PARTS collects rules appended later by design-base parts through
    // addCss(cssText, id). addCss is a function declaration on purpose: the
    // bundle is one factory scope, so later parts may call it even before this
    // statement runs. The optional id keeps one block from being appended twice.
    const CSS_PARTS = []
    const CSS_IDS = new Set()
    function addCss(cssText, id) {
      if (typeof cssText !== 'string' || cssText.length === 0) return
      if (typeof id === 'string') {
        if (CSS_IDS.has(id)) return
        CSS_IDS.add(id)
      }
      CSS_PARTS.push(cssText)
    }
    const CSS = `
.sshR-root,.rem-ui{--ssh-bg:var(--dsw-alias-bg-base);--ssh-layer:var(--dsw-alias-bg-layer-1);--ssh-label:var(--dsw-alias-label-primary);--ssh-muted:var(--dsw-alias-label-secondary);--ssh-tertiary:var(--dsw-alias-label-tertiary);--ssh-border:var(--dsw-alias-border-l1);--ssh-hover:var(--dsw-alias-interactive-bg-hover);--ssh-accent:var(--dsw-alias-state-business-primary);--ssh-danger:var(--dsw-alias-state-error-primary);--ssh-ok:var(--dsw-alias-state-success-primary);--ssh-warn:var(--dsw-alias-state-warn-primary);--ssh-radius:var(--dsw-radius-md);color:var(--ssh-label);font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.sshR-panel{box-sizing:border-box;height:100%;overflow:auto;padding:28px 32px 48px}

.sshR-sub{color:var(--ssh-muted);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);margin:0;max-width:760px}

.sshR-btn{appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;border:0.5px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--ssh-label);padding:0 10px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.sshR-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.sshR-btn:disabled{opacity:.4;cursor:not-allowed}
.sshR-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-btn.primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}
.sshR-btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.sshR-btn.danger{color:var(--ssh-danger)}
.sshR-btn.small{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-btn.ghost{background:transparent;border-color:transparent}
.sshR-btn.ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn.outline{border-color:var(--dsw-alias-border-l3);background:transparent}
.sshR-btn.outline:hover:not(:disabled){border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}

.sshR-empty{border:1px dashed var(--ssh-border);border-radius:var(--ssh-radius);padding:32px;text-align:center;color:var(--ssh-muted);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-err{color:var(--ssh-danger);font-size:var(--dsw-font-xxs-12-font-size);margin-top:8px;white-space:pre-wrap;word-break:break-word}
.sshR-errorBox{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,transparent);border-radius:var(--ssh-radius);padding:12px;margin-bottom:12px;font-size:var(--dsw-font-xxs-12-font-size);white-space:pre-wrap;word-break:break-word}

.sshR-field{margin-bottom:12px}
.sshR-field>label,.sshR-fieldLabel{display:block;font-size:var(--dsw-font-xs-13-font-size);color:var(--ssh-muted);margin-bottom:6px}
.sshR-input,.sshR-select{box-sizing:border-box;width:100%;height:32px;border:0.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--ssh-label);border-radius:var(--dsw-radius-md);padding:0 8px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);outline:none;transition:border-color .12s ease}
.sshR-input:focus,.sshR-select:focus{border-color:var(--dsw-alias-state-business-primary)}
.sshR-row{display:flex;gap:10px;align-items:flex-end}
.sshR-row>.sshR-field{flex:1;margin-bottom:0}
.sshR-check{display:flex;align-items:center;gap:6px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);margin:8px 0;color:var(--ssh-label);cursor:pointer}
.sshR-check input{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sshR-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--ssh-muted);line-height:var(--dsw-font-xxs-12-line-height);margin:4px 0 0}

.sshR-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sshR-inline>.sshR-input,.sshR-inline>.sshR-select{flex:1 1 12rem;width:auto;min-width:0}
.sshR-hostPick{display:flex;flex-direction:column;gap:6px}
.sshR-hostOption{appearance:none;text-align:left;border:0.5px solid var(--ssh-border);background:var(--ssh-bg);color:var(--ssh-label);border-radius:var(--ssh-radius);padding:9px 11px;font:inherit;font-size:var(--dsw-font-xs-13-font-size);cursor:pointer;display:flex;align-items:center;gap:10px}
.sshR-hostOption:hover{background:var(--ssh-hover)}
.sshR-hostOption.active{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-hover)}
.sshR-hostName{font-weight:600}
.sshR-hostAddr{font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--ssh-muted);flex:1;word-break:break-all}
.sshR-hostMeta{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--ssh-muted);border:1px solid var(--ssh-border);border-radius:999px;padding:1px 6px}

@media (max-width:720px){.sshR-panel{padding:18px 14px 40px}}
/* ── SSH remote dialog surfaces ──────────────────────────────────────────────────────
   Tokens define the light palette; body[data-ds-dark-theme] swaps in the dark
   palette so the dialog follows the host app theme. */
/* The dialog palette is the DSH alias set: the theme flips alias tokens in
   dark mode, so this sheet never special-cases body[data-ds-dark-theme]. */
.rem-ui{--rem-font:var(--dsw-font-family);--rem-mono:var(--dsw-font-markdown-code-block-font-family);--rem-bg:var(--dsw-alias-bg-base);--rem-dialog:var(--dsw-alias-bg-layer-2);--rem-fg:var(--dsw-alias-label-primary);--rem-fg-subtle:var(--dsw-alias-label-secondary);--rem-fg-subtlest:var(--dsw-alias-label-tertiary);--rem-muted:var(--dsw-alias-label-tertiary);--rem-border:var(--dsw-alias-border-l2);--rem-border-hover:var(--dsw-alias-border-l4);--rem-surface:var(--dsw-alias-markdown-code-block);--rem-hover:var(--dsw-alias-interactive-bg-hover);--rem-surface-hover:var(--dsw-alias-interactive-bg-hover);--rem-selected:var(--dsw-alias-bg-module-platform);--rem-input:var(--dsw-alias-bg-layer-1);--rem-input-focused:var(--dsw-alias-bg-layer-1);--rem-input-border:var(--dsw-alias-border-l3);--rem-input-border-hover:var(--dsw-alias-border-l4);--rem-input-border-focus:var(--dsw-alias-state-business-primary);--rem-primary:var(--dsw-alias-button-primary-fill);--rem-primary-fg:var(--dsw-alias-label-primary-foreground);--rem-secondary:var(--dsw-alias-bg-module-platform);--rem-menu:var(--dsw-menu-surface-fill);--rem-menu-hover:var(--dsw-alias-interactive-bg-hover);--rem-success:var(--dsw-alias-state-success-primary);--rem-success-surface:var(--dsw-alias-state-success-tertiary);--rem-success-fg:var(--dsw-alias-state-success-primary);--rem-warning:var(--dsw-alias-state-warn-primary);--rem-warning-surface:var(--dsw-alias-state-warn-tertiary);--rem-warning-fg:var(--dsw-alias-state-warn-label);--rem-danger:var(--dsw-alias-state-error-primary);--rem-danger-surface:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);--rem-danger-fg:var(--dsw-alias-state-error-primary);--rem-progress:var(--dsw-alias-state-business-primary);--rem-progress-surface:var(--dsw-alias-state-business-tertiary);--rem-ssh-surface:var(--dsw-alias-state-business-tertiary);--rem-ssh-border:color-mix(in srgb,var(--dsw-alias-state-business-primary) 32%,transparent);--rem-ssh-fg:var(--dsw-alias-state-business-primary);--rem-wsl-surface:var(--dsw-alias-state-success-tertiary);--rem-wsl-border:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent);--rem-wsl-fg:var(--dsw-alias-state-success-primary);--rem-docker-surface:color-mix(in srgb,var(--dsw-alias-state-done-primary) 12%,transparent);--rem-docker-border:color-mix(in srgb,var(--dsw-alias-state-done-primary) 32%,transparent);--rem-docker-fg:var(--dsw-alias-state-done-primary);--rem-brand:var(--dsw-alias-state-business-primary);font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg)}
.rem-ui *,.rem-ui *::before,.rem-ui *::after{box-sizing:border-box}
.rem-overlay{position:fixed;inset:0;z-index:60;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur)}
.rem-dialog{position:fixed;top:10vh;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;width:calc(100vw - 2rem);max-width:42rem;max-height:calc(90dvh - 1rem);overflow:hidden;border-radius:var(--dsw-radius-xl);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-dialog);color:var(--rem-fg);box-shadow:var(--dsw-elevation-prominent);font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-body{display:flex;min-width:0;min-height:0;flex:1;flex-direction:column;gap:12px;overflow:hidden;padding:16px}
@media (min-width:40rem){.rem-body{gap:16px;padding:24px}}
.rem-head{display:flex;flex-direction:column;gap:16px}
.rem-head-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.rem-head-titles{display:flex;min-width:0;flex-direction:column;gap:4px}
.rem-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rem-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-desc{margin:0;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg-subtle);text-wrap:pretty}
.rem-preview{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-head-actions{display:flex;flex-shrink:0;align-items:center;gap:4px}
.rem-wizard-nav{display:flex;align-items:center;gap:8px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-wizard{display:flex;align-items:center;gap:8px;list-style:none;margin:0;padding:0}
.rem-wizard li{display:flex;min-width:0;align-items:center;gap:8px;color:var(--rem-muted)}
.rem-wizard li[data-current]{font-weight:500;color:var(--rem-fg)}
.rem-wizard-sep{width:20px;height:1px;background:var(--rem-border)}
.rem-wizard-dot{display:flex;width:16px;height:16px;flex-shrink:0;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-wizard li[data-current] .rem-wizard-dot{border-color:var(--rem-primary);background:var(--rem-primary);color:var(--rem-primary-fg)}
.rem-wizard-dot svg{width:10px;height:10px}
.rem-btn{display:inline-flex;height:28px;flex-shrink:0;align-items:center;justify-content:center;gap:4px;white-space:nowrap;border-radius:var(--dsw-radius-sm);border:0.5px solid transparent;background:transparent;padding:0 10px;font-family:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-fg);cursor:pointer;transition:background-color .12s,color .12s,border-color .12s;outline:none;user-select:none}
.rem-btn:disabled{pointer-events:none;opacity:.4;cursor:not-allowed}
.rem-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-btn svg{pointer-events:none;flex-shrink:0;width:14px;height:14px}
.rem-btn-default{background:var(--rem-primary);color:var(--rem-primary-fg)}
.rem-btn-default:hover{background:var(--dsw-alias-button-primary-hover)}
.rem-btn-outline{background:transparent;color:var(--rem-fg);box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l3)}
.rem-btn-outline:hover{box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}
.rem-btn-secondary{background:var(--dsw-alias-bg-module-platform);color:var(--rem-fg)}
.rem-btn-secondary:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rem-btn-ghost{background:transparent;color:var(--rem-fg)}
.rem-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--rem-fg)}

.rem-btn-sm{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-btn-icon{width:28px;height:28px;padding:0;border-radius:var(--dsw-radius-sm)}
.rem-btn-icon svg{width:14px;height:14px}

.rem-btn.h9{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-btn.muted{color:var(--rem-muted)}
.rem-btn.muted:hover{color:var(--rem-fg)}
.rem-btn.big{height:40px;min-width:0;padding:0 20px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:500}
.rem-input{box-sizing:border-box;width:100%;height:32px;min-width:0;border:0.5px solid var(--rem-input-border);border-radius:var(--dsw-radius-md);background:var(--rem-input);padding:0 8px;font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg);outline:none;transition:border-color .12s,background-color .12s;-webkit-appearance:none;appearance:none}
.rem-input::placeholder{color:var(--rem-fg-subtlest)}
.rem-input:hover{border-color:var(--rem-input-border-hover)}
.rem-input:focus{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}
.rem-input.mono{font-family:var(--rem-mono)}
.rem-input.mono::placeholder{font-family:var(--rem-font)}
.rem-input.invalid{border-color:var(--rem-danger)}
.rem-input.as-button{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;text-align:left;overflow:hidden}
.rem-input.as-button span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-input.as-button svg{width:14px;height:14px;flex-shrink:0;color:var(--rem-muted)}
.rem-input.as-button:disabled{cursor:not-allowed;opacity:.5}

.rem-input.h7{height:28px}
.rem-input.h8{height:32px}
.rem-seg{display:flex;width:fit-content;max-width:100%;gap:2px;padding:4px;overflow:hidden;border-radius:var(--dsw-radius-md);border:0;background:var(--dsw-alias-interactive-bg-hover)}
.rem-seg button{display:inline-flex;min-height:28px;min-width:0;align-items:center;justify-content:center;gap:6px;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:500;white-space:nowrap;cursor:pointer;transition:color .12s,background-color .12s}
.rem-seg button+button{border-left:0}
.rem-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--rem-fg)}
.rem-seg button:not([aria-pressed=true]):not(:disabled):hover{color:var(--rem-fg)}
.rem-seg button:disabled{cursor:not-allowed;opacity:.4}
.rem-step-device{display:flex;min-height:0;flex:1;flex-direction:column;gap:16px}
.rem-search-wrap{position:relative}
.rem-search-icon{position:absolute;left:12px;top:50%;width:16px;height:16px;transform:translateY(-50%);color:var(--rem-muted);pointer-events:none}
.rem-search-icon svg{width:16px;height:16px}
.rem-search-input{height:36px;padding-left:36px}
.rem-scroll{min-height:0;flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:16px}
.rem-section-title{margin:0 0 8px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-section-mono{margin-left:8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-device-item{margin-bottom:8px}
.rem-device{display:flex;width:100%;align-items:center;gap:12px;border-radius:var(--dsw-radius-sm);padding:8px;text-align:left;background:transparent;border:0;color:var(--rem-fg);font:inherit;cursor:pointer}
.rem-device:hover{background:var(--rem-hover)}
.rem-device:focus-visible{background:var(--rem-hover);outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.rem-device:disabled{opacity:.5;pointer-events:none}
.rem-device-icon{display:flex;width:32px;height:32px;flex-shrink:0;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);background:var(--rem-surface);color:var(--rem-muted)}
.rem-device-icon-ssh{background:var(--rem-ssh-surface);color:var(--rem-ssh-fg)}
.rem-device-icon-wsl{background:var(--rem-wsl-surface);color:var(--rem-wsl-fg)}
.rem-device-icon-docker{background:var(--rem-docker-surface);color:var(--rem-docker-fg)}
.rem-device-icon svg{width:16px;height:16px}
.rem-device-main{min-width:0;flex:1}
.rem-device-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size);font-weight:500}
.rem-device-desc{display:block;word-break:break-all;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-chips{margin-left:52px;display:flex;flex-wrap:wrap;gap:4px}
.rem-chip{display:flex;max-width:100%;align-items:center;gap:4px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-surface);padding:2px 8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);cursor:pointer;line-height:var(--dsw-font-xxs-12-line-height)}
.rem-chip:hover{background:var(--rem-hover)}
.rem-chip svg{width:12px;height:12px;flex-shrink:0}
.rem-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-new-row{display:flex;flex-wrap:wrap;gap:8px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-kbd-hint{margin:0;border-top:1px solid var(--rem-border);padding-top:12px;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-badge{display:inline-flex;height:20px;width:fit-content;flex-shrink:0;align-items:center;gap:4px;white-space:nowrap;border-radius:999px;border:0;padding:1px 8px;font-size:var(--dsw-font-xxxs-11-font-size);font-weight:500;line-height:17px}
.rem-badge svg{width:12px;height:12px}
.rem-badge-dot{width:6px;height:6px;border-radius:50%;flex:none}
.rem-badge-neutral{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-module-platform)}
.rem-badge-neutral .rem-badge-dot{background:var(--dsw-alias-state-idle-primary)}
.rem-badge-success{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.rem-badge-success .rem-badge-dot{background:var(--dsw-alias-state-success-primary)}
.rem-badge-progress{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.rem-badge-progress .rem-badge-dot{background:var(--dsw-alias-state-business-primary);animation:rem-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
.rem-badge-warning{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.rem-badge-warning .rem-badge-dot{background:var(--dsw-alias-state-warn-primary)}
.rem-badge-danger{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.rem-badge-danger .rem-badge-dot{background:var(--dsw-alias-state-error-primary)}
.rem-badge-ssh{color:var(--rem-ssh-fg);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.rem-badge-wsl{color:var(--rem-wsl-fg);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.rem-badge-docker{color:var(--rem-docker-fg);background:var(--rem-docker-surface)}
.rem-form{display:flex;min-height:0;flex:1;flex-direction:column}
.rem-form-scroll{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:16px;padding-right:4px}
.rem-type-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.rem-fields{display:flex;flex-direction:column;gap:16px}
.rem-field{display:block;min-width:0}
.rem-grid-host{display:grid;grid-template-columns:minmax(0,1fr) 6rem;gap:12px}

.rem-auth-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.rem-field-err{margin:6px 0 0;display:flex;align-items:flex-start;gap:4px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger)}
.rem-field-err svg{width:14px;height:14px;margin-top:2px;flex-shrink:0}
.rem-hint{margin:6px 0 0;font-size:var(--dsw-font-xxs-12-font-size);display:flex;align-items:flex-start;gap:6px;color:var(--rem-muted);text-wrap:pretty}
.rem-hint-warning{color:var(--rem-warning-fg)}
.rem-hint-success{color:var(--rem-success-fg)}
.rem-truncate.muted{color:var(--rem-muted)}
.rem-adv-toggle{display:inline-flex;height:24px;align-items:center;gap:4px;margin-left:-4px;padding:0 4px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-muted);font:inherit;font-size:var(--dsw-font-s-14-font-size);cursor:pointer}
.rem-adv-toggle:hover{background:var(--rem-hover);color:var(--rem-fg)}
.rem-adv-toggle svg{width:14px;height:14px;transition:transform .15s}
.rem-adv-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.rem-adv-panel{display:flex;flex-direction:column;gap:12px;padding-top:8px}
.rem-pwd{position:relative}
.rem-pwd .rem-input{padding-right:40px}
.rem-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-fg);cursor:pointer}
.rem-eye:hover{background:var(--rem-hover)}
.rem-eye svg{width:16px;height:16px}
.rem-form-foot{margin-top:20px;display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid var(--rem-border);padding-top:16px}
.rem-form-foot.end{justify-content:flex-end}

.rem-import-wrap{position:relative}
.rem-docker-picker{position:relative}
.rem-input.as-button.docker-trigger{width:100%;height:36px;font-weight:400}
.rem-docker-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:6;display:flex;flex-direction:column;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-docker-search{height:32px;width:calc(100% - 8px);margin:2px 4px}
.rem-docker-list{display:flex;max-height:14rem;flex-direction:column;gap:1px;overflow:auto;scroll-padding-block:4px}
.rem-docker-empty{display:flex;min-height:32px;align-items:center;gap:8px;padding:16px 12px;border-radius:var(--dsw-radius-sm);font-size:var(--dsw-font-s-14-font-size);color:var(--rem-muted)}
.rem-docker-item{display:flex;min-height:32px;align-items:center;gap:8px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);text-align:left;cursor:pointer}
.rem-docker-item:hover,.rem-docker-item[data-selected=true]{background:var(--rem-menu-hover)}
.rem-docker-item-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-docker-item svg{flex-shrink:0;color:var(--rem-muted)}
.rem-import-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:5;display:flex;max-height:15rem;width:20rem;max-width:calc(100vw - 2rem);flex-direction:column;gap:2px;overflow:auto;overscroll-behavior:contain;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}

.rem-connect{display:flex;min-height:0;flex:1;flex-direction:column;gap:24px}
.rem-connect-scroll{display:flex;min-height:0;flex:1;flex-direction:column;gap:16px;overflow-y:auto}
.rem-conn-head{display:flex;flex-shrink:0;flex-direction:column;gap:4px}
.rem-conn-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rem-conn-title{margin:0;font-size:var(--dsw-font-s-14-font-size);font-weight:600}
.rem-conn-target{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-phases{list-style:none;margin:0;padding:4px 0;display:flex;flex-shrink:0;flex-direction:column;gap:2px}
.rem-phase{position:relative;display:flex;min-width:0;flex-shrink:0;align-items:flex-start;gap:12px;border-radius:var(--dsw-radius-sm);padding:8px 10px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-phase[data-status=active]{background:var(--rem-surface)}
.rem-phase-line{position:absolute;left:20px;top:32px;bottom:0;border-left:1px solid var(--rem-border)}
.rem-phase-dot{position:relative;z-index:1;margin-top:2px;display:flex;width:20px;height:20px;flex-shrink:0;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--rem-border);color:var(--rem-muted)}
.rem-phase-dot svg{width:12px;height:12px}
.rem-phase[data-status=complete] .rem-phase-dot{border-color:var(--rem-success);background:var(--rem-success-surface);color:var(--rem-success-fg)}
.rem-phase[data-status=active] .rem-phase-dot{border-color:var(--rem-progress);color:var(--rem-progress)}
.rem-phase[data-status=failed] .rem-phase-dot{border-color:var(--rem-danger);color:var(--rem-danger)}
.rem-dotmark{width:6px;height:6px;border-radius:50%;background:currentColor}
.rem-phase-main{min-width:0;flex:1}
.rem-phase-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rem-phase-title{color:var(--rem-fg)}
.rem-phase[data-status=pending] .rem-phase-title{color:var(--rem-muted)}
.rem-phase[data-status=active] .rem-phase-title{font-weight:600}
.rem-phase-time{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);font-variant-numeric:tabular-nums}
.rem-phase-sub{margin:2px 0 0;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);word-break:break-word}
.rem-log{display:flex;flex-direction:column}
.rem-log-toggle{display:inline-flex;height:24px;align-self:flex-start;align-items:center;gap:4px;border:0;background:transparent;padding:0;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);cursor:pointer}
.rem-log-toggle svg{width:14px;height:14px;transition:transform .15s}
.rem-log-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.rem-log-count{color:var(--rem-muted)}
.rem-log-box{margin-top:4px;display:flex;max-height:12rem;flex-direction:column;gap:4px;overflow-y:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-log-line{display:flex;min-width:0;width:100%;color:var(--rem-fg)}

.rem-log-level{margin:0 8px}
.rem-log-empty{display:flex;align-items:center;justify-content:center;padding:8px 0;color:var(--rem-muted)}
.rem-connect-foot{display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-status-block{display:flex;flex-direction:column;gap:8px;border-radius:var(--dsw-radius-xs);border:1px solid var(--rem-danger);background:var(--rem-danger-surface);padding:12px 14px;color:var(--rem-danger-fg)}
.rem-status-title{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);font-weight:500}
.rem-status-title svg{width:16px;height:16px;flex-shrink:0}
.rem-status-reason{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-status-hint{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg)}
.rem-status-hint svg{width:14px;height:14px;flex-shrink:0;margin-top:1px;opacity:.7}
.rem-error-details{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-error-details summary{cursor:pointer;font-size:var(--dsw-font-xxxs-11-font-size)}
.rem-error-details pre{margin:6px 0;max-height:8rem;overflow:auto;font-size:var(--dsw-font-xxxs-11-font-size);white-space:pre-wrap;word-break:break-word}
.rem-status-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
.rem-install-card{margin-top:8px;display:flex;flex-direction:column;gap:8px;border-radius:var(--dsw-radius-xs);border:1px solid var(--rem-border);background:var(--rem-bg);padding:12px 14px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-install-title{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);font-weight:500}
.rem-install-title svg{width:16px;height:16px;flex-shrink:0}
.rem-install-note{margin:0;color:var(--rem-muted);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-install-grid{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:16px;row-gap:4px;margin:0;font-size:var(--dsw-font-xxxs-11-font-size)}
.rem-install-grid dt{color:var(--rem-muted)}
.rem-install-grid dd{margin:0;font-family:var(--rem-mono);word-break:break-word}
.rem-install-grid dd.break{word-break:break-all}
.rem-install-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
.rem-progress{display:flex;flex-direction:column;gap:4px;margin-top:4px}
.rem-progress-text{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);font-variant-numeric:tabular-nums}
.rem-progress-bar{height:4px;max-width:24rem;overflow:hidden;border-radius:999px;background:var(--rem-surface)}
.rem-progress-fill{height:100%;border-radius:999px;background:var(--rem-progress)}
/* The wizard scrolls the same check rows the diagnostics panel shows; it only
   needs a rule between them and the stage list. */
.rem-connect-checks{margin-top:6px;padding-top:8px;border-top:1px solid var(--rem-border)}
.rem-log-copy{align-self:flex-end;border:0;background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-xxxs-11-font-size);cursor:pointer;padding:2px 4px}
.rem-log-copy:hover{text-decoration:underline}
.rem-dir{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px}
.rem-dir-scroll{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;overflow-y:auto}
.rem-connected{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-radius:var(--dsw-radius-sm);background:var(--rem-success-surface);padding:8px 12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-success-fg)}
.rem-connected-left{display:flex;min-width:0;align-items:center;gap:8px}
.rem-connected-left svg{width:16px;height:16px;flex-shrink:0}
.rem-rename{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.rem-rename-label{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-rename .rem-input{height:28px;max-width:16rem;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size)}
.rem-rename-hint{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-recent{display:flex;min-width:0;flex-direction:column;gap:6px}
.rem-recent-label{display:block;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-recent-chips{display:flex;min-width:0;flex-wrap:wrap;gap:8px}
.rem-recent-chip{display:inline-flex;max-width:100%;height:auto;align-items:center;gap:4px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:transparent;padding:4px 8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-fg);text-align:left;cursor:pointer;transition:background-color .15s,border-color .15s}
.rem-recent-chip:hover{border-color:var(--rem-border-hover);background:color-mix(in oklab,var(--rem-input) 50%,transparent)}
.rem-recent-chip[data-selected=true]{background:var(--rem-secondary);border-color:transparent}
.rem-recent-chip svg{width:14px;height:14px;flex-shrink:0;color:var(--rem-muted)}
.rem-recent-chip span{word-break:break-all;white-space:normal;text-align:left}
.rem-browser-wrap{display:flex;min-height:12rem;flex-shrink:0;overflow:hidden}
.rem-willopen{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-dir-foot{display:flex;align-items:center;justify-content:flex-end;gap:12px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-dir-foot .rem-later{margin-right:auto}
.rem-browser{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-surface);padding:12px}
.rem-browser-form{display:flex;flex-direction:column;gap:8px}
@media (min-width:40rem){.rem-browser-form{flex-direction:row}}
.rem-browser-form .rem-input{height:36px;flex:1;min-width:0}
.rem-browser-actions{display:flex;gap:8px}
.rem-browser-actions .rem-btn{height:36px;min-width:0;padding:0 12px}
.rem-browser-list{display:flex;min-height:6rem;max-height:16rem;flex:1;flex-direction:column;overflow-y:auto;border-radius:var(--dsw-radius-sm);background:var(--rem-bg)}
.rem-browser-row{display:flex;width:100%;flex-shrink:0;cursor:pointer;align-items:center;gap:8px;padding:8px 12px;border:0;background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);text-align:left;transition:background-color .15s}
.rem-browser-row:hover{background:color-mix(in oklab,var(--rem-hover) 50%,transparent)}
.rem-browser-row svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-browser-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-browser-up{height:40px;padding:0 12px}
.rem-browser-empty{padding:16px;text-align:center;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-browser-error{font-size:var(--dsw-font-s-14-font-size);color:var(--rem-danger)}
.rem-error{display:flex;align-items:flex-start;gap:12px;border-radius:var(--dsw-radius-sm);background:var(--rem-danger-surface);padding:12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger-fg)}
.rem-error svg{width:16px;height:16px;margin-top:2px;flex-shrink:0}
.rem-pill{position:fixed;left:16px;bottom:64px;z-index:55;display:flex;width:272px;flex-direction:column;gap:4px;font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg)}

.rem-scroll::-webkit-scrollbar,.rem-form-scroll::-webkit-scrollbar,.rem-connect-scroll::-webkit-scrollbar,.rem-dir-scroll::-webkit-scrollbar,.rem-browser-list::-webkit-scrollbar,.rem-log-box::-webkit-scrollbar{width:8px;height:8px}
.rem-scroll::-webkit-scrollbar-track,.rem-form-scroll::-webkit-scrollbar-track,.rem-connect-scroll::-webkit-scrollbar-track,.rem-dir-scroll::-webkit-scrollbar-track,.rem-browser-list::-webkit-scrollbar-track,.rem-log-box::-webkit-scrollbar-track{background:transparent}
.rem-scroll::-webkit-scrollbar-thumb,.rem-form-scroll::-webkit-scrollbar-thumb,.rem-connect-scroll::-webkit-scrollbar-thumb,.rem-dir-scroll::-webkit-scrollbar-thumb,.rem-browser-list::-webkit-scrollbar-thumb,.rem-log-box::-webkit-scrollbar-thumb{background:var(--rem-border);border-radius:999px}
.rem-scroll::-webkit-scrollbar-thumb:hover,.rem-form-scroll::-webkit-scrollbar-thumb:hover,.rem-connect-scroll::-webkit-scrollbar-thumb:hover,.rem-dir-scroll::-webkit-scrollbar-thumb:hover,.rem-browser-list::-webkit-scrollbar-thumb:hover,.rem-log-box::-webkit-scrollbar-thumb:hover{background:var(--rem-border-hover)}
.rem-scroll::-webkit-scrollbar-button,.rem-form-scroll::-webkit-scrollbar-button,.rem-connect-scroll::-webkit-scrollbar-button,.rem-dir-scroll::-webkit-scrollbar-button,.rem-browser-list::-webkit-scrollbar-button,.rem-log-box::-webkit-scrollbar-button{display:none}

/* The device row rules (.rem-device-icon/-name/-main/-desc) are declared once
   with the picker above (139-151). Only the onboarding inline link is local. */
.rem-device-link{border:0;background:transparent;padding:0;color:var(--rem-muted);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.rem-device-link:hover{color:var(--rem-fg)}
.rem-device-link:disabled{opacity:.5;cursor:not-allowed}

.rem-device-menu{max-height:32rem}
.rem-import-menu.rem-device-menu,.rem-floating-menu.rem-import-menu.rem-device-menu{max-height:min(32rem,calc(100vh - 2rem))}

.rem-switch{box-sizing:border-box;position:relative;display:inline-flex;width:36px;height:20px;flex:none;align-items:center;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);padding:2px;cursor:pointer;transition:background .12s ease}
.rem-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.rem-switch span{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb);transform:translateX(0);transition:transform .12s ease}
.rem-switch[aria-checked=true] span{transform:translateX(16px)}
.rem-switch:disabled{opacity:.5;cursor:not-allowed}
.rem-search{position:relative;display:flex;align-items:center;margin:0 0 8px}
.rem-search svg{position:absolute;left:10px;color:var(--rem-muted);pointer-events:none}
.rem-search input{width:100%;height:32px;border:1px solid var(--rem-input-border);border-radius:var(--dsw-radius-sm);background:var(--rem-input);padding:0 10px 0 32px;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-xs-13-font-size);outline:none}
.rem-search input:focus{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}

.rem-btn.danger{color:var(--rem-danger)}

.rem-dialog.rem-modal{top:50%;transform:translate(-50%,-50%)}
.rem-modal-body{min-height:0;flex:1;overflow:auto}
.rem-modal-foot{display:flex;justify-content:flex-end;gap:8px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-pre{margin:0;max-height:24rem;overflow:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg);white-space:pre-wrap;word-break:break-word}
.rem-diag-lead{margin:0 0 12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-diag-loading{display:flex;align-items:center;gap:8px;padding:24px 4px;font-size:var(--dsw-font-xs-13-font-size);color:var(--rem-muted)}
.rem-diag-verdict{display:flex;align-items:center;gap:8px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:10px 12px;font-size:var(--dsw-font-xs-13-font-size);font-weight:500}
.rem-diag-verdict.is-ok{color:var(--rem-success-fg)}
.rem-diag-verdict.is-warn{color:var(--rem-warning-fg)}
.rem-diag-verdict.is-error{color:var(--rem-danger)}
.rem-diag-section{margin-top:16px}
.rem-diag-title{margin:0 0 8px;font-size:var(--dsw-font-xxs-12-font-size);font-weight:600;color:var(--rem-muted)}
.rem-diag-checks{display:flex;margin:0;padding:0;list-style:none;flex-direction:column;gap:8px}
.rem-diag-check{display:flex;align-items:flex-start;gap:8px;font-size:var(--dsw-font-xs-13-font-size)}
.rem-diag-check>svg{flex:none;margin-top:2px;color:var(--rem-muted)}
.rem-diag-check.is-ok>svg{color:var(--rem-success-fg)}
.rem-diag-check.is-warn>svg{color:var(--rem-warning-fg)}
.rem-diag-check.is-error>svg{color:var(--rem-danger)}
.rem-diag-check-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.rem-diag-check-title{font-weight:500}
.rem-diag-check-detail{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-word}
.rem-diag-check-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-diag-check-state{flex:none;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);text-transform:uppercase;letter-spacing:.04em}
.rem-diag-grid{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0;font-size:var(--dsw-font-xs-13-font-size)}
.rem-diag-grid dt{color:var(--rem-muted)}
.rem-diag-grid dd{margin:0;min-width:0;word-break:break-word}
.rem-diag-log{margin:0;max-height:12rem;overflow:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg);white-space:pre-wrap;word-break:break-word}
.rem-diag-foot{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px}
.rem-diag-foot-right{display:flex;align-items:center;gap:8px}
.rem-onboarding{border:1px solid var(--rem-border);border-radius:var(--dsw-radius-md);background:var(--rem-dialog);padding:16px}
.rem-onboarding-head{display:flex;align-items:flex-start;gap:10px}
.rem-onboarding-icon{display:flex;height:32px;width:32px;flex:none;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);background:var(--rem-hover);color:var(--rem-fg)}
.rem-onboarding-title{margin:0;font-size:var(--dsw-font-s-14-font-size);font-weight:600}
.rem-onboarding-lead{margin:2px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-muted)}
.rem-onboarding-steps{display:flex;margin:14px 0 0;padding:0;list-style:none;flex-direction:column;gap:10px}
.rem-onboarding-step{display:flex;gap:10px}
.rem-onboarding-index{display:flex;height:20px;width:20px;flex:none;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--rem-border);font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-onboarding-step-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);font-weight:500}
.rem-onboarding-step-detail{margin:2px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-muted)}
.rem-onboarding-note{margin:14px 0 0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-onboarding-actions{display:flex;margin-top:12px;align-items:center;gap:12px}

.rem-reconnect-banner{position:fixed;left:16px;bottom:16px;z-index:60;display:flex;width:min(400px,calc(100vw - 32px));align-items:flex-start;gap:10px;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);padding:12px 14px;box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.rem-reconnect-banner>svg{flex:none;margin-top:2px;color:var(--rem-warning-fg)}
.rem-reconnect-main{min-width:0;flex:1}
.rem-reconnect-title{margin:0;font-weight:500}
.rem-reconnect-detail{margin:2px 0 0;color:var(--rem-muted);line-height:var(--dsw-font-xxs-12-line-height)}
.rem-reconnect-actions{display:flex;flex:none;flex-direction:column;align-items:flex-end;gap:4px}

@keyframes rem-spin{to{transform:rotate(360deg)}}
@keyframes rem-pulse{50%{opacity:.5}}
.rem-ui .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
/* ── device-management wizard header ───────────────────────────────────────── */
.rem-import-btn{display:inline-flex;height:32px;flex-shrink:0;align-items:center;gap:6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 8px;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-muted);cursor:pointer}
.rem-import-btn:hover{background:var(--rem-hover);color:var(--rem-fg)}
.rem-import-btn:disabled{cursor:not-allowed;opacity:.5}
.rem-import-btn svg{width:14px;height:14px;flex-shrink:0}
.rem-import-btn .rem-chev{width:14px;height:14px;transition:transform .15s}
.rem-import-btn[aria-expanded=true] .rem-chev{transform:rotate(180deg)}

.rem-alias-row{display:flex;flex-wrap:wrap;align-items:center;gap:1px 12px}
.rem-alias-chip{display:inline-flex;height:28px;align-items:center;gap:6px;border:1px solid var(--rem-ssh-border);border-radius:var(--dsw-radius-sm);background:var(--rem-ssh-surface);padding:0 2px 0 8px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-ssh-fg)}
.rem-alias-chip>span{max-width:16rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-alias-chip svg{width:14px;height:14px;flex-shrink:0}
.rem-alias-chip button{display:inline-flex;width:20px;height:20px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:inherit;cursor:pointer}
.rem-alias-chip button:hover{background:var(--rem-hover)}
.rem-alias-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-adv-group{display:flex;flex-direction:column;gap:6px}
.rem-adv-group .rem-seg{flex-wrap:wrap;width:auto}
.rem-adv-group .rem-seg button{white-space:normal;text-align:center;padding:4px 12px}
.rem-adv-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);text-wrap:pretty}
/* ── create-project dialog ─────────────────────────────────────────────────── */
.rem-create-center{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:none}
.rem-create-center .rem-dialog{pointer-events:auto}
.rem-dialog.rem-create{position:relative;top:auto;left:auto;transform:none;width:100%;max-width:32rem;max-height:calc(100vh - 4rem);gap:16px;padding:22px 24px 24px}
.rem-floating-menu{position:fixed;max-height:min(70vh,20rem);overflow-y:auto}
.rem-floating-menu.rem-import-menu{max-height:15rem}
.rem-create-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.rem-create-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-create-body{display:flex;min-height:0;flex-direction:column;gap:20px;overflow-y:auto}
.rem-create-field{display:grid;min-width:0;gap:6px}
.rem-create-field>.sshR-fieldLabel,.rem-adv-group>.sshR-fieldLabel,.rem-auth-row>.sshR-fieldLabel{margin-bottom:0}
.rem-create-input{height:32px;border-radius:var(--dsw-radius-md)}
.rem-select-wrap{position:relative;min-width:0}
.rem-select-trigger{display:flex;box-sizing:border-box;width:100%;min-width:0;height:32px;align-items:center;gap:8px;border:0.5px solid var(--rem-input-border);border-radius:var(--dsw-radius-md);background:var(--rem-input);padding:0 8px;font:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-select-trigger:hover{border-color:var(--rem-input-border-hover);background:var(--rem-input)}
.rem-select-trigger[aria-expanded=true]{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}
.rem-select-trigger:disabled{cursor:not-allowed;opacity:.5}
.rem-select-trigger>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-select-trigger>svg{width:14px;height:14px;flex-shrink:0;margin-left:auto;color:var(--rem-muted)}
.rem-select-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:9;display:flex;flex-direction:column;max-height:18rem;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-select-item{display:flex;min-height:32px;width:100%;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:4px 8px 4px 28px;position:relative;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-select-item:hover:not([data-selected=true]){background:var(--rem-hover)}
.rem-select-item[data-selected=true]{background:var(--rem-selected);font-weight:500}
.rem-select-item[data-selected=true]:hover{background:var(--rem-selected)}
.rem-select-item[data-selected=true] .rem-select-check{color:var(--dsw-alias-state-business-primary)}
.rem-select-check{position:absolute;left:6px;display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;color:var(--rem-fg)}
.rem-select-check svg{width:14px;height:14px}
.rem-select-sep{height:1px;margin:4px -4px;background:var(--rem-border)}
.rem-select-add{gap:8px;padding-left:8px;color:var(--rem-fg)}
.rem-select-add svg{width:16px;height:16px;color:var(--rem-fg-subtle)}
.rem-device-label{display:flex;width:100%;min-width:0;align-items:center;gap:8px}
.rem-device-label>svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-device-label-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-device-status{display:flex;flex-shrink:0;align-items:center;gap:6px;margin-left:auto;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-device-status-dot{width:8px;height:8px;border-radius:999px}
.rem-device-status[data-status=online] .rem-device-status-dot{background:var(--rem-success)}
.rem-device-status[data-status=offline] .rem-device-status-dot{border:1px solid var(--rem-fg-subtlest)}
.rem-device-status[data-status=connecting] .rem-device-status-dot{background:var(--rem-progress);animation:rem-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
.rem-device-status[data-status=pending] .rem-device-status-dot{background:var(--rem-warning)}
.rem-device-status[data-status=failed] .rem-device-status-dot{background:var(--rem-danger)}
.rem-existing-hint{display:flex;flex-wrap:wrap;align-items:center;gap:0 4px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-link{display:inline-flex;align-items:center;gap:2px;border:0;background:none;padding:0;font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-brand);text-decoration:underline;text-underline-offset:4px;cursor:pointer}
.rem-link:hover{text-decoration-thickness:2px}
.rem-link:disabled{opacity:.5;cursor:not-allowed}
.rem-link svg{width:14px;height:14px}
.rem-folders{display:flex;min-width:0;flex-direction:column;gap:6px}
.rem-folder-list{overflow:hidden;border:1px solid var(--rem-border);border-radius:var(--dsw-radius-sm)}
.rem-folder-row{display:flex;min-height:48px;min-width:0;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--rem-border)}
.rem-folder-row:first-child{border-top:0}
.rem-folder-row>svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-folder-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size)}
.rem-folder-name.break{white-space:normal;word-break:break-all}
.rem-primary-badge{display:inline-flex;height:28px;flex-shrink:0;align-items:center;border:1px solid var(--rem-border);border-radius:var(--dsw-radius-sm);padding:0 8px;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-folder-add{display:flex;min-height:48px;width:100%;align-items:center;gap:8px;border:0;border-top:1px solid var(--rem-border);background:transparent;padding:8px 12px;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-folder-add:hover{background:var(--rem-surface-hover)}
.rem-folder-add:disabled{cursor:not-allowed;opacity:.5;background:transparent}
.rem-folder-add:focus-visible,.rem-folder-list:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.rem-folder-add svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-folder-remove{flex:none}
.rem-folder-empty{display:flex;min-height:128px;width:100%;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:1px dashed var(--rem-border);border-radius:var(--dsw-radius-sm);background:transparent;padding:20px 16px;font:inherit;color:var(--rem-fg);text-align:center;cursor:pointer}
.rem-folder-empty:hover{border-color:var(--rem-border-hover)}
.rem-folder-empty:disabled{opacity:.6;cursor:default}
.rem-folder-empty-icon{display:flex;width:36px;height:36px;align-items:center;justify-content:center;border-radius:999px;background:var(--rem-surface);color:var(--rem-fg-subtle)}
.rem-folder-empty-icon svg{width:16px;height:16px}
.rem-folder-empty-title{font-weight:500}
.rem-folder-empty-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-create-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:0;padding-top:0}
.rem-create-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-create-error{margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger)}
/* folder-trust confirmation: a second dialog over the project dialog,
   with title, device label, monospace path list, description and two actions. */
.rem-dialog.rem-trust{position:relative;top:auto;left:auto;transform:none;width:100%;max-width:28rem;gap:16px;padding:22px 24px 24px}
.rem-trust-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-trust-meta{display:grid;min-width:0;gap:8px}
.rem-trust-device{margin:0;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-trust-list{margin:0;max-height:12rem;overflow-y:auto;padding-left:20px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg)}
.rem-trust-path{word-break:break-all}
.rem-trust-desc{margin:0;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-trust-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.rem-trust-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
/* ── folder modal ──────────────────────────────────────────────────────────── */
/* the create-project dialog inlines the embedded folder browser in a
   24rem column (height 24rem, min-height 0, flex column). The bordered
   surface card is the browser itself; the listing is a borderless
   background pane capped at 16rem. Keep both picking surfaces on this
   frame. */
.rem-folder-modal{display:flex;height:24rem;min-height:0;flex-direction:column;gap:0}
.rem-folder-modal .rem-browser{flex:1;height:auto;min-height:0}
.rem-folder-modal .rem-browser-list{flex:1;min-height:6rem;max-height:16rem}
.rem-folder-foot{display:flex;flex-shrink:0;justify-content:flex-end;gap:8px;margin-top:12px}
.rem-folder-foot .rem-btn{height:40px;padding:0 20px;border-radius:var(--dsw-radius-sm)}

@media (max-width:640px){.rem-folder-modal .rem-browser-actions{width:100%}.rem-folder-modal .rem-browser-actions .rem-btn{flex:1}}
.rem-spin{animation:rem-spin 1s linear infinite}
/* ── native remote workspace row: title, device and status ─────────────────── */
[data-dsh-ssh-row]{gap:8px!important}
[data-dsh-ssh-row] .dsh-ssh-chevron{display:none!important}
[data-dsh-ssh-row] .dsh-ssh-native-actions{display:none!important}
[data-dsh-ssh-row] .dsh-ssh-project-text{display:flex!important;flex-direction:row!important;align-items:baseline!important;gap:8px!important;min-width:0;overflow:hidden}
[data-dsh-ssh-row] .dsh-ssh-row-title{min-width:0;flex:0 8 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
[data-dsh-ssh-row] .dsh-ssh-device{max-width:96px;flex:0 1 auto;min-width:2.75em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-tertiary)}
[data-dsh-ssh-row] .dsh-ssh-status{flex:0 0 auto;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xs-13-line-height);white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
/* The quick actions mirror the host's own trailing action strip: same 13px
   shared gap between fixed-size control boxes, same 24px box with a -4px pull
   so the visual edge lines up with the row's 20px action height, same xs
   radius, and a colour-only hover. */
[data-dsh-ssh-row] .dsh-ssh-row-actions{display:inline-flex;flex:none;align-items:center;height:20px;gap:13px;opacity:0;pointer-events:none;transition:opacity .12s ease}
[data-dsh-ssh-row]:hover .dsh-ssh-row-actions,[data-dsh-ssh-row]:focus-within .dsh-ssh-row-actions{opacity:1;pointer-events:auto}
@media (hover:none){[data-dsh-ssh-row] .dsh-ssh-row-actions{opacity:1;pointer-events:auto}}
.dsh-ssh-row-btn{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;padding:0;border:none;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
@media (hover:hover){.dsh-ssh-row-btn:hover{color:var(--dsw-alias-label-primary)}}
/* Native keeps its focus ring on the compact outline; the row-scoped ring in
   31-styles-base is more specific, so restate it scoped to this button. */
[data-dsh-ssh-row] .dsh-ssh-row-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.dsh-ssh-row-btn svg{width:14px;height:14px}

/* The pane is a column of two scrollers, not one: the folder tree scrolls, the
   transfer queue under it is pinned, so a running transfer stays visible while
   the list scrolls. Making this pane the containment context is also what the
   queue's @container rules need — without it they never matched, because the
   files tab renders outside \`.sshR-panel-page\`. */
.dsh-ssh-files{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;container-type:inline-size;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.dsh-ssh-files-tree{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 6px 12px}
.dsh-ssh-files-queue{flex:0 0 auto;max-height:45%;overflow:auto;padding:6px 6px 12px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-ssh-files-row{display:flex;align-items:center;gap:6px;width:100%;height:30px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;line-height:var(--dsw-font-xs-13-line-height);text-align:left;white-space:nowrap;overflow:hidden;cursor:pointer}
@media (hover:hover){.dsh-ssh-files-row:hover:not([aria-current]){background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-ssh-files-row[aria-current]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.dsh-ssh-files-caret{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ssh-files-caret svg{transition:transform .12s ease}
.dsh-ssh-files-row[aria-expanded="true"] .dsh-ssh-files-caret svg{transform:rotate(90deg)}
.dsh-ssh-files-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ssh-files-name{overflow:hidden;text-overflow:ellipsis}
.dsh-ssh-files-note{margin:0;padding:8px;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.dsh-ssh-files-failed{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:4px 0}
.dsh-ssh-files-retry{align-self:flex-start;margin:0 8px 4px;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer}
@media (hover:hover){.dsh-ssh-files-retry:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-ssh-file-preview{display:flex;flex-direction:column;height:100%;min-width:0;min-height:0;overflow:hidden;container-type:inline-size}

.dsh-ssh-file-code{flex:1;min-height:0;margin:0;padding:10px 12px;overflow:auto;font-family:var(--rem-mono);font-size:var(--dsw-font-markdown-code-block-font-size);line-height:var(--dsw-font-markdown-code-block-line-height);white-space:pre;tab-size:2}
`

    function ensureCss() {
      let style = document.getElementById('dsh-ssh-remote-css')
      if (!style) {
        style = document.createElement('style')
        style.id = 'dsh-ssh-remote-css'
        document.head.appendChild(style)
      }
      // Always rewrite: plugin code can be hot-reloaded while the page keeps
      // the old <style> node, and a skipped update leaves stale rules behind.
      const sheet = CSS_PARTS.length > 0 ? `${CSS}\n${CSS_PARTS.join('\n')}` : CSS
      if (style.textContent !== sheet) style.textContent = sheet
    }

