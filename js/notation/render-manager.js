/**
 * Manages rendering of ABC notation and fingering diagrams
 */
class RenderManager {
    static RENDER_DELAY = 100;

    constructor(player) {
        this.player = player;
        this.currentVisualObj = null;

        // Long-press playback anchors. Start anchor (blue arrow): fresh starts
        // (play after stop or song end, restart) and loop wrap-arounds begin at
        // this note — without a count-in bar. Pause/resume keeps its own
        // position. End anchor (orange arrow): playback stops there (or wraps
        // to the start anchor in loop mode), forming an A-B practice region.
        // Long-press an existing arrow to remove it; long-press elsewhere with
        // a start anchor set opens a start-or-end choice. Cleared on tune load.
        this.anchorNoteIndex = null;
        this.anchorEndNoteIndex = null;
        this.anchorTuneId = null;
        this._renderSeq = 0;
        this._postRenderFrame = null;
    }

    /**
     * Renders the ABC notation on the page
     * @param {Object} [options={}]
     * @param {Object} [options.restoreStates] - Optional captured mark states to restore after resize
     */
    render(options = {}) {
        try {
            const seq = ++this._renderSeq;
            if (this._postRenderFrame) {
                cancelAnimationFrame(this._postRenderFrame);
                this._postRenderFrame = null;
            }
            this.dismissAnchorChoice();

            const abcContainer = document.getElementById('abc-notation');
            this.player.diagramRenderer.clearAllDiagrams(); // Clear everything to start fresh

            // Render the ABC notation first to get the visual object
            this.currentVisualObj = this.renderAbcNotation();

            // A different tune invalidates the long-press playback anchor
            // (re-renders of the same tune — resize, transpose — keep it)
            const filePath = this.player.fileManager?.currentFilePath || '';
            const tuneId = `${filePath}|${this.player.tuneManager?.currentTuneIndex ?? 0}:${this.currentVisualObj?.metaText?.title || ''}`;
            if (tuneId !== this.anchorTuneId) {
                this.anchorNoteIndex = null;
                this.anchorEndNoteIndex = null;
                this.anchorTuneId = tuneId;

                // A new tune always gets a count-in bar on its first play,
                // even if loop mode left isFirstPlay=false from the previous tune
                if (this.player.midiPlayer) {
                    this.player.midiPlayer.isFirstPlay = true;
                }

                // The key-signature highlight toggle is per tune, default on
                this.player.keySignatureHighlighter?.reset();
            }

            this.player.scaleRuler?.onRender(this.currentVisualObj);

            // Initialize MIDI player
            this.player.midiPlayer.init(this.currentVisualObj);

            // Build overlays on the next animation frame once SVG layout has settled.
            // Generation-guarded so rapid tune switches / transposes never stack overlays.
            this._postRenderFrame = requestAnimationFrame(() => {
                this._postRenderFrame = null;
                if (seq !== this._renderSeq) return;

                const notes = this.player.notationParser.extractCleanedNotes();
                const staffMap = this.player.diagramRenderer.measureStaffGeometry(abcContainer);
                this.player.diagramRenderer.addMarkerZones(abcContainer, notes, staffMap);

                // Restore either in-flight resize states or persisted marks before diagrams draw
                if (options.restoreStates) {
                    this.restoreAnnotationStates(options.restoreStates, { skipBubbles: true });
                } else {
                    this.player.markTracker?.restore(notes);
                }

                // Wire key-sig tap targets and apply key-sig auto-marks BEFORE diagrams/bubbles
                // so diagrams and bubbles render once without per-note reflows
                this.player.keySignatureHighlighter?.setup({ deferRefresh: true });

                // Add fingering diagrams if regular display or diff hints are active
                if (this.player.fingeringManager.hasVisibleDiagrams()) {
                    this.player.diagramRenderer.addFingeringDiagrams(abcContainer, notes, staffMap);
                }

                // Soft bubbles behind noteheads for red/green marks and Baroque↔German diffs
                this.player.diagramRenderer.updateNoteBubbles(notes);

                // Marker zones were rebuilt; re-show the playback anchor
                this.applyAnchorMarker();

                // Tapping the title opens the open tune's tag menu
                this.player.fileManager?.metadataUI?.setupScoreTitle();

                // Sync cloned SVG for the sheet-music magnifier if active
                this.player.sheetMagnifier?.onRender();
            });

            // Update URL for sharing
            if (this.player.shareManager) {
                this.player.shareManager.updateUrlDebounced();
            }

            // Update the tune counter display
            if (this.player.tuneNavigation) {
                this.player.tuneNavigation.updateTuneCountDisplay();
            }

            // Scroll back to the beginning when a new piece is loaded
            if (!options.restoreStates && this.player.autoScrollManager) {
                this.player.autoScrollManager.scrollToTop();
            }

        } catch (error) {
            console.error("Error in render:", error);
        }
    }

    /**
     * Renders the ABC notation to the DOM
     * @returns {Object} The visual object from abcjs
     */
    renderAbcNotation() {
        // Add click handler
        const clickListener = (abcElem, tuneNumber, classes, analysis, drag) => {
            // Skip if this was part of a drag operation
            if (drag) return;
            this.handleNoteClick(abcElem);
        };

        const abc = this.player.notationParser.currentAbc;
        const tuneIndex = this.player.tuneManager.currentTuneIndex;

        const visualObj = ABCJS.renderAbc("abc-notation", abc, {
            responsive: "resize",
            add_classes: true,
            // Omitted when false, so abcjs keeps its own 66%-width rule
            format: this.shouldStretchLastLine(abc, tuneIndex) ? { stretchlast: true } : {},
            staffwidth: window.innerWidth - 60,
            stafftopmargin: this.player.renderConfig.stafftopmargin,
            staffbottommargin: this.player.renderConfig.staffbottommargin,
            oneSvgPerLine: this.player.renderConfig.oneSvgPerLine,
            scale: this.player.renderConfig.scale,
            clickListener: clickListener,
            // abcjs paints the clicked element (note + attached chord symbol) with
            // selectionColor and leaves it that way; the default is #ff0000, which
            // showed up as "random" red notes after tap-to-seek. currentColor makes
            // the selection invisible while keeping the clickListener working.
            selectionColor: "currentColor",
            dragging: false,   // Disable all drag functionality - notes should never be draggable
            footer: false,
            footerPadding: 0,
            paddingbottom: 0,
            startingTune: tuneIndex
        })[0];

        return visualObj;
    }

    /**
     * Decides whether the last staff line should be stretched to full width.
     * abcjs only stretches it when its natural width is at least 66% of the
     * staff, so a last line of long notes stays at minimum spacing and looks
     * squeezed next to the stretched lines above it. Judge by musical length
     * instead: stretch when the last line holds at least 60% of the music of a
     * typical line. A clearly short ending (e.g. 2 of 4 bars) is left natural,
     * since stretching it would spread it far wider than the other lines.
     * @param {string} abc - The ABC text being rendered
     * @param {number} tuneIndex - Index of the tune within the ABC text
     * @returns {boolean} True to stretch the last line
     */
    shouldStretchLastLine(abc, tuneIndex) {
        try {
            // Parse only the active tune instead of the entire file (e.g. 670_songs.abc)
            const singleTuneAbc = this.player.tuneManager?.getCurrentTuneAbc?.() || abc;
            const tune = ABCJS.parseOnly(singleTuneAbc)[0];
            const lengths = (tune?.lines || [])
                .filter(line => line.staff)
                .map(line => (line.staff[0].voices[0] || [])
                    .reduce((sum, el) => sum + (el.duration || 0), 0));
            if (lengths.length < 2) return false;

            const last = lengths.pop();
            const sorted = lengths.sort((a, b) => a - b);
            const typical = sorted[Math.floor(sorted.length / 2)];
            return typical > 0 && last / typical >= 0.6;
        } catch (error) {
            console.error("Error measuring last line:", error);
            return false;
        }
    }

    /**
     * Renders fingering diagrams if enabled
     * @param {HTMLElement} abcContainer - The container element
     */
    renderFingeringDiagrams(abcContainer) {
        if (this.player.fingeringManager.hasVisibleDiagrams()) {
            setTimeout(() => {
                const notes = this.player.notationParser.extractCleanedNotes();
                this.player.diagramRenderer.addFingeringDiagrams(abcContainer, notes);
            }, RenderManager.RENDER_DELAY);
        }
    }

    /**
     * Handles click events on notes
     * @param {Object} abcElem - The ABC element that was clicked
     */
    handleNoteClick(abcElem) {
        // Only handle actual notes
        if (abcElem.el_type !== "note" || !this.player.midiPlayer.midiPlayer) {
            return;
        }

        // Find the start milliseconds for this note
        const startMs = this.getNoteStartTime(abcElem);
        if (startMs === undefined) {
            console.warn("Could not determine start time for note");
            return;
        }

        this.playFromPosition(startMs);
    }

    /**
     * Gets the start time for a note in milliseconds
     * @param {Object} abcElem - The ABC element
     * @returns {number} The start time in milliseconds
     */
    getNoteStartTime(abcElem) {
        // For notes inside repeats, abcjs stores an array of occurrence times;
        // seek to the first occurrence.
        return this.getNoteTimes(abcElem)[0];
    }

    /**
     * Every moment a note is sounded, in milliseconds. A note inside a repeat
     * is played once per pass, so abcjs gives it one time per occurrence.
     * @param {Object} abcElem - The ABC element
     * @returns {number[]} Occurrence times, empty when the element has none
     */
    getNoteTimes(abcElem) {
        // abcjs stores these at the tune's own tempo; the synth, the timing
        // callbacks and seek() all run at the playback speed
        const scale = 100 / (this.player?.midiPlayer?.playbackSettings?.tempo || 100);
        const ms = abcElem?.currentTrackMilliseconds;
        const times = (Array.isArray(ms) ? ms : [ms])
            .filter(t => typeof t === 'number' && !isNaN(t));
        if (times.length === 0 && typeof abcElem?.midiStartTime === 'number') {
            return [abcElem.midiStartTime * 1000 * scale];
        }
        return times.map(t => t * scale);
    }

    /**
     * Plays from a specific note, identified by its abcjs data-index
     * (used by the long-press gesture on note marker zones)
     * @param {number} noteIndex - Index into the engraver's selectables
     */
    /**
     * Handles a long-press on a note (via marker zone or fingering diagram):
     * - no start anchor yet: set it there and play from it
     * - on the start anchor: remove both anchors (and play from there)
     * - on the end anchor: remove just the end anchor
     * - elsewhere: ask whether to move the start or set the end
     * @param {number} noteIndex - Index into the engraver's selectables
     */
    handleNoteLongPress(noteIndex) {
        this.dismissAnchorChoice();

        if (this.anchorNoteIndex === null) {
            this.setPlaybackAnchor(noteIndex);
            this.playFromNoteIndex(noteIndex);
        } else if (noteIndex === this.anchorNoteIndex) {
            // Unpin (this press still plays from there; afterwards
            // pause/resume behaves normally)
            this.anchorNoteIndex = null;
            this.anchorEndNoteIndex = null;
            this.applyAnchorMarker();
            this.playFromNoteIndex(noteIndex);
        } else if (noteIndex === this.anchorEndNoteIndex) {
            this.anchorEndNoteIndex = null;
            this.applyAnchorMarker();
        } else {
            this.showAnchorChoice(noteIndex);
        }
    }

    /**
     * Plays from a specific note, identified by its abcjs data-index
     * @param {number} noteIndex - Index into the engraver's selectables
     */
    playFromNoteIndex(noteIndex) {
        const selectable = this.currentVisualObj?.engraver?.selectables?.[noteIndex];
        const abcElem = selectable?.absEl?.abcelem;
        if (abcElem) {
            this.handleNoteClick(abcElem);
        }
    }

    /**
     * Remembers a note as the playback start anchor and marks it in the score
     * @param {number} noteIndex - Index into the engraver's selectables
     */
    setPlaybackAnchor(noteIndex) {
        this.anchorNoteIndex = noteIndex;
        // An end anchor at or before the start makes no sense
        if (this.anchorEndNoteIndex !== null && this.anchorEndNoteIndex <= noteIndex) {
            this.anchorEndNoteIndex = null;
        }
        this.applyAnchorMarker();
    }

    /**
     * Remembers a note as the playback end anchor (A-B region)
     * @param {number} noteIndex - Index into the engraver's selectables
     */
    setPlaybackAnchorEnd(noteIndex) {
        if (noteIndex <= this.anchorNoteIndex) {
            // End before the start: swap so the region stays ordered
            this.anchorEndNoteIndex = this.anchorNoteIndex;
            this.anchorNoteIndex = noteIndex;
        } else {
            this.anchorEndNoteIndex = noteIndex;
        }
        this.applyAnchorMarker();
    }

    /**
     * Shows the anchor markers on the matching note marker zones
     * (safe to call after zones were rebuilt)
     */
    applyAnchorMarker() {
        document.querySelectorAll('.note-marker-zone[data-anchor]')
            .forEach(zone => zone.removeAttribute('data-anchor'));
        const mark = (noteIndex, kind) => {
            const zone = document.querySelector(`.note-marker-zone[data-note-index="${noteIndex}"]`);
            if (zone) zone.setAttribute('data-anchor', kind);
        };
        if (this.anchorNoteIndex !== null) mark(this.anchorNoteIndex, 'start');
        if (this.anchorEndNoteIndex !== null) mark(this.anchorEndNoteIndex, 'end');

        // A loop that is already running should follow the moved anchors
        this.player?.midiPlayer?.refreshLoopWindow?.();
    }

    /**
     * Resolves the start anchor note to its playback start time
     * @returns {number|undefined} Start time in ms, or undefined if no anchor
     */
    getAnchorStartMs() {
        return this.getNoteStartMsByIndex(this.anchorNoteIndex);
    }

    /**
     * Resolves the end anchor note to its playback start time. Playback that
     * passes this moment has finished the end note (the next event marks it).
     * @returns {number|undefined} Start time in ms, or undefined if no end anchor
     */
    getAnchorEndMs() {
        return this.getNoteStartMsByIndex(this.anchorEndNoteIndex);
    }

    /**
     * Resolves the moment the A-B region is over: the next note to sound after
     * the end anchor. Seamless looping needs the region's true end, not the end
     * note's start.
     *
     * This is the earliest note time in the whole tune that is later than the
     * end anchor — not simply the next note on the page. Inside a repeat those
     * differ: the notes printed after the end anchor are only heard again on
     * the *second* pass, so following the page would stretch the region across
     * the entire repeat. The note that actually comes next is an earlier one on
     * the page, sounding its second occurrence.
     * @returns {number|undefined} End time in ms, or undefined without an end
     *   anchor or when nothing follows it (then the tune's end applies)
     */
    getAnchorEndBoundaryMs() {
        const endMs = this.getAnchorEndMs();
        if (typeof endMs !== 'number') return undefined;

        const selectables = this.currentVisualObj?.engraver?.selectables || [];
        let boundaryMs;
        selectables.forEach(selectable => {
            this.getNoteTimes(selectable?.absEl?.abcelem).forEach(ms => {
                if (ms > endMs && (boundaryMs === undefined || ms < boundaryMs)) {
                    boundaryMs = ms;
                }
            });
        });
        return boundaryMs;
    }

    /**
     * Resolves a selectable index to that note's playback start time
     * @param {number|null} noteIndex - Index into the engraver's selectables
     * @returns {number|undefined} Start time in ms
     */
    getNoteStartMsByIndex(noteIndex) {
        if (noteIndex === null || noteIndex === undefined) return undefined;
        const abcElem = this.currentVisualObj?.engraver?.selectables?.[noteIndex]?.absEl?.abcelem;
        return abcElem ? this.getNoteStartTime(abcElem) : undefined;
    }

    /**
     * Shows a small popup asking whether the long-pressed note should become
     * the loop start or the loop end
     * @param {number} noteIndex - Index into the engraver's selectables
     */
    showAnchorChoice(noteIndex) {
        const zone = document.querySelector(`.note-marker-zone[data-note-index="${noteIndex}"]`);
        if (!zone) return;
        const rect = zone.getBoundingClientRect();

        const popup = document.createElement('div');
        popup.className = 'anchor-choice-popup';

        const startBtn = document.createElement('button');
        startBtn.textContent = '▶ Start here';
        startBtn.addEventListener('click', () => {
            this.dismissAnchorChoice();
            this.setPlaybackAnchor(noteIndex);
            this.playFromNoteIndex(noteIndex);
        });

        const endBtn = document.createElement('button');
        endBtn.textContent = '◀ End here';
        endBtn.addEventListener('click', () => {
            this.dismissAnchorChoice();
            this.setPlaybackAnchorEnd(noteIndex);
        });

        popup.appendChild(startBtn);
        popup.appendChild(endBtn);
        document.body.appendChild(popup);

        // Position centered under the note, flipping above if near viewport bottom
        const popupRect = popup.getBoundingClientRect();
        const left = Math.min(
            Math.max(4, rect.left + rect.width / 2 - popupRect.width / 2),
            window.innerWidth - popupRect.width - 4
        );
        const spaceBelow = window.innerHeight - rect.bottom - 4;
        const top = spaceBelow >= popupRect.height
            ? Math.max(4, rect.bottom + 4)
            : Math.max(4, Math.min(rect.top - popupRect.height - 4, window.innerHeight - popupRect.height - 4));
        popup.style.left = `${left}px`;
        popup.style.top = `${top}px`;
        popup._closePopup = () => this.dismissAnchorChoice();

        this._anchorChoicePopup = popup;
        // Dismiss on the next press anywhere outside the popup (pointerdown,
        // so the long-press's own trailing click can't dismiss it instantly)
        this._anchorChoiceDismiss = (e) => {
            if (!popup.contains(e.target)) this.dismissAnchorChoice();
        };
        document.addEventListener('pointerdown', this._anchorChoiceDismiss, true);
    }

    /**
     * Removes the anchor choice popup if present
     */
    dismissAnchorChoice() {
        if (this._anchorChoiceDismiss) {
            document.removeEventListener('pointerdown', this._anchorChoiceDismiss, true);
            this._anchorChoiceDismiss = null;
        }
        if (this._anchorChoicePopup) {
            this._anchorChoicePopup.remove();
            this._anchorChoicePopup = null;
        }
    }

    /**
     * Plays from a specific position in the music
     * @param {number} startMs - The start time in milliseconds
     */
    async playFromPosition(startMs) {
        const midiPlayer = this.player.midiPlayer;

        // Unlock AudioContext synchronously within the tap/click gesture
        if (midiPlayer.audioContext && midiPlayer.audioContext.state === 'suspended') {
            midiPlayer.audioContext.resume().catch(() => {});
        }

        // Take over playback: abort any in-flight start (preparation delay or
        // count-in) and silence whatever is sounding so sources never stack
        midiPlayer._restartToken++;
        midiPlayer._resumeAfterUpdate = false;
        midiPlayer.interruptPendingStart();
        midiPlayer.stopSeamlessLoop();
        const session = midiPlayer.playSession;
        midiPlayer._suspendEndedCallback = true;
        try {
            midiPlayer.midiPlayer?.stop();
        } catch (e) {
            // stop() before the synth ever started is safe to ignore
        } finally {
            midiPlayer._suspendEndedCallback = false;
        }

        // Wait for any in-flight MIDI/Audio backing render so tapping a note
        // right after switching songs never plays a half-primed voice-only buffer
        if (!midiPlayer.synthInitialized || midiPlayer._initPromise) {
            const ready = await midiPlayer.ensureInitialized(this.currentVisualObj);
            if (!ready || session !== midiPlayer.playSession) return;
        }

        // Start from this position
        setTimeout(async () => {
            try {
                // Abort if another play/pause/load action took over in the meantime
                if (session !== midiPlayer.playSession || !midiPlayer.synthInitialized) return;
                midiPlayer.stopSeamlessLoop();
                if (midiPlayer.midiPlayer.isRunning) {
                    midiPlayer._suspendEndedCallback = true;
                    try { midiPlayer.midiPlayer.stop(); } finally { midiPlayer._suspendEndedCallback = false; }
                }

                const startSec = startMs / 1000;
                const isConstantMetronomeMode = midiPlayer.customMetronome.isConstantMode() &&
                    midiPlayer.playbackSettings.metronomeOn &&
                    !midiPlayer.playbackSettings.chordsOn &&
                    !midiPlayer.playbackSettings.voicesOn;

                if (!isConstantMetronomeMode && !midiPlayer.startSeamlessLoop(startSec)) {
                    // seek() defaults to percent (0-1); pass seconds explicitly
                    midiPlayer.midiPlayer.seek(startSec, "seconds");
                    await midiPlayer.midiPlayer.start();
                    if (session !== midiPlayer.playSession) return;
                }

                if (midiPlayer.playbackSettings.metronomeOn && !midiPlayer.customMetronome.isPlaying) {
                    await midiPlayer.customMetronome.start(midiPlayer.lastTempo, midiPlayer.lastTimeSignature);
                    if (session !== midiPlayer.playSession) return;
                }

                // Playback is now mid-piece; a later pause/resume must not
                // insert a count-in bar
                midiPlayer.isFirstPlay = false;

                // Keep note highlighting (and mobile auto-scroll) in sync
                const autoScroll = midiPlayer.autoScrollManager;
                if (autoScroll && autoScroll.timingCallbacks) {
                    autoScroll.start();
                    autoScroll.timingCallbacks.setProgress(startSec, "seconds");
                    this.player.sheetMagnifier?.onPlaybackSeek(startSec);
                }

                midiPlayer.isPlaying = true;
                midiPlayer.updatePlayButtonState();
            } catch (error) {
                console.error("Error playing from position:", error);
            }
        }, RenderManager.RENDER_DELAY);
    }

    /**
     * Captures current annotation states before re-render
     * @returns {Object} Object containing annotation states
     */
    captureAnnotationStates() {
        const states = {
            noteStates: new Map(),
            fingeringVisibility: this.player.fingeringManager.fingeringDisplayMode,
            lastWindowWidth: window.innerWidth
        };

        // Capture red/green note highlighting states from marker zones
        const markerZones = document.querySelectorAll('.note-marker-zone');
        markerZones.forEach(zone => {
            const noteIndex = zone.getAttribute('data-note-index');
            const dataState = zone.getAttribute('data-state');
            if (noteIndex && dataState && dataState !== 'neutral') {
                states.noteStates.set(parseInt(noteIndex), dataState);
            }
        });

        // Also capture fingering diagram states as backup
        const fingeringDiagrams = document.querySelectorAll('.fingering-diagram-container');
        fingeringDiagrams.forEach(diagram => {
            const noteIndex = diagram.getAttribute('data-note-index');
            const dataState = diagram.getAttribute('data-state');
            if (noteIndex && dataState && dataState !== 'neutral') {
                states.noteStates.set(parseInt(noteIndex), dataState);
            }
        });

        return states;
    }

    /**
     * Restores annotation states after re-render
     * @param {Object} states - Previously captured states
     */
    restoreAnnotationStates(states, options = {}) {
        // Restore note highlighting and fingering diagram states
        if (states.noteStates.size > 0) {
            // Restore marker zone states
            const markerZones = document.querySelectorAll('.note-marker-zone');
            markerZones.forEach(zone => {
                const noteIndex = zone.getAttribute('data-note-index');
                if (noteIndex) {
                    const savedState = states.noteStates.get(parseInt(noteIndex));
                    if (savedState) {
                        zone.setAttribute('data-state', savedState);
                    }
                }
            });

            // Restore fingering diagram states
            const fingeringDiagrams = document.querySelectorAll('.fingering-diagram-container');
            fingeringDiagrams.forEach(diagram => {
                const noteIndex = diagram.getAttribute('data-note-index');
                if (noteIndex) {
                    const savedState = states.noteStates.get(parseInt(noteIndex));
                    if (savedState) {
                        diagram.setAttribute('data-state', savedState);
                        this.applyFingeringVisualState(diagram, savedState);
                    }
                }
            });
        }

        if (!options.skipBubbles) {
            const notes = this.player.notationParser.extractCleanedNotes();
            this.player.diagramRenderer.updateNoteBubbles(notes);
        }

        // Restore fingering visibility if it was enabled
        if (states.fingeringVisibility !== 'off' && this.player.fingeringManager.fingeringDisplayMode === 'off') {
            this.player.fingeringManager.fingeringDisplayMode = states.fingeringVisibility;
            if (!options.skipBubbles) {
                this.player.showFingeringDiagrams();
            }
        }
    }

    /**
     * Applies visual state to a fingering diagram
     * @param {Element} diagram - The fingering diagram element
     * @param {string} state - The state to apply (red, green, or neutral)
     */
    applyFingeringVisualState(diagram, state) {
        if (state === 'red') {
            diagram.style.backgroundColor = this.player.fingeringConfig.redColor;
            diagram.classList.remove('clicked');
        } else if (state === 'green') {
            diagram.style.backgroundColor = this.player.fingeringConfig.greenColor;
            diagram.classList.add('clicked');
        } else {
            diagram.style.backgroundColor = this.player.fingeringConfig.backgroundColor;
            diagram.classList.remove('clicked');
        }
    }

    /**
     * Checks if a significant resize occurred (threshold-based)
     * @param {number} previousWidth - Previous window width
     * @param {number} currentWidth - Current window width
     * @returns {boolean} Whether a significant resize occurred
     */
    isSignificantResize(previousWidth, currentWidth) {
        const threshold = this.player.renderConfig.resizeThreshold;
        return Math.abs(currentWidth - previousWidth) > threshold;
    }
}