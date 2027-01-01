/**
 * Manages automatic scrolling during playback to keep the current note visible
 */
class AutoScrollManager {
    constructor(player) {
        this.player = player;
        this.enabled = true;
        this.timingCallbacks = null;
        this.currentElements = []; // Array of currently playing note elements
        this.scrollBehavior = 'smooth';
        this.viewportOffset = 0.4; // Position note at 40% from top (desktop default)
        this.scrollThreshold = 50; // Minimum pixels out of position before scrolling
        this.onFinishedCallback = null; // Callback to fire when playback completes
        this.finishTimer = null; // Timer to detect playback completion
        this.noteTimings = []; // ABCJS timing entries for the current tune
        this.preScrolledForRepeat = false; // View already moved to the repeat's first line
        this._cachedSvg = null;
        this._cachedLastNoteMs = undefined;
        this._cachedLastNoteLimit = undefined;
    }

    /**
     * Auto-scroll used to be limited to small screens, but a piece longer than
     * one screen needs following on a laptop just as much as on a phone.
     * It is now always on; scrollToPosition() no-ops when the page has
     * nothing to scroll, so short tunes are unaffected on any screen size.
     */
    updateEnabledBasedOnScreenSize() {
        this.enabled = true;
    }

    /**
     * Initialize timing callbacks for the current visual object
     * @param {Object} visualObj - The ABC visual object from ABCJS
     * @param {number} adjustedTempo - Optional adjusted tempo (BPM) for playback
     * @param {boolean} hasCountIn - Whether there's a count-in bar at the start
     */
    init(visualObj, adjustedTempo, hasCountIn) {
        if (!visualObj) {
            console.warn('AutoScrollManager: Cannot initialize without visual object');
            return;
        }

        // Stop any existing timing callbacks and finish timer
        if (this.timingCallbacks) {
            this.timingCallbacks.stop();
        }
        if (this.finishTimer) {
            clearTimeout(this.finishTimer);
            this.finishTimer = null;
        }

        try {
            // Get the base tempo from visual object if not provided
            const baseTempo = visualObj.getBpm ? visualObj.getBpm() : 120;
            const qpm = adjustedTempo || baseTempo;

            // Calculate total duration of the piece for completion detection
            // getTotalTime() returns duration in seconds at the base tempo
            // Adjust for the current playback tempo
            let durationMs = 0;
            if (visualObj.getTotalTime && typeof visualObj.getTotalTime === 'function') {
                const baseDurationSeconds = visualObj.getTotalTime();
                // Adjust duration based on tempo: faster tempo = shorter duration
                // baseDurationMs * (baseTempo / adjustedTempo)
                durationMs = (baseDurationSeconds * 1000) * (baseTempo / qpm);
            }

            // Store duration for use when starting playback
            this.totalDurationMs = durationMs;

            // Create new timing callbacks with ABCJS
            // If there's a count-in bar, add extraMeasuresAtBeginning so scrolling waits
            this.timingCallbacks = new ABCJS.TimingCallbacks(visualObj, {
                qpm: qpm, // Use adjusted tempo for correct timing
                extraMeasuresAtBeginning: hasCountIn ? 1 : 0, // Wait for count-in bar if present
                eventCallback: (ev) => this.handleNoteEvent(ev),
                lineEndCallback: (info) => this.handleLineEnd(info)
            });

            // ABCJS truncates qpm to a whole number, but the synth plays at the
            // exact tempo (e.g. 97.2 at 90% of 108). That small difference made
            // the highlight drift further behind the music every bar, so
            // rebuild the note timings at the exact tempo.
            if (this.timingCallbacks.qpm !== qpm) {
                this.timingCallbacks.qpm = qpm;
                this.timingCallbacks.replaceTarget(visualObj);
            }
            this.slaveToAudioClock(this.timingCallbacks);

            // Kept so the tune's last note and the loop's first note can be looked
            // up while playing; these are the same objects eventCallback receives
            this.noteTimings = this.timingCallbacks.noteTimings || [];
            this._cachedSvg = document.querySelector('#abc-notation svg');
            this._cachedLastNoteMs = undefined;
            this._cachedLastNoteLimit = undefined;
            this.player?.sheetMagnifier?.onTimingsUpdated(this.noteTimings);
        } catch (error) {
            console.error('AutoScrollManager: Error initializing timing callbacks:', error);
        }
    }

    /**
     * Makes the timing callbacks follow the audio instead of their own clock.
     *
     * ABCJS times the highlighting with performance.now() from the moment
     * start() was called, while the music runs on the audio clock from the
     * moment its buffer was scheduled. The two start apart and tick apart, so
     * the highlight wandered off the sound. Before every timing tick this
     * moves the callbacks' start time to where position 0 of the tune
     * actually is, as heard through the speakers.
     * @param {Object} timingCallbacks - The ABCJS TimingCallbacks instance
     */
    slaveToAudioClock(timingCallbacks) {
        const doTiming = timingCallbacks.doTiming;
        // ABCJS looks doTiming up on the instance for every frame and for its
        // backup timer, so replacing it covers both
        timingCallbacks.doTiming = (timestamp) => {
            if (timingCallbacks.isRunning && !timingCallbacks.isPaused) {
                const originMs = this.getAudioOriginMs();
                if (originMs !== null) {
                    timingCallbacks.startTime = originMs;
                }
            }
            return doTiming(timestamp);
        };
    }

    /**
     * The performance.now() time at which tune position 0 is (or was) heard.
     * @returns {number|null} null when no music is sounding, in which case the
     *   timing callbacks keep their own clock (constant metronome mode)
     */
    getAudioOriginMs() {
        const midiPlayer = this.player?.midiPlayer;
        const ctx = midiPlayer?.audioContext;
        const synth = midiPlayer?.midiPlayer;
        if (!ctx || !synth?.isRunning || typeof synth.startTimeSec !== 'number') {
            return null;
        }

        // getOutputTimestamp pairs an audio-clock time with the moment it
        // leaves the speakers, which accounts for output latency (large on
        // Android). Some browsers report zeros or nonsense until the output
        // is running, so check it against the clock before trusting it.
        const now = performance.now();
        if (typeof ctx.getOutputTimestamp === 'function') {
            const stamp = ctx.getOutputTimestamp();
            if (stamp && stamp.contextTime > 0 && stamp.performanceTime > 0 &&
                Math.abs(stamp.performanceTime - now) < 1000) {
                return stamp.performanceTime - (stamp.contextTime - synth.startTimeSec) * 1000;
            }
        }
        const latencySec = ctx.outputLatency || ctx.baseLatency || 0;
        return now - (ctx.currentTime - synth.startTimeSec - latencySec) * 1000;
    }

    /**
     * Handle note event from ABCJS timing callbacks
     * Highlighting always happens; scrolling only when enabled (mobile)
     * @param {Object} ev - Event object containing note elements and position
     */
    handleNoteEvent(ev) {
        if (!ev) return;

        this.player?.scaleRuler?.onNoteEvent(ev);
        this.player?.sheetMagnifier?.onNoteEvent(ev);

        // A-B practice region: the first event past the end anchor means the
        // end note has finished — wrap to the start anchor (loop) or stop
        if (typeof ev.milliseconds === 'number') {
            const endMs = this.player?.renderManager?.getAnchorEndMs?.();
            if (typeof endMs === 'number' && ev.milliseconds > endMs) {
                this.player?.midiPlayer?.handleRegionBoundary?.();
                return;
            }
        }

        // Measure scroll BEFORE mutating .playing classes to avoid read-after-write layout thrashing
        let pendingScroll = null;
        if (this.enabled && ev.elements && ev.elements.length > 0) {
            if (this.isRepeatLeadIn(ev)) {
                pendingScroll = 'loopStart';
            } else {
                pendingScroll = this._computeScrollDelta(ev.top, ev.elements);
            }
        }

        // Clear previous highlight from all elements
        this._clearHighlights();

        // Get the DOM elements for current note (ev.elements is an array of arrays)
        if (ev.elements && ev.elements.length > 0) {
            ev.elements.forEach(noteArray => {
                if (Array.isArray(noteArray)) {
                    noteArray.forEach(el => {
                        if (el && el.classList) {
                            el.classList.add('playing');
                            this.currentElements.push(el);
                        }
                    });
                }
            });

            if (pendingScroll === 'loopStart') {
                this.scrollToLoopStart();
            } else if (typeof pendingScroll === 'number') {
                window.scrollBy({ top: pendingScroll, behavior: this.scrollBehavior });
            }
        }
    }

    /**
     * Clears .playing class from all tracked note elements
     * @private
     */
    _clearHighlights() {
        if (this.currentElements && this.currentElements.length > 0) {
            for (let i = 0; i < this.currentElements.length; i++) {
                const el = this.currentElements[i];
                if (el && el.classList) el.classList.remove('playing');
            }
            this.currentElements = [];
        }
    }

    /**
     * Computes scroll delta needed (or null if within threshold) without mutating DOM
     * @param {number} top - Top position of note in SVG (SVG user units)
     * @param {Array} [elements=null] - ABCJS timing event elements for staff-line lookup
     * @returns {number|null}
     * @private
     */
    _computeScrollDelta(top, elements = null) {
        if (top === undefined) return null;
        let svg = this._cachedSvg;
        if (!svg || !svg.isConnected) {
            svg = document.querySelector('#abc-notation svg');
            this._cachedSvg = svg;
        }
        if (!svg) return null;

        const svgRect = svg.getBoundingClientRect();
        const topObstruction = this.player?.sheetMagnifier?.getTopObstructionHeight?.() || 0;
        if (topObstruction > 0) {
            return this._computeStripScrollDelta(top, elements, svg, svgRect, topObstruction);
        }

        const viewportHeight = window.innerHeight;
        const absoluteTop = svgRect.top + top;
        const isMobile = this.player?.isMobile || window.innerWidth < 1024;
        const targetPosition = viewportHeight * (isMobile ? 0.3 : this.viewportOffset);
        const scrollNeeded = absoluteTop - targetPosition;
        const threshold = isMobile ? 30 : this.scrollThreshold;
        return Math.abs(scrollNeeded) > threshold ? scrollNeeded : null;
    }

    /**
     * Computes scroll delta while the docked Reading Strip is active so the
     * original sheet music below places the current staff line near the top of
     * the visible area beneath the Strip and keeps the complete next staff line
     * inside the viewport. Pure DOM read (runs before .playing writes).
     * @param {number} top - Top position of note in SVG (SVG user units)
     * @param {Array|null} elements - ABCJS timing event elements
     * @param {SVGSVGElement} svg - Live score SVG
     * @param {DOMRect} svgRect - Live score SVG bounding rect
     * @param {number} topObstruction - Bottom Y of docked Strip in viewport px
     * @returns {number|null}
     * @private
     */
    _computeStripScrollDelta(top, elements, svg, svgRect, topObstruction) {
        const viewportHeight = window.innerHeight;
        const usableHeight = Math.max(120, viewportHeight - topObstruction);
        const lineNumber = this._resolveLineNumber(top, elements, svg, svgRect);

        let curTop;
        let pairBottom;

        if (lineNumber !== null) {
            const bounds = this._measureStripLinePairBounds(svg, lineNumber);
            if (bounds) {
                curTop = bounds.curTop;
                pairBottom = bounds.pairBottom;
            }
        }

        // Fallback when SVG wrapper classes are unavailable
        if (curTop === undefined) {
            const vb = svg.viewBox?.baseVal;
            const scaleY = (vb && vb.height > 0 && svgRect.height > 0)
                ? (svgRect.height / vb.height)
                : 1;
            curTop = svgRect.top + (top - (vb?.y || 0)) * scaleY;
            pairBottom = curTop + 180 * scaleY;
        }

        const pairHeight = Math.max(0, pairBottom - curTop);
        const slack = usableHeight - pairHeight;
        const idealMargin = Math.min(12, Math.max(8, Math.round(usableHeight * 0.02)));

        let topMargin;
        if (slack >= idealMargin * 2) {
            topMargin = idealMargin;
        } else if (slack > 0) {
            // On tight landscape screens, balance top clearance and bottom breathing room
            topMargin = Math.max(4, Math.floor(slack * 0.45));
        } else {
            // Ultra-short viewport fallback: never let the current line slip under the Strip
            topMargin = 6;
        }

        const targetTop = topObstruction + topMargin;
        const scrollNeeded = curTop - targetTop;

        const clipped = curTop < topObstruction + 2 || pairBottom > viewportHeight - 2;
        const threshold = clipped ? 2 : Math.min(8, Math.max(3, Math.floor(Math.max(0, slack) * 0.25)));
        if (Math.abs(scrollNeeded) <= threshold) return null;

        // Clamp against document scroll bounds so final lines stay framed without over-scrolling
        const maxScrollY = Math.max(0, document.documentElement.scrollHeight - viewportHeight);
        const targetScrollY = Math.max(0, Math.min(maxScrollY, window.scrollY + scrollNeeded));
        const clampedDelta = targetScrollY - window.scrollY;
        return Math.abs(clampedDelta) > 1 ? clampedDelta : null;
    }

    /**
     * Extracts the 0-based abcjs staff line index (`abcjs-lN`) from a classList.
     * @param {DOMTokenList|null} classList
     * @returns {number|null}
     * @private
     */
    _extractLineClass(classList) {
        if (!classList) return null;
        for (let i = 0; i < classList.length; i++) {
            const cls = classList[i];
            if (cls.startsWith('abcjs-l')) {
                const parsed = parseInt(cls.slice(7), 10);
                if (!Number.isNaN(parsed)) return parsed;
            }
        }
        return null;
    }

    /**
     * Resolves the 0-based abcjs staff line number from a timing event's DOM
     * elements, falling back to scaled SVG Y matching when elements are omitted.
     * @param {number} top - ABCJS timing event top in SVG user units
     * @param {Array|null} elements - ABCJS timing event elements
     * @param {SVGSVGElement} svg
     * @param {DOMRect} svgRect
     * @returns {number|null}
     * @private
     */
    _resolveLineNumber(top, elements, svg, svgRect) {
        if (Array.isArray(elements)) {
            for (let g = 0; g < elements.length; g++) {
                const group = elements[g];
                if (!Array.isArray(group)) continue;
                for (let k = 0; k < group.length; k++) {
                    const ln = this._extractLineClass(group[k]?.classList);
                    if (ln !== null) return ln;
                }
            }
        }

        const vb = svg.viewBox?.baseVal;
        const scaleY = (vb && vb.height > 0 && svgRect.height > 0)
            ? (svgRect.height / vb.height)
            : 1;
        const targetY = svgRect.top + (top - (vb?.y || 0)) * scaleY;
        const wrappers = svg.querySelectorAll('.abcjs-staff-wrapper');
        let bestLine = null;
        let bestDist = Infinity;
        for (let i = 0; i < wrappers.length; i++) {
            const ln = this._extractLineClass(wrappers[i].classList);
            if (ln === null) continue;
            const rect = wrappers[i].getBoundingClientRect();
            const dist = Math.abs(rect.top - targetY);
            if (dist < bestDist) {
                bestDist = dist;
                bestLine = ln;
            }
        }
        return bestLine;
    }

    /**
     * Measures the visual top of the current staff line (including chord symbols,
     * stems, tempo mark, and any overlaid fingering diagrams) and the visual bottom
     * of the complete next staff line (or current line when on the last line).
     * @param {SVGSVGElement} svg
     * @param {number} lineNumber
     * @returns {{curTop: number, pairBottom: number}|null}
     * @private
     */
    _measureStripLinePairBounds(svg, lineNumber) {
        const wrappers = svg.querySelectorAll('.abcjs-staff-wrapper');
        let curTop = Infinity;
        let curBottom = -Infinity;
        let curStaffTop = Infinity;
        let nextLineNumber = null;
        let nextBottom = -Infinity;

        for (let i = 0; i < wrappers.length; i++) {
            const w = wrappers[i];
            const ln = this._extractLineClass(w.classList);
            if (ln === null) continue;

            if (ln === lineNumber) {
                const r = w.getBoundingClientRect();
                if (r.top < curTop) curTop = r.top;
                if (r.bottom > curBottom) curBottom = r.bottom;
                const staffEl = w.querySelector('.abcjs-staff');
                if (staffEl) {
                    const sr = staffEl.getBoundingClientRect();
                    if (sr.top < curStaffTop) curStaffTop = sr.top;
                }
            } else if (ln > lineNumber) {
                if (nextLineNumber === null || ln < nextLineNumber) {
                    nextLineNumber = ln;
                    nextBottom = w.getBoundingClientRect().bottom;
                } else if (ln === nextLineNumber) {
                    const r = w.getBoundingClientRect();
                    if (r.bottom > nextBottom) nextBottom = r.bottom;
                }
            }
        }

        if (!Number.isFinite(curTop) || !Number.isFinite(curBottom)) return null;

        // Account for overlaid HTML fingering diagrams sitting above the staff
        if (Number.isFinite(curStaffTop) && this.player?.fingeringManager?.hasVisibleDiagrams?.()) {
            const sampleDiagram = document.querySelector('#fingering-layer .fingering-diagram-container');
            if (sampleDiagram) {
                const diagHeight = sampleDiagram.getBoundingClientRect().height;
                const vOffset = this.player?.fingeringConfig?.verticalOffset ?? 12;
                if (diagHeight > 0) {
                    curTop = Math.min(curTop, curStaffTop - vOffset - diagHeight);
                }
            }
        }

        return {
            curTop,
            pairBottom: nextLineNumber !== null ? nextBottom : curBottom
        };
    }

    /**
     * Scroll viewport to keep note at target position using ABCJS position data
     * @param {number} top - Top position of note in SVG (pixels from top of SVG)
     * @param {number} height - Height of the note
     * @param {Array} [elements=null] - Optional ABCJS timing elements for line-aware framing
     */
    scrollToPosition(top, height, elements = null) {
        const scrollNeeded = this._computeScrollDelta(top, elements);
        if (scrollNeeded !== null) {
            window.scrollBy({
                top: scrollNeeded,
                behavior: this.scrollBehavior
            });
        }
    }

    /**
     * Whether the note that just started is the last one before playback
     * loops back to the start. Scrolling at the wrap itself puts the first
     * line on screen only once it is already sounding, too late to read; the
     * last note is usually long enough to give that reading time back.
     * @param {Object} ev - The current timing event
     * @returns {boolean} True when the view should move to the loop start now
     */
    isRepeatLeadIn(ev) {
        if (!this.player?.midiPlayer?.playbackSettings?.loopEnabled) return false;
        if (typeof ev?.milliseconds !== 'number') return false;

        const lastMs = this.getLastNoteMs();
        return typeof lastMs === 'number' && ev.milliseconds >= lastMs;
    }

    /**
     * Start time of the last note actually heard before the loop wraps. Rests
     * are skipped: a tune ending in a bar of silence should give its reading
     * time from the last sounding note, not from the pause after it.
     * @returns {number|undefined} Time in ms, or undefined when unknown
     */
    getLastNoteMs() {
        const endMs = this.player?.renderManager?.getAnchorEndMs?.();
        const limit = (typeof endMs === 'number' && !isNaN(endMs)) ? endMs : Infinity;
        if (this._cachedLastNoteLimit === limit) {
            return this._cachedLastNoteMs;
        }

        const timings = this.noteTimings || [];
        let found = undefined;
        for (let i = timings.length - 1; i >= 0; i--) {
            const timing = timings[i];
            if (timing?.milliseconds <= limit && this.isSoundingEvent(timing)) {
                found = timing.milliseconds;
                break;
            }
        }
        this._cachedLastNoteLimit = limit;
        this._cachedLastNoteMs = found;
        return found;
    }

    /**
     * Scrolls to where the next pass begins - the start anchor's note, or the
     * first note of the tune. Landing on the position the wrap would scroll to
     * anyway means the wrap itself no longer moves the page.
     */
    scrollToLoopStart() {
        this.preScrolledForRepeat = true;

        const startMs = this.player?.renderManager?.getAnchorStartMs?.();
        const from = (typeof startMs === 'number' && !isNaN(startMs)) ? startMs : 0;
        const timing = (this.noteTimings || []).find(t =>
            this.isSoundingEvent(t) && t.milliseconds >= from);

        if (timing) {
            this.scrollToPosition(timing.top, timing.height, timing.elements);
        } else {
            this.scrollToTop();
        }
    }

    /**
     * Whether a timing entry is a note being played, as opposed to a rest or
     * the end marker.
     * @param {Object} timing - An ABCJS timing entry
     * @returns {boolean} True for entries that sound a pitch and carry a position
     */
    isSoundingEvent(timing) {
        if (!timing || timing.type !== 'event' ||
            typeof timing.milliseconds !== 'number' ||
            !timing.elements || timing.elements.length === 0) {
            return false;
        }
        if (timing.midiPitches && timing.midiPitches.length > 0) return true;

        // ABCJS only hangs midiPitches on an event once the audio for the tune
        // has been built, so fall back to what was drawn: a rest says so in
        // the class of its element, a note carries abcjs-note
        return timing.elements.some(group => (group || []).some(el =>
            el?.classList?.contains('abcjs-note')));
    }

    /**
     * Handle line end event (optional optimization for pre-scrolling)
     * @param {Object} info - Line end information
     */
    handleLineEnd(info) {
        // Optional: Could implement pre-scroll when approaching end of line
        // For now, relying on per-note scrolling is sufficient
    }

    /**
     * Start timing callbacks for note highlighting (always) and auto-scroll (mobile only)
     */
    start() {
        this.preScrolledForRepeat = false;
        if (this.finishTimer) {
            clearTimeout(this.finishTimer);
            this.finishTimer = null;
        }
        if (this.timingCallbacks) {
            try {
                this.timingCallbacks.start();
                this.player?.sheetMagnifier?.onPlaybackStart();

                // Set up completion timer if we have a duration and callback
                if (this.totalDurationMs && this.onFinishedCallback) {
                    // Add a small buffer (100ms) to ensure the last note event has fired
                    this.finishTimer = setTimeout(() => {
                        this.finishTimer = null;
                        if (this.onFinishedCallback) {
                            this.onFinishedCallback();
                        }
                    }, this.totalDurationMs + 100);
                }
            } catch (error) {
                console.error('AutoScrollManager: Error starting timing callbacks:', error);
            }
        }
    }

    /**
     * Pause auto-scroll
     */
    pause() {
        // Clear the finish timer when pausing
        if (this.finishTimer) {
            clearTimeout(this.finishTimer);
            this.finishTimer = null;
        }

        if (this.timingCallbacks) {
            try {
                this.timingCallbacks.pause();
            } catch (error) {
                console.error('AutoScrollManager: Error pausing timing callbacks:', error);
            }
        }
        this.player?.sheetMagnifier?.onPlaybackPause();
    }

    /**
     * Stop and reset auto-scroll
     */
    stop() {
        // Clear the finish timer when stopping
        if (this.finishTimer) {
            clearTimeout(this.finishTimer);
            this.finishTimer = null;
        }

        if (this.timingCallbacks) {
            try {
                this.timingCallbacks.stop();
            } catch (error) {
                console.error('AutoScrollManager: Error stopping timing callbacks:', error);
            }
        }

        this._clearHighlights();

        // Reset scroll position
        this.preScrolledForRepeat = false;
        this.scrollToTop();
        this.player?.sheetMagnifier?.onPlaybackStop();
    }

    /**
     * Reset scroll position for loop restart
     */
    reset() {
        // Clear the finish timer when resetting
        if (this.finishTimer) {
            clearTimeout(this.finishTimer);
            this.finishTimer = null;
        }

        // Clear highlight
        this._clearHighlights();

        // Reset timing callbacks
        if (this.timingCallbacks) {
            try {
                this.timingCallbacks.reset();
            } catch (error) {
                console.error('AutoScrollManager: Error resetting timing callbacks:', error);
            }
        }

        // Scroll back to top, unless the last note already put the loop's
        // first line in view - scrolling again would only jog the page
        if (this.preScrolledForRepeat) {
            this.preScrolledForRepeat = false;
        } else {
            this.scrollToTop();
        }
        this.player?.sheetMagnifier?.onPlaybackReset();
    }

    /**
     * Sends note highlighting back to a position mid-flight, without stopping
     * anything. Used when looped playback wraps: the audio never pauses, so
     * neither should the timing callbacks.
     * @param {number} seconds - Position in the tune to continue from
     */
    restartAt(seconds) {
        if (!this.timingCallbacks) return;
        this.preScrolledForRepeat = false;

        // Clear highlight so the note we jump away from doesn't stay lit
        this._clearHighlights();

        try {
            // The timing callbacks stop themselves at the end of the tune;
            // only restart them when they actually ran out (starting an
            // already-running instance would double up its animation loop)
            if (!this.timingCallbacks.isRunning) {
                this.timingCallbacks.start();
            }
            this.timingCallbacks.setProgress(seconds, "seconds");
            this.player?.sheetMagnifier?.onPlaybackSeek(seconds);
        } catch (error) {
            console.error('AutoScrollManager: Error restarting timing callbacks:', error);
        }
    }

    /**
     * Scroll back to the top of the notation
     */
    scrollToTop() {
        const notation = document.getElementById('abc-notation');
        if (notation) {
            notation.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    /**
     * toggle() and setEnabled() methods removed - auto-scroll is now automatic based on screen size
     * The enabled state is managed by updateEnabledBasedOnScreenSize()
     */

    /**
     * Check if auto-scroll is currently enabled
     * @returns {boolean} Current enabled state
     */
    isEnabled() {
        return this.enabled;
    }

    /**
     * Set a callback to fire when playback completes
     * @param {Function} callback - Function to call when playback finishes
     */
    setOnFinishedCallback(callback) {
        this.onFinishedCallback = callback;
    }
}
