/**
 * Manages the control bar layout, used on every screen size.
 *
 * Layout: one bar of large icon buttons for the controls used constantly
 * (play, loop, files, random, fingering, fingering system, transpose), plus
 * "more", which opens a full-screen overlay holding every other control.
 * The overlay's "hide" button removes the bar entirely (focus mode) leaving
 * a small restore button.
 * The bar sits at the top by default or as a rail on the left edge.
 *
 * Transposing happens in its own mode so the score stays visible: the
 * bar's transpose button toggles a small panel placed next to it (accept/reject, key up/key down, lowest note on
 * C4/highest on C6). With a GitHub token set, a save button in a fourth
 * column commits the new key to the repo.
 */
class MobileUI {
    constructor(player) {
        this.player = player;
        this.overlayOpen = false;
        this.transposing = false;
        this.systemMenuOpen = false;
        this.backingMenuOpen = false;
        this.abcBeforeTranspose = null;
        // Net shift from the tune file as loaded, kept across transpose sessions
        this.transposeSteps = 0;
        this.stepsBeforeTranspose = 0;
        this.savingTranspose = false;

        const settings = player.settingsManager;
        const savedPosition = settings.get('mobileBarPosition');
        this.barPosition = savedPosition === 'left' || savedPosition === 'right' ? 'left' : 'top';
        this.barHidden = settings.get('mobileBarHidden') === true;
    }

    /** Icons for the buttons MobileUI creates itself (24px viewBox, stroke = currentColor) */
    static ICONS = {
        more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></svg>',
        hide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
        show: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
        notes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h10l4 4v14H5z"/><path d="M9 11h6M9 15h6"/></svg>',
        clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3l5 5-10 10H6l-3-3z"/><path d="M9 21h12"/></svg>',
        barTop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><rect x="3" y="4" width="18" height="4" fill="currentColor"/></svg>',
        transpose: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4"/></svg>',
        accept: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>',
        save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 7.97"/><path d="M12 20v-8M8.5 15.5 12 12l3.5 3.5"/></svg>',
        toTop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14M12 20V9M7 14l5-5 5 5"/></svg>',
        toBottom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20h14M12 4v11M7 10l5 5 5-5"/></svg>',
        restore: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.7-6"/><path d="M4 4v5h5"/></svg>',
        reject: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
        barLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><rect x="3" y="4" width="5" height="16" fill="currentColor"/></svg>'
    };

    /**
     * Sets up mobile controls
     */
    setupMobileControls() {
        this.updateMobileState();
        this.createMobileLayout();

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.overlayOpen) {
                this.setOverlayOpen(false);
            } else if (e.key === 'Escape' && this.transposing) {
                this.endTransposeMode(false);
            } else if (e.key === 'Escape' && this.systemMenuOpen) {
                this.setSystemMenuOpen(false);
            } else if (e.key === 'Escape' && this.backingMenuOpen) {
                this.setBackingMenuOpen(false);
            } else if (e.key === 'Enter' && this.transposing) {
                this.endTransposeMode(true);
            }
        });

        // Tapping anywhere outside an open bar popover closes it
        document.addEventListener('pointerdown', (e) => {
            if (this.systemMenuOpen) {
                const panel = document.getElementById('mobile-system-panel');
                const toggle = document.getElementById('system-toggle');
                if (!panel?.contains(e.target) && !toggle?.contains(e.target)) {
                    this.setSystemMenuOpen(false);
                }
            }
            if (this.backingMenuOpen) {
                const panel = document.getElementById('mobile-backing-panel');
                const pill = document.getElementById('backing-source-pill');
                if (!panel?.contains(e.target) && !pill?.contains(e.target)) {
                    this.setBackingMenuOpen(false);
                }
            }
        });

        // Rotating or resizing moves anchored bar buttons; keep open panels beside them
        window.addEventListener('resize', () => {
            const transposePanel = document.getElementById('mobile-transpose-panel');
            if (transposePanel && transposePanel.classList.contains('open')) {
                this.positionTransposePanel(transposePanel);
            }
            const systemPanel = document.getElementById('mobile-system-panel');
            if (systemPanel && systemPanel.classList.contains('open')) {
                this.positionAnchoredPanel(systemPanel, document.getElementById('system-toggle'));
            }
            const backingPanel = document.getElementById('mobile-backing-panel');
            if (backingPanel && backingPanel.classList.contains('open')) {
                this.positionAnchoredPanel(backingPanel, document.getElementById('backing-source-pill'));
            }
        });
    }

    /**
     * Closes the overlay or bar popovers (called when playback starts)
     */
    collapseControls() {
        if (this.player.isMobile && (this.overlayOpen || this.systemMenuOpen || this.backingMenuOpen)) {
            this.overlayOpen = false;
            this.systemMenuOpen = false;
            this.backingMenuOpen = false;
            this.applyMobileState();
        }
    }

    /**
     * Creates the mobile layout
     */
    createMobileLayout() {
        if (!this.player.isMobile) return;
        this.createMobileControlBar();
        this.applyMobileState();
    }

    /**
     * The compact bar is the layout on every screen, laptop included, so the
     * app looks and works the same everywhere. isMobile stays as the flag
     * the rest of the app reads.
     * @returns {boolean} Always true
     */
    updateMobileState() {
        this.player.isMobile = true;
        return true;
    }

    /**
     * Opens or closes the full-screen overlay
     * @param {boolean} open - Whether the overlay should be open
     */
    setOverlayOpen(open) {
        if (open) {
            this.endTransposeMode(true);
            this.systemMenuOpen = false;
            this.backingMenuOpen = false;
        }
        this.overlayOpen = open;
        this.applyMobileState();
    }

    /**
     * Opens or closes the anchored fingering-system / diff-hints popover
     * @param {boolean} open - Whether the popover should be open
     */
    setSystemMenuOpen(open) {
        if (open) {
            this.endTransposeMode(true);
            this.overlayOpen = false;
            this.backingMenuOpen = false;
        }
        this.systemMenuOpen = open;
        this.applyMobileState();
    }

    /**
     * Toggles the anchored fingering-system / diff-hints popover
     */
    toggleSystemMenu() {
        this.setSystemMenuOpen(!this.systemMenuOpen);
    }

    /**
     * Opens or closes the anchored accompaniment-version popover
     * @param {boolean} open - Whether the popover should be open
     */
    setBackingMenuOpen(open) {
        if (open) {
            this.endTransposeMode(true);
            this.overlayOpen = false;
            this.systemMenuOpen = false;
        }
        this.backingMenuOpen = open;
        this.applyMobileState();
    }

    /**
     * Toggles the anchored accompaniment-version popover
     */
    toggleBackingMenu() {
        this.setBackingMenuOpen(!this.backingMenuOpen);
    }

    /**
     * Shows or hides the whole bar (focus mode). Hiding also asks the browser
     * for real fullscreen when the app isn't already running fullscreen.
     * @param {boolean} hidden - Whether the bar should be hidden
     */
    setBarHidden(hidden) {
        this.endTransposeMode(true);
        this.barHidden = hidden;
        this.overlayOpen = false;
        this.systemMenuOpen = false;
        this.backingMenuOpen = false;
        this.player.settingsManager.set('mobileBarHidden', hidden);

        if (hidden) {
            this.requestFullscreen();
        }

        this.applyMobileState();
        this.notifyLayoutChanged();
    }

    /**
     * Moves the bar between the top edge and a rail on the left edge
     * @param {string} position - 'top' or 'left'
     */
    setBarPosition(position) {
        this.barPosition = position;
        this.player.settingsManager.set('mobileBarPosition', position);
        this.applyMobileState();
        this.notifyLayoutChanged();
    }

    /**
     * Closes the overlay and shows the transpose panel, remembering the
     * current ABC so the change can be rejected
     */
    startTransposeMode() {
        this.abcBeforeTranspose = this.player.notationParser.currentAbc;
        this.stepsBeforeTranspose = this.transposeSteps;
        this.transposing = true;
        this.overlayOpen = false;
        this.systemMenuOpen = false;
        this.backingMenuOpen = false;
        this.applyMobileState();
    }

    /**
     * The bar's transpose button: opens the panel, or closes it keeping the key
     */
    toggleTransposeMode() {
        if (this.transposing) {
            this.endTransposeMode(true);
        } else {
            this.startTransposeMode();
        }
    }

    /**
     * Leaves transpose mode. Called with keep = true whenever something else
     * takes over (overlay, focus mode, another tune loading), so a transposition
     * is only ever undone by an explicit reject.
     * @param {boolean} keep - Keep the transposed music (false restores the original)
     */
    endTransposeMode(keep) {
        if (!this.transposing) return;
        this.transposing = false;

        if (!keep && this.abcBeforeTranspose !== null &&
            this.abcBeforeTranspose !== this.player.notationParser.currentAbc) {
            if (this.player.midiPlayer.isPlaying || this.player.midiPlayer.isPreparingToPlay) {
                this.player.midiPlayer.stopPlayback();
            }
            this.player.notationParser.currentAbc = this.abcBeforeTranspose;
            this.transposeSteps = this.stepsBeforeTranspose;
            this.player.render();
        }
        this.abcBeforeTranspose = null;
        this.applyMobileState();
    }

    /**
     * Puts back the ABC the tune had when transpose mode started, and stays
     * in transpose mode so another key can be tried
     */
    restoreOriginalKey() {
        if (!this.transposing || this.abcBeforeTranspose === null) return;
        this.transposeSteps = this.stepsBeforeTranspose;
        if (this.abcBeforeTranspose !== this.player.notationParser.currentAbc) {
            if (this.player.midiPlayer.isPlaying || this.player.midiPlayer.isPreparingToPlay) {
                this.player.midiPlayer.stopPlayback();
            }
            this.player.notationParser.currentAbc = this.abcBeforeTranspose;
            this.player.render();
        }
        this.updateTransposeSaveButton();
        Utils.showFeedback('Original key restored', 1200);
    }

    /**
     * Counts a key up/key down step, in or out of transpose mode, so the
     * save button knows how far the tune is from its file
     * @param {number} semitones - The step just applied
     */
    countTransposeStep(semitones) {
        this.transposeSteps += semitones;
        this.updateTransposeSaveButton();
    }

    /**
     * A tune was loaded: it now matches its file (or has no file)
     * @param {number} [steps=0] - Shift already applied, e.g. restored from the URL
     */
    resetTransposeSteps(steps = 0) {
        this.transposeSteps = steps;
        this.stepsBeforeTranspose = steps;
        this.updateTransposeSaveButton();
    }

    /**
     * The save button shows when a token is set and a repo file is open,
     * and works once the key or the tempo has actually changed
     */
    updateTransposeSaveButton() {
        const button = document.getElementById('mobile-transpose-save');
        if (!button) return;
        const available = this.player.githubSync.hasToken() && !!this.player.fileManager.currentFilePath;
        const changed = this.transposeSteps !== 0 || this.player.midiPlayer.playbackSettings.tempo !== 100;
        button.classList.toggle('hidden', !available);
        button.disabled = this.savingTranspose || !changed;
    }

    /**
     * Commits the current key and tempo to the tune's file in the repo, then
     * leaves transpose mode keeping them. The saved tempo becomes the tune's
     * own Q: line, so the tempo control goes back to 100%.
     */
    async saveTransposition() {
        const filePath = this.player.fileManager.currentFilePath;
        const midiPlayer = this.player.midiPlayer;
        const tempoPercent = midiPlayer.playbackSettings.tempo;
        const semitones = this.transposeSteps;
        if (!filePath || this.savingTranspose || (semitones === 0 && tempoPercent === 100)) return;

        this.savingTranspose = true;
        this.updateTransposeSaveButton();
        Utils.showFeedback('Saving to GitHub…', 10000);

        try {
            const tempoFallback = GitHubSync.tempoOf(this.player.renderManager.currentVisualObj);
            const { key, bpm } = await this.player.githubSync.saveChanges(filePath,
                { semitones, tempoPercent, tempoFallback });
            // Reset transpose steps BEFORE re-rendering/re-initializing so the
            // newly saved (and already transformed) MIDI backing plays at shift=0
            this.endTransposeMode(true);
            this.resetTransposeSteps();
            if (bpm !== null) {
                await this.applySavedTempo(tempoPercent, tempoFallback);
            } else if (this.player.renderManager.currentVisualObj) {
                await midiPlayer.init(this.player.renderManager.currentVisualObj);
            }
            this.player.shareManager?.updateUrlWithCurrentContent();
            const saved = [semitones !== 0 ? `in ${key}` : '', bpm !== null ? `at tempo ${bpm}` : '']
                .filter(Boolean).join(' ');
            Utils.showFeedback(`Saved ${saved}, live on all devices in about a minute`, 3500);
        } catch (error) {
            console.error('Saving transposition failed:', error);
            Utils.showFeedback(`Not saved: ${error.message}`, 4000);
        } finally {
            this.savingTranspose = false;
            this.updateTransposeSaveButton();
        }
    }

    /**
     * After a tempo was saved into the file, bakes it into the open tune and
     * resets the tempo control, so playback speed stays the same
     * @param {number} percent - The tempo percentage that was saved
     * @param {Object|null} fallback - Tempo used when the tune had no Q: line
     * @private
     */
    async applySavedTempo(percent, fallback) {
        const parser = this.player.notationParser;
        const scaled = GitHubSync.scaleTempo(parser.currentAbc, percent, fallback);
        if (scaled) {
            parser.currentAbc = scaled.abc;
            this.player.render();
        }
        await this.player.uiControls.resetTempo();
    }

    /**
     * Enters browser fullscreen if possible and not already fullscreen
     * (the installed PWA already runs with display: fullscreen)
     */
    requestFullscreen() {
        try {
            const alreadyFullscreen = document.fullscreenElement ||
                window.matchMedia('(display-mode: fullscreen)').matches;
            if (alreadyFullscreen || !document.documentElement.requestFullscreen) return;
            document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
        } catch (e) {
            // Fullscreen is a nicety; the bar is hidden either way
        }
    }

    /**
     * The notation area changed size without the window resizing: once the
     * new layout has been applied, re-place the marker zones and diagrams.
     */
    notifyLayoutChanged() {
        requestAnimationFrame(() => {
            this.player.refreshNoteOverlays();
            this.player.sheetMagnifier?.onLayoutChange?.();
        });
    }

    /**
     * Apply the current state to the UI elements
     */
    applyMobileState() {
        let mobileBar = document.getElementById('mobile-control-bar');
        if (!mobileBar || !mobileBar.querySelector('.mobile-main-row')) {
            this.createMobileControlBar();
            mobileBar = document.getElementById('mobile-control-bar');
        }

        const overlayOpen = this.overlayOpen && !this.barHidden;

        mobileBar.classList.remove('hidden');
        mobileBar.classList.toggle('bar-left', this.barPosition === 'left');
        mobileBar.classList.toggle('bar-top', this.barPosition !== 'left');

        const overlay = document.getElementById('mobile-overlay');
        if (overlay) {
            overlay.classList.toggle('open', overlayOpen);
        }

        const transposePanel = document.getElementById('mobile-transpose-panel');
        if (transposePanel) {
            const panelOpen = this.transposing && !this.barHidden;
            transposePanel.classList.toggle('open', panelOpen);
            if (panelOpen) {
                this.positionTransposePanel(transposePanel);
            }
        }
        this.updateTransposeSaveButton();

        const transposeButton = document.getElementById('mobile-transpose-button');
        if (transposeButton) {
            transposeButton.classList.toggle('active', this.transposing);
        }

        const systemPanel = document.getElementById('mobile-system-panel');
        if (systemPanel) {
            const systemOpen = this.systemMenuOpen && !this.barHidden;
            systemPanel.classList.toggle('open', systemOpen);
            if (systemOpen) {
                this.positionAnchoredPanel(systemPanel, document.getElementById('system-toggle'));
            }
        }
        this.updateSystemPanelState();

        const backingPanel = document.getElementById('mobile-backing-panel');
        if (backingPanel) {
            const backingOpen = this.backingMenuOpen && !this.barHidden;
            backingPanel.classList.toggle('open', backingOpen);
            if (backingOpen) {
                this.positionAnchoredPanel(backingPanel, document.getElementById('backing-source-pill'));
            }
        }

        const moreButton = document.getElementById('mobile-more-toggle');
        if (moreButton) {
            moreButton.classList.toggle('active', overlayOpen);
        }

        const positionButton = document.getElementById('mobile-position-toggle');
        if (positionButton) {
            // Shows the layout the button switches TO
            const toLeft = this.barPosition !== 'left';
            const posLabel = toLeft ? 'Move bar to the left edge' : 'Move bar to the top';
            positionButton.innerHTML = toLeft ? MobileUI.ICONS.barLeft : MobileUI.ICONS.barTop;
            positionButton.title = posLabel;
            positionButton.setAttribute('aria-label', posLabel);
        }

        const body = document.body;
        body.classList.add('mobile-controls-active');
        body.classList.toggle('mobile-bar-left', this.barPosition === 'left');
        body.classList.toggle('mobile-bar-hidden', this.barHidden);
        body.classList.toggle('mobile-overlay-open', overlayOpen);
        body.classList.toggle('mobile-transposing', this.transposing);
    }

    /**
     * Refreshes the active/disabled state of the system popover buttons and
     * the main bar's #system-toggle button.
     */
    updateSystemPanelState() {
        const fm = this.player.fingeringManager;
        const current = fm.currentFingeringSystem;
        const diffActive = fm.isDiffHintsActive();
        const inDizi = current === 'diziD';

        const systemButton = document.getElementById('system-toggle');
        if (systemButton) {
            systemButton.classList.toggle('active', this.systemMenuOpen && !this.barHidden);
            systemButton.classList.toggle('diff-hints-on', diffActive);
        }

        const panel = document.getElementById('mobile-system-panel');
        if (!panel) return;

        panel.querySelectorAll('button[data-system]').forEach(btn => {
            const selected = btn.dataset.system === current;
            btn.classList.toggle('active', selected);
            btn.setAttribute('aria-pressed', String(selected));
        });

        const diffBtn = panel.querySelector('#mobile-diff-hints-toggle');
        if (diffBtn) {
            diffBtn.classList.toggle('active', diffActive);
            diffBtn.disabled = inDizi;
            diffBtn.setAttribute('aria-pressed', String(diffActive));
            diffBtn.title = inDizi
                ? 'Only applies to Baroque and German recorder'
                : 'Highlight notes whose Baroque and German fingerings differ (D)';
        }
    }

    /**
     * Places a floating panel beside its anchor button in the bar: below it
     * when the bar is on top, right of it on the left rail, clamped inside
     * the window.
     * @param {HTMLElement} panel - The floating panel (already displayed)
     * @param {HTMLElement|null} button - Anchor button in the bar
     */
    positionAnchoredPanel(panel, button) {
        if (!button) return;
        const anchor = button.getBoundingClientRect();
        const margin = 8;

        // Reset left/top before measuring so the panel takes its natural width
        // instead of wrapping against a stale horizontal offset from an earlier size
        panel.style.left = `${margin}px`;
        panel.style.top = `${margin}px`;

        const maxLeft = Math.max(margin, window.innerWidth - panel.offsetWidth - margin);
        const maxTop = Math.max(margin, window.innerHeight - panel.offsetHeight - margin);

        if (this.barPosition === 'left') {
            panel.style.left = `${Math.min(anchor.right + margin, maxLeft)}px`;
            panel.style.top = `${Math.max(margin, Math.min(anchor.top, maxTop))}px`;
        } else {
            panel.style.left = `${Math.max(margin, Math.min(anchor.left, maxLeft))}px`;
            panel.style.top = `${Math.min(anchor.bottom + margin, maxTop)}px`;
        }
    }

    /**
     * Places the open transpose panel beside the bar's transpose button
     * @param {HTMLElement} panel - The transpose panel (already displayed)
     */
    positionTransposePanel(panel) {
        this.positionAnchoredPanel(panel, document.getElementById('mobile-transpose-button'));
    }

    /**
     * Creates a button owned by the mobile UI
     * @param {string} id - Element id
     * @param {string} icon - SVG markup
     * @param {string} title - Tooltip
     * @param {Function} onClick - Click handler
     * @returns {HTMLElement} The button
     */
    createIconButton(id, icon, title, onClick) {
        const button = document.createElement('button');
        button.id = id;
        button.type = 'button';
        button.className = 'mobile-icon-button';
        button.innerHTML = icon;
        button.title = title;
        if (title) {
            button.setAttribute('aria-label', title);
        }
        button.addEventListener('click', onClick);
        return button;
    }

    /**
     * Builds the bar, the overlay and the restore button, moving the
     * existing controls into them
     */
    createMobileControlBar() {
        if (!this.player.isMobile) return;

        let mobileBar = document.getElementById('mobile-control-bar');
        if (!mobileBar) {
            mobileBar = document.createElement('div');
            mobileBar.id = 'mobile-control-bar';
            mobileBar.className = 'mobile-control-bar';
            document.body.appendChild(mobileBar);
        }
        mobileBar.innerHTML = '';

        const byId = id => document.getElementById(id);
        const append = (parent, elements) => {
            for (const el of elements) {
                if (el) parent.appendChild(el);
            }
        };

        // --- Main bar: the controls used all the time ---
        const mainRow = document.createElement('div');
        mainRow.className = 'mobile-main-row';

        append(mainRow, [
            byId('play-button'), byId('loop-button'),
            byId('files-button'), byId('random-abc-button'),
            byId('show-fingering'), byId('system-toggle'),
            this.createIconButton('mobile-transpose-button', MobileUI.ICONS.transpose,
                'Transpose', () => this.toggleTransposeMode()),
            byId('backing-source-pill'),
        ]);

        const spacer = document.createElement('div');
        spacer.className = 'mobile-bar-spacer';
        mainRow.appendChild(spacer);

        // Compact inline tempo stepper shown on wide desktop/laptop screens (>= 1024px)
        const barTempo = this.player.uiControls?.createBarTempoControl?.();
        if (barTempo) mainRow.appendChild(barTempo);

        mainRow.appendChild(this.createIconButton('mobile-more-toggle', MobileUI.ICONS.more,
            'More controls', () => this.setOverlayOpen(!this.overlayOpen)));

        mobileBar.appendChild(mainRow);

        // --- Overlay: everything else ---
        let overlay = byId('mobile-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'mobile-overlay';
            overlay.className = 'mobile-overlay';
            // A tap on the backdrop around the panel closes it
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) {
                    this.setOverlayOpen(false);
                }
            });
            document.body.appendChild(overlay);
        }
        overlay.innerHTML = '';

        const content = document.createElement('div');
        content.className = 'mobile-overlay-content';
        overlay.appendChild(content);

        const group = (elements, extraClass = '') => {
            const row = document.createElement('div');
            row.className = extraClass
                ? `mobile-extras-row mobile-overlay-group ${extraClass}`
                : 'mobile-extras-row mobile-overlay-group';
            append(row, elements);
            content.appendChild(row);
            return row;
        };

        // Playback
        group([document.querySelector('.tempo-control')], 'mobile-overlay-wide overlay-group-tempo');
        group([byId('chart-toggle'), byId('scale-toggle'), byId('tuning-button'), byId('record-button'), byId('dashboard-button')], 'overlay-group-tools');
        group([byId('chords-toggle'), byId('voices-toggle'), byId('metronome-toggle')], 'overlay-group-audio');
        group([byId('backing-source-control')], 'overlay-group-backing');

        // Display, magnifier, and song controls
        const player = this.player;
        const shortcutsButton = document.createElement('button');
        shortcutsButton.id = 'shortcuts-help-button';
        shortcutsButton.type = 'button';
        shortcutsButton.textContent = '⌨';
        shortcutsButton.title = 'Keyboard shortcuts (?)';
        shortcutsButton.setAttribute('aria-label', 'Keyboard shortcuts');
        shortcutsButton.addEventListener('click', () => {
            this.setOverlayOpen(false);
            player.toggleShortcutsHelp();
        });
        group([
            byId('theme-toggle'),
            this.createIconButton('mobile-position-toggle', MobileUI.ICONS.barLeft, '',
                () => this.setBarPosition(this.barPosition === 'left' ? 'top' : 'left')),
            this.createIconButton('mobile-hide-toggle', MobileUI.ICONS.hide,
                'Hide controls (H)', () => this.setBarHidden(true)),
            shortcutsButton,
            byId('help-button'),
        ], 'overlay-group-display');
        group([byId('magnifier-control')], 'overlay-group-magnifier');

        const notesButton = this.createIconButton('mobile-notes-button', MobileUI.ICONS.notes,
            'Practice notes', () => {
                const filePath = player.fileManager.currentFilePath;
                if (!filePath) {
                    Utils.showFeedback('No song loaded', true);
                    return;
                }
                this.setOverlayOpen(false);
                player.fileManager.metadataUI.showNotesDialog(filePath);
            });
        const clearButton = this.createIconButton('mobile-clear-marks', MobileUI.ICONS.clear,
            'Clear note marks', () => {
                const cleared = player.markTracker.clearAll();
                Utils.showFeedback(cleared ? `Cleared ${cleared} marked note${cleared === 1 ? '' : 's'}` : 'No marked notes');
            });
        group([byId('inline-tag-button'), notesButton, clearButton], 'overlay-group-song');

        // App-level buttons in a group of their own beside the clipboard group
        const lastRow = document.createElement('div');
        lastRow.className = 'mobile-overlay-split mobile-overlay-wide';
        lastRow.appendChild(group([byId('settings-button'), byId('reload-button')], 'overlay-group-app'));
        lastRow.appendChild(group([
            byId('copy-button'), byId('paste-button'), byId('share-button'),
            document.querySelector('.tune-navigation'),
        ], 'overlay-group-clipboard'));
        content.appendChild(lastRow);

        // --- Transpose panel: accept/reject beside key up/key down ---
        let transposePanel = byId('mobile-transpose-panel');
        if (!transposePanel) {
            transposePanel = document.createElement('div');
            transposePanel.id = 'mobile-transpose-panel';
            transposePanel.className = 'mobile-extras-row';
            document.body.appendChild(transposePanel);
        }
        transposePanel.innerHTML = '';
        // Grid fills row by row: accept, up, top / reject, down, bottom; save is the fourth column
        append(transposePanel, [
            this.createIconButton('mobile-transpose-accept', MobileUI.ICONS.accept,
                'Keep this key', () => this.endTransposeMode(true)),
            byId('transpose-up'),
            this.createIconButton('mobile-transpose-top', MobileUI.ICONS.toTop,
                'Highest note on C6', () => this.player.transpose('top')),
            this.createIconButton('mobile-transpose-reject', MobileUI.ICONS.reject,
                'Back to the original key', () => this.endTransposeMode(false)),
            byId('transpose-down'),
            this.createIconButton('mobile-transpose-bottom', MobileUI.ICONS.toBottom,
                'Lowest note on C4', () => this.player.transpose('bottom')),
            this.createIconButton('mobile-transpose-save', MobileUI.ICONS.save,
                'Save this key and tempo to the tune file on GitHub', () => this.saveTransposition()),
            this.createIconButton('mobile-transpose-restore', MobileUI.ICONS.restore,
                'Restore the original key', () => this.restoreOriginalKey()),
        ]);

        // --- System popover: German / Baroque / 笛子D + Baroque↔German diff hints ---
        let systemPanel = byId('mobile-system-panel');
        if (!systemPanel) {
            systemPanel = document.createElement('div');
            systemPanel.id = 'mobile-system-panel';
            systemPanel.className = 'mobile-extras-row';
            document.body.appendChild(systemPanel);
        }
        systemPanel.innerHTML = '';

        const systemChoices = [
            { id: 'german', label: 'German', title: 'German recorder fingering (B to flip)' },
            { id: 'baroque', label: 'Baroque', title: 'Baroque recorder fingering (B to flip)' },
            { id: 'diziD', label: '笛子D', title: 'Dizi D fingering (auto-transposes)' },
        ];
        systemChoices.forEach(({ id, label, title }) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.system = id;
            btn.textContent = label;
            btn.title = title;
            btn.addEventListener('click', () => {
                this.player.setFingeringSystem(id);
            });
            systemPanel.appendChild(btn);
        });

        const divider = document.createElement('span');
        divider.className = 'mobile-system-divider';
        divider.setAttribute('aria-hidden', 'true');
        systemPanel.appendChild(divider);

        const diffBtn = document.createElement('button');
        diffBtn.type = 'button';
        diffBtn.id = 'mobile-diff-hints-toggle';
        diffBtn.innerHTML = '<span class="diff-hints-dot" aria-hidden="true"></span><span>Diff hints</span>';
        diffBtn.addEventListener('click', () => {
            this.player.toggleBaroqueDiffHints();
        });
        systemPanel.appendChild(diffBtn);

        // --- Backing version popover: ABC / Piano / Band / Orchestra / Audio ---
        let backingPanel = byId('mobile-backing-panel');
        if (!backingPanel) {
            backingPanel = document.createElement('div');
            backingPanel.id = 'mobile-backing-panel';
            backingPanel.className = 'mobile-extras-row';
            backingPanel.setAttribute('role', 'menu');
            backingPanel.setAttribute('aria-label', 'Accompaniment version');
            document.body.appendChild(backingPanel);
        }

        // --- Restore button, only visible while the bar is hidden ---
        if (!byId('mobile-show-bar')) {
            const showButton = this.createIconButton('mobile-show-bar', MobileUI.ICONS.show,
                'Show controls', () => this.setBarHidden(false));
            document.body.appendChild(showButton);
        }

        return mobileBar;
    }
}
