/**
 * Manages UI control creation and handling
 */
class UIControls {
    // Timing constants
    static LONG_PRESS_DURATION = 500;
    static STYLE_REAPPLY_DELAY = 100;
    static METRONOME_FLASH_DURATION = 100;

    constructor(player) {
        this.player = player;
        this.tuningModal = new TuningModal(player);
        this.recorderUI = new RecorderUI(player);
    }

    /**
     * Creates control elements in the DOM
     */
    createControlElements() {
        // Create main container for controls
        const controlContainer = this.createControlContainer();

        // Create MIDI status display
        const midiStatus = this.createMidiStatusDisplay();

        // Create the control bar
        const controlBar = this.createControlBar();

        // Add sections to control bar
        // Playback controls first for consistent ordering across all screen sizes
        controlBar.appendChild(this.createPlaybackControlsSection());
        controlBar.appendChild(this.createFingeringControlsSection());
        controlBar.appendChild(this.createSettingsControlsSection());
        controlBar.appendChild(this.createNotationControlsSection());

        // Add inline tag button (positioned at the right edge of the control bar)
        const tagButton = this.player.fileManager.metadataUI.createInlineTagButton();
        controlBar.appendChild(tagButton);

        // Add control elements to the document
        controlContainer.appendChild(midiStatus);
        controlContainer.appendChild(controlBar);

        // Insert at the beginning of the body
        document.body.insertBefore(controlContainer, document.body.firstChild);
    }

    /**
     * Creates the main control container
     * @returns {HTMLElement} The control container
     */
    createControlContainer() {
        const container = document.createElement('div');
        container.className = 'control-container';

        // Mobile layout is now handled by MobileUI class

        return container;
    }

    /**
     * Creates the MIDI status display
     * @returns {HTMLElement} The MIDI status element
     */
    createMidiStatusDisplay() {
        const midiStatus = document.createElement('div');
        midiStatus.id = 'midi-status';
        return midiStatus;
    }

    /**
     * Creates the offline status display
     * @returns {HTMLElement} The offline status element
     */
    createOfflineStatusDisplay() {
        const offlineStatus = document.createElement('div');
        offlineStatus.className = 'offline-status';

        // Create indicator dot
        const indicator = document.createElement('div');
        indicator.id = 'offline-indicator';
        indicator.className = 'offline-indicator online';
        indicator.title = 'Online';

        // Create status text (optional, for desktop)
        const statusText = document.createElement('span');
        statusText.id = 'offline-status-text';
        statusText.textContent = 'Online';

        offlineStatus.appendChild(indicator);
        offlineStatus.appendChild(statusText);

        return offlineStatus;
    }

    /**
     * Creates the control bar
     * @returns {HTMLElement} The control bar
     */
    createControlBar() {
        const controlBar = document.createElement('div');
        controlBar.className = 'control-bar';
        return controlBar;
    }

    /**
     * Creates fingering controls section
     * @returns {HTMLElement} The fingering controls section
     */
    createFingeringControlsSection() {
        const fingeringSection = document.createElement('div');
        fingeringSection.className = 'control-section fingering-controls';

        // Playback toggle button removed - mobile UI now handled differently

        // Add fingering toggle button
        fingeringSection.appendChild(this.createFingeringToggleButton());

        // Add system toggle button
        fingeringSection.appendChild(this.createSystemToggleButton());

        // Add chart toggle button (simplified)
        fingeringSection.appendChild(this.createChartToggleButton());

        fingeringSection.appendChild(this.createScaleToggleButton());

        return fingeringSection;
    }

    /**
     * Creates the button that shows the scale strip for the current chord
     * @returns {HTMLElement} The scale toggle button
     */
    createScaleToggleButton() {
        const scaleToggle = document.createElement('button');
        scaleToggle.id = 'scale-toggle';
        scaleToggle.title = 'Show the scale for the current chord';
        scaleToggle.textContent = 'Scale';
        scaleToggle.addEventListener('click', () => this.player.scaleRuler?.toggle());
        return scaleToggle;
    }

    /**
     * Creates fingering toggle button
     * @returns {HTMLElement} The fingering toggle button
     */
    createFingeringToggleButton() {
        const fingeringDisplayToggle = document.createElement('button');
        fingeringDisplayToggle.id = 'show-fingering';
        fingeringDisplayToggle.textContent = 'Fingering';
        fingeringDisplayToggle.title = 'Cycle fingering display: Off → Full → Marked';

        fingeringDisplayToggle.addEventListener('click', () => {
            const mode = this.player.toggleFingeringDisplay();
            this.updateFingeringButtonState(fingeringDisplayToggle, mode);
        });

        return fingeringDisplayToggle;
    }

    /**
     * Updates the fingering button state based on the current mode
     * @param {HTMLElement} button - The fingering button
     * @param {string} mode - The current mode ('off', 'full', or 'marked')
     */
    updateFingeringButtonState(button, mode) {
        // Remove all mode classes
        button.classList.remove('active', 'marked-mode');

        // Update based on mode
        if (mode === 'full') {
            button.classList.add('active');
            button.textContent = 'Fingering';
        } else if (mode === 'marked') {
            button.classList.add('active', 'marked-mode');
            button.textContent = 'Fingering ★';
        } else {
            button.textContent = 'Fingering';
        }
    }

    /**
     * Creates the fingering system button (opens the anchored system/diff popover)
     * @returns {HTMLElement} The system toggle button
     */
    createSystemToggleButton() {
        const systemToggle = document.createElement('button');
        systemToggle.id = 'system-toggle';
        systemToggle.title = 'Fingering system & Baroque/German diff hints';

        // Set initial text content and badge based on current system
        const currentSystem = this.player.fingeringManager.currentFingeringSystem;
        this._setSystemButton(systemToggle, currentSystem);

        systemToggle.addEventListener('click', () => {
            this.player.mobileUI.toggleSystemMenu();
        });

        return systemToggle;
    }

    /**
     * Shows a fingering system on its toggle button. data-system lets the
     * mobile icon bar swap the full name for a short one via CSS, and
     * diff-hints-on adds the amber indicator dot.
     * @param {HTMLElement} button - The system toggle button
     * @param {string} system - The fingering system name
     * @private
     */
    _setSystemButton(button, system) {
        button.textContent = this._getSystemDisplayText(system);
        button.dataset.system = system;
        button.classList.toggle('diff-hints-on', this.player.fingeringManager.isDiffHintsActive());
    }

    /**
     * Gets display text for fingering system
     * @param {string} system - The fingering system name
     * @returns {string} Display text for the system
     * @private
     */
    _getSystemDisplayText(system) {
        switch (system) {
            case 'baroque': return 'Baroque';
            case 'german': return 'German';
            case 'diziD': return '笛子D';
            default: return 'Baroque';
        }
    }


    /**
     * Creates chart toggle button (simplified)
     * @returns {HTMLElement} The chart toggle button
     */
    createChartToggleButton() {
        const chartToggle = document.createElement('button');
        chartToggle.id = 'chart-toggle';
        chartToggle.title = 'Show/Hide Reference Chart';
        chartToggle.textContent = 'Chart';

        chartToggle.addEventListener('click', () => {
            const referenceRow = document.getElementById('reference-row');

            // Toggle visibility using CSS classes
            if (referenceRow.classList.contains('hidden')) {
                referenceRow.classList.remove('hidden');
                referenceRow.classList.add('visible-flex');
                chartToggle.classList.add('active');
            } else {
                referenceRow.classList.add('hidden');
                referenceRow.classList.remove('visible-flex');
                chartToggle.classList.remove('active');
            }
        });

        return chartToggle;
    }




    /**
     * Creates notation controls section
     * @returns {HTMLElement} The notation controls section
     */
    createNotationControlsSection() {
        const notationSection = document.createElement('div');
        notationSection.className = 'control-section notation-controls';

        // Add clipboard buttons
        notationSection.appendChild(this.createCopyButton());
        notationSection.appendChild(this.createPasteButton());

        // REMOVE transpose buttons from here
        // They're now in the playback section

        // Add share button
        notationSection.appendChild(this.createShareButton());

        // Add magnifier mode control (moved into More overlay by MobileUI)
        notationSection.appendChild(this.createMagnifierControl());

        // Add file selector (the theme toggle rides along inside it)
        notationSection.appendChild(this.createFileSelector());

        return notationSection;
    }

    /**
     * Creates the settings section: app-wide settings, kept apart from the
     * per-tune notation controls
     * @returns {HTMLElement} The settings section
     */
    createSettingsControlsSection() {
        const settingsSection = document.createElement('div');
        settingsSection.className = 'control-section settings-controls';
        settingsSection.appendChild(this.createSettingsButton());
        settingsSection.appendChild(this.createReloadButton());
        return settingsSection;
    }

    createFileSelector() {
        const fileContainer = document.createElement('div');
        fileContainer.className = 'file-controls';

        // Create the selector using our hardcoded list
        const selector = this.player.fileManager.createFileSelector();

        // Theme toggle belongs between the random and help buttons. Putting it
        // inside the file-selector container (rather than alongside it) means
        // the mobile layout, which re-homes that whole subtree, carries it too.
        const helpButton = selector.querySelector('#help-button');
        const themeToggle = this.createThemeToggleButton();
        if (helpButton) {
            selector.insertBefore(themeToggle, helpButton);
        } else {
            selector.appendChild(themeToggle);
        }

        // Create tune navigation controls
        const tuneNavigation = this.player.tuneNavigation.createTuneNavigationControls();

        fileContainer.appendChild(selector);
        fileContainer.appendChild(tuneNavigation);

        return fileContainer;
    }

    /**
     * Creates the settings button (user data export/import, GitHub token)
     * @returns {HTMLElement} The settings button
     */
    createSettingsButton() {
        const settingsButton = document.createElement('button');
        settingsButton.id = 'settings-button';
        settingsButton.type = 'button';
        settingsButton.title = 'Settings';
        settingsButton.setAttribute('aria-label', 'Settings');
        settingsButton.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;pointer-events:none"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

        settingsButton.addEventListener('click', () => {
            this.player.mobileUI.collapseControls();
            this.player.fileManager.metadataUI.showSettingsMenu();
        });

        return settingsButton;
    }

    /**
     * Creates the reload button: restarts the app on a fresh copy of the
     * open tune file. A plain browser reload would restore the ABC kept in
     * the URL, i.e. what was on screen, not what is in the file now.
     * @returns {HTMLElement} The reload button
     */
    createReloadButton() {
        const reloadButton = document.createElement('button');
        reloadButton.id = 'reload-button';
        reloadButton.type = 'button';
        reloadButton.title = 'Reload the app and the tune file';
        reloadButton.setAttribute('aria-label', 'Reload the app and the tune file');
        reloadButton.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;pointer-events:none"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>';

        reloadButton.addEventListener('click', () => {
            const filePath = this.player.fileManager.currentFilePath;
            if (filePath) {
                window.location.href = `${window.location.pathname}?file=${encodeURIComponent(filePath)}`;
            } else {
                // Pasted or shared ABC has no file to go back to; keep it
                window.location.reload();
            }
        });

        return reloadButton;
    }

    /**
     * Creates copy button
     * @returns {HTMLElement} The copy button
     */
    createCopyButton() {
        const copyButton = document.createElement('button');
        copyButton.id = 'copy-button';
        copyButton.type = 'button';
        copyButton.title = 'Copy ABC notation (Ctrl+C)';
        copyButton.setAttribute('aria-label', 'Copy ABC notation');
        copyButton.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

        copyButton.addEventListener('click', () => {
            this.player.copyToClipboard();
        });

        return copyButton;
    }

    /**
     * Creates paste button
     * @returns {HTMLElement} The paste button
     */
    createPasteButton() {
        const pasteButton = document.createElement('button');
        pasteButton.id = 'paste-button';
        pasteButton.type = 'button';
        pasteButton.title = 'Paste ABC notation (Ctrl+V)';
        pasteButton.setAttribute('aria-label', 'Paste ABC notation');
        pasteButton.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/><path d="M12 11v6M9 14l3 3 3-3"/></svg>';

        pasteButton.addEventListener('click', () => {
            this.player.pasteFromClipboard();
        });

        return pasteButton;
    }

    /**
     * Creates transpose up button
     * @returns {HTMLElement} The transpose up button
     */
    createTransposeUpButton() {
        const transposeUpButton = document.createElement('button');
        transposeUpButton.id = 'transpose-up';
        transposeUpButton.title = 'Transpose up';
        transposeUpButton.textContent = '▲';

        transposeUpButton.addEventListener('click', () => {
            this.player.transpose('up');
        });

        return transposeUpButton;
    }

    /**
     * Creates transpose down button
     * @returns {HTMLElement} The transpose down button
     */
    createTransposeDownButton() {
        const transposeDownButton = document.createElement('button');
        transposeDownButton.id = 'transpose-down';
        transposeDownButton.title = 'Transpose down';
        transposeDownButton.textContent = '▼';

        transposeDownButton.addEventListener('click', () => {
            this.player.transpose('down');
        });

        return transposeDownButton;
    }

    /**
     * Creates share button
     * @returns {HTMLElement} The share button
     */
    createShareButton() {
        const shareButton = document.createElement('button');
        shareButton.id = 'share-button';
        shareButton.type = 'button';
        shareButton.title = 'Create shareable link';
        shareButton.setAttribute('aria-label', 'Create shareable link');
        shareButton.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';

        shareButton.addEventListener('click', () => {
            this.player.shareManager.copyShareUrl()
                .then(success => {
                    if (success) {
                        Utils.showFeedback('Share link copied to clipboard!');
                    }
                });
        });

        return shareButton;
    }

    /**
     * Creates the segmented sheet-music magnifier mode selector (Off / Strip / Loupe)
     * shown inside the More overlay.
     * @returns {HTMLElement}
     */
    createMagnifierControl() {
        const wrapper = document.createElement('div');
        wrapper.id = 'magnifier-control';
        wrapper.className = 'magnifier-control';
        wrapper.setAttribute('role', 'group');
        wrapper.setAttribute('aria-label', 'Sheet music magnifier');

        const icon = document.createElement('span');
        icon.className = 'magnifier-control-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.title = 'Sheet music magnifier (Z)';
        icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/><path d="M11 8v6M8 11h6"/></svg>';
        wrapper.appendChild(icon);

        const modes = [
            { id: 'off', label: 'Off', title: 'Magnifier off (Z)' },
            { id: 'strip', label: 'Strip', title: 'Docked horizontal reading strip (Z)' },
            { id: 'loupe', label: 'Loupe', title: 'Floating magnifying loupe (Z)' }
        ];
        const currentMode = this.player.sheetMagnifier?.getMode?.() || 'off';

        modes.forEach(({ id, label, title }) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.magnifierMode = id;
            btn.textContent = label;
            btn.title = title;
            const selected = id === currentMode;
            btn.classList.toggle('active', selected);
            btn.setAttribute('aria-pressed', String(selected));
            btn.addEventListener('click', () => {
                this.player.sheetMagnifier?.setMode(id);
                if (id !== 'off') {
                    this.player.mobileUI?.setOverlayOpen(false);
                }
            });
            wrapper.appendChild(btn);
        });

        return wrapper;
    }

    /**
     * Creates playback controls section
     * @returns {HTMLElement} The playback controls section
     */
    createPlaybackControlsSection() {
        const playbackSection = document.createElement('div');
        playbackSection.className = 'control-section playback-controls';

        // Add play and loop buttons
        playbackSection.appendChild(this.createPlayButton());
        playbackSection.appendChild(this.createLoopButton());

        // Add toggle buttons
        playbackSection.appendChild(this.createChordsToggleButton());
        playbackSection.appendChild(this.createVoicesToggleButton());
        playbackSection.appendChild(this.createMetronomeToggleButton());
        playbackSection.appendChild(this.createBackingSourceControl());
        playbackSection.appendChild(this.createBackingSourcePill());
        // Auto-scroll toggle removed - now automatic based on screen size

        // Add tempo control (desktop slider)
        playbackSection.appendChild(this.createTempoControl());

        // Add mobile tempo button (hidden on desktop, shown on mobile)
        playbackSection.appendChild(this.createMobileTempoButton());

        // Add tuning control
        playbackSection.appendChild(this.createTuningButton());

        // Add air-recording control
        playbackSection.appendChild(this.createRecordButton());

        playbackSection.appendChild(this.createDashboardButton());

        // Add transpose buttons - MOVED FROM NOTATION SECTION
        playbackSection.appendChild(this.createTransposeUpButton());
        playbackSection.appendChild(this.createTransposeDownButton());

        // Initialize constant metronome mode based on initial settings
        // Use setTimeout to ensure DOM is fully ready
        setTimeout(() => {
            this.checkConstantMetronomeMode();
        }, 0);

        return playbackSection;
    }

    /**
     * Creates play button with long-press to restart
     * @returns {HTMLElement} The play button
     */
    createPlayButton() {
        const playButton = document.createElement('button');
        playButton.id = 'play-button';
        playButton.title = 'Play/Pause\nHold to restart';
        playButton.textContent = '▶';

        let longPressTimer = null;
        let isLongPress = false;
        let mousePressed = false;
        let lastTouchTime = 0;

        const clearLongPressTimer = () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        };

        // Handle mouse/touch start
        const startPress = (e) => {
            // Ignore synthetic mouse events after touch events (within 500ms)
            if (e.type === 'mousedown' && Date.now() - lastTouchTime < 500) {
                return;
            }
            mousePressed = true;
            isLongPress = false;
            longPressTimer = setTimeout(() => {
                isLongPress = true;
                // Restart on long press
                this.player.midiPlayer.restart();
                // Provide haptic feedback if available
                if (navigator.vibrate) {
                    navigator.vibrate(50);
                }
            }, UIControls.LONG_PRESS_DURATION);
        };

        // Handle mouse/touch end
        const endPress = async (e) => {
            // Ignore synthetic mouse events after touch events (within 500ms)
            if (e && e.type === 'mouseup' && Date.now() - lastTouchTime < 500) {
                return;
            }
            clearLongPressTimer();

            // The press is over now. Releasing it before the await matters:
            // togglePlay only settles once the preparation delay and the whole
            // count-in bar have run, and until it did, a press that had long
            // since ended still looked live to anything else reading this.
            const wasPressed = mousePressed;
            mousePressed = false;

            // Toggle play/pause on normal press (if it wasn't a long press)
            if (wasPressed && !isLongPress) {
                await this.player.midiPlayer.togglePlay();

                // If on mobile and starting playback, collapse additional controls
                if (this.player.isMobile && this.player.midiPlayer.isPlaying) {
                    this.player.mobileUI.collapseControls();
                }
            }
        };

        // The pointer left the button before it was released: abandon the press
        // without acting on it, the way a button is expected to behave. Ending
        // it here instead would make moving the mouse away count as a click.
        const cancelPress = () => {
            clearLongPressTimer();
            mousePressed = false;
        };

        // Touch start handler - record time to filter synthetic mouse events
        const handleTouchStart = (e) => {
            lastTouchTime = Date.now();
            startPress(e);
        };

        // Touch end handler - record time to filter synthetic mouse events
        const handleTouchEnd = (e) => {
            lastTouchTime = Date.now();
            endPress(e);
        };

        // Add event listeners for mouse, touch, and keyboard accessibility
        playButton.addEventListener('mousedown', startPress);
        playButton.addEventListener('mouseup', endPress);
        playButton.addEventListener('mouseleave', cancelPress);
        playButton.addEventListener('touchstart', handleTouchStart, { passive: true });
        playButton.addEventListener('touchend', handleTouchEnd, { passive: true });
        playButton.addEventListener('touchcancel', cancelPress, { passive: true });
        playButton.addEventListener('keydown', async (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                await this.player.midiPlayer.togglePlay();
            }
        });

        return playButton;
    }

    /**
     * Creates the loop toggle button
     * @returns {HTMLElement} The loop button
     */
    createLoopButton() {
        const loopButton = document.createElement('button');
        loopButton.id = 'loop-button';
        this.updateLoopButtonAppearance(loopButton, this.player.midiPlayer.playbackSettings.loopEnabled);

        loopButton.addEventListener('click', async () => {
            const loopEnabled = await this.player.midiPlayer.toggleLoop(this.player);
            this.updateLoopButtonAppearance(loopButton, loopEnabled);
        });

        return loopButton;
    }

    /**
     * Updates loop button appearance based on loop state
     * @param {HTMLElement} button - The loop button
     * @param {boolean} loopEnabled - Whether loop is enabled
     */
    updateLoopButtonAppearance(button, loopEnabled) {
        if (loopEnabled) {
            button.textContent = '↻';
            button.title = 'Loop: ON (click to toggle off)';
            button.classList.add('loop-active');
        } else {
            button.textContent = '⟳';
            button.title = 'Loop: OFF (click to toggle on)';
            button.classList.remove('loop-active');
        }
    }

    /**
     * Creates chords toggle button
     * @returns {HTMLElement} The chords toggle button
     */
    createChordsToggleButton() {
        const chordsToggle = document.createElement('button');
        chordsToggle.id = 'chords-toggle';
        chordsToggle.title = 'Toggle Chords';
        chordsToggle.textContent = 'Chords';
        
        // Set initial active state from settings
        this.setButtonActiveState(chordsToggle, this.player.midiPlayer.playbackSettings.chordsOn);

        chordsToggle.addEventListener('click', async () => {
            // Immediately update button state and settings for responsive UI
            const newChordsState = !this.player.midiPlayer.playbackSettings.chordsOn;
            this.player.midiPlayer.playbackSettings.chordsOn = newChordsState;
            this.setButtonActiveState(chordsToggle, newChordsState);
            
            // Update settings in background
            try {
                const newSettings = await this.player.midiPlayer.updatePlaybackSettings(
                    { chordsOn: newChordsState },
                    this.player.renderManager.currentVisualObj
                );

                // Save to settings manager
                this.player.settingsManager.set('chordsOn', newSettings.chordsOn);
                
                // Ensure button state matches final result (in case of error)
                this.setButtonActiveState(chordsToggle, newSettings.chordsOn);
                this.updateBackingSourceControls();
                this.checkConstantMetronomeMode();
            } catch (error) {
                console.error('Error updating chords setting:', error);
                // Revert button state and settings on error
                this.player.midiPlayer.playbackSettings.chordsOn = !newChordsState;
                this.setButtonActiveState(chordsToggle, !newChordsState);
            }
        });

        return chordsToggle;
    }

    /**
     * Creates voices toggle button
     * @returns {HTMLElement} The voices toggle button
     */
    createVoicesToggleButton() {
        const voicesToggle = document.createElement('button');
        voicesToggle.id = 'voices-toggle';
        voicesToggle.title = 'Toggle Voices';
        voicesToggle.textContent = 'Voices';
        
        // Set initial active state from settings
        this.setButtonActiveState(voicesToggle, this.player.midiPlayer.playbackSettings.voicesOn);

        voicesToggle.addEventListener('click', async () => {
            // Immediately update button state and settings for responsive UI
            const newVoicesState = !this.player.midiPlayer.playbackSettings.voicesOn;
            this.player.midiPlayer.playbackSettings.voicesOn = newVoicesState;
            this.setButtonActiveState(voicesToggle, newVoicesState);
            
            // Update settings in background
            try {
                const newSettings = await this.player.midiPlayer.updatePlaybackSettings(
                    { voicesOn: newVoicesState },
                    this.player.renderManager.currentVisualObj
                );

                // Save to settings manager
                this.player.settingsManager.set('voicesOn', newSettings.voicesOn);
                
                // Ensure button state matches final result (in case of error)
                this.setButtonActiveState(voicesToggle, newSettings.voicesOn);
                this.checkConstantMetronomeMode();
            } catch (error) {
                console.error('Error updating voices setting:', error);
                // Revert button state and settings on error
                this.player.midiPlayer.playbackSettings.voicesOn = !newVoicesState;
                this.setButtonActiveState(voicesToggle, !newVoicesState);
            }
        });

        return voicesToggle;
    }

    /**
     * Creates the light/dark theme toggle button
     * Cycles auto -> light -> dark; ThemeManager owns the icon and tooltip.
     * @returns {HTMLElement} The theme toggle button
     */
    createThemeToggleButton() {
        const themeToggle = document.createElement('button');
        themeToggle.id = 'theme-toggle';

        this.player.themeManager.registerButton(themeToggle);

        themeToggle.addEventListener('click', () => {
            this.player.themeManager.cycleTheme();
        });

        return themeToggle;
    }

    /**
     * Creates metronome toggle button
     * @returns {HTMLElement} The metronome toggle button
     */
    createMetronomeToggleButton() {
        const metronomeToggle = document.createElement('button');
        metronomeToggle.id = 'metronome-toggle';
        metronomeToggle.title = 'Toggle Metronome';
        metronomeToggle.textContent = 'Metronome';
        
        // Set initial active state from settings
        this.setButtonActiveState(metronomeToggle, this.player.midiPlayer.playbackSettings.metronomeOn);

        metronomeToggle.addEventListener('click', async () => {
            const nextState = !this.player.midiPlayer.playbackSettings.metronomeOn;
            this.setButtonActiveState(metronomeToggle, nextState);
            const newSettings = await this.player.midiPlayer.updatePlaybackSettings(
                { metronomeOn: nextState },
                this.player.renderManager.currentVisualObj
            );

            // Save to settings manager
            this.player.settingsManager.set('metronomeOn', newSettings.metronomeOn);
            
            this.setButtonActiveState(metronomeToggle, newSettings.metronomeOn);
        });

        // Set up visual feedback for metronome
        this.setupMetronomeVisualFeedback(metronomeToggle);

        return metronomeToggle;
    }

    /**
     * Auto-scroll toggle button removed - auto-scroll is now automatic based on screen size
     * (ON for mobile, OFF for desktop)
     */

    /**
     * Creates tempo control
     * @returns {HTMLElement} The tempo control
     */
    createTempoControl() {
        const tempoControl = document.createElement('div');
        tempoControl.className = 'tempo-control';

        // Create label
        const tempoLabel = document.createElement('label');
        tempoLabel.textContent = 'Tempo:';
        tempoLabel.title = 'Click to reset tempo to 100%';
        tempoLabel.style.cursor = 'pointer';
        tempoControl.appendChild(tempoLabel);

        // Create slider
        const tempoSlider = this.createTempoSlider();

        // < > nudge buttons: 10% per click, left of the slider
        const nudgeGroup = document.createElement('div');
        nudgeGroup.className = 'tempo-nudge-group';
        const createNudgeButton = (label, delta) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tempo-nudge';
            btn.textContent = label;
            btn.title = `${delta > 0 ? 'Speed up' : 'Slow down'} by 10%`;
            btn.setAttribute('aria-label', `${delta > 0 ? 'Increase' : 'Decrease'} tempo by 10 percent`);
            btn.addEventListener('click', () => {
                const current = parseInt(tempoSlider.value, 10);
                const next = Math.max(50, Math.min(200, current + delta));
                if (next === current) return;
                tempoSlider.value = String(next);
                tempoValue.textContent = `${next}%`;
                tempoSlider.dispatchEvent(new Event('change'));
            });
            return btn;
        };
        nudgeGroup.appendChild(createNudgeButton('<', -10));
        nudgeGroup.appendChild(createNudgeButton('>', 10));
        tempoControl.appendChild(nudgeGroup);

        tempoControl.appendChild(tempoSlider);

        // Create value display
        const tempoValue = document.createElement('span');
        tempoValue.id = 'tempo-value';
        tempoValue.className = 'tempo-value';
        tempoValue.textContent = '100%';
        tempoControl.appendChild(tempoValue);

        // Connect slider to value display
        this.connectTempoSliderEvents(tempoSlider, tempoValue);

        // Add click event to label to reset tempo to 100%
        tempoLabel.addEventListener('click', async () => {
            tempoSlider.value = '100';
            tempoValue.textContent = '100%';
            this._syncBarTempoDisplay(100);

            await this.player.midiPlayer.updatePlaybackSettings(
                { tempo: 100 },
                this.player.renderManager.currentVisualObj
            );
            this.player.mobileUI.updateTransposeSaveButton();
        });

        return tempoControl;
    }

    /**
     * Syncs the compact inline laptop bar tempo badge with the tempo slider
     * @param {number|string} value - Tempo percent
     */
    _syncBarTempoDisplay(value) {
        const badge = document.getElementById('bar-tempo-value');
        if (badge) badge.textContent = `${value}%`;
    }

    /**
     * Creates a compact inline tempo stepper (- 100% +) for the desktop top bar
     * @returns {HTMLElement}
     */
    createBarTempoControl() {
        const wrap = document.createElement('div');
        wrap.id = 'bar-tempo-control';
        wrap.className = 'bar-tempo-control';

        const minus = document.createElement('button');
        minus.type = 'button';
        minus.className = 'bar-tempo-step';
        minus.textContent = '−';
        minus.title = 'Slower −10% ([)';
        minus.addEventListener('click', () => this.player.nudgeTempo(-10));

        const val = document.createElement('button');
        val.type = 'button';
        val.id = 'bar-tempo-value';
        val.className = 'bar-tempo-value';
        val.textContent = '100%';
        val.title = 'Reset tempo to 100% (0)';
        val.addEventListener('click', () => this.player.nudgeTempo(null));

        const plus = document.createElement('button');
        plus.type = 'button';
        plus.className = 'bar-tempo-step';
        plus.textContent = '+';
        plus.title = 'Faster +10% (])';
        plus.addEventListener('click', () => this.player.nudgeTempo(10));

        wrap.append(minus, val, plus);
        return wrap;
    }

    /**
     * Creates tempo slider
     * @returns {HTMLElement} The tempo slider
     */
    createTempoSlider() {
        const tempoSlider = document.createElement('input');
        tempoSlider.type = 'range';
        tempoSlider.id = 'tempo-slider';
        tempoSlider.min = '50';
        tempoSlider.max = '200';
        tempoSlider.value = '100';
        tempoSlider.title = 'Adjust playback speed';

        return tempoSlider;
    }

    /**
     * Connects tempo slider events
     * @param {HTMLElement} tempoSlider - The tempo slider
     * @param {HTMLElement} tempoValue - The tempo value display
     */
    connectTempoSliderEvents(tempoSlider, tempoValue) {
        tempoSlider.addEventListener('input', () => {
            const value = tempoSlider.value;
            tempoValue.textContent = `${value}%`;
            this._syncBarTempoDisplay(value);
        });

        const commit = () => tempoSlider.dispatchEvent(new Event('change'));
        const setValue = (value) => {
            tempoSlider.value = String(Math.max(50, Math.min(200, value)));
            tempoValue.textContent = `${tempoSlider.value}%`;
            this._syncBarTempoDisplay(tempoSlider.value);
        };

        // Pointer drag replaces the native one: snaps to 10%, and holding
        // still, moving away vertically or holding Shift fine-tunes in 1% steps
        const THUMB_PX = 16;
        let dragStart = null;
        const drag = this.createTempoDrag({
            onValue: (tempo) => setValue(tempo),
            onModeChange: (fine) => tempoSlider.classList.toggle('fine', fine)
        });
        const trackWidth = () => tempoSlider.getBoundingClientRect().width - THUMB_PX;

        tempoSlider.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            tempoSlider.focus();
            tempoSlider.setPointerCapture(e.pointerId);

            // Grabbing the thumb keeps its value; clicking the track jumps
            // there, snapped to 10%
            const rect = tempoSlider.getBoundingClientRect();
            const current = parseInt(tempoSlider.value, 10);
            const thumbX = rect.left + THUMB_PX / 2 + ((current - 50) / 150) * trackWidth();
            dragStart = current;
            if (Math.abs(e.clientX - thumbX) > THUMB_PX) {
                const fraction = (e.clientX - rect.left - THUMB_PX / 2) / trackWidth();
                setValue(Math.round((50 + fraction * 150) / 10) * 10);
            }
            drag.begin(e.clientX, e.clientY, parseInt(tempoSlider.value, 10));
        });

        tempoSlider.addEventListener('pointermove', (e) => {
            if (dragStart === null) return;
            drag.move(e.clientX, e.clientY, trackWidth(), e.shiftKey);
        });

        const endDrag = () => {
            if (dragStart === null) return;
            drag.end();
            tempoSlider.classList.remove('fine');
            if (parseInt(tempoSlider.value, 10) !== dragStart) commit();
            dragStart = null;
        };
        tempoSlider.addEventListener('pointerup', endDrag);
        tempoSlider.addEventListener('pointercancel', endDrag);
        // Keep the browser's own drag from starting alongside ours
        tempoSlider.addEventListener('mousedown', (e) => e.preventDefault());
        tempoSlider.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

        // Arrow keys move 1% natively; Shift+arrows and Page Up/Down jump
        // to the next multiple of 10
        tempoSlider.addEventListener('keydown', (e) => {
            const up = e.key === 'PageUp' || (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowRight'));
            const down = e.key === 'PageDown' || (e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowLeft'));
            if (!up && !down) return;
            e.preventDefault();
            const current = parseInt(tempoSlider.value, 10);
            setValue(up ? Math.floor(current / 10) * 10 + 10 : Math.ceil(current / 10) * 10 - 10);
            commit();
        });

        // Mouse wheel: 1% per notch, 10% with Shift; applied once it settles
        let wheelTimer = null;
        tempoSlider.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY || e.deltaX;
            if (!delta) return;
            const current = parseInt(tempoSlider.value, 10);
            const step = e.shiftKey ? 10 : 1;
            setValue(current + (delta < 0 ? step : -step));
            clearTimeout(wheelTimer);
            wheelTimer = setTimeout(commit, 300);
        }, { passive: false });

        tempoSlider.addEventListener('change', async () => {
            const value = parseInt(tempoSlider.value, 10);
            this._syncBarTempoDisplay(value);
            await this.player.midiPlayer.updatePlaybackSettings(
                { tempo: value },
                this.player.renderManager.currentVisualObj
            );
            this.player.mobileUI.updateTransposeSaveButton();
        });
    }

    /**
     * Creates the coarse/fine drag logic shared by the tempo controls.
     * Dragging is relative to the starting tempo and snaps to 10% steps.
     * Fine mode (1% steps at quarter speed) starts when the pointer moves well
     * away from its starting height, when the caller forces it (Shift), or
     * when the pointer holds still after a coarse drag.
     * @param {Object} handlers
     * @param {Function} handlers.onValue - Called with (tempo, fine) when the shown tempo changes
     * @param {Function} handlers.onModeChange - Called with (fine) when the mode flips
     * @returns {{begin: Function, move: Function, end: Function}} Drag controls
     */
    createTempoDrag({ onValue, onModeChange }) {
        const FINE_DISTANCE_PX = 60;
        const FINE_DWELL_MS = 400;
        const FINE_GAIN = 0.25;
        let raw = 100;
        let value = 100;
        let lastX = 0;
        let startY = 0;
        let fine = false;
        let dwellFine = false;
        let dwellTimer = null;

        const clearDwell = () => {
            clearTimeout(dwellTimer);
            dwellTimer = null;
        };

        const setFine = (next) => {
            if (next === fine) return;
            fine = next;
            // Fine-tuning starts from the snapped value on screen
            if (fine) raw = value;
            onModeChange(fine);
        };

        return {
            begin: (x, y, tempo) => {
                raw = value = tempo;
                lastX = x;
                startY = y;
                dwellFine = false;
                clearDwell();
                setFine(false);
            },
            move: (x, y, width, forceFine) => {
                setFine(forceFine || dwellFine || Math.abs(y - startY) > FINE_DISTANCE_PX);

                // One full track width covers the whole 50-200% range
                const dx = x - lastX;
                lastX = x;
                raw = Math.max(50, Math.min(200, raw + dx * (150 / width) * (fine ? FINE_GAIN : 1)));

                const tempo = fine ? Math.round(raw) : Math.round(raw / 10) * 10;
                if (!fine && dx !== 0 && !dwellFine) {
                    // Holding still after a coarse drag switches to fine mode
                    clearDwell();
                    dwellTimer = setTimeout(() => {
                        dwellTimer = null;
                        dwellFine = true;
                        setFine(true);
                    }, FINE_DWELL_MS);
                }
                if (tempo !== value) {
                    value = tempo;
                    onValue(tempo, fine);
                }
            },
            end: clearDwell
        };
    }

    /**
     * Creates mobile tempo button with full-screen overlay slider
     * @returns {HTMLElement} The mobile tempo button
     */
    createMobileTempoButton() {
        const button = document.createElement('button');
        button.id = 'mobile-tempo-button';
        button.className = 'mobile-tempo-button';
        button.textContent = `${this.player.midiPlayer.playbackSettings.tempo}%`;
        button.title = 'Hold to adjust tempo';

        let pressTimer = null;
        let overlay = null;
        let currentTempo = this.player.midiPlayer.playbackSettings.tempo;

        // Shared coarse/fine drag logic, also used by the desktop slider
        const drag = this.createTempoDrag({
            onValue: (tempo, fine) => {
                currentTempo = tempo;
                if (navigator.vibrate) navigator.vibrate(fine ? 5 : 10);
                updateOverlay(currentTempo);
            },
            onModeChange: (fine) => {
                overlay.classList.toggle('fine', fine);
                overlay.querySelector('.tempo-overlay-label').textContent = fine ? 'Tempo · fine' : 'Tempo';
                if (fine && navigator.vibrate) navigator.vibrate(20);
            }
        });
        let touchX = 0;
        let touchY = 0;

        // Create overlay (hidden by default)
        const createOverlay = () => {
            overlay = document.createElement('div');
            overlay.className = 'tempo-overlay';
            overlay.innerHTML = `
                <div class="tempo-overlay-content">
                    <div class="tempo-overlay-label">Tempo</div>
                    <div class="tempo-overlay-value">${currentTempo}%</div>
                    <div class="tempo-overlay-track">
                        <div class="tempo-overlay-fill" style="width: ${(currentTempo - 50) / 1.5}%"></div>
                        <div class="tempo-overlay-thumb" style="left: ${(currentTempo - 50) / 1.5}%"></div>
                    </div>
                    <div class="tempo-overlay-markers">
                        <span>50%</span>
                        <span>100%</span>
                        <span>200%</span>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            return overlay;
        };

        // Update overlay display
        const updateOverlay = (tempo) => {
            if (!overlay) return;
            const percentage = (tempo - 50) / 1.5;
            overlay.querySelector('.tempo-overlay-value').textContent = `${tempo}%`;
            overlay.querySelector('.tempo-overlay-fill').style.width = `${percentage}%`;
            overlay.querySelector('.tempo-overlay-thumb').style.left = `${percentage}%`;
        };

        // Handle touch start
        const handleTouchStart = (e) => {
            touchX = e.touches[0].clientX;
            touchY = e.touches[0].clientY;
            pressTimer = setTimeout(() => {
                pressTimer = null;
                // Long press - show overlay
                if (!overlay) {
                    createOverlay();
                }
                overlay.classList.add('active');
                currentTempo = this.player.midiPlayer.playbackSettings.tempo;
                drag.begin(touchX, touchY, currentTempo);
                updateOverlay(currentTempo);

                // Haptic feedback
                if (navigator.vibrate) {
                    navigator.vibrate(50);
                }
            }, 200); // 200ms for long press detection
        };

        // Handle touch move (while overlay is active)
        const handleTouchMove = (e) => {
            const touch = e.touches[0];
            touchX = touch.clientX;
            touchY = touch.clientY;
            if (!overlay || !overlay.classList.contains('active')) {
                return;
            }
            e.preventDefault();
            const trackWidth = overlay.querySelector('.tempo-overlay-track').getBoundingClientRect().width;
            drag.move(touchX, touchY, trackWidth, false);
        };

        // Handle touch end
        const handleTouchEnd = async (e) => {
            const wasShowingOverlay = overlay && overlay.classList.contains('active');

            if (pressTimer) {
                clearTimeout(pressTimer);
                pressTimer = null;
            }
            drag.end();

            if (wasShowingOverlay) {
                // Apply tempo change from overlay
                overlay.classList.remove('active');
                button.textContent = `${currentTempo}%`;
                this._syncBarTempoDisplay(currentTempo);

                await this.player.midiPlayer.updatePlaybackSettings(
                    { tempo: currentTempo },
                    this.player.renderManager.currentVisualObj
                );
                this.player.mobileUI.updateTransposeSaveButton();
            } else {
                // Quick tap without overlay showing - reset to 100%
                currentTempo = 100;
                button.textContent = '100%';
                this._syncBarTempoDisplay(100);

                await this.player.midiPlayer.updatePlaybackSettings(
                    { tempo: 100 },
                    this.player.renderManager.currentVisualObj
                );
                this.player.mobileUI.updateTransposeSaveButton();

                // Haptic feedback for reset
                if (navigator.vibrate) {
                    navigator.vibrate(30);
                }
            }
        };

        // Add event listeners
        button.addEventListener('touchstart', handleTouchStart, { passive: true });
        button.addEventListener('touchmove', handleTouchMove, { passive: false });
        button.addEventListener('touchend', handleTouchEnd);
        button.addEventListener('touchcancel', handleTouchEnd);

        return button;
    }

    /**
     * Puts the tempo back to 100% and updates every tempo control
     */
    async resetTempo() {
        const midiPlayer = this.player.midiPlayer;
        await midiPlayer.updatePlaybackSettings({ tempo: 100 }, this.player.renderManager.currentVisualObj);

        const slider = document.getElementById('tempo-slider');
        if (slider) slider.value = '100';
        const value = document.getElementById('tempo-value');
        if (value) value.textContent = '100%';
        const mobileButton = document.getElementById('mobile-tempo-button');
        if (mobileButton) mobileButton.textContent = '100%';
        this._syncBarTempoDisplay(100);
        this.player.mobileUI.updateTransposeSaveButton();
    }

    /**
     * Creates the button that opens the practice dashboard
     * @returns {HTMLElement} The dashboard button
     */
    createDashboardButton() {
        const dashboardButton = document.createElement('button');
        dashboardButton.id = 'dashboard-button';
        dashboardButton.title = 'Practice dashboard';
        dashboardButton.textContent = 'Dashboard';

        dashboardButton.addEventListener('click', () => {
            this.player.mobileUI.collapseControls();
            const fileManager = this.player.fileManager;
            new PracticeDashboard(fileManager.userDataManager, fileManager).show();
        });

        return dashboardButton;
    }

    /**
     * Creates tuning button
     * @returns {HTMLElement} The tuning button
     */
    createTuningButton() {
        return this.tuningModal.createButton();
    }

    /**
     * Creates audio record button
     * @returns {HTMLElement} The record button
     */
    createRecordButton() {
        return this.recorderUI.createButton();
    }

    /**
     * Sets button active state using CSS class
     * @param {HTMLElement} button - The button element
     * @param {boolean} isActive - Whether the button should be active
     */
    setButtonActiveState(button, isActive) {
        button.classList.toggle('active', isActive);
    }

    /**
     * Check if constant metronome mode should be enabled/disabled
     */
    checkConstantMetronomeMode() {
        const settings = this.player.midiPlayer.playbackSettings;
        const shouldEnableConstantMode = !settings.chordsOn && !settings.voicesOn;
        
        // Update metronome constant mode
        if (this.player.midiPlayer.customMetronome) {
            this.player.midiPlayer.customMetronome.setConstantMode(shouldEnableConstantMode);
        }

        // Update visual indicator
        const metronomeButton = document.getElementById('metronome-toggle');
        if (metronomeButton) {
            if (shouldEnableConstantMode && settings.metronomeOn) {
                metronomeButton.classList.add('constant-mode');
                metronomeButton.title = 'Metronome (Constant Mode)';
            } else {
                metronomeButton.classList.remove('constant-mode');
                metronomeButton.title = 'Toggle Metronome';
            }
        }
    }

    /**
     * Set up visual feedback for metronome button
     * @param {HTMLElement} metronomeButton - The metronome button element
     */
    setupMetronomeVisualFeedback(metronomeButton) {
        // Set up visual callback for metronome
        if (this.player.midiPlayer.customMetronome) {
            this.player.midiPlayer.customMetronome.setVisualCallback((isAccented) => {
                // Only show visual feedback if metronome is active
                if (this.player.midiPlayer.playbackSettings.metronomeOn) {
                    // Add visual feedback class to metronome button
                    metronomeButton.classList.add(isAccented ? 'metronome-beat-accent' : 'metronome-beat');
                    
                    // Add subtle background flash on accented beats only
                    if (isAccented) {
                        document.body.classList.add('metronome-beat-accent');
                    }
                    
                    // Remove classes after animation
                    setTimeout(() => {
                        metronomeButton.classList.remove('metronome-beat-accent', 'metronome-beat');
                        document.body.classList.remove('metronome-beat-accent');
                    }, UIControls.METRONOME_FLASH_DURATION);
                }
            });
        }
    }

    /**
     * Updates fingering buttons to reflect current settings
     */
    updateFingeringButtons() {
        // Update fingering visibility button
        const fingeringButton = document.getElementById('show-fingering');
        if (fingeringButton) {
            this.updateFingeringButtonState(fingeringButton, this.player.fingeringManager.fingeringDisplayMode);
        }

        // Update fingering system button
        const systemButton = document.getElementById('system-toggle');
        if (systemButton) {
            const currentSystem = this.player.fingeringManager.currentFingeringSystem;
            this._setSystemButton(systemButton, currentSystem);
        }
    }

    /**
     * Updates playback buttons to reflect current settings
     */
    updatePlaybackButtons() {
        // Update chords toggle button
        const chordsButton = document.getElementById('chords-toggle');
        if (chordsButton) {
            this.setButtonActiveState(chordsButton, this.player.midiPlayer.playbackSettings.chordsOn);
        }

        // Update voices toggle button
        const voicesButton = document.getElementById('voices-toggle');
        if (voicesButton) {
            this.setButtonActiveState(voicesButton, this.player.midiPlayer.playbackSettings.voicesOn);
        }

        // Update metronome toggle button
        const metronomeButton = document.getElementById('metronome-toggle');
        if (metronomeButton) {
            this.setButtonActiveState(metronomeButton, this.player.midiPlayer.playbackSettings.metronomeOn);
        }

        // Update loop button
        const loopButton = document.getElementById('loop-button');
        if (loopButton) {
            this.updateLoopButtonAppearance(loopButton, this.player.midiPlayer.playbackSettings.loopEnabled);
        }

        // Update backing source toggle (ABC / MIDI / Audio)
        this.updateBackingSourceControls();
    }

    /**
     * Creates the segmented backing source selector shown in the More overlay.
     * Buttons are populated dynamically per tune by updateBackingSourceControls().
     * @returns {HTMLElement}
     */
    createBackingSourceControl() {
        const wrapper = document.createElement('div');
        wrapper.id = 'backing-source-control';
        wrapper.className = 'backing-source-control';
        wrapper.setAttribute('role', 'group');
        wrapper.setAttribute('aria-label', 'Accompaniment source');
        return wrapper;
    }

    /**
     * Creates the compact main-bar pill shown when MIDI or Audio backing exists.
     * - 2 options (e.g. ABC / MIDI): toggles directly in one tap.
     * - 3+ options (e.g. ABC / Piano / Band): opens the anchored version picker
     *   beside the pill so the player can pick any version in one tap.
     * @returns {HTMLElement}
     */
    createBackingSourcePill() {
        const pill = document.createElement('button');
        pill.id = 'backing-source-pill';
        pill.type = 'button';
        pill.className = 'backing-source-pill hidden';
        pill.textContent = 'MIDI';
        pill.title = 'Accompaniment source';

        pill.addEventListener('click', async () => {
            const mgr = this.player.backingSourceManager;
            const filePath = this.player.fileManager?.currentFilePath || null;
            const tuneIndex = this.player.tuneManager?.currentTuneIndex || 0;
            if (!mgr || tuneIndex !== 0) return;
            const available = mgr.getAvailableModes(filePath);
            if (available.length <= 1) return;

            if (available.length >= 3 && this.player.mobileUI?.toggleBackingMenu) {
                this.player.mobileUI.toggleBackingMenu();
                return;
            }
            await this.cycleBackingSource();
        });

        return pill;
    }

    /**
     * Cycles to the next available backing source for the current tune (used by
     * 2-option pill taps and the 'A' keyboard shortcut).
     */
    async cycleBackingSource() {
        const mgr = this.player.backingSourceManager;
        const filePath = this.player.fileManager?.currentFilePath || null;
        const tuneIndex = this.player.tuneManager?.currentTuneIndex || 0;
        if (!mgr || tuneIndex !== 0) return;
        const available = mgr.getAvailableModes(filePath);
        if (available.length <= 1) return;
        const cur = mgr.getModeForFile(filePath);
        const next = available[(available.indexOf(cur) + 1) % available.length];
        await this._selectBackingMode(next);
    }

    /**
     * Switches to a specific backing mode, saves the per-tune preference,
     * closes the backing popover if open, and shows toast feedback.
     * @param {string} mode
     * @private
     */
    async _selectBackingMode(mode) {
        const mgr = this.player.backingSourceManager;
        const filePath = this.player.fileManager?.currentFilePath || null;
        this.player.mobileUI?.setBackingMenuOpen?.(false);
        const visualObj = this.player.renderManager?.currentVisualObj;
        const effective = await this.player.midiPlayer.setBackingMode(mode, visualObj);
        this.checkConstantMetronomeMode();
        const label = mgr ? mgr.getModeLabel(effective, filePath) : BackingSourceManager.getModeLabel(effective);
        Utils.showFeedback(`Backing: ${label}`, 1400);
    }

    /**
     * Syncs the backing segmented toggle (More overlay), the anchored version
     * popover (#mobile-backing-panel), and the main-bar pill to the current tune.
     */
    updateBackingSourceControls() {
        const mgr = this.player.backingSourceManager;
        if (!mgr) return;

        const filePath = this.player.fileManager?.currentFilePath || null;
        const tuneIndex = this.player.tuneManager?.currentTuneIndex || 0;
        const available = tuneIndex === 0 ? mgr.getAvailableModes(filePath) : ['abc'];
        const active = tuneIndex === 0 ? mgr.getModeForFile(filePath) : 'abc';
        const hasRich = available.length > 1;
        const hasMenu = available.length >= 3;
        const chordsOn = this.player.midiPlayer?.playbackSettings?.chordsOn;
        const activeDesc = mgr.getModeDescriptor(filePath, active);

        // Close backing popover automatically if we switched to a tune without 3+ versions
        if (!hasMenu && this.player.mobileUI?.backingMenuOpen) {
            this.player.mobileUI.setBackingMenuOpen(false);
        }

        const buildButtons = (container, isPopover) => {
            if (!container) return;
            container.innerHTML = '';
            // In the More overlay, always show ABC + MIDI even when MIDI is unavailable (disabled)
            const list = (!isPopover && !hasRich) ? ['abc', 'midi'] : available;
            for (const mode of list) {
                const desc = mgr.getModeDescriptor(filePath, mode);
                const isAvail = available.includes(mode);
                const isSelected = mode === active;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.backingMode = mode;
                btn.textContent = desc.label;
                btn.disabled = !isAvail;
                btn.classList.toggle('active', isSelected);
                btn.setAttribute('aria-pressed', String(isSelected));
                btn.title = isAvail
                    ? desc.detail
                    : `No ${desc.label} backing available for this tune`;
                btn.addEventListener('click', async () => {
                    if (btn.disabled) return;
                    await this._selectBackingMode(mode);
                });
                container.appendChild(btn);
            }
        };

        // 1. Update segmented selector in the More overlay
        buildButtons(document.getElementById('backing-source-control'), false);

        // 2. Update floating anchored version popover beside the bar pill
        buildButtons(document.getElementById('mobile-backing-panel'), true);

        // 3. Update compact main-bar pill (only visible when MIDI or Audio exists)
        const pill = document.getElementById('backing-source-pill');
        if (pill) {
            pill.classList.toggle('hidden', !hasRich);
            pill.classList.toggle('has-menu', hasMenu);
            pill.textContent = activeDesc.shortLabel || activeDesc.label;
            pill.dataset.backingMode = active;
            pill.classList.toggle('active', active !== 'abc' && Boolean(chordsOn));
            pill.setAttribute('aria-haspopup', hasMenu ? 'menu' : 'false');
            const labels = available.map(m => mgr.getModeLabel(m, filePath)).join(' / ');
            pill.title = hasMenu
                ? `Backing: ${activeDesc.label} (${activeDesc.detail}) — click to choose (${labels})`
                : `Backing: ${activeDesc.label} (${activeDesc.detail}) — click to toggle (${labels})`;
        }

        // 4. Update Chords button label to reflect the active accompaniment
        const chordsBtn = document.getElementById('chords-toggle');
        if (chordsBtn) {
            if (active === 'abc') {
                chordsBtn.textContent = 'Chords';
            } else if (active === 'midi') {
                chordsBtn.textContent = 'Piano';
            } else {
                chordsBtn.textContent = activeDesc.label;
            }
        }
    }

}