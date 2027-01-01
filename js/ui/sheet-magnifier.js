/**
 * Sheet-music magnifier with two live-comparable viewing modes:
 * - 'strip': fixed horizontal reading band docked beneath the control bar,
 *   keeping the active note left-of-center (~28%) for generous lookahead.
 * - 'loupe': rounded floating magnifying lens (~1.8x) that smoothly tracks
 *   the active note along the sheet music while clamping inside the viewport.
 *
 * Clones #abc-notation svg once per render/tune change (never per animation
 * frame) and drives viewBox + compositor transform updates inside rAF slaved
 * to AutoScrollManager's audio-clock timing.
 */
class SheetMagnifier {
    static SETTING = 'magnifierMode';
    static MODES = ['off', 'strip', 'loupe'];
    static STRIP_PLAYHEAD_RATIO = 0.28;
    static LOUPE_PLAYHEAD_RATIO = 0.38;
    static LOUPE_TARGET_ZOOM = 1.8;
    static STRIP_TARGET_ZOOM = 1.65;
    static MIN_ZOOM = 1.25;
    static MIN_ZOOM_FINGERING = 1.2;
    static VIEWPORT_MARGIN = 10;
    static LINE_GLIDE_SEC = 0.16;
    static SVG_NS = 'http://www.w3.org/2000/svg';
    static DEFAULT_CARD_PX_W = 21;
    static DEFAULT_CARD_PX_H_4 = 39;
    static DEFAULT_CARD_PX_H_3 = 31;

    /**
     * @param {AbcPlayer} player - Main application controller
     */
    constructor(player) {
        this.player = player;

        const saved = player?.settingsManager?.get(SheetMagnifier.SETTING);
        this.mode = SheetMagnifier.MODES.includes(saved) ? saved : 'off';

        // DOM references
        this._rootEl = null;
        this._viewportEl = null;
        this._playheadEl = null;
        this._fadeLeftEl = null;
        this._fadeRightEl = null;
        this._lineBadgeEl = null;
        this._flipBtn = null;
        this._closeBtn = null;

        // Cloned SVG & precomputed geometry (rebuilt once per render/tune change)
        this._sourceSvg = null;
        this._cloneSvg = null;
        this._viewBox = null;
        this._baseScale = 1;
        this._staves = [];
        this._stavesByLine = new Map();
        this._uniformStaffSpan = 96;
        this._sourceMeta = new Map();
        this._indexToMeta = new Map();
        this._sourceToClone = new Map();
        this._indexToClone = new Map();
        this._indexToFingeringCard = new Map();
        this._fingeringLinesByNumber = new Map();
        this._staffWrappersByLine = new Map();
        this._activeDisplayLine = null;
        this._fingeringGroup = null;
        this._hasFingering = false;
        this._cloneDirty = true;

        // Timeline built from AutoScrollManager.noteTimings
        this._timeline = [];
        this._cursorIdx = 0;

        // Highlighted elements inside the cloned SVG
        this._playingCloneEls = [];

        // Viewport size (tracked via ResizeObserver, no per-frame layout reads)
        this._boxW = 0;
        this._boxH = 0;
        this._resizeObserver = null;

        // Playback tracking & camera state
        this._tracking = false;
        this._rafId = null;
        this._lastFrameTs = 0;
        this._camVx = 0;
        this._camVy = 0;
        this._cameraInitialized = false;
        this._lastLineNumber = null;
        this._glideRemaining = 0;
        this._loupeX = 0;
        this._loupeY = 0;
        this._loupeInitialized = false;
        this._lastTarget = null;
        this._pausedMs = null;
        this._scrollRafId = null;
        this._displayedLineText = '';

        // Reduced-motion preference
        this._reducedMotionQuery = typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-reduced-motion: reduce)')
            : null;
        this._reducedMotion = Boolean(this._reducedMotionQuery?.matches);

        this._boundTick = (ts) => this._tick(ts);
        this._boundScroll = () => this._handleWindowScroll();
        this._boundResize = () => this._handleWindowResize();
    }

    /**
     * Builds the magnifier DOM shell and wires listeners.
     * Call once during AbcPlayer.init().
     */
    setup() {
        try {
            if (this._rootEl) return;

            const root = document.createElement('aside');
            root.id = 'sheet-magnifier';
            root.className = 'sheet-magnifier';
            root.setAttribute('aria-label', 'Sheet music magnifier');
            root.hidden = true;

            const viewport = document.createElement('div');
            viewport.className = 'magnifier-viewport';

            const playhead = document.createElement('div');
            playhead.className = 'magnifier-playhead';
            playhead.setAttribute('aria-hidden', 'true');

            const fadeLeft = document.createElement('div');
            fadeLeft.className = 'magnifier-edge-fade magnifier-edge-fade-left';
            fadeLeft.setAttribute('aria-hidden', 'true');

            const fadeRight = document.createElement('div');
            fadeRight.className = 'magnifier-edge-fade magnifier-edge-fade-right';
            fadeRight.setAttribute('aria-hidden', 'true');

            viewport.append(playhead, fadeLeft, fadeRight);

            const hud = document.createElement('div');
            hud.className = 'magnifier-hud';
            hud.setAttribute('aria-hidden', 'true');
            const lineBadge = document.createElement('span');
            lineBadge.className = 'magnifier-line-badge';
            hud.appendChild(lineBadge);

            const actions = document.createElement('div');
            actions.className = 'magnifier-actions';

            const flipBtn = document.createElement('button');
            flipBtn.type = 'button';
            flipBtn.className = 'magnifier-action-btn magnifier-mode-flip';
            flipBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const next = this.mode === 'strip' ? 'loupe' : 'strip';
                this.setMode(next);
            });

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'magnifier-action-btn magnifier-close-btn';
            closeBtn.textContent = '×';
            closeBtn.setAttribute('aria-label', 'Close magnifier');
            closeBtn.title = 'Close magnifier';
            closeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.setMode('off');
            });

            actions.append(flipBtn, closeBtn);
            root.append(viewport, hud, actions);
            document.body.appendChild(root);

            this._rootEl = root;
            this._viewportEl = viewport;
            this._playheadEl = playhead;
            this._fadeLeftEl = fadeLeft;
            this._fadeRightEl = fadeRight;
            this._lineBadgeEl = lineBadge;
            this._flipBtn = flipBtn;
            this._closeBtn = closeBtn;

            if (typeof ResizeObserver === 'function') {
                this._resizeObserver = new ResizeObserver((entries) => {
                    const entry = entries[0];
                    if (!entry) return;
                    const rect = entry.contentRect;
                    if (rect.width > 0 && rect.height > 0) {
                        this._boxW = rect.width;
                        this._boxH = rect.height;
                        this._syncStripHeightVar();
                        if (this.mode !== 'off' && !this._tracking && this._lastTarget) {
                            this._applyCamera(this._lastTarget, 0, true);
                        }
                    }
                });
                this._resizeObserver.observe(viewport);
            }

            if (this._reducedMotionQuery) {
                const onMotionChange = (e) => {
                    this._reducedMotion = Boolean(e.matches);
                };
                if (typeof this._reducedMotionQuery.addEventListener === 'function') {
                    this._reducedMotionQuery.addEventListener('change', onMotionChange);
                } else if (typeof this._reducedMotionQuery.addListener === 'function') {
                    this._reducedMotionQuery.addListener(onMotionChange);
                }
            }

            window.addEventListener('scroll', this._boundScroll, { passive: true });
            window.addEventListener('resize', this._boundResize, { passive: true });

            this._applyModeState({ fromSetup: true });
        } catch (error) {
            console.error('SheetMagnifier: setup failed:', error);
        }
    }

    /**
     * Switches the magnifier mode and persists it to SettingsManager.
     * @param {'off'|'strip'|'loupe'} mode - Target visualization mode
     * @returns {'off'|'strip'|'loupe'} Active mode
     */
    setMode(mode) {
        const next = SheetMagnifier.MODES.includes(mode) ? mode : 'off';
        if (next === this.mode && this._rootEl && (next === 'off' ? this._rootEl.hidden : !this._rootEl.hidden)) {
            this.updateControlsUI();
            return this.mode;
        }

        const prev = this.mode;
        this.mode = next;
        this.player?.settingsManager?.set(SheetMagnifier.SETTING, next);

        // Reset camera interpolation when flipping between strip and loupe
        this._cameraInitialized = false;
        this._loupeInitialized = false;
        this._glideRemaining = 0;

        this._applyModeState({ prevMode: prev });
        return this.mode;
    }

    /**
     * Cycles through Off → Strip → Loupe → Off.
     * @returns {'off'|'strip'|'loupe'} New active mode
     */
    cycleMode() {
        const idx = SheetMagnifier.MODES.indexOf(this.mode);
        const next = SheetMagnifier.MODES[(idx + 1) % SheetMagnifier.MODES.length];
        return this.setMode(next);
    }

    /**
     * Returns the current mode ('off', 'strip', or 'loupe').
     * @returns {'off'|'strip'|'loupe'}
     */
    getMode() {
        return this.mode;
    }

    /**
     * Returns the viewport Y coordinate occupied at the top by the docked
     * reading strip (0 when strip mode is inactive), so AutoScrollManager
     * keeps the underlying score visible below the strip.
     * @returns {number} Pixels from top of viewport
     */
    getTopObstructionHeight() {
        if (this.mode !== 'strip' || !this._rootEl || this._rootEl.hidden) {
            return 0;
        }
        const rect = this._rootEl.getBoundingClientRect();
        return rect.height > 0 ? rect.bottom : 0;
    }

    /**
     * Called by RenderManager after the score SVG, key-sig highlights, and
     * notehead bubbles finish rendering.
     */
    onRender() {
        this._cloneDirty = true;
        this._cameraInitialized = false;
        this._loupeInitialized = false;
        this._lastLineNumber = null;
        this._pausedMs = null;
        this._lastTarget = null;
        this._clearCloneHighlights();

        if (this.mode === 'off') {
            this._clearCloneState();
            return;
        }

        if (this._rebuildClone()) {
            this._measureViewportBox();
            this._syncStripHeightVar();
            this._syncToCurrentPlaybackOrStart(true);
        }
    }

    /**
     * Re-clones the score SVG when non-render updates mutate SVG children
     * (e.g. notehead bubbles on mark change or fingering display refresh).
     */
    refreshClone() {
        if (this.mode === 'off') {
            this._cloneDirty = true;
            return;
        }
        const prevTarget = this._lastTarget;
        if (this._rebuildClone()) {
            this._measureViewportBox();
            this._syncStripHeightVar();
            if (prevTarget) {
                const staff = this._stavesByLine.get(prevTarget.lineNumber) || this._staves[0];
                if (staff) {
                    const updated = { ...prevTarget, staff };
                    this._lastTarget = updated;
                    this._applyCamera(updated, 0, true);
                    return;
                }
            }
            this._syncToCurrentPlaybackOrStart(true);
        }
    }

    /**
     * Refreshes only the mirrored SVG fingering diagrams inside the cloned SVG
     * (and updates Strip/Loupe vertical framing) without re-cloning the score.
     */
    refreshFingering() {
        if (this.mode === 'off') {
            this._cloneDirty = true;
            return;
        }
        if (this._cloneDirty || !this._cloneSvg) {
            this.refreshClone();
            return;
        }
        try {
            this._syncFingeringLayer();
            this._syncCurrentlyPlaying();
            this._measureViewportBox();
            this._syncStripHeightVar();
            if (this._lastTarget) {
                const staff = this._stavesByLine.get(this._lastTarget.lineNumber) || this._staves[0];
                if (staff) {
                    this._lastTarget = { ...this._lastTarget, staff };
                    this._applyCamera(this._lastTarget, 0, true);
                    return;
                }
            }
            this._syncToCurrentPlaybackOrStart(true);
        } catch (error) {
            console.error('SheetMagnifier: refreshFingering failed:', error);
        }
    }

    /**
     * Lightweight O(N) sync of dynamic note classes (key-sig blue, scale-fit
     * green/gray) from the live score SVG into the cloned SVG without cloning.
     */
    syncNoteClasses() {
        if (this.mode === 'off' || !this._sourceToClone || this._sourceToClone.size === 0) return;

        const syncedClasses = [
            'keysig-affected',
            'scale-changed',
            'scale-outside',
            'scale-chord-change',
            'scale-chord-home'
        ];

        try {
            this._sourceToClone.forEach((cloneEl, srcEl) => {
                if (!srcEl.isConnected) return;
                for (let i = 0; i < syncedClasses.length; i++) {
                    const cls = syncedClasses[i];
                    const has = srcEl.classList.contains(cls);
                    if (cloneEl.classList.contains(cls) !== has) {
                        cloneEl.classList.toggle(cls, has);
                    }
                }
            });
        } catch (error) {
            console.error('SheetMagnifier: syncNoteClasses failed:', error);
        }
    }

    /**
     * Called by AutoScrollManager.init() whenever noteTimings are rebuilt
     * (new tune, tempo change, backing switch).
     * @param {Array} noteTimings - ABCJS timing entries
     */
    onTimingsUpdated(noteTimings) {
        if (this.mode === 'off') return;
        if (this._cloneDirty || !this._cloneSvg) {
            if (!this._rebuildClone()) return;
        } else {
            this._rebuildTimeline(noteTimings);
        }
        if (!this._tracking) {
            this._parkAtStart(true);
        }
    }

    /**
     * Called by AutoScrollManager.handleNoteEvent(ev) on every note event.
     * Updates the mirrored highlight and locks the timeline cursor.
     * @param {Object} ev - ABCJS timing event
     */
    onNoteEvent(ev) {
        if (this.mode === 'off' || !ev) return;

        try {
            if (this._cloneDirty || !this._cloneSvg) {
                if (!this._rebuildClone()) return;
            }

            this._highlightFromEvent(ev);

            if (typeof ev.milliseconds === 'number') {
                this._pausedMs = ev.milliseconds;
                const target = this._samplePositionAtMs(ev.milliseconds, ev);
                if (target) {
                    this._lastTarget = target;
                    if (!this._tracking) {
                        this._applyCamera(target, 0, true);
                    }
                }
            }
        } catch (error) {
            console.error('SheetMagnifier: onNoteEvent failed:', error);
        }
    }

    /**
     * Called by AutoScrollManager.start() when playback starts or resumes.
     */
    onPlaybackStart() {
        if (this.mode === 'off') return;
        if (this._cloneDirty || !this._cloneSvg) {
            if (!this._rebuildClone()) return;
        } else if (!this._timeline.length && this.player?.autoScrollManager?.noteTimings?.length) {
            this._rebuildTimeline();
        }
        this._pausedMs = null;
        this._startTrackingLoop();
    }

    /**
     * Called by AutoScrollManager.pause() when playback pauses.
     */
    onPlaybackPause() {
        const nowMs = this._getCurrentTimeMs();
        if (nowMs !== null) {
            this._pausedMs = nowMs;
        }
        this._stopTrackingLoop();
    }

    /**
     * Called by AutoScrollManager.stop() when playback stops completely.
     */
    onPlaybackStop() {
        this._stopTrackingLoop();
        this._pausedMs = null;
        this._clearCloneHighlights();
        if (this.mode !== 'off' && this._cloneSvg) {
            this._parkAtStart(true);
        }
    }

    /**
     * Called by AutoScrollManager.reset() on fallback loop restart.
     */
    onPlaybackReset() {
        this._clearCloneHighlights();
        this._cursorIdx = 0;
        this._pausedMs = null;
        if (this.mode !== 'off' && this._cloneSvg) {
            this._parkAtStart(false);
        }
    }

    /**
     * Called on seamless loop wrap or tap-to-seek.
     * @param {number} seconds - New playback position in seconds
     */
    onPlaybackSeek(seconds) {
        if (this.mode === 'off') return;
        if (this._cloneDirty || !this._cloneSvg) {
            if (!this._rebuildClone()) return;
        }
        this._clearCloneHighlights();
        const ms = typeof seconds === 'number' && !Number.isNaN(seconds) ? seconds * 1000 : 0;
        this._pausedMs = ms;
        const target = this._samplePositionAtMs(ms);
        if (target) {
            this._lastTarget = target;
            this._applyCamera(target, 0, true);
        }
        this._startTrackingLoop();
    }

    /**
     * Called when MidiPlayer's play state changes (covers natural song end).
     */
    onPlayStateChange() {
        if (this.mode === 'off') return;
        const midi = this.player?.midiPlayer;
        const tc = this.player?.autoScrollManager?.timingCallbacks;
        const paused = Boolean(tc?.isPaused || typeof midi?.midiPlayer?.pausedTimeSec === 'number');
        const running = Boolean(midi?.isPlaying || midi?.midiPlayer?.isRunning || (tc?.isRunning && !tc?.isPaused));
        if (!running && !paused && this._tracking) {
            this._stopTrackingLoop();
            this._clearCloneHighlights();
            this._parkAtStart(true);
        }
    }

    /**
     * Called when the control bar moves (top <-> left) or hides/shows.
     */
    onLayoutChange() {
        if (this.mode === 'off' || !this._rootEl) return;
        requestAnimationFrame(() => {
            if (this.mode === 'off') return;
            this._measureViewportBox();
            this._syncStripHeightVar();
            this._updateBaseScale();
            if (this._lastTarget) {
                this._applyCamera(this._lastTarget, 0, true);
            }
        });
    }

    /**
     * Syncs the active/aria-pressed states of the More-overlay segmented
     * control and the magnifier's own mode-flip button.
     */
    updateControlsUI() {
        const control = document.getElementById('magnifier-control');
        if (control) {
            control.querySelectorAll('button[data-magnifier-mode]').forEach((btn) => {
                const selected = btn.dataset.magnifierMode === this.mode;
                btn.classList.toggle('active', selected);
                btn.setAttribute('aria-pressed', String(selected));
            });
        }

        if (this._flipBtn) {
            const toLoupe = this.mode === 'strip';
            this._flipBtn.textContent = toLoupe ? 'Loupe' : 'Strip';
            this._flipBtn.title = toLoupe
                ? 'Switch to floating Loupe mode'
                : 'Switch to docked Strip mode';
            this._flipBtn.setAttribute('aria-label', this._flipBtn.title);
        }
    }

    /* =====================================================================
       Internal state & DOM synchronization
       ===================================================================== */

    /**
     * Applies body classes, visibility, SVG cloning, and tracking state for
     * the current mode.
     * @param {Object} [options={}]
     * @private
     */
    _applyModeState(options = {}) {
        const isOff = this.mode === 'off';
        const isStrip = this.mode === 'strip';
        const isLoupe = this.mode === 'loupe';

        document.body.classList.toggle('magnifier-active', !isOff);
        document.body.classList.toggle('magnifier-strip-active', isStrip);
        document.body.classList.toggle('magnifier-loupe-active', isLoupe);

        if (this._rootEl) {
            this._rootEl.hidden = isOff;
            if (!isOff) {
                this._rootEl.dataset.mode = this.mode;
            } else {
                delete this._rootEl.dataset.mode;
            }
            // Clear floating transform when switching away from loupe
            if (!isLoupe) {
                this._rootEl.style.transform = '';
            }
        }

        this.updateControlsUI();

        if (isOff) {
            this._stopTrackingLoop();
            this._clearCloneHighlights();
            document.documentElement.style.removeProperty('--magnifier-strip-height-live');
            if (!options.fromSetup && options.prevMode === 'strip') {
                this.player?.mobileUI?.notifyLayoutChanged?.();
            }
            return;
        }

        if (this._cloneDirty || !this._cloneSvg) {
            this._rebuildClone();
        } else {
            this._updateBaseScale();
            if (!this._timeline.length && this.player?.autoScrollManager?.noteTimings?.length) {
                this._rebuildTimeline();
            }
            this._syncFingeringLayer();
            this._syncCurrentlyPlaying();
        }

        this._measureViewportBox();
        this._syncStripHeightVar();
        this._syncToCurrentPlaybackOrStart(true);

        if (!options.fromSetup && (isStrip || options.prevMode === 'strip')) {
            this.player?.mobileUI?.notifyLayoutChanged?.();
        }
    }

    /**
     * Updates the CSS custom property tracking the live rendered strip height
     * so scroll offsets match exact strip dimensions.
     * @private
     */
    _syncStripHeightVar() {
        if (this.mode !== 'strip' || !this._rootEl || this._rootEl.hidden) return;
        const h = Math.ceil(this._rootEl.getBoundingClientRect().height);
        if (h > 0) {
            document.documentElement.style.setProperty('--magnifier-strip-height-live', `${h}px`);
        }
    }

    /**
     * Measures the magnifier viewport dimensions in CSS pixels.
     * @private
     */
    _measureViewportBox() {
        if (!this._viewportEl || this._rootEl?.hidden) return;
        const rect = this._viewportEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            this._boxW = rect.width;
            this._boxH = rect.height;
        }
    }

    /**
     * Updates the live CSS-pixel-per-SVG-unit scale of the source score SVG.
     * @private
     */
    _updateBaseScale() {
        if (!this._sourceSvg || !this._sourceSvg.isConnected || !this._viewBox || this._viewBox.width <= 0) {
            return;
        }
        const rect = this._sourceSvg.getBoundingClientRect();
        if (rect.width > 0) {
            this._baseScale = rect.width / this._viewBox.width;
        }
    }

    /**
     * Clears cached clone structures.
     * @private
     */
    _clearCloneState() {
        this._sourceSvg = null;
        this._cloneSvg = null;
        this._viewBox = null;
        this._staves = [];
        this._stavesByLine.clear();
        this._sourceMeta.clear();
        this._indexToMeta.clear();
        this._sourceToClone.clear();
        this._indexToClone.clear();
        this._indexToFingeringCard.clear();
        this._fingeringLinesByNumber.clear();
        this._staffWrappersByLine.clear();
        this._activeDisplayLine = null;
        this._fingeringGroup = null;
        this._hasFingering = false;
        this._rootEl?.classList.remove('has-fingering');
        this._timeline = [];
        this._cursorIdx = 0;
        this._playingCloneEls = [];
        if (this._viewportEl) {
            this._viewportEl.replaceChildren(this._playheadEl, this._fadeLeftEl, this._fadeRightEl);
        }
    }

    /**
     * Clones #abc-notation svg once and precomputes all staff & note geometry
     * in a single read-before-write pass.
     * @returns {boolean} True when a valid clone was built
     * @private
     */
    _rebuildClone() {
        this._clearCloneState();
        if (this.mode === 'off' || !this._viewportEl) return false;

        const sourceSvg = document.querySelector('#abc-notation svg');
        if (!sourceSvg || !sourceSvg.isConnected) return false;

        try {
            // Phase 1: Pure READ pass against the live source SVG
            const vb = this._readViewBox(sourceSvg);
            if (!vb || vb.width <= 0 || vb.height <= 0) return false;

            const svgRect = sourceSvg.getBoundingClientRect();
            this._sourceSvg = sourceSvg;
            this._viewBox = vb;
            this._baseScale = (svgRect.width > 0 && vb.width > 0)
                ? (svgRect.width / vb.width)
                : 1;

            const selector = '.abcjs-note, .abcjs-rest, [data-index]';
            const srcEls = Array.from(sourceSvg.querySelectorAll(selector));
            const srcMeta = new Map();
            const indexToMeta = new Map();
            const lineFirstX = new Map();
            const lineLastX = new Map();
            const highHeadTopByLine = new Map();
            const lowNoteBottomByLine = new Map();

            for (let i = 0; i < srcEls.length; i++) {
                const el = srcEls[i];
                const meta = this._measureElementMeta(el);
                if (!meta) continue;
                srcMeta.set(el, meta);
                const isNote = el.classList.contains('abcjs-note');
                const isRest = el.classList.contains('abcjs-rest');
                if (meta.dataIndex !== null && (isNote || !indexToMeta.has(meta.dataIndex))) {
                    indexToMeta.set(meta.dataIndex, meta);
                }
                if (meta.lineNumber !== null) {
                    const prevFirst = lineFirstX.get(meta.lineNumber);
                    if (prevFirst === undefined || meta.cx < prevFirst) {
                        lineFirstX.set(meta.lineNumber, meta.cx);
                    }
                    const prevLast = lineLastX.get(meta.lineNumber);
                    if (prevLast === undefined || meta.cx > prevLast) {
                        lineLastX.set(meta.lineNumber, meta.cx);
                    }
                    if (isNote && typeof meta.top === 'number') {
                        const prevTop = highHeadTopByLine.get(meta.lineNumber);
                        if (prevTop === undefined || meta.top < prevTop) {
                            highHeadTopByLine.set(meta.lineNumber, meta.top);
                        }
                    }
                    if ((isNote || isRest) && typeof meta.fullBottom === 'number') {
                        const prevBottom = lowNoteBottomByLine.get(meta.lineNumber);
                        if (prevBottom === undefined || meta.fullBottom > prevBottom) {
                            lowNoteBottomByLine.set(meta.lineNumber, meta.fullBottom);
                        }
                    }
                }
            }
            this._sourceMeta = srcMeta;
            this._indexToMeta = indexToMeta;

            // Measure chord-symbol tops per line in the same pure READ pass
            const chordTopByLine = new Map();
            const chordEls = sourceSvg.querySelectorAll('.abcjs-chord');
            for (let i = 0; i < chordEls.length; i++) {
                const ch = chordEls[i];
                const lineNum = this._extractLineNumber(ch)
                    ?? this._extractLineNumber(ch.closest('[class*="abcjs-l"]'));
                if (lineNum === null) continue;
                try {
                    const cb = ch.getBBox();
                    if (cb && cb.height > 0) {
                        const prev = chordTopByLine.get(lineNum);
                        if (prev === undefined || cb.y < prev) {
                            chordTopByLine.set(lineNum, cb.y);
                        }
                    }
                } catch (e) { /* detached element */ }
            }

            const staves = this._measureStaves(sourceSvg, vb, lineFirstX, lineLastX, chordTopByLine, highHeadTopByLine, lowNoteBottomByLine);
            if (!staves.length) return false;
            this._staves = staves;
            this._stavesByLine = new Map(staves.map((s) => [s.lineNumber, s]));
            this._computeUniformStaffSpan();

            // Phase 2: Pure WRITE pass — clone once and mount
            const clone = sourceSvg.cloneNode(true);
            clone.classList.add('magnifier-svg');
            clone.setAttribute('aria-hidden', 'true');
            clone.setAttribute('focusable', 'false');
            clone.removeAttribute('id');
            clone.removeAttribute('width');
            clone.removeAttribute('height');
            clone.removeAttribute('style');
            clone.setAttribute('preserveAspectRatio', 'xMidYMid meet');

            // Remove duplicate IDs outside <defs> so document IDs stay unique
            const defs = clone.querySelector('defs');
            clone.querySelectorAll('[id]').forEach((node) => {
                if (!defs || !defs.contains(node)) {
                    node.removeAttribute('id');
                }
            });

            // Never leak live .playing class onto the clone (we manage .magnifier-playing)
            clone.querySelectorAll('.playing').forEach((node) => {
                node.classList.remove('playing');
            });

            const cloneEls = Array.from(clone.querySelectorAll(selector));
            const len = Math.min(srcEls.length, cloneEls.length);
            for (let i = 0; i < len; i++) {
                this._sourceToClone.set(srcEls[i], cloneEls[i]);
                const dataIdx = srcEls[i].getAttribute('data-index');
                if (dataIdx !== null && !this._indexToClone.has(dataIdx)) {
                    this._indexToClone.set(dataIdx, cloneEls[i]);
                }
            }

            this._cloneSvg = clone;
            // Index staff wrappers by line number so only the active staff line renders
            // inside the magnifier (prevents adjacent lines/stems/chords peeking in).
            const cloneWrappers = clone.querySelectorAll('.abcjs-staff-wrapper');
            for (let i = 0; i < cloneWrappers.length; i++) {
                const w = cloneWrappers[i];
                const lineNum = this._extractLineNumber(w);
                if (lineNum === null) continue;
                if (!this._staffWrappersByLine.has(lineNum)) {
                    this._staffWrappersByLine.set(lineNum, []);
                }
                this._staffWrappersByLine.get(lineNum).push(w);
            }
            if (this._staffWrappersByLine.size > 0) {
                clone.classList.add('magnifier-line-isolated');
            }

            // Place playhead before clone so opaque fingering cards stay clean while the
            // vertical guide line remains visible over the transparent staff area.
            this._viewportEl.replaceChildren(this._playheadEl, clone, this._fadeLeftEl, this._fadeRightEl);
            this._cloneDirty = false;

            this._syncFingeringLayer();
            this._rebuildTimeline();
            this._syncCurrentlyPlaying();
            return true;
        } catch (error) {
            console.error('SheetMagnifier: error cloning SVG:', error);
            return false;
        }
    }

    /**
     * Extracts the SVG viewBox in user units.
     * @param {SVGSVGElement} svg
     * @returns {{x: number, y: number, width: number, height: number}|null}
     * @private
     */
    _readViewBox(svg) {
        const vbAttr = svg.getAttribute('viewBox');
        if (vbAttr) {
            const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
            if (parts.length === 4 && parts.every((n) => !Number.isNaN(n))) {
                return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
            }
        }
        const vbObj = svg.viewBox?.baseVal;
        if (vbObj && vbObj.width > 0 && vbObj.height > 0) {
            return { x: vbObj.x, y: vbObj.y, width: vbObj.width, height: vbObj.height };
        }
        try {
            const bbox = svg.getBBox();
            if (bbox.width > 0 && bbox.height > 0) {
                return { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height };
            }
        } catch (e) { /* detached SVG */ }
        return null;
    }

    /**
     * Extracts the abcjs staff line number (`abcjs-lN`) from an element's classList.
     * @param {Element|null} el
     * @returns {number|null}
     * @private
     */
    _extractLineNumber(el) {
        if (!el || !el.classList) return null;
        for (let i = 0; i < el.classList.length; i++) {
            const cls = el.classList[i];
            if (cls.startsWith('abcjs-l')) {
                const parsed = parseInt(cls.slice(7), 10);
                if (!Number.isNaN(parsed)) return parsed;
            }
        }
        return null;
    }

    /**
     * Measures a note/rest element's notehead center and staff line index in
     * SVG user coordinates.
     * @param {Element} el
     * @returns {{cx: number, cy: number, top: number, lineNumber: number|null, dataIndex: string|null}|null}
     * @private
     */
    _measureElementMeta(el) {
        try {
            const head = el.querySelector('.abcjs-notehead') || el;
            const bbox = head.getBBox();
            if (!bbox || (bbox.width === 0 && bbox.height === 0)) return null;

            let fullBottom = bbox.y + bbox.height;
            if (head !== el) {
                const fullBox = el.getBBox();
                if (fullBox && fullBox.height > 0) {
                    fullBottom = Math.max(fullBottom, fullBox.y + fullBox.height);
                }
            }

            return {
                cx: bbox.x + bbox.width / 2,
                cy: bbox.y + bbox.height / 2,
                top: bbox.y,
                fullBottom,
                lineNumber: this._extractLineNumber(el),
                dataIndex: el.getAttribute('data-index')
            };
        } catch (e) {
            return null;
        }
    }

    /**
     * Measures every staff line's vertical and horizontal geometry in SVG user
     * units so vertical framing stays rock-steady while playing across a line.
     * @param {SVGSVGElement} sourceSvg
     * @param {{x: number, y: number, width: number, height: number}} vb
     * @param {Map<number, number>} lineFirstX
     * @param {Map<number, number>} lineLastX
     * @param {Map<number, number>} chordTopByLine
     * @param {Map<number, number>} highHeadTopByLine
     * @param {Map<number, number>} lowNoteBottomByLine
     * @returns {Array<Object>}
     * @private
     */
    _measureStaves(sourceSvg, vb, lineFirstX, lineLastX, chordTopByLine, highHeadTopByLine, lowNoteBottomByLine) {
        const staffEls = Array.from(sourceSvg.querySelectorAll('.abcjs-staff'));
        const byLine = new Map();

        for (let i = 0; i < staffEls.length; i++) {
            const staffEl = staffEls[i];
            const parsedLine = this._extractLineNumber(staffEl);
            const lineNumber = parsedLine !== null ? parsedLine : i;

            let staffBox;
            try {
                staffBox = staffEl.getBBox();
            } catch (e) {
                continue;
            }
            if (!staffBox || staffBox.width <= 0) continue;

            // Merge if multiple staves belong to the same line (e.g., grand staff)
            const existing = byLine.get(lineNumber);
            if (existing) {
                const left = Math.min(existing.staffLeft, staffBox.x);
                const right = Math.max(existing.staffRight, staffBox.x + staffBox.width);
                const top = Math.min(existing.staffTop, staffBox.y);
                const bottom = Math.max(existing.staffBottom, staffBox.y + staffBox.height);
                existing.staffLeft = left;
                existing.staffRight = right;
                existing.staffTop = top;
                existing.staffBottom = bottom;
                continue;
            }

            let wrapperBox = null;
            const wrapper = staffEl.closest('.abcjs-staff-wrapper');
            if (wrapper) {
                try {
                    wrapperBox = wrapper.getBBox();
                } catch (e) {
                    wrapperBox = null;
                }
            }

            byLine.set(lineNumber, {
                lineNumber,
                staffLeft: staffBox.x,
                staffRight: staffBox.x + staffBox.width,
                staffTop: staffBox.y,
                staffBottom: staffBox.y + staffBox.height,
                wrapperBox
            });
        }

        const staves = Array.from(byLine.values()).sort((a, b) => a.lineNumber - b.lineNumber);

        for (let i = 0; i < staves.length; i++) {
            const s = staves[i];
            // Slightly more top headroom than bottom so chord symbols sit
            // comfortably clear of the top-corner HUD / action pill
            const padTop = 38;
            const padBottom = 18;
            const maxAbove = 48;
            const maxBelow = 32;

            let top = s.staffTop - padTop;
            let bottom = s.staffBottom + padBottom;
            if (s.wrapperBox && s.wrapperBox.height > 0) {
                top = Math.min(top, Math.max(s.staffTop - maxAbove, s.wrapperBox.y - 8));
                bottom = Math.max(bottom, Math.min(s.staffBottom + maxBelow, s.wrapperBox.y + s.wrapperBox.height + 4));
            }

            s.baseContentTop = Math.max(vb.y - 8, top);
            s.baseContentBottom = Math.min(vb.y + vb.height + 8, bottom);
            s.baseCenterY = (s.baseContentTop + s.baseContentBottom) / 2;
            s.baseSpanH = Math.max(72, s.baseContentBottom - s.baseContentTop);
            s.chordTop = chordTopByLine?.get(s.lineNumber) ?? null;
            s.highHeadTop = highHeadTopByLine?.get(s.lineNumber) ?? null;
            s.lowNoteBottom = lowNoteBottomByLine?.get(s.lineNumber) ?? null;

            s.contentTop = s.baseContentTop;
            s.contentBottom = s.baseContentBottom;
            s.centerY = s.baseCenterY;
            s.spanH = s.baseSpanH;
            s.firstNoteX = lineFirstX.get(s.lineNumber) ?? (s.staffLeft + Math.min(80, (s.staffRight - s.staffLeft) * 0.15));
            s.lastNoteX = lineLastX.get(s.lineNumber) ?? (s.staffRight - 20);
            s.index = i;
        }

        return staves;
    }

    /**
     * Picks one uniform vertical span across all staff lines of the current
     * tune so magnification never pumps bigger/smaller across line breaks.
     * @private
     */
    _computeUniformStaffSpan() {
        if (!this._staves.length) {
            this._uniformStaffSpan = this._hasFingering ? 120 : 96;
            return;
        }
        let maxSpan = 0;
        for (let i = 0; i < this._staves.length; i++) {
            if (this._staves[i].spanH > maxSpan) {
                maxSpan = this._staves[i].spanH;
            }
        }
        if (this._hasFingering) {
            this._uniformStaffSpan = Math.max(105, Math.min(148, maxSpan));
        } else {
            // Cap so unusually tall annotations never shrink magnification too far
            this._uniformStaffSpan = Math.max(80, Math.min(96, maxSpan));
        }
    }

    /**
     * Mirrors visible fingering diagrams from #fingering-layer into pure SVG
     * inside this._cloneSvg (aligned to notehead X in SVG user coordinates).
     * Runs once per render/toggle/mark-change — zero per-frame DOM work.
     * @private
     */
    _syncFingeringLayer() {
        if (this._fingeringGroup) {
            this._fingeringGroup.remove();
            this._fingeringGroup = null;
        }
        this._indexToFingeringCard.clear();
        this._fingeringLinesByNumber.clear();

        if (!this._cloneSvg || !this._staves.length) {
            this._hasFingering = false;
            this._rootEl?.classList.remove('has-fingering');
            return;
        }

        const liveDiagrams = document.querySelectorAll('#fingering-layer .fingering-diagram-container');
        let origCardPxW = 0;
        let origCardPxH = 0;
        if (liveDiagrams.length > 0) {
            const firstRect = liveDiagrams[0].getBoundingClientRect();
            if (firstRect.width > 0 && firstRect.height > 0) {
                origCardPxW = firstRect.width;
                origCardPxH = firstRect.height;
            }
        }
        const byLine = new Map();
        let totalCount = 0;
        let maxRows = 4;

        for (let i = 0; i < liveDiagrams.length; i++) {
            const el = liveDiagrams[i];
            const noteIdx = el.getAttribute('data-note-index');
            if (!noteIdx) continue;
            const meta = this._indexToMeta.get(noteIdx);
            if (!meta) continue;

            const cols = el.querySelectorAll('.fingering-hand-column');
            if (cols.length < 2) continue;
            const readCol = (col) => Array.from(col.querySelectorAll('.fingering-hole')).map((h) => {
                if (h.classList.contains('closed')) return 'c';
                if (h.classList.contains('half-hole')) return 'p';
                return 'o';
            });
            const left = readCol(cols[0]);
            const right = readCol(cols[1]);
            if (!left.length && !right.length) continue;

            const rows = Math.max(left.length, right.length);
            if (totalCount === 0 || rows > maxRows) maxRows = rows;

            const lineNumber = meta.lineNumber !== null
                ? meta.lineNumber
                : this._findNearestLine(meta.cy);

            if (!byLine.has(lineNumber)) byLine.set(lineNumber, []);
            byLine.get(lineNumber).push({
                noteIdx,
                cx: meta.cx,
                left,
                right,
                state: el.getAttribute('data-state') || 'neutral',
                isDiff: el.classList.contains('baroque-diff')
            });
            totalCount++;
        }

        if (totalCount === 0) {
            this._hasFingering = false;
            this._rootEl?.classList.remove('has-fingering');
            for (let i = 0; i < this._staves.length; i++) {
                const s = this._staves[i];
                s.contentTop = s.baseContentTop;
                s.contentBottom = s.baseContentBottom;
                s.centerY = s.baseCenterY;
                s.spanH = s.baseSpanH;
            }
            this._computeUniformStaffSpan();
            return;
        }

        this._hasFingering = true;
        this._rootEl?.classList.add('has-fingering');

        const isDizi = this.player?.fingeringManager?.currentFingeringSystem === 'diziD';
        const fallbackH = maxRows <= 3
            ? SheetMagnifier.DEFAULT_CARD_PX_H_3
            : SheetMagnifier.DEFAULT_CARD_PX_H_4;
        const targetPxW = origCardPxW > 0 ? origCardPxW : SheetMagnifier.DEFAULT_CARD_PX_W;
        const targetPxH = origCardPxH > 0 ? origCardPxH : fallbackH;

        // Size cards in SVG user units to match 1:1 with the live #fingering-layer
        // cards at baseScale, so the magnifier's viewBox zoom enlarges fingering
        // diagrams at the exact same magnification ratio as the musical notes.
        const liveBaseScale = this._baseScale > 0 ? this._baseScale : 1;
        const cardBaseScale = Math.max(0.82, liveBaseScale);
        const cardW = targetPxW / cardBaseScale;
        const cardH = targetPxH / cardBaseScale;
        const holeR = cardW * 0.128;
        const padX = cardW * 0.135;
        const padY = cardH * 0.095;
        const colStep = Math.max(holeR * 2.2, cardW - 2 * padX - 2 * holeR);
        const rowStep = maxRows > 1
            ? Math.max(holeR * 2.1, (cardH - 2 * padY - 2 * holeR) / (maxRows - 1))
            : 0;
        const cardMetrics = { cardW, cardH, holeR, padX, padY, colStep, rowStep };

        // Place diagrams cleanly above chords/high notes and crop bottom tightly
        // to the actual notes/stems so both notes and diagrams stay generously magnified.
        for (let i = 0; i < this._staves.length; i++) {
            const s = this._staves[i];
            let bottomY = s.staffTop - 13;
            if (s.chordTop !== null) {
                bottomY = Math.min(bottomY, Math.max(s.staffTop - 44, s.chordTop - 2.5));
            }
            if (s.highHeadTop !== null) {
                bottomY = Math.min(bottomY, Math.max(s.staffTop - 32, s.highHeadTop - 4));
            }
            const topY = bottomY - cardH;
            s.diagramBottomY = bottomY;
            s.diagramTopY = topY;

            const tightBottom = s.lowNoteBottom !== null
                ? Math.max(s.staffBottom + 14, Math.min(s.staffBottom + 24, s.lowNoteBottom + 5))
                : Math.min(s.baseContentBottom, s.staffBottom + 20);
            s.contentTop = topY - 5;
            s.contentBottom = Math.min(this._viewBox.y + this._viewBox.height + 8, tightBottom);
            s.centerY = (s.contentTop + s.contentBottom) / 2;
            s.spanH = Math.max(100, s.contentBottom - s.contentTop);
        }
        this._computeUniformStaffSpan();

        const layer = document.createElementNS(SheetMagnifier.SVG_NS, 'g');
        layer.setAttribute('class', 'magnifier-fingering-layer');
        layer.setAttribute('aria-hidden', 'true');

        for (let i = 0; i < this._staves.length; i++) {
            const s = this._staves[i];
            const items = byLine.get(s.lineNumber);
            if (!items || !items.length) continue;

            items.sort((a, b) => a.cx - b.cx);

            const lineGroup = document.createElementNS(SheetMagnifier.SVG_NS, 'g');
            lineGroup.setAttribute('class', 'magnifier-fingering-line');
            lineGroup.setAttribute('data-line', String(s.lineNumber));

            for (let j = 0; j < items.length; j++) {
                const item = items[j];
                let minGap = Infinity;
                if (j > 0) minGap = Math.min(minGap, item.cx - items[j - 1].cx);
                if (j < items.length - 1) minGap = Math.min(minGap, items[j + 1].cx - item.cx);

                // Avoid aggressive downscaling below the original page's diagram size:
                // keep full 1.0 scale whenever spacing allows, and cap shrink at 0.80
                // even on ultra-dense passages (e.g., 393px portrait clusters).
                const scale = minGap < cardW + 1.0
                    ? Math.max(0.80, Math.min(1, (minGap - 1.0) / cardW))
                    : 1;

                const card = this._createSvgFingeringCard(item, cardMetrics, isDizi, scale, s.diagramBottomY);
                lineGroup.appendChild(card);
                this._indexToFingeringCard.set(item.noteIdx, card);
            }

            layer.appendChild(lineGroup);
            this._fingeringLinesByNumber.set(s.lineNumber, lineGroup);
        }

        this._cloneSvg.appendChild(layer);
        this._fingeringGroup = layer;
        if (this._activeDisplayLine !== null) {
            this._fingeringLinesByNumber.get(this._activeDisplayLine)?.classList.add('is-active');
        }
    }

    /**
     * Isolates the active staff line and its fingering group inside the cloned
     * SVG so adjacent lines, stems, chords, and fingering cards never peek into
     * the top or bottom edges of the magnifier viewport.
     * @param {number} lineNumber
     * @private
     */
    _setActiveDisplayLine(lineNumber) {
        if (lineNumber === this._activeDisplayLine) return;
        if (this._activeDisplayLine !== null) {
            const prevWrappers = this._staffWrappersByLine.get(this._activeDisplayLine);
            if (prevWrappers) {
                for (let i = 0; i < prevWrappers.length; i++) {
                    prevWrappers[i].classList.remove('magnifier-active-line');
                }
            }
            this._fingeringLinesByNumber.get(this._activeDisplayLine)?.classList.remove('is-active');
        }
        const nextWrappers = this._staffWrappersByLine.get(lineNumber);
        if (nextWrappers) {
            for (let i = 0; i < nextWrappers.length; i++) {
                nextWrappers[i].classList.add('magnifier-active-line');
            }
        }
        this._fingeringLinesByNumber.get(lineNumber)?.classList.add('is-active');
        this._activeDisplayLine = lineNumber;
    }

    /**
     * Builds a single pure-SVG fingering diagram card anchored at bottom-center
     * `(item.cx, bottomY)` with zero `<defs>` IDs.
     * @param {Object} item
     * @param {{cardW: number, cardH: number, holeR: number, padX: number, padY: number, colStep: number, rowStep: number}} metrics
     * @param {boolean} isDizi
     * @param {number} scale
     * @param {number} bottomY
     * @returns {SVGGElement}
     * @private
     */
    _createSvgFingeringCard(item, metrics, isDizi, scale, bottomY) {
        const ns = SheetMagnifier.SVG_NS;
        const { cardW, cardH, holeR: r, colStep, rowStep, padY } = metrics;

        const g = document.createElementNS(ns, 'g');
        const classes = ['magnifier-fingering-card'];
        if (item.isDiff) classes.push('baroque-diff');
        g.setAttribute('class', classes.join(' '));
        g.setAttribute('data-fingering-index', item.noteIdx);
        g.setAttribute('data-state', item.state);

        const transform = scale < 0.999
            ? `translate(${item.cx.toFixed(2)} ${bottomY.toFixed(2)}) scale(${scale.toFixed(3)})`
            : `translate(${item.cx.toFixed(2)} ${bottomY.toFixed(2)})`;
        g.setAttribute('transform', transform);

        const radius = (cardW * 0.14).toFixed(2);
        const bg = document.createElementNS(ns, 'rect');
        bg.setAttribute('class', 'magnifier-fingering-card-bg');
        bg.setAttribute('x', (-cardW / 2).toFixed(2));
        bg.setAttribute('y', (-cardH).toFixed(2));
        bg.setAttribute('width', cardW.toFixed(2));
        bg.setAttribute('height', cardH.toFixed(2));
        bg.setAttribute('rx', radius);
        bg.setAttribute('ry', radius);
        g.appendChild(bg);

        const leftX = -colStep / 2;
        const rightX = colStep / 2;
        const topRowY = -cardH + padY + r;

        for (let k = 0; k < item.left.length; k++) {
            this._appendSvgHole(g, leftX, topRowY + k * rowStep, r, item.left[k], k === 0 && !isDizi);
        }
        for (let k = 0; k < item.right.length; k++) {
            this._appendSvgHole(g, rightX, topRowY + k * rowStep, r, item.right[k], false);
        }

        return g;
    }

    /**
     * Appends one SVG tone hole (open, closed, or geometric semicircle half-hole).
     * @param {SVGGElement} parent
     * @param {number} cx
     * @param {number} cy
     * @param {number} r
     * @param {'c'|'o'|'p'} state
     * @param {boolean} isThumb
     * @private
     */
    _appendSvgHole(parent, cx, cy, r, state, isThumb) {
        const ns = SheetMagnifier.SVG_NS;
        const cxStr = cx.toFixed(2);
        const cyStr = cy.toFixed(2);
        const rStr = r.toFixed(2);

        if (state === 'p') {
            const bg = document.createElementNS(ns, 'circle');
            bg.setAttribute('class', 'magnifier-fingering-hole-half-bg');
            bg.setAttribute('cx', cxStr);
            bg.setAttribute('cy', cyStr);
            bg.setAttribute('r', rStr);
            parent.appendChild(bg);

            const half = document.createElementNS(ns, 'path');
            half.setAttribute('class', isThumb
                ? 'magnifier-fingering-hole-half-fill is-thumb'
                : 'magnifier-fingering-hole-half-fill');
            if (isThumb) {
                // Bottom-left 45-degree semicircle matching linear-gradient(45deg, #888 50%, white 50%)
                const d = r * Math.SQRT1_2;
                half.setAttribute(
                    'd',
                    `M ${(cx - d).toFixed(2)} ${(cy - d).toFixed(2)} A ${rStr} ${rStr} 0 0 0 ${(cx + d).toFixed(2)} ${(cy + d).toFixed(2)} Z`
                );
            } else {
                // Left semicircle matching linear-gradient(to right, #000 50%, transparent 50%)
                half.setAttribute(
                    'd',
                    `M ${cxStr} ${(cy - r).toFixed(2)} A ${rStr} ${rStr} 0 0 0 ${cxStr} ${(cy + r).toFixed(2)} Z`
                );
            }
            parent.appendChild(half);

            const outline = document.createElementNS(ns, 'circle');
            outline.setAttribute('class', 'magnifier-fingering-hole-outline');
            outline.setAttribute('cx', cxStr);
            outline.setAttribute('cy', cyStr);
            outline.setAttribute('r', rStr);
            parent.appendChild(outline);
            return;
        }

        const circle = document.createElementNS(ns, 'circle');
        if (state === 'c') {
            circle.setAttribute('class', isThumb ? 'magnifier-fingering-hole-thumb' : 'magnifier-fingering-hole-closed');
        } else {
            circle.setAttribute('class', 'magnifier-fingering-hole-open');
        }
        circle.setAttribute('cx', cxStr);
        circle.setAttribute('cy', cyStr);
        circle.setAttribute('r', rStr);
        parent.appendChild(circle);
    }

    /**
     * Builds the strictly-increasing chronological timeline from ABCJS
     * noteTimings, preserving repeats in exact playback order.
     * @param {Array} [providedTimings]
     * @private
     */
    _rebuildTimeline(providedTimings) {
        this._timeline = [];
        this._cursorIdx = 0;

        const timings = providedTimings || this.player?.autoScrollManager?.noteTimings;
        if (!Array.isArray(timings) || !timings.length || !this._staves.length) return;

        const entries = [];
        for (let i = 0; i < timings.length; i++) {
            const t = timings[i];
            if (!t || typeof t.milliseconds !== 'number' || !t.elements || !t.elements.length) {
                continue;
            }

            const flatEls = [];
            let primaryMeta = null;
            for (let g = 0; g < t.elements.length; g++) {
                const group = t.elements[g];
                if (!Array.isArray(group)) continue;
                for (let k = 0; k < group.length; k++) {
                    const el = group[k];
                    if (!el) continue;
                    flatEls.push(el);
                    if (!primaryMeta) {
                        const m = this._sourceMeta.get(el);
                        if (m) primaryMeta = m;
                    }
                }
            }
            if (!flatEls.length) continue;

            const x = primaryMeta ? primaryMeta.cx : (typeof t.left === 'number' ? t.left : null);
            if (x === null || Number.isNaN(x)) continue;

            let lineNumber = primaryMeta ? primaryMeta.lineNumber : null;
            if (lineNumber === null) {
                lineNumber = this._findNearestLine(typeof t.top === 'number' ? t.top : 0);
            }
            const staff = this._stavesByLine.get(lineNumber) || this._staves[0];
            if (!staff) continue;

            // Merge simultaneous entries (polyphony) so ms stays strictly increasing
            const prev = entries[entries.length - 1];
            if (prev && Math.abs(t.milliseconds - prev.ms) < 1) {
                for (let e = 0; e < flatEls.length; e++) {
                    prev.elements.push(flatEls[e]);
                }
                continue;
            }

            entries.push({
                ms: t.milliseconds,
                x,
                lineNumber: staff.lineNumber,
                staff,
                elements: flatEls
            });
        }

        for (let i = 0; i < entries.length; i++) {
            const next = entries[i + 1];
            if (next && next.ms > entries[i].ms) {
                entries[i].nextMs = next.ms;
            } else {
                const prevGap = i > 0 ? Math.max(150, entries[i].ms - entries[i - 1].ms) : 500;
                entries[i].nextMs = entries[i].ms + Math.min(2000, prevGap);
            }
        }

        this._timeline = entries;
    }

    /**
     * Finds the staff line closest to an SVG Y coordinate.
     * @param {number} y
     * @returns {number}
     * @private
     */
    _findNearestLine(y) {
        if (!this._staves.length) return 0;
        let best = this._staves[0];
        let bestDist = Math.abs(y - best.centerY);
        for (let i = 1; i < this._staves.length; i++) {
            const d = Math.abs(y - this._staves[i].centerY);
            if (d < bestDist) {
                bestDist = d;
                best = this._staves[i];
            }
        }
        return best.lineNumber;
    }

    /* =====================================================================
       Highlighting in the cloned SVG
       ===================================================================== */

    /**
     * Removes .magnifier-playing from all previously highlighted clone nodes.
     * @private
     */
    _clearCloneHighlights() {
        if (!this._playingCloneEls.length) return;
        for (let i = 0; i < this._playingCloneEls.length; i++) {
            this._playingCloneEls[i].classList.remove('magnifier-playing');
        }
        this._playingCloneEls = [];
    }

    /**
     * Mirrors the active note highlight from an ABCJS timing event into the
     * cloned SVG without touching the source score's .playing elements.
     * @param {Object} ev - ABCJS event with ev.elements
     * @private
     */
    _highlightFromEvent(ev) {
        this._clearCloneHighlights();
        if (!ev?.elements || !this._sourceToClone.size) return;

        for (let g = 0; g < ev.elements.length; g++) {
            const group = ev.elements[g];
            if (!Array.isArray(group)) continue;
            for (let k = 0; k < group.length; k++) {
                const srcEl = group[k];
                const cloneEl = this._mapSourceToClone(srcEl);
                if (cloneEl) {
                    cloneEl.classList.add('magnifier-playing');
                    this._playingCloneEls.push(cloneEl);
                }
                const dataIdx = srcEl?.getAttribute?.('data-index');
                if (dataIdx !== null && dataIdx !== undefined) {
                    const card = this._indexToFingeringCard.get(dataIdx);
                    if (card) {
                        card.classList.add('magnifier-playing');
                        // Bring active card to top of its SVG line group so it is never occluded
                        card.parentNode?.appendChild(card);
                        this._playingCloneEls.push(card);
                    }
                }
            }
        }
    }

    /**
     * Syncs whatever elements are currently highlighted in AutoScrollManager
     * (used when enabling the magnifier mid-playback or while paused).
     * @private
     */
    _syncCurrentlyPlaying() {
        this._clearCloneHighlights();
        const active = this.player?.autoScrollManager?.currentElements;
        if (!Array.isArray(active) || !active.length) return;

        for (let i = 0; i < active.length; i++) {
            const srcEl = active[i];
            const cloneEl = this._mapSourceToClone(srcEl);
            if (cloneEl) {
                cloneEl.classList.add('magnifier-playing');
                this._playingCloneEls.push(cloneEl);
            }
            const dataIdx = srcEl?.getAttribute?.('data-index');
            if (dataIdx !== null && dataIdx !== undefined) {
                const card = this._indexToFingeringCard.get(dataIdx);
                if (card) {
                    card.classList.add('magnifier-playing');
                    card.parentNode?.appendChild(card);
                    this._playingCloneEls.push(card);
                }
            }
        }
    }

    /**
     * Resolves a source SVG element to its matching element in the cloned SVG.
     * @param {Element} srcEl
     * @returns {Element|null}
     * @private
     */
    _mapSourceToClone(srcEl) {
        if (!srcEl) return null;
        const direct = this._sourceToClone.get(srcEl);
        if (direct) return direct;
        const idx = srcEl.getAttribute?.('data-index');
        if (idx !== null && idx !== undefined) {
            return this._indexToClone.get(idx) || null;
        }
        return null;
    }

    /* =====================================================================
       Playback synchronization & animation loop
       ===================================================================== */

    /**
     * Synchronizes the magnifier to either live playback, paused position, or
     * the tune's start / anchor note.
     * @param {boolean} snap - Jump immediately without glide easing
     * @private
     */
    _syncToCurrentPlaybackOrStart(snap) {
        if (!this._cloneSvg || !this._staves.length) return;

        const autoScroll = this.player?.autoScrollManager;
        const tc = autoScroll?.timingCallbacks;
        const midi = this.player?.midiPlayer;
        const isLive = Boolean((tc?.isRunning && !tc?.isPaused) || midi?.midiPlayer?.isRunning);

        if (isLive) {
            const nowMs = this._getCurrentTimeMs();
            if (nowMs !== null) {
                const target = this._samplePositionAtMs(nowMs);
                if (target) {
                    this._lastTarget = target;
                    this._applyCamera(target, 0, snap);
                }
            }
            this._startTrackingLoop();
            return;
        }

        if (this._pausedMs !== null) {
            const target = this._samplePositionAtMs(this._pausedMs);
            if (target) {
                this._lastTarget = target;
                this._applyCamera(target, 0, snap);
                return;
            }
        }

        // Fallback if paused before magnifier was opened: inspect active elements
        const currentEls = autoScroll?.currentElements;
        if (Array.isArray(currentEls) && currentEls.length) {
            for (let i = 0; i < currentEls.length; i++) {
                const meta = this._sourceMeta.get(currentEls[i]);
                if (meta) {
                    const staff = this._stavesByLine.get(meta.lineNumber) || this._staves[0];
                    if (staff) {
                        const target = { x: meta.cx, lineNumber: staff.lineNumber, staff };
                        this._lastTarget = target;
                        this._applyCamera(target, 0, snap);
                        return;
                    }
                }
            }
        }

        this._parkAtStart(snap);
    }

    /**
     * Parks the magnifier cleanly on the start anchor (if set) or the first
     * note of the tune.
     * @param {boolean} snap
     * @private
     */
    _parkAtStart(snap) {
        if (!this._staves.length) return;

        // Honor the long-press start anchor if one is placed on the score
        const anchorIdx = this.player?.renderManager?.anchorNoteIndex;
        if (anchorIdx !== null && anchorIdx !== undefined && this._sourceSvg) {
            const anchorEl = this._sourceSvg.querySelector(`.abcjs-note[data-index="${anchorIdx}"], .abcjs-rest[data-index="${anchorIdx}"]`);
            const meta = anchorEl ? this._sourceMeta.get(anchorEl) : null;
            if (meta) {
                const staff = this._stavesByLine.get(meta.lineNumber) || this._staves[0];
                if (staff) {
                    const target = { x: meta.cx, lineNumber: staff.lineNumber, staff };
                    this._lastTarget = target;
                    this._applyCamera(target, 0, snap);
                    return;
                }
            }
        }

        if (this._timeline.length) {
            const first = this._timeline[0];
            const target = { x: first.x, lineNumber: first.lineNumber, staff: first.staff };
            this._lastTarget = target;
            this._applyCamera(target, 0, snap);
            return;
        }

        const firstStaff = this._staves[0];
        const target = { x: firstStaff.firstNoteX, lineNumber: firstStaff.lineNumber, staff: firstStaff };
        this._lastTarget = target;
        this._applyCamera(target, 0, snap);
    }

    /**
     * Starts the requestAnimationFrame loop (idempotent).
     * @private
     */
    _startTrackingLoop() {
        if (this.mode === 'off') return;
        this._tracking = true;
        if (this._rafId === null) {
            this._lastFrameTs = 0;
            this._rafId = requestAnimationFrame(this._boundTick);
        }
    }

    /**
     * Stops any active requestAnimationFrame loop.
     * @private
     */
    _stopTrackingLoop() {
        this._tracking = false;
        if (this._rafId !== null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
    }

    /**
     * Returns current musical time in milliseconds from the audio clock
     * (falling back to ABCJS TimingCallbacks in constant-metronome mode).
     * @returns {number|null}
     * @private
     */
    _getCurrentTimeMs() {
        const autoScroll = this.player?.autoScrollManager;
        const originMs = autoScroll?.getAudioOriginMs?.();
        if (typeof originMs === 'number' && !Number.isNaN(originMs)) {
            return performance.now() - originMs;
        }
        const tc = autoScroll?.timingCallbacks;
        if (tc && tc.isRunning && !tc.isPaused && typeof tc.startTime === 'number') {
            return performance.now() - tc.startTime;
        }
        return null;
    }

    /**
     * Samples the continuous SVG playhead position at musical time `nowMs`,
     * interpolating smoothly across notes on the same staff line and cleanly
     * avoiding backward sweeps across line breaks or repeats.
     * @param {number} nowMs - Current musical time in ms
     * @param {Object} [fallbackEvent] - Optional direct ABCJS event
     * @returns {{x: number, lineNumber: number, staff: Object}|null}
     * @private
     */
    _samplePositionAtMs(nowMs, fallbackEvent = null) {
        const timeline = this._timeline;
        if (!timeline.length) {
            return this._targetFromEvent(fallbackEvent);
        }

        if (nowMs <= timeline[0].ms) {
            const first = timeline[0];
            this._cursorIdx = 0;
            return { x: first.x, lineNumber: first.lineNumber, staff: first.staff };
        }

        // O(1) cursor advance for normal forward playback, binary search on jumps
        let idx = this._cursorIdx;
        const lastIdx = timeline.length - 1;
        if (idx < 0 || idx > lastIdx || timeline[idx].ms > nowMs) {
            idx = this._binarySearchTimeline(nowMs);
        } else {
            while (idx < lastIdx && timeline[idx + 1].ms <= nowMs) {
                idx++;
            }
        }
        this._cursorIdx = idx;

        const a = timeline[idx];
        const b = timeline[idx + 1];

        if (!b) {
            // Final note: gently glide a small beat fraction without leaving staff
            const dur = Math.max(1, a.nextMs - a.ms);
            const u = Math.max(0, Math.min(1, (nowMs - a.ms) / dur));
            const maxSlide = Math.min(24, Math.max(0, a.staff.staffRight - a.x - 10));
            return {
                x: a.x + maxSlide * u,
                lineNumber: a.lineNumber,
                staff: a.staff
            };
        }

        const dur = Math.max(1, b.ms - a.ms);
        const u = Math.max(0, Math.min(1, (nowMs - a.ms) / dur));

        // Same staff line moving left-to-right: interpolate linearly to next notehead
        if (b.lineNumber === a.lineNumber && b.x >= a.x) {
            return {
                x: a.x + (b.x - a.x) * u,
                lineNumber: a.lineNumber,
                staff: a.staff
            };
        }

        // Line wrap or backward repeat jump: advance gently across the current
        // note's bar space until b actually starts, then hop cleanly on b.ms
        const tailRoom = Math.min(28, Math.max(0, a.staff.staffRight - a.x - 8));
        return {
            x: a.x + tailRoom * u,
            lineNumber: a.lineNumber,
            staff: a.staff
        };
    }

    /**
     * Binary search for the largest index with timeline[i].ms <= nowMs.
     * @param {number} nowMs
     * @returns {number}
     * @private
     */
    _binarySearchTimeline(nowMs) {
        const timeline = this._timeline;
        let lo = 0;
        let hi = timeline.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (timeline[mid].ms <= nowMs) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        return lo;
    }

    /**
     * Extracts a direct camera target from an ABCJS timing event when the full
     * timeline isn't available yet.
     * @param {Object|null} ev
     * @returns {{x: number, lineNumber: number, staff: Object}|null}
     * @private
     */
    _targetFromEvent(ev) {
        if (!ev || !this._staves.length) return null;
        if (ev.elements) {
            for (let g = 0; g < ev.elements.length; g++) {
                const group = ev.elements[g];
                if (!Array.isArray(group)) continue;
                for (let k = 0; k < group.length; k++) {
                    const meta = this._sourceMeta.get(group[k]);
                    if (meta) {
                        const staff = this._stavesByLine.get(meta.lineNumber) || this._staves[0];
                        return { x: meta.cx, lineNumber: staff.lineNumber, staff };
                    }
                }
            }
        }
        if (typeof ev.left === 'number') {
            const lineNumber = this._findNearestLine(typeof ev.top === 'number' ? ev.top : 0);
            const staff = this._stavesByLine.get(lineNumber) || this._staves[0];
            return { x: ev.left, lineNumber: staff.lineNumber, staff };
        }
        return null;
    }

    /**
     * Animation frame callback: reads audio clock, updates viewBox & transforms.
     * @param {number} timestamp - rAF DOMHighResTimeStamp
     * @private
     */
    _tick(timestamp) {
        this._rafId = null;
        if (this.mode === 'off' || !this._tracking) return;

        try {
            const dt = this._lastFrameTs
                ? Math.min(0.1, Math.max(0.001, (timestamp - this._lastFrameTs) / 1000))
                : 0.016;
            this._lastFrameTs = timestamp;

            const autoScroll = this.player?.autoScrollManager;
            const tc = autoScroll?.timingCallbacks;
            const midi = this.player?.midiPlayer;
            const tcRunning = Boolean(tc?.isRunning && !tc?.isPaused);
            const synthRunning = Boolean(midi?.midiPlayer?.isRunning);

            // Natural completion: TimingCallbacks stopped itself at tune end
            if (!tcRunning && !synthRunning && !midi?.isPlaying) {
                this._tracking = false;
                this._clearCloneHighlights();
                this._parkAtStart(true);
                return;
            }

            const nowMs = this._getCurrentTimeMs();
            if (nowMs !== null) {
                const target = this._samplePositionAtMs(nowMs);
                if (target) {
                    this._lastTarget = target;
                    this._applyCamera(target, dt, false);
                }
            }
        } catch (error) {
            console.error('SheetMagnifier: frame tick error:', error);
            this._tracking = false;
            return;
        }

        if (this._tracking && this.mode !== 'off') {
            this._rafId = requestAnimationFrame(this._boundTick);
        }
    }

    /**
     * Updates the cloned SVG viewBox, playhead transform, and (in Loupe mode)
     * floating lens screen transform. All DOM reads happen before DOM writes.
     * @param {{x: number, lineNumber: number, staff: Object}} target
     * @param {number} dt - Elapsed seconds since previous frame
     * @param {boolean} snap - Skip glide smoothing (init, seek, reduced motion)
     * @private
     */
    _applyCamera(target, dt, snap) {
        if (!this._cloneSvg || !this._viewBox || !target?.staff) return;

        // Ensure viewport dimensions are known
        if (this._boxW <= 0 || this._boxH <= 0) {
            this._measureViewportBox();
            if (this._boxW <= 0 || this._boxH <= 0) return;
        }

        const isLoupe = this.mode === 'loupe';
        const vb = this._viewBox;

        // Phase 1: Single read of live source SVG rect (Loupe only) before writes
        let svgRect = null;
        if (isLoupe && this._sourceSvg && this._sourceSvg.isConnected) {
            svgRect = this._sourceSvg.getBoundingClientRect();
            if (svgRect.width > 0 && vb.width > 0) {
                this._baseScale = svgRect.width / vb.width;
            }
        }

        const boxW = this._boxW;
        const boxH = this._boxH;
        const baseScale = this._baseScale > 0 ? this._baseScale : 1;

        // Compute effective magnification so the staff (and fingering diagrams,
        // when visible) never clip vertically
        const targetZoom = isLoupe
            ? SheetMagnifier.LOUPE_TARGET_ZOOM
            : SheetMagnifier.STRIP_TARGET_ZOOM;
        const maxZoomForHeight = this._uniformStaffSpan > 0
            ? (boxH / (this._uniformStaffSpan * baseScale))
            : targetZoom;
        const minZoom = this._hasFingering
            ? SheetMagnifier.MIN_ZOOM_FINGERING
            : SheetMagnifier.MIN_ZOOM;
        const zoom = Math.max(minZoom, Math.min(targetZoom, maxZoomForHeight));

        const vw = boxW / (baseScale * zoom);
        const vh = boxH / (baseScale * zoom);

        const staff = target.staff;
        const targetVy = staff.centerY - vh / 2;

        let targetVx;
        if (isLoupe) {
            const idealVx = target.x - vw * SheetMagnifier.LOUPE_PLAYHEAD_RATIO;
            const minVx = Math.max(vb.x - 10, staff.staffLeft - 16);
            const maxVx = Math.min(vb.x + vb.width + 10 - vw, staff.staffRight + 16 - vw);
            targetVx = (maxVx > minVx)
                ? Math.max(minVx, Math.min(maxVx, idealVx))
                : (staff.staffLeft + staff.staffRight - vw) / 2;
        } else {
            // Strip mode keeps the active note locked at 28% from the left edge
            targetVx = target.x - vw * SheetMagnifier.STRIP_PLAYHEAD_RATIO;
        }

        // Camera interpolation: zero lag within a line, smooth glide across wraps
        const lineChanged = this._lastLineNumber !== null && target.lineNumber !== this._lastLineNumber;
        const bigJump = this._cameraInitialized && Math.abs(targetVx - this._camVx) > vw * 0.35;

        if (snap || !this._cameraInitialized || this._reducedMotion) {
            this._camVx = targetVx;
            this._camVy = targetVy;
            this._glideRemaining = 0;
            this._cameraInitialized = true;
        } else if (lineChanged || bigJump) {
            this._glideRemaining = SheetMagnifier.LINE_GLIDE_SEC;
            const alpha = 1 - Math.exp(-18 * dt);
            this._camVx += (targetVx - this._camVx) * alpha;
            this._camVy += (targetVy - this._camVy) * alpha;
        } else if (this._glideRemaining > 0) {
            this._glideRemaining = Math.max(0, this._glideRemaining - dt);
            const alpha = 1 - Math.exp(-18 * dt);
            this._camVx += (targetVx - this._camVx) * alpha;
            this._camVy += (targetVy - this._camVy) * alpha;
            if (this._glideRemaining === 0) {
                this._camVx = targetVx;
                this._camVy = targetVy;
            }
        } else {
            this._camVx = targetVx;
            this._camVy += (targetVy - this._camVy) * (1 - Math.exp(-16 * dt));
        }

        this._lastLineNumber = target.lineNumber;

        // Compute Loupe screen coordinates before writing DOM
        let loupeTransform = null;
        if (isLoupe && svgRect && svgRect.width > 0 && svgRect.height > 0) {
            const noteScreenX = svgRect.left + ((target.x - vb.x) / vb.width) * svgRect.width;
            const staffScreenY = svgRect.top + ((staff.centerY - vb.y) / vb.height) * svgRect.height;

            const body = document.body;
            const barHidden = body.classList.contains('mobile-bar-hidden');
            const barLeft = body.classList.contains('mobile-bar-left');
            const margin = SheetMagnifier.VIEWPORT_MARGIN;
            const barSize = 56;

            const safeTop = (!barHidden && !barLeft ? barSize : 0) + margin;
            const safeLeft = (!barHidden && barLeft ? barSize : 0) + margin;
            const safeRight = window.innerWidth - margin;
            const safeBottom = window.innerHeight - margin;

            const maxX = Math.max(safeLeft, safeRight - boxW);
            const maxY = Math.max(safeTop, safeBottom - boxH);

            const targetBoxX = Math.max(safeLeft, Math.min(maxX, noteScreenX - boxW * SheetMagnifier.LOUPE_PLAYHEAD_RATIO));
            const targetBoxY = Math.max(safeTop, Math.min(maxY, staffScreenY - boxH * 0.5));

            if (snap || !this._loupeInitialized || this._reducedMotion) {
                this._loupeX = targetBoxX;
                this._loupeY = targetBoxY;
                this._loupeInitialized = true;
            } else {
                const boxAlpha = 1 - Math.exp(-12 * dt);
                this._loupeX += (targetBoxX - this._loupeX) * boxAlpha;
                this._loupeY += (targetBoxY - this._loupeY) * boxAlpha;
            }
            loupeTransform = `translate3d(${this._loupeX.toFixed(1)}px, ${this._loupeY.toFixed(1)}px, 0)`;
        }

        // Playhead X in viewport CSS pixels
        let playheadPx;
        if (isLoupe) {
            const rawPx = ((target.x - this._camVx) / vw) * boxW;
            playheadPx = Math.max(6, Math.min(boxW - 6, rawPx));
        } else {
            playheadPx = boxW * SheetMagnifier.STRIP_PLAYHEAD_RATIO;
        }

        // Phase 2: Pure WRITE pass (viewBox + compositor-only transforms)
        this._setActiveDisplayLine(staff.lineNumber);
        this._cloneSvg.setAttribute(
            'viewBox',
            `${this._camVx.toFixed(2)} ${this._camVy.toFixed(2)} ${vw.toFixed(2)} ${vh.toFixed(2)}`
        );
        this._playheadEl.style.transform = `translate3d(${playheadPx.toFixed(1)}px, 0, 0)`;

        if (loupeTransform !== null) {
            this._rootEl.style.transform = loupeTransform;
        }

        // Update line badge only when text changes
        if (this._lineBadgeEl && this._staves.length > 0) {
            const badgeText = `${staff.index + 1} / ${this._staves.length}`;
            if (badgeText !== this._displayedLineText) {
                this._displayedLineText = badgeText;
                this._lineBadgeEl.textContent = badgeText;
            }
        }
    }

    /**
     * Keeps the floating Loupe anchored to the score when scrolling while
     * paused or stopped.
     * @private
     */
    _handleWindowScroll() {
        if (this.mode !== 'loupe' || this._tracking || !this._lastTarget) return;
        if (this._scrollRafId !== null) return;
        this._scrollRafId = requestAnimationFrame(() => {
            this._scrollRafId = null;
            if (this.mode === 'loupe' && !this._tracking && this._lastTarget) {
                this._applyCamera(this._lastTarget, 0, true);
            }
        });
    }

    /**
     * Updates cached box dimensions and scale on viewport resize.
     * @private
     */
    _handleWindowResize() {
        if (this.mode === 'off' || !this._rootEl) return;
        this._measureViewportBox();
        this._syncStripHeightVar();
        this._updateBaseScale();
        if (this._lastTarget) {
            this._applyCamera(this._lastTarget, 0, true);
        }
    }
}
