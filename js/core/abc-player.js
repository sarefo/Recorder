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
        this.autoScrollManager = new AutoScrollManager(this);
        this.midiPlayer.autoScrollManager = this.autoScrollManager;

        // Set up callback to handle playback completion when only metronome is playing
        this.autoScrollManager.setOnFinishedCallback(() => {
            // Only handle this if we're in constant metronome mode (no MIDI playback)
            // Check if metronome is playing and MIDI player is not playing
            if (this.midiPlayer.customMetronome.isPlaying &&
                !this.midiPlayer.isPlaying &&
                this.midiPlayer.customMetronome.isConstantMode()) {
                // Stop the metronome
                this.midiPlayer.customMetronome.stop();
                // Update UI state
                this.midiPlayer.isPlaying = false;
                this.midiPlayer.updatePlayButtonState();
                this.midiPlayer.updateStatusDisplay("Playback finished");
            }
        });

        this.diagramRenderer = new DiagramRenderer(this.fingeringManager, this.fingeringConfig);

        // Set up callback for note marking changes (bubble sync + dynamic diagrams in 'marked' mode)
        this.fingeringManager.onNoteMarkingChanged = (noteIndex, newState, oldState) => {
            this.markTracker?.onChange(noteIndex, newState);
            this.diagramRenderer.updateSingleNoteBubble(noteIndex, newState);
            this.handleNoteMarkingChanged(noteIndex, newState, oldState);
        };

        this.fileManager = new FileManager(this, this.userDataManager);
        this.markTracker = new MarkTracker(this);
        this.tuneNavigation = new TuneNavigation(this);
        this.uiControls = new UIControls(this);
        this.renderManager = new RenderManager(this);
        this.keySignatureHighlighter = new KeySignatureHighlighter(this);
        this.scaleRuler = new ScaleRuler(this);
        this.scaleRuler.setup();
        // Fit marks follow the playing chord while playing, the whole score otherwise
        this.midiPlayer.onPlayStateChange = () => this.scaleRuler.markFittingNotes();
        this.mobileUI = new MobileUI(this);
        this.swipeHandler = new SwipeHandler(this);

        // Initialize UI handlers
        this.initializeEventListeners();

        this.shareManager = new ShareManager(this);
        this.backGuard = new BackGuard(this);

        // Favorites, practice status etc. shared between devices
        this.userDataSync = new UserDataSync(this);
        this.userDataSync.start();

        // The compact bar is used on every screen (see MobileUI.updateMobileState)
        this.isMobile = true;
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
            this.applyTranspose(this.transposeManager.getShiftToEdge(this.notationParser.currentAbc, direction));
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
        this.diagramRenderer.addMarkerZones(abcContainer, notes);
        this.renderManager.restoreAnnotationStates(savedStates);

        // Diagrams take their red/green state from the restored marker zones
        if (this.fingeringManager.hasVisibleDiagrams()) {
            this.diagramRenderer.addFingeringDiagrams(abcContainer, notes);
        }
        this.diagramRenderer.updateNoteBubbles(notes);
        this.renderManager.applyAnchorMarker();
    }

    /**
     * Shows fingering diagrams
     */
    showFingeringDiagrams() {
        const notes = this.notationParser.extractCleanedNotes();
        const abcContainer = document.getElementById('abc-notation');
        this.diagramRenderer.addFingeringDiagrams(abcContainer, notes);
    }

    /**
     * Hides fingering diagrams
     */
    hideFingeringDiagrams() {
        this.diagramRenderer.clearFingeringDiagrams();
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
     * Initializes event listeners
     */
    initializeEventListeners() {
        window.addEventListener('DOMContentLoaded', () => {
            // Apply initial settings first, before creating UI controls
            this.applyInitialSettings();
            this.uiControls.createControlElements();
            this.initializeApplication();
            this.setupKeyboardShortcuts();
            this.setupWindowResizeHandler();
            this.mobileUI.setupMobileControls();
            this.swipeHandler.init();
        });
    }

    /**
     * Initializes the application
     */
    initializeApplication() {
        // Set initial state of reference row
        document.getElementById('reference-row').classList.add('hidden');

        // Initialize the application
        this.render();
        setTimeout(() => {
            this.shareManager.loadFromUrlParams();
        }, 100);
        this.fingeringManager.populateReferenceRow();
        
        // Check initial constant metronome mode
        this.uiControls.checkConstantMetronomeMode();
    }

    /**
     * Sets up keyboard shortcuts
     */
    setupKeyboardShortcuts() {
        // True only for elements that actually swallow typing. Note that
        // `el.contentEditable` returns the string "inherit" for ordinary
        // elements — truthy, and !== 'false' — so testing it directly made
        // every focused button look like a text field and killed the space
        // and arrow shortcuts after any button click. isContentEditable is
        // the boolean that answers the question we mean to ask.
        const isTextEntry = (target) => {
            if (!target || !target.tagName) return false;
            if (target.isContentEditable) return true;
            if (target.tagName === 'TEXTAREA') return true;
            if (target.tagName !== 'INPUT') return false;
            // Range/checkbox/radio inputs don't accept typed characters
            const type = (target.type || 'text').toLowerCase();
            return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
        };

        // Arrow keys additionally belong to controls they natively operate
        // (the tempo slider, dropdowns), so those keep them even though space
        // is free to trigger playback there.
        const isArrowTarget = (target) => isTextEntry(target) ||
            target?.tagName === 'SELECT' ||
            (target?.tagName === 'INPUT' && (target.type || '').toLowerCase() === 'range');

        // While a dialog is open its own buttons own the keyboard; hijacking
        // space there would fire playback instead of activating the button.
        const isDialogOpen = () => !!document.querySelector(
            '.notes-dialog-overlay, .settings-menu-overlay, .files-dialog-overlay, ' +
            '.tempo-overlay, #tuning-modal[style*="flex"]'
        );

        const handleKeyEvent = (event) => {
            // This handler is bound to BOTH keydown and keyup (see below), so the
            // keydown check is required — without it Ctrl+V fired twice per press
            // (once on each event), running two overlapping paste + render cycles.
            if (event.ctrlKey && !event.shiftKey && !event.altKey && event.type === 'keydown') {
                if (event.key === 'c' && !window.getSelection().toString()) {
                    event.preventDefault();
                    this.copyToClipboard();
                } else if (event.key === 'v') {
                    event.preventDefault();
                    this.pasteFromClipboard();
                }
            } else if (event.key === ' ' && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.type === 'keydown') {
                        this.midiPlayer.togglePlay();
                    }
                    return false;
                }
            } else if (event.key === 'Backspace' && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                // Restart from the top — or from the start anchor when one is
                // set, since that is where "the beginning" is while practising
                // a section. restart() goes through startPlayback(), which
                // already resolves the anchor.
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.type === 'keydown' && !event.repeat) {
                        this.midiPlayer.restart();
                    }
                    return false;
                }
            } else if ((event.key === 'r' || event.key === 'R') &&
                       !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
                // R - load a random tune (same as the dice button)
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        document.getElementById('random-abc-button')?.click();
                    }
                    return false;
                }
            } else if ((event.key === 'f' || event.key === 'F') &&
                       !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
                // F - open the files/folder view and focus the search input so
                // the user can type right away. isDialogOpen() also stops a
                // second dialog stacking on top of the first while it is open.
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        this.fileManager.openFilesDialog({ focusSearch: true });
                    }
                    return false;
                }
            } else if ((event.key === 'n' || event.key === 'N') &&
                       !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
                // N - load the next file in the same folder
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        this.fileManager.loadNextFileInFolder();
                    }
                    return false;
                }
            } else if ((event.key === 'd' || event.key === 'D') &&
                       !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
                // D - toggle Baroque↔German diff hints
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        const enabled = this.toggleBaroqueDiffHints();
                        const inDizi = this.fingeringManager.currentFingeringSystem === 'diziD';
                        Utils.showFeedback(inDizi
                            ? `Diff hints ${enabled ? 'enabled' : 'disabled'} (applies to Baroque/German)`
                            : `Baroque/German diff hints: ${enabled ? 'ON' : 'OFF'}`, 1400);
                    }
                    return false;
                }
            } else if ((event.key === 'b' || event.key === 'B') &&
                       !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
                // B - quick-flip between Baroque and German fingering
                if (!isTextEntry(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown' && !event.repeat) {
                        const sys = this.fingeringManager.currentFingeringSystem;
                        if (sys === 'baroque' || sys === 'german') {
                            const next = this.toggleBaroqueSystem();
                            Utils.showFeedback(`Fingering: ${next === 'baroque' ? 'Baroque' : 'German'}`, 1400);
                        }
                    }
                    return false;
                }
            } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
                       !event.ctrlKey && !event.shiftKey && !event.altKey) {
                if (!isArrowTarget(event.target) && !isDialogOpen()) {
                    event.preventDefault();
                    if (event.type === 'keydown') {
                        if (event.key === 'ArrowLeft') {
                            // Left arrow - previous tune
                            this.midiPlayer.stopPlayback();
                            this.tuneManager.previousTune();
                            this.render();
                            this.tuneNavigation.updateTuneCountDisplay();
                        } else if (event.key === 'ArrowRight') {
                            // Right arrow - next tune
                            this.midiPlayer.stopPlayback();
                            this.tuneManager.nextTune();
                            this.render();
                            this.tuneNavigation.updateTuneCountDisplay();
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
            
            // Only re-render if this is a significant resize
            if (this.renderManager.isSignificantResize(lastWidth, currentWidth)) {
                // Capture current annotation states
                const savedStates = this.renderManager.captureAnnotationStates();
                
                // Trigger full re-render with new dimensions
                this.render();
                
                // Restore annotation states after render completes
                setTimeout(() => {
                    this.renderManager.restoreAnnotationStates(savedStates);
                }, 150);
                
                lastWidth = currentWidth;
            } else {
                // For minor resizes, just reposition what sits over the notes
                this.refreshNoteOverlays();
            }
        }, 300)); // Increased debounce time for full re-render operations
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
            // Migrate from old boolean setting
            const oldVisible = this.settingsManager.get('fingeringVisible');
            this.fingeringManager.fingeringDisplayMode = oldVisible ? 'full' : 'off';
        }

        // Set fingering style and Baroque↔German diff hints
        const fingeringStyle = this.settingsManager.get('fingeringStyle');
        this.fingeringManager.setFingeringSystem(fingeringStyle);
        this.fingeringManager.diffHintsEnabled = this.settingsManager.get('baroqueDiffHints') === true;

        // Apply initial transposition if starting with dizi fingering
        // This ensures the default ABC notation is transposed down 3 semitones
        // when the app loads with dizi as the saved fingering system
        if (fingeringStyle === 'diziD') {
            this.applyAutoTransposition('baroque', 'diziD');
        }

        // Set playback settings
        this.midiPlayer.playbackSettings.voicesOn = this.settingsManager.get('voicesOn');
        this.midiPlayer.playbackSettings.chordsOn = this.settingsManager.get('chordsOn');
        this.midiPlayer.playbackSettings.metronomeOn = this.settingsManager.get('metronomeOn');

        // Loop starts on every launch; the button only changes it for the session
        this.midiPlayer.playbackSettings.loopEnabled = true;

        // Update UI to reflect initial settings
        this.uiControls.updateFingeringButtons();
        this.uiControls.updatePlaybackButtons();
    }
}