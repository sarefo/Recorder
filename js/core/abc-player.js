/**
 * Main application controller
 */
class AbcPlayer {
    constructor() {
        // Configuration for rendering ABC notation
        this.renderConfig = {
            stafftopmargin: 120,
            staffbottommargin: 60,
            oneSvgPerLine: false,
            scale: 1.0,
            resizeThreshold: 100, // pixels - minimum change to trigger re-render
        };

        // Config settings for fingering diagrams
        this.fingeringConfig = {
            showLabels: true,
            scale: 0.75,
            verticalOffset: 12,
            holeSize: 7,
            holeBorder: 1,
            holeSpacing: 2,
            columnSpacing: 6,
            borderRadius: 4,
            fontSizeNote: 10,
            backgroundColor: 'rgba(240, 240, 180, 0.9)',
            redColor: 'rgba(255, 200, 150, 0.8)',
            greenColor: 'rgba(0, 128, 0, 0.6)',
            // Note marking configuration
            enableNoteMarking: true,
            noteMarkingHeight: 80,
        };

        // Initialize settings manager first
        this.settingsManager = new SettingsManager();

        // Initialize user data manager for personal song metadata
        this.userDataManager = new UserDataManager();

        // Theme first: it only needs settingsManager, and applying it before the
        // rest of the UI is built avoids a repaint in the wrong palette
        this.themeManager = new ThemeManager(this);

        // Initialize sub-modules
        this.notationParser = new NotationParser();
        this.tuneManager = new TuneManager(this);
        this.fingeringManager = new FingeringManager(this.fingeringConfig);
        this.transposeManager = new TransposeManager();
        this.githubSync = new GitHubSync(this);
        this.backingSourceManager = new BackingSourceManager(this.settingsManager);
        this.midiPlayer = new MidiPlayer();
        this.midiPlayer.backingSourceManager = this.backingSourceManager;
        this.audioRecorder = new AudioRecorder(this);
        this.autoScrollManager = new AutoScrollManager(this);
        this.midiPlayer.autoScrollManager = this.autoScrollManager;

        // Set up callback to handle playback completion when only metronome is playing
        this.autoScrollManager.setOnFinishedCallback(() => {
            if (this.midiPlayer.customMetronome.isPlaying &&
                this.midiPlayer.customMetronome.isConstantMode() &&
                !this.midiPlayer.playbackSettings.voicesOn &&
                !this.midiPlayer.playbackSettings.chordsOn) {
                const wasSinglePass = this.midiPlayer.singlePassMode;
                this.midiPlayer.customMetronome.stop();
                this.midiPlayer.isPlaying = false;
                this.midiPlayer.singlePassMode = false;
                this.midiPlayer.updatePlayButtonState();
                this.midiPlayer.updateStatusDisplay("Playback finished");
                this.midiPlayer.onPlaybackFinished?.({ reason: 'metronome-end', singlePass: wasSinglePass });
            }
        });

        this.diagramRenderer = new DiagramRenderer(this.fingeringManager, this.fingeringConfig);

        // Set up callback for note marking changes (bubble sync + dynamic diagrams in 'marked' mode)
        this.fingeringManager.onNoteMarkingChanged = (noteIndex, newState, oldState, options = {}) => {
            if (options.track !== false) {
                this.markTracker?.onChange(noteIndex, newState);
            }
            if (!options.batch) {
                this.diagramRenderer.updateSingleNoteBubble(noteIndex, newState);
                this.handleNoteMarkingChanged(noteIndex, newState, oldState);
                this.sheetMagnifier?.refreshClone();
            }
        };

        this.fileManager = new FileManager(this, this.userDataManager);
        this.markTracker = new MarkTracker(this);
        this.tuneNavigation = new TuneNavigation(this);
        this.uiControls = new UIControls(this);
        this.renderManager = new RenderManager(this);
        this.keySignatureHighlighter = new KeySignatureHighlighter(this);
        this.scaleRuler = new ScaleRuler(this);
        this.scaleRuler.setup();
        this.sheetMagnifier = new SheetMagnifier(this);
        // Fit marks follow the playing chord while playing, the whole score otherwise
        this.midiPlayer.onPlayStateChange = () => {
            this.scaleRuler.markFittingNotes();
            this.sheetMagnifier?.onPlayStateChange();
        };
        this.mobileUI = new MobileUI(this);
        this.swipeHandler = new SwipeHandler(this);

        this.shareManager = new ShareManager(this);
        this.backGuard = new BackGuard(this);

        // Favorites, practice status etc. shared between devices
        this.userDataSync = new UserDataSync(this);
        this.userDataSync.start();

        // The compact bar is used on every screen (see MobileUI.updateMobileState)
        this.isMobile = true;
        this._initialized = false;
    }

    /**
     * Renders the ABC notation on the page
     */
    render() {
        this.renderManager.render();
    }

    /**
     * Copies the current ABC notation to the clipboard
     */
    async copyToClipboard() {
        return Utils.copyToClipboard(this.notationParser.currentAbc);
    }

    /**
     * Pastes ABC notation from the clipboard
     * @returns {boolean} Whether the paste was successful
     */
    async pasteFromClipboard() {
        const text = await Utils.readFromClipboard();
        if (text && text.includes('X:') && text.includes('K:')) {
            await this.midiPlayer.stopPlayback();
            if (this.midiPlayer.midiPlayer) this.midiPlayer.midiPlayer.pausedTimeSec = undefined;
            this.mobileUI.endTransposeMode(true);
            this.mobileUI.resetTransposeSteps();
            this.notationParser.currentAbc = text;
            this.fileManager.currentFilePath = null;
            this.fileManager.metadataUI.updateInlineTagButton(null);
            this.uiControls?.updateBackingSourceControls?.();
            // The pasted text is a fresh set of tunes, so the old index may be out
            // of range. abcjs returns an EMPTY array from renderAbc() when
            // startingTune >= tune count, so currentVisualObj would come back
            // undefined: blank staff, and midiPlayer.init() bails before building
            // the timing callbacks, killing note highlighting. Same reset the
            // file-loading path does (see FileManager.loadAbcFile).
            this.tuneManager.resetToFirstTune();
            this.render();
            Utils.showFeedback('ABC notation pasted successfully!');
            return true;
        } else if (text) {
            alert('Invalid ABC notation format');
        }
        return false;
    }

    /**
     * Transposes the music up or down, or to the bottom/top of the playable range
     * @param {string} direction - 'up' or 'down' (one semitone), 'bottom' (lowest note C4) or 'top' (highest note C6)
     */
    transpose(direction) {
        if (direction === 'top' || direction === 'bottom') {
            const activeAbc = this.tuneManager?.getCurrentTuneAbc?.() || this.notationParser.currentAbc;
            this.applyTranspose(this.transposeManager.getShiftToEdge(activeAbc, direction));
        } else {
            this.applyTranspose(direction === 'up' ? 1 : -1);
        }
    }

    /**
     * Transposes the music by a number of semitones and re-renders
     * @param {number} semitoneShift - Semitones to shift (0 does nothing)
     */
    applyTranspose(semitoneShift) {
        if (!semitoneShift) return;
        const transposedAbc = this.transposeManager.transpose(this.notationParser.currentAbc, semitoneShift);

        if (transposedAbc !== this.notationParser.currentAbc) {
            if (this.midiPlayer.isPlaying || this.midiPlayer.isPreparingToPlay) {
                this.midiPlayer.stopPlayback();
            }
            this.notationParser.currentAbc = transposedAbc;
            // Count transpose step BEFORE render() so external MIDI/Audio
            // backing renders at the new transposition immediately
            this.mobileUI.countTransposeStep(semitoneShift);
            this.render();

            const key = transposedAbc.match(/^K:\s*(\S+)/m);
            if (key) {
                Utils.showFeedback(`Key: ${key[1]}`, 1200);
            }
        } else {
            Utils.showFeedback('Could not transpose this tune', 2000);
        }
    }

    /**
     * Toggles the reference row visibility
     */
    toggleReferenceRow() {
        const referenceRow = document.getElementById('reference-row');

        // Toggle visibility using CSS classes
        if (referenceRow.classList.contains('hidden')) {
            referenceRow.classList.remove('hidden');
            referenceRow.classList.add('visible-flex');
            document.getElementById('chart-toggle').innerHTML = '&#x2212;'; // Minus sign
        } else {
            referenceRow.classList.add('hidden');
            referenceRow.classList.remove('visible-flex');
            document.getElementById('chart-toggle').innerHTML = '&#43;'; // Plus sign
        }
    }

    /**
     * Switches directly to a fingering system ('german', 'baroque', or 'diziD').
     * Switching between German and Baroque updates diagrams, halos, the reference
     * row, and the scale ribbon in place without interrupting playback.
     * @param {string} newSystem - Target fingering system
     * @returns {string} The active fingering system
     */
    setFingeringSystem(newSystem) {
        const previousSystem = this.fingeringManager.currentFingeringSystem;
        if (newSystem === previousSystem) return previousSystem;

        this.fingeringManager.setFingeringSystem(newSystem);
        this.settingsManager.set('fingeringStyle', newSystem);

        const shift = this.transposeManager.getFingeringSystemShift(previousSystem, newSystem);
        if (shift !== 0) {
            if (this.midiPlayer.isPlaying || this.midiPlayer.isPreparingToPlay) {
                this.midiPlayer.stopPlayback();
            }
            this.applyAutoTransposition(previousSystem, newSystem);
            this.render();
        } else {
            this.refreshFingeringDisplay();
            this.scaleRuler?.onRender(this.renderManager.currentVisualObj);
        }

        this.fingeringManager.populateReferenceRow();
        this.uiControls.updateFingeringButtons();
        this.mobileUI.updateSystemPanelState();
        return newSystem;
    }

    /**
     * Toggles between German and Dizi D fingering systems with automatic transposition
     * @returns {string} The new fingering system
     */
    toggleFingeringSystem() {
        const current = this.fingeringManager.currentFingeringSystem;
        return this.setFingeringSystem(current === 'diziD' ? 'german' : 'diziD');
    }

    /**
     * Toggles to baroque from german (or back to german from baroque)
     * @returns {string} The new fingering system
     */
    toggleBaroqueSystem() {
        const current = this.fingeringManager.currentFingeringSystem;
        if (current === 'german') return this.setFingeringSystem('baroque');
        if (current === 'baroque') return this.setFingeringSystem('german');
        return current;
    }

    /**
     * Toggles Baroque↔German diff hints (amber notehead halos, first-occurrence
     * diff fingering diagrams, and scale-ribbon amber highlights).
     * @returns {boolean} The new enabled state
     */
    toggleBaroqueDiffHints() {
        const enabled = !this.fingeringManager.diffHintsEnabled;
        this.fingeringManager.diffHintsEnabled = enabled;
        this.settingsManager.set('baroqueDiffHints', enabled);
        this.refreshFingeringDisplay();
        this.scaleRuler?.refreshDiffHighlights();
        this.uiControls.updateFingeringButtons();
        this.mobileUI.updateSystemPanelState();
        return enabled;
    }

    /**
     * Rebuilds fingering diagrams and Baroque↔German diff halos over the
     * current score without re-rendering the ABC SVG.
     */
    refreshFingeringDisplay() {
        const abcContainer = document.getElementById('abc-notation');
        if (!abcContainer || !this.renderManager.currentVisualObj) return;

        const notes = this.notationParser.extractCleanedNotes();
        if (this.fingeringManager.hasVisibleDiagrams()) {
            this.diagramRenderer.addFingeringDiagrams(abcContainer, notes);
        } else {
            this.diagramRenderer.clearFingeringDiagrams();
        }
        this.diagramRenderer.updateNoteBubbles(notes);
        this.updateMarkerZoneZIndexes();
        this.sheetMagnifier?.refreshClone();
    }

    /**
     * Applies automatic transposition when switching between fingering systems
     * @param {string} previousSystem - The previous fingering system
     * @param {string} newSystem - The new fingering system
     */
    applyAutoTransposition(previousSystem, newSystem) {
        const semitoneShift = this.transposeManager.getFingeringSystemShift(previousSystem, newSystem);

        if (semitoneShift === 0) {
            return;
        }

        const transposedAbc = this.transposeManager.transpose(this.notationParser.currentAbc, semitoneShift);

        if (transposedAbc !== this.notationParser.currentAbc) {
            this.notationParser.currentAbc = transposedAbc;
        }
    }

    /**
     * Toggles the display of fingering diagrams through three states: off -> full -> marked -> off
     * @returns {string} The new fingering display mode ('off', 'full', or 'marked')
     */
    toggleFingeringDisplay() {
        // Cycle through the three states
        if (this.fingeringManager.fingeringDisplayMode === 'off') {
            this.fingeringManager.fingeringDisplayMode = 'full';
        } else if (this.fingeringManager.fingeringDisplayMode === 'full') {
            this.fingeringManager.fingeringDisplayMode = 'marked';
        } else {
            this.fingeringManager.fingeringDisplayMode = 'off';
        }

        this.settingsManager.set('fingeringDisplayMode', this.fingeringManager.fingeringDisplayMode);

        if (this.fingeringManager.hasVisibleDiagrams()) {
            // For 'full', 'marked', or active diff hints, show diagrams (filtering happens in renderer)
            this.showFingeringDiagrams();
        } else {
            this.hideFingeringDiagrams();
        }

        // Update marker zone z-indexes after toggling
        this.updateMarkerZoneZIndexes();

        return this.fingeringManager.fingeringDisplayMode;
    }

    /**
     * Updates the z-index of marker zones based on fingering visibility
     */
    updateMarkerZoneZIndexes() {
        const markerZones = document.querySelectorAll('.note-marker-zone');
        markerZones.forEach(zone => {
            if (this.fingeringManager.hasVisibleDiagrams()) {
                zone.style.zIndex = '5'; // Lower when fingering diagrams are visible
            } else {
                zone.style.zIndex = '15'; // Higher when fingering diagrams are hidden
            }
        });
    }


    /**
     * Re-places the note marker zones and fingering diagrams over the current
     * SVG without re-rendering, so playback keeps running. Both are positioned
     * in absolute pixels, so this is needed whenever the notation changes size
     * while the window does not (e.g. the mobile bar moving or hiding).
     * Red/green marks and the playback anchor carry over.
     */
    refreshNoteOverlays() {
        const abcContainer = document.getElementById('abc-notation');
        if (!abcContainer || !this.renderManager.currentVisualObj) return;

        const savedStates = this.renderManager.captureAnnotationStates();
        document.querySelectorAll('.note-marker-zone').forEach(zone => zone.remove());

        const notes = this.notationParser.extractCleanedNotes();
        const geom = this.diagramRenderer.measureStaffGeometry(abcContainer);
        this.diagramRenderer.addMarkerZones(abcContainer, notes, geom);
        this.renderManager.restoreAnnotationStates(savedStates, { skipBubbles: true });

        // Diagrams take their red/green state from the restored marker zones
        if (this.fingeringManager.hasVisibleDiagrams()) {
            this.diagramRenderer.addFingeringDiagrams(abcContainer, notes, geom);
        }
        this.diagramRenderer.updateNoteBubbles(notes);
        this.renderManager.applyAnchorMarker();
        this.sheetMagnifier?.onLayoutChange();
    }

    /**
     * Shows fingering diagrams
     */
    showFingeringDiagrams() {
        const notes = this.notationParser.extractCleanedNotes();
        const abcContainer = document.getElementById('abc-notation');
        this.diagramRenderer.addFingeringDiagrams(abcContainer, notes);
        this.sheetMagnifier?.refreshFingering();
    }

    /**
     * Hides fingering diagrams
     */
    hideFingeringDiagrams() {
        this.diagramRenderer.clearFingeringDiagrams();
        this.sheetMagnifier?.refreshFingering();
    }

    /**
     * Handles note marking changes for dynamic diagram updates in 'marked' mode
     * @param {number} noteIndex - The note index
     * @param {string} newState - The new state ('red', 'green', or 'neutral')
     * @param {string} oldState - The old state
     */
    handleNoteMarkingChanged(noteIndex, newState, oldState) {
        // Only handle in 'marked' mode
        if (this.fingeringManager.fingeringDisplayMode !== 'marked') {
            return;
        }

        const isNowRed = (newState === 'red');
        const wasRed = (oldState === 'red');

        if (isNowRed && !wasRed) {
            // Note was just marked red - add the diagram
            const notes = this.notationParser.extractCleanedNotes();
            this.diagramRenderer.addSingleDiagram(noteIndex, notes);
        } else if (!isNowRed && wasRed) {
            // Keep first-occurrence diff-hint diagrams alive when leaving red
            const diagram = document.querySelector(`[data-note-index="${noteIndex}"].fingering-diagram-container`);
            if (!diagram || diagram.dataset.diffHint !== 'true') {
                this.diagramRenderer.removeSingleDiagram(noteIndex);
            }
        }
    }

    /**
     * Initializes UI, listeners, and renders the initial tune.
     * Called explicitly from main.js once the DOM is ready.
     */
    init() {
        if (this._initialized) return;
        this._initialized = true;

        this.applyInitialSettings();
        this.uiControls.createControlElements();
        // Sync button states now that controls actually exist in the DOM
        this.uiControls.updateFingeringButtons();
        this.uiControls.updatePlaybackButtons();
        this.mobileUI.setupMobileControls();
        this.sheetMagnifier.setup();
        this.setupKeyboardShortcuts();
        this.setupWindowResizeHandler();
        this.swipeHandler.init();
        this.initializeApplication();
    }

    /**
     * Initializes the application
     */
    initializeApplication() {
        // Set initial state of reference row
        const refRow = document.getElementById('reference-row');
        if (refRow) refRow.classList.add('hidden');

        // Load URL tune synchronously before rendering the default tune to avoid
        // a wasted double ABCJS render + double MIDI initialization on every reload
        const loadedFromUrl = this.shareManager.loadFromUrlParams();
        if (!loadedFromUrl) {
            this.render();
        }
        this.fingeringManager.populateReferenceRow();

        // Check initial constant metronome mode
        this.uiControls.checkConstantMetronomeMode();
    }

    /**
     * Adjusts playback tempo by deltaPct percent (or resets to 100% if null)
     * @param {number|null} deltaPct - Percent delta (e.g. -10, +10), or null to reset to 100%
     */
    nudgeTempo(deltaPct) {
        const slider = document.getElementById('tempo-slider');
        if (!slider) return;
        const cur = parseInt(slider.value, 10) || 100;
        const min = parseInt(slider.min, 10) || 40;
        const max = parseInt(slider.max, 10) || 200;
        const next = deltaPct === null ? 100 : Math.max(min, Math.min(max, cur + deltaPct));
        if (next === cur && deltaPct !== null) return;
        slider.value = String(next);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        Utils.showFeedback(`Tempo: ${next}%`, 1200);
    }

    /**
     * Shows a compact keyboard-shortcuts cheat sheet modal (toggled with '?')
     */
    toggleShortcutsHelp() {
        const existing = document.querySelector('.shortcuts-dialog-overlay');
        if (existing) {
            if (typeof existing._closeDialog === 'function') existing._closeDialog();
            else existing.remove();
            return;
        }

        const overlay = document.createElement('div');
        overlay.className = 'shortcuts-dialog-overlay';
        const rows = [
            ['Space', 'Play / Pause'],
            ['Backspace', 'Restart from start / anchor'],
            ['F  or  Ctrl+K', 'Quick-open / search tunes (↑/↓ + Enter)'],
            ['R', 'Random tune'],
            ['Shift+R', 'Record: arm / start / stop'],
            ['N  /  P', 'Next / Previous file in folder'],
            ['←  /  →', 'Previous / Next tune in multi-tune file'],
            ['[  /  ]  /  0', 'Tempo −10% / +10% / 100%'],
            ['L', 'Toggle loop'],
            ['M', 'Toggle metronome'],
            ['C  /  V', 'Toggle chords / melody voice'],
            ['A', 'Cycle backing (ABC / MIDI / Audio)'],
            ['G', 'Cycle fingering (Off / Full / Marked)'],
            ['B  /  D', 'Baroque↔German flip / Diff hints'],
            ['K', 'Toggle scale ribbon'],
            ['Z', 'Cycle magnifier (Off / Strip / Loupe)'],
            ['H', 'Hide / show control bar'],
            ['Ctrl+C  /  Ctrl+V', 'Copy / paste ABC notation'],
            ['?', 'Toggle this shortcuts list']
        ];

        const dialog = document.createElement('div');
        dialog.className = 'shortcuts-dialog';
        dialog.innerHTML = `
            <div class="shortcuts-dialog-header">
                <h3>Keyboard Shortcuts</h3>
                <button type="button" class="shortcuts-dialog-close" aria-label="Close">×</button>
            </div>
            <div class="shortcuts-dialog-body">
                ${rows.map(([k, d]) => `<div class="shortcut-row"><kbd>${k}</kbd><span>${d}</span></div>`).join('')}
            </div>
        `;
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        const close = () => {
            document.removeEventListener('keydown', onEsc, true);
            if (overlay.parentNode) overlay.remove();
        };
        const onEsc = (e) => {
            if (e.key === 'Escape' || e.key === '?') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            }
        };
        overlay._closeDialog = close;
        dialog.querySelector('.shortcuts-dialog-close').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        document.addEventListener('keydown', onEsc, true);
    }

    /**
     * Sets up keyboard shortcuts
     */
    setupKeyboardShortcuts() {
        const isTextEntry = (target) => {
            if (!target || !target.tagName) return false;
            if (target.isContentEditable) return true;
            if (target.tagName === 'TEXTAREA') return true;
            if (target.tagName !== 'INPUT') return false;
            const type = (target.type || 'text').toLowerCase();
            return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
        };

        const isArrowTarget = (target) => isTextEntry(target) ||
            target?.tagName === 'SELECT' ||
            (target?.tagName === 'INPUT' && (target.type || '').toLowerCase() === 'range');

        const isDialogOpen = () => !!document.querySelector(
            'dialog[open], .notes-dialog-overlay, .settings-menu-overlay, .files-dialog-overlay, ' +
            '.practice-dashboard-overlay, .shortcuts-dialog-overlay, ' +
            '.tempo-overlay.active, #mobile-overlay.open, .file-context-menu, ' +
            '.song-status-selector, #tuning-modal[style*="flex"]'
        );

        const handleKeyEvent = (event) => {
            const noMods = !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;

            // Ctrl/Cmd+K quick-opens the Files dialog (universal laptop launcher)
            if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey &&
                event.type === 'keydown' && event.key.toLowerCase() === 'k') {
                if (!isDialogOpen()) {
                    event.preventDefault();
                    this.fileManager.openFilesDialog({ focusSearch: true });
                }
                return;
            }

            // Ctrl+C / Ctrl+V for ABC copy/paste — NEVER hijack inside text inputs or dialogs!
            if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.type === 'keydown') {
                if (isTextEntry(event.target) || isDialogOpen()) return;
                if (event.key === 'c' && !window.getSelection().toString()) {
                    event.preventDefault();
                    this.copyToClipboard();
                } else if (event.key === 'v') {
                    event.preventDefault();
                    this.pasteFromClipboard();
                }
                return;
            }

            // Shift+R cycles air-recording: closed -> armed pill -> record+play -> stop
            if (event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
                event.key.toLowerCase() === 'r') {
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        this.uiControls?.recorderUI?.handleShortcut();
                    }
                    return false;
                }
            }

            // Escape dismisses the armed (non-recording) recorder pill
            if (event.key === 'Escape' && noMods && event.type === 'keydown' && !isDialogOpen()) {
                if (this.uiControls?.recorderUI?.dismissArmed()) {
                    event.preventDefault();
                    return false;
                }
            }

            if (event.key === ' ' && noMods) {
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.type === 'keydown') {
                        this.midiPlayer.togglePlay();
                    }
                    return false;
                }
            } else if (event.key === 'Backspace' && noMods) {
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.type === 'keydown' && !event.repeat) {
                        this.midiPlayer.restart();
                    }
                    return false;
                }
            } else if (event.key === '?' && !event.ctrlKey && !event.altKey && !event.metaKey) {
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        this.toggleShortcutsHelp();
                    }
                    return false;
                }
            } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && noMods) {
                if (!isArrowTarget(event.target) && !isDialogOpen()) {
                    // Only intercept arrows on multi-tune files; single-tune files need no re-render
                    if (this.tuneManager.getTuneCount() <= 1) return;
                    event.preventDefault();
                    if (event.type === 'keydown') {
                        this.midiPlayer.stopPlayback();
                        this.markTracker?.cancelTimers();
                        if (event.key === 'ArrowLeft') {
                            this.tuneManager.previousTune();
                        } else {
                            this.tuneManager.nextTune();
                        }
                        this.render();
                        this.tuneNavigation.updateTuneCountDisplay();
                        this.uiControls?.updateBackingSourceControls?.();
                    }
                    return false;
                }
            } else if (noMods && !isTextEntry(event.target) && !isDialogOpen()) {
                const k = event.key.toLowerCase();
                const isDown = event.type === 'keydown' && !event.repeat;

                if (k === 'r') {
                    event.preventDefault();
                    if (isDown) document.getElementById('random-abc-button')?.click();
                    return false;
                } else if (k === 'f') {
                    event.preventDefault();
                    if (isDown) this.fileManager.openFilesDialog({ focusSearch: true });
                    return false;
                } else if (k === 'n') {
                    event.preventDefault();
                    if (isDown) this.fileManager.loadNextFileInFolder(1);
                    return false;
                } else if (k === 'p') {
                    event.preventDefault();
                    if (isDown) this.fileManager.loadNextFileInFolder(-1);
                    return false;
                } else if (k === 'l') {
                    event.preventDefault();
                    if (isDown) {
                        document.getElementById('loop-button')?.click();
                        Utils.showFeedback(`Loop: ${this.midiPlayer.playbackSettings.loopEnabled ? 'ON' : 'OFF'}`, 1200);
                    }
                    return false;
                } else if (k === 'm') {
                    event.preventDefault();
                    if (isDown) {
                        document.getElementById('metronome-toggle')?.click();
                        Utils.showFeedback(`Metronome: ${this.midiPlayer.playbackSettings.metronomeOn ? 'ON' : 'OFF'}`, 1200);
                    }
                    return false;
                } else if (k === 'c') {
                    event.preventDefault();
                    if (isDown) {
                        document.getElementById('chords-toggle')?.click();
                        Utils.showFeedback(`Chords: ${this.midiPlayer.playbackSettings.chordsOn ? 'ON' : 'OFF'}`, 1200);
                    }
                    return false;
                } else if (k === 'v') {
                    event.preventDefault();
                    if (isDown) {
                        document.getElementById('voices-toggle')?.click();
                        Utils.showFeedback(`Voice: ${this.midiPlayer.playbackSettings.voicesOn ? 'ON' : 'OFF'}`, 1200);
                    }
                    return false;
                } else if (k === 'a') {
                    event.preventDefault();
                    if (isDown) this.uiControls?.cycleBackingSource?.();
                    return false;
                } else if (k === 'g') {
                    event.preventDefault();
                    if (isDown) {
                        document.getElementById('show-fingering')?.click();
                        const mode = this.fingeringManager.fingeringDisplayMode;
                        Utils.showFeedback(`Fingering: ${mode.charAt(0).toUpperCase() + mode.slice(1)}`, 1200);
                    }
                    return false;
                } else if (k === 'k') {
                    event.preventDefault();
                    if (isDown) document.getElementById('scale-toggle')?.click();
                    return false;
                } else if (k === 'z') {
                    event.preventDefault();
                    if (isDown && this.sheetMagnifier) {
                        const next = this.sheetMagnifier.cycleMode();
                        const label = next.charAt(0).toUpperCase() + next.slice(1);
                        Utils.showFeedback(`Magnifier: ${label}`, 1200);
                    }
                    return false;
                } else if (k === 'h') {
                    event.preventDefault();
                    if (isDown && this.mobileUI) this.mobileUI.setBarHidden(!this.mobileUI.barHidden);
                    return false;
                } else if (k === '[') {
                    event.preventDefault();
                    if (event.type === 'keydown') this.nudgeTempo(-10);
                    return false;
                } else if (k === ']') {
                    event.preventDefault();
                    if (event.type === 'keydown') this.nudgeTempo(10);
                    return false;
                } else if (k === '0') {
                    event.preventDefault();
                    if (isDown) this.nudgeTempo(null);
                    return false;
                } else if (k === 'd') {
                    event.preventDefault();
                    if (isDown) {
                        const enabled = this.toggleBaroqueDiffHints();
                        const inDizi = this.fingeringManager.currentFingeringSystem === 'diziD';
                        Utils.showFeedback(inDizi
                            ? `Diff hints ${enabled ? 'enabled' : 'disabled'} (applies to Baroque/German)`
                            : `Baroque/German diff hints: ${enabled ? 'ON' : 'OFF'}`, 1400);
                    }
                    return false;
                } else if (k === 'b') {
                    event.preventDefault();
                    if (isDown) {
                        const sys = this.fingeringManager.currentFingeringSystem;
                        if (sys === 'baroque' || sys === 'german') {
                            const next = this.toggleBaroqueSystem();
                            Utils.showFeedback(`Fingering: ${next === 'baroque' ? 'Baroque' : 'German'}`, 1400);
                        }
                    }
                    return false;
                }
            }
        };

        document.addEventListener('keydown', handleKeyEvent, true);
        document.addEventListener('keyup', handleKeyEvent, true);
    }

    /**
     * Sets up window resize handler
     */
    setupWindowResizeHandler() {
        let lastWidth = window.innerWidth;

        window.addEventListener('resize', Utils.debounce(() => {
            const currentWidth = window.innerWidth;
            // Ignore vertical-only resizes (e.g., mobile browser address bar show/hide)
            if (currentWidth === lastWidth) return;

            if (this.renderManager.isSignificantResize(lastWidth, currentWidth)) {
                const savedStates = this.renderManager.captureAnnotationStates();
                this.renderManager.render({ restoreStates: savedStates });
                lastWidth = currentWidth;
            } else {
                lastWidth = currentWidth;
                this.refreshNoteOverlays();
            }
        }, 300));
    }

    /**
     * Applies initial settings from SettingsManager
     */
    applyInitialSettings() {
        // Set fingering display mode (migrate from old 'fingeringVisible' setting if needed)
        const savedMode = this.settingsManager.get('fingeringDisplayMode');
        if (savedMode) {
            this.fingeringManager.fingeringDisplayMode = savedMode;
        } else {
            const oldVisible = this.settingsManager.get('fingeringVisible');
            this.fingeringManager.fingeringDisplayMode = oldVisible ? 'full' : 'off';
        }

        // Set fingering style and Baroque↔German diff hints
        const fingeringStyle = this.settingsManager.get('fingeringStyle');
        this.fingeringManager.setFingeringSystem(fingeringStyle);
        this.fingeringManager.diffHintsEnabled = this.settingsManager.get('baroqueDiffHints') === true;

        // Apply initial transposition if starting with dizi fingering
        if (fingeringStyle === 'diziD') {
            this.applyAutoTransposition('baroque', 'diziD');
        }

        // Set playback settings
        this.midiPlayer.playbackSettings.voicesOn = this.settingsManager.get('voicesOn');
        this.midiPlayer.playbackSettings.chordsOn = this.settingsManager.get('chordsOn');
        this.midiPlayer.playbackSettings.metronomeOn = this.settingsManager.get('metronomeOn');

        // Loop starts on every launch; the button only changes it for the session
        this.midiPlayer.playbackSettings.loopEnabled = true;
    }
}