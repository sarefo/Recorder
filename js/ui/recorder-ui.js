/**
 * RecorderUI: Manages the Record button in the overlay, the compact floating
 * recording pill (armed/ready -> recording, draggable via pointer or keyboard),
 * synchronized playback start with count-in, auto-stop on piece completion,
 * and the native <dialog> preview/download modal.
 */
class RecorderUI {
    static DRAG_THRESHOLD_PX = 4;
    static KEYBOARD_STEP_PX = 16;
    static VIEWPORT_MARGIN_PX = 8;
    static RECORD_PREROLL_MS = 150;
    static AUTO_STOP_TAIL_MS = 800;
    static AUTO_STOP_SETTING = 'recordAutoStop';

    /**
     * @param {AbcPlayer} player - Main application controller
     */
    constructor(player) {
        this.player = player;
        this.recordButton = null;
        this.pill = null;
        this.timerEl = null;
        this.startBtn = null;
        this.autoStopBtn = null;
        this.dialog = null;
        this.audioEl = null;
        this.liveRegion = null;
        this._liveTimer = null;
        this._pillCustomPosition = false;
        this._skipDiscardOnClose = false;

        this.isArmed = false;
        this._waitingForCountIn = false;
        this._takeToken = 0;
        this._startedPlaybackForTake = false;
        this._autoStopTimer = null;

        this._bindRecorderCallbacks();
        this._bindPlaybackFinished();
        this._bindMusicStart();
        this._setupLiveRegion();
        this._bindResizeClamp();
    }

    /**
     * Returns whether auto-stop on piece completion is currently enabled.
     * Persisted in SettingsManager under 'recordAutoStop' (default true).
     * @returns {boolean}
     */
    isAutoStopEnabled() {
        const saved = this.player.settingsManager?.get(RecorderUI.AUTO_STOP_SETTING);
        return saved !== false;
    }

    /**
     * Updates the auto-stop preference and syncs the pill toggle and active playback.
     * @param {boolean} enabled
     */
    setAutoStopEnabled(enabled) {
        const next = Boolean(enabled);
        this.player.settingsManager?.set(RecorderUI.AUTO_STOP_SETTING, next);
        this._syncAutoStopButton();

        if (!next) {
            this._clearAutoStopTimer();
        }

        // If a take is actively recording, switch single-pass mode on the fly
        if (this.player.audioRecorder?.isRecording && this._startedPlaybackForTake) {
            this.player.midiPlayer?.setSinglePassMode(next);
        }
    }

    /**
     * Creates the Record toggle button placed inside the overlay playback group.
     * Clicking it closes the overlay and opens the floating pill in armed mode
     * (or stops recording if a take is already in progress).
     * @returns {HTMLButtonElement} The record button element
     */
    createButton() {
        const button = document.createElement('button');
        button.id = 'record-button';
        button.type = 'button';
        button.title = 'Open recorder controls (Shift+R)';
        button.setAttribute('aria-label', 'Open recorder controls');
        button.setAttribute('aria-pressed', 'false');
        button.innerHTML =
            '<span class="record-btn-dot" aria-hidden="true"></span>' +
            '<span class="record-btn-label">Rec</span>';

        button.addEventListener('click', () => {
            const recorder = this.player.audioRecorder;
            if (!recorder) return;

            this.player.mobileUI?.setOverlayOpen(false);

            if (recorder.isRecording || recorder.isStarting) {
                this.stopRecording();
                return;
            }

            this.openArmed();
        });

        this.recordButton = button;
        return button;
    }

    /**
     * Keyboard shortcut entry point (Shift+R):
     * closed -> open armed pill -> start recording + playback -> stop recording.
     */
    async handleShortcut() {
        const recorder = this.player.audioRecorder;
        if (!recorder) return;

        if (recorder.isRecording || recorder.isStarting || this._waitingForCountIn) {
            this.stopRecording();
        } else if (this.isArmed) {
            await this.startRecordingWithPlayback();
        } else {
            this.openArmed();
        }
    }

    /**
     * Opens the floating pill in armed/ready state without starting recording.
     * @returns {boolean} True if opened
     */
    openArmed() {
        if (!AudioRecorder.isSupported()) {
            Utils.showFeedback('Audio recording is not supported in this browser.', true);
            return false;
        }

        const recorder = this.player.audioRecorder;
        if (recorder?.isRecording || recorder?.isStarting) {
            return true;
        }

        this.isArmed = true;
        this._ensurePill();
        this._setPillMode('armed');
        this._showPill();
        this._syncAutoStopButton();
        this._updateRecordButton();
        this._announce('Recorder ready. Press Record or Shift+R to start.');
        return true;
    }

    /**
     * Dismisses the floating pill when armed (does nothing while recording).
     * @returns {boolean} True if an armed pill was dismissed
     */
    dismissArmed() {
        const recorder = this.player.audioRecorder;
        if (this._waitingForCountIn) {
            this.stopRecording();
            return true;
        }
        if (!this.isArmed || recorder?.isRecording || recorder?.isStarting) {
            return false;
        }

        this.isArmed = false;
        this._hidePill();
        this._updateRecordButton();
        this._announce('Recorder closed');
        return true;
    }

    /**
     * Pre-acquires the microphone (so permission prompts happen before the count-in),
     * plays the intro count-in metronome, and starts MediaRecorder as soon as the
     * music actually begins (via midiPlayer.onMusicStart).
     * @returns {Promise<boolean>} True if the take started (or is counting in)
     */
    async startRecordingWithPlayback() {
        const recorder = this.player.audioRecorder;
        const midiPlayer = this.player.midiPlayer;
        if (!recorder || recorder.isRecording || recorder.isStarting || this._waitingForCountIn) {
            return false;
        }

        const takeToken = ++this._takeToken;
        this._clearAutoStopTimer();
        this._startedPlaybackForTake = false;

        // Unlock AudioContext synchronously inside this user gesture so
        // awaiting getUserMedia does not expire gesture activation for playback
        if (midiPlayer) {
            midiPlayer.createAudioContext();
            if (midiPlayer.audioContext && midiPlayer.audioContext.state === 'suspended') {
                midiPlayer.audioContext.resume().catch(() => {});
            }
            if (midiPlayer.isPlaying || midiPlayer.isPreparingToPlay) {
                await midiPlayer.stopPlayback();
            }
        }

        if (takeToken !== this._takeToken) return false;

        this.isArmed = false;
        this._ensurePill();
        this._setPillMode('starting', 'Starting…');
        this._showPill();
        this._updateRecordButton();

        // Warm mic stream before count-in so there's no permission prompt mid-tune
        const ready = await recorder.prepareStream();
        if (!ready || takeToken !== this._takeToken) {
            if (takeToken === this._takeToken) {
                if (AudioRecorder.isSupported()) {
                    this.openArmed();
                } else {
                    this._hidePill();
                }
            } else {
                recorder.releasePreparedStream();
            }
            return false;
        }

        if (midiPlayer) {
            const singlePass = this.isAutoStopEnabled();
            this._waitingForCountIn = true;
            this._startedPlaybackForTake = true;
            this._setPillMode('starting', 'Count-in…');
            this._updateRecordButton();
            this._announce('Count-in started. Recording will begin after the intro metronome.');

            const playStarted = await midiPlayer.restart({ singlePass });
            if (takeToken !== this._takeToken) {
                recorder.releasePreparedStream();
                return false;
            }
            if (!playStarted) {
                this._waitingForCountIn = false;
                this._startedPlaybackForTake = false;
                recorder.releasePreparedStream();
                this.openArmed();
                return false;
            }

            // Fallback in case playback started without invoking onMusicStart
            if (this._waitingForCountIn && !recorder.isRecording && !recorder.isStarting) {
                this._waitingForCountIn = false;
                await recorder.start();
            }
            return true;
        }

        // No midiPlayer available: start recording immediately
        return recorder.start();
    }

    /**
     * Stops an active recording or cancels a pending count-in (and stops playback
     * if this take started it).
     */
    stopRecording() {
        const wasWaiting = this._waitingForCountIn;
        this._waitingForCountIn = false;
        this._takeToken++;
        this._clearAutoStopTimer();

        const recorder = this.player.audioRecorder;
        const midiPlayer = this.player.midiPlayer;

        if (this._startedPlaybackForTake && midiPlayer &&
            (midiPlayer.isPlaying || midiPlayer.isPreparingToPlay)) {
            midiPlayer.stopPlayback();
        }
        this._startedPlaybackForTake = false;

        if (recorder?.isRecording || recorder?.isStarting) {
            recorder.stop();
        } else {
            recorder?.releasePreparedStream();
            if (wasWaiting) {
                this.openArmed();
            }
        }
    }

    /**
     * Wires AudioRecorder callbacks to update UI state and elapsed time.
     * @private
     */
    _bindRecorderCallbacks() {
        const recorder = this.player.audioRecorder;
        if (!recorder) return;

        recorder.onStateChange = (snapshot) => {
            this._handleStateChange(snapshot);
        };

        recorder.onTick = (elapsedMs) => {
            this._updateTimer(elapsedMs);
        };
    }

    /**
     * Hooks into MidiPlayer's natural end-of-playback callback for auto-stop.
     * @private
     */
    _bindPlaybackFinished() {
        const midiPlayer = this.player.midiPlayer;
        if (!midiPlayer) return;

        const previousHandler = midiPlayer.onPlaybackFinished;
        midiPlayer.onPlaybackFinished = (info) => {
            if (typeof previousHandler === 'function') {
                previousHandler(info);
            }
            this._handlePlaybackFinished(info);
        };
    }

    /**
     * Hooks into MidiPlayer's post-count-in music start callback so recording
     * begins right after the intro metronome finishes.
     * @private
     */
    _bindMusicStart() {
        const midiPlayer = this.player.midiPlayer;
        if (!midiPlayer) return;

        const previousHandler = midiPlayer.onMusicStart;
        midiPlayer.onMusicStart = () => {
            if (typeof previousHandler === 'function') {
                previousHandler();
            }
            this._handleMusicStart();
        };
    }

    /**
     * Starts MediaRecorder on the pre-acquired stream once count-in ends.
     * @private
     */
    _handleMusicStart() {
        if (!this._waitingForCountIn) {
            return;
        }
        const takeToken = this._takeToken;
        this._waitingForCountIn = false;

        const recorder = this.player.audioRecorder;
        if (!recorder || recorder.isRecording || recorder.isStarting) {
            return;
        }

        recorder.start().then((started) => {
            if (!started && takeToken === this._takeToken) {
                this._startedPlaybackForTake = false;
                recorder.releasePreparedStream();
                this.openArmed();
            }
        });
    }

    /**
     * Stops recording after a short decay tail when playback ends naturally
     * and Auto-stop is enabled.
     * @param {Object} [info]
     * @private
     */
    _handlePlaybackFinished() {
        const recorder = this.player.audioRecorder;
        if (!recorder?.isRecording || !this.isAutoStopEnabled() || this._autoStopTimer) {
            return;
        }

        this._startedPlaybackForTake = false;
        this._autoStopTimer = setTimeout(() => {
            this._autoStopTimer = null;
            if (recorder.isRecording && this.isAutoStopEnabled()) {
                recorder.stop();
            }
        }, RecorderUI.AUTO_STOP_TAIL_MS);
    }

    /**
     * Clears any pending post-playback auto-stop tail timer.
     * @private
     */
    _clearAutoStopTimer() {
        if (this._autoStopTimer) {
            clearTimeout(this._autoStopTimer);
            this._autoStopTimer = null;
        }
    }

    /**
     * Updates the button, floating pill, and preview dialog on state transitions.
     * @param {Object} snapshot - Recorder state snapshot
     * @private
     */
    _handleStateChange(snapshot) {
        const { state } = snapshot;

        if (state === 'starting') {
            this.isArmed = false;
            this._ensurePill();
            this._setPillMode('starting');
            this._showPill();
        } else if (state === 'recording') {
            this.isArmed = false;
            this._ensurePill();
            this._setPillMode('recording');
            this._showPill();
            this._syncAutoStopButton();
            this._updateTimer(snapshot.elapsedMs || 0);
            this._announce('Recording started');
        } else if (state === 'stopped') {
            this._clearAutoStopTimer();
            this._startedPlaybackForTake = false;
            this.isArmed = false;
            this._hidePill();
            this._announce('Recording stopped. Preview ready.');
            this._showPreviewDialog(snapshot);
        } else if (state === 'idle' || state === 'error') {
            this._clearAutoStopTimer();
            this._startedPlaybackForTake = false;
            if (!this.isArmed) {
                this._hidePill();
            }
        }

        this._updateRecordButton();
    }

    /**
     * Syncs the #record-button appearance and accessibility state in the overlay.
     * @private
     */
    _updateRecordButton() {
        const btn = this.recordButton || document.getElementById('record-button');
        if (!btn) return;

        const recorder = this.player.audioRecorder;
        const recording = Boolean(recorder?.isRecording || recorder?.isStarting || this._waitingForCountIn);

        btn.classList.toggle('recording', recording);
        btn.classList.toggle('armed', !recording && this.isArmed);
        btn.setAttribute('aria-pressed', String(recording || this.isArmed));
        btn.setAttribute('aria-label', recording ? 'Stop recording' : 'Open recorder controls');
        btn.title = recording ? 'Stop recording (Shift+R)' : 'Open recorder controls (Shift+R)';

        const label = btn.querySelector('.record-btn-label');
        if (label) {
            label.textContent = recording ? 'Stop' : 'Rec';
        }
    }

    /**
     * Syncs the Auto-stop toggle button inside the floating pill.
     * @private
     */
    _syncAutoStopButton() {
        if (!this.autoStopBtn) return;
        const enabled = this.isAutoStopEnabled();
        this.autoStopBtn.classList.toggle('active', enabled);
        this.autoStopBtn.setAttribute('aria-pressed', String(enabled));
        this.autoStopBtn.title = enabled
            ? 'Auto-stop: ON — stops recording when the piece finishes'
            : 'Auto-stop: OFF — keep recording until you press Stop';
    }

    /**
     * Ensures the floating pill element exists in the DOM.
     * @private
     */
    _ensurePill() {
        if (!this.pill) {
            this.pill = this._createPill();
            document.body.appendChild(this.pill);
        }
    }

    /**
     * Sets the visual mode of the floating pill ('armed', 'starting', 'recording').
     * @param {'armed'|'starting'|'recording'} mode
     * @param {string} [startingLabel='Starting…'] - Button label while in 'starting' mode
     * @private
     */
    _setPillMode(mode, startingLabel = 'Starting…') {
        if (!this.pill) return;
        this.pill.dataset.mode = mode;
        if (this.startBtn) {
            this.startBtn.disabled = mode === 'starting';
            const label = this.startBtn.querySelector('.recorder-start-label');
            if (label) {
                label.textContent = mode === 'starting' ? startingLabel : 'Record';
            }
        }
    }

    /**
     * Shows the floating pill and shifts toast feedback cleanly above it.
     * @private
     */
    _showPill() {
        this._ensurePill();
        this.pill.hidden = false;
        document.body.classList.add('audio-recording');
        if (this._pillCustomPosition) {
            this._clampPillToViewport();
        }
    }

    /**
     * Hides the floating pill.
     * @private
     */
    _hidePill() {
        document.body.classList.remove('audio-recording');
        if (this.pill) {
            this.pill.hidden = true;
        }
    }

    /**
     * Updates the timer display inside the floating pill.
     * @param {number} elapsedMs - Elapsed recording duration in milliseconds
     * @private
     */
    _updateTimer(elapsedMs) {
        if (this.timerEl) {
            this.timerEl.textContent = AudioRecorder.formatDuration(elapsedMs);
        }
    }

    /**
     * Builds the compact floating pill with drag handle, armed Record button,
     * live timer, Auto-stop toggle, Stop button, and dismiss button.
     * @returns {HTMLElement} The pill element
     * @private
     */
    _createPill() {
        const pill = document.createElement('div');
        pill.id = 'recorder-pill';
        pill.className = 'recorder-pill';
        pill.dataset.mode = 'armed';
        pill.hidden = true;
        pill.setAttribute('role', 'region');
        pill.setAttribute('aria-label', 'Audio recorder controls');

        // Dedicated drag handle (supports pointer drag and arrow keys)
        const dragHandle = document.createElement('button');
        dragHandle.type = 'button';
        dragHandle.className = 'recorder-pill-drag';
        dragHandle.title = 'Drag or use arrow keys to move';
        dragHandle.setAttribute('aria-label', 'Move recording controls. Use arrow keys to reposition.');
        dragHandle.innerHTML =
            '<svg viewBox="0 0 12 18" width="12" height="18" fill="currentColor" aria-hidden="true">' +
            '<circle cx="3.5" cy="4" r="1.4"/><circle cx="8.5" cy="4" r="1.4"/>' +
            '<circle cx="3.5" cy="9" r="1.4"/><circle cx="8.5" cy="9" r="1.4"/>' +
            '<circle cx="3.5" cy="14" r="1.4"/><circle cx="8.5" cy="14" r="1.4"/>' +
            '</svg>';

        // Armed mode: primary Record button (starts recording + playback with count-in)
        const startBtn = document.createElement('button');
        startBtn.type = 'button';
        startBtn.className = 'recorder-start-btn';
        startBtn.title = 'Start recording and playback with count-in (Shift+R)';
        startBtn.setAttribute('aria-label', 'Start recording and playback');
        startBtn.innerHTML =
            '<span class="recorder-start-dot" aria-hidden="true"></span>' +
            '<span class="recorder-start-label">Record</span>';
        startBtn.addEventListener('click', () => {
            this.startRecordingWithPlayback();
        });
        this.startBtn = startBtn;

        // Recording mode: pulsing red dot + elapsed timer
        const statusWrap = document.createElement('div');
        statusWrap.className = 'recorder-pill-status';

        const dot = document.createElement('span');
        dot.className = 'recorder-dot';
        dot.setAttribute('aria-hidden', 'true');

        const timer = document.createElement('span');
        timer.className = 'recorder-timer';
        timer.textContent = '0:00';
        this.timerEl = timer;

        statusWrap.append(dot, timer);

        // Shared in armed & recording modes: Auto-stop toggle
        const autoStopBtn = document.createElement('button');
        autoStopBtn.type = 'button';
        autoStopBtn.className = 'recorder-autostop-btn';
        autoStopBtn.innerHTML =
            '<span class="recorder-autostop-check" aria-hidden="true"></span>' +
            '<span>Auto-stop</span>';
        autoStopBtn.addEventListener('click', () => {
            this.setAutoStopEnabled(!this.isAutoStopEnabled());
        });
        this.autoStopBtn = autoStopBtn;
        this._syncAutoStopButton();

        // Recording mode: Stop button
        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'recorder-stop-btn';
        stopBtn.title = 'Stop recording (Shift+R)';
        stopBtn.setAttribute('aria-label', 'Stop recording');
        stopBtn.innerHTML =
            '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">' +
            '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/>' +
            '</svg>' +
            '<span>Stop</span>';
        stopBtn.addEventListener('click', () => {
            this.stopRecording();
        });

        // Armed mode: Dismiss/close button
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'recorder-dismiss-btn';
        dismissBtn.title = 'Close recorder (Esc)';
        dismissBtn.setAttribute('aria-label', 'Close recorder');
        dismissBtn.innerHTML = '&times;';
        dismissBtn.addEventListener('click', () => {
            this.dismissArmed();
        });

        pill.append(dragHandle, startBtn, statusWrap, autoStopBtn, stopBtn, dismissBtn);
        this._attachPillDrag(pill, dragHandle);
        return pill;
    }

    /**
     * Attaches pointer-capture dragging and keyboard arrow-key movement to the pill handle.
     * @param {HTMLElement} pill - The floating pill element
     * @param {HTMLButtonElement} handle - Dedicated drag handle button
     * @private
     */
    _attachPillDrag(pill, handle) {
        let offsetX = 0;
        let offsetY = 0;
        let startX = 0;
        let startY = 0;
        let isDragging = false;

        handle.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;

            const rect = pill.getBoundingClientRect();
            offsetX = event.clientX - rect.left;
            offsetY = event.clientY - rect.top;
            startX = event.clientX;
            startY = event.clientY;
            isDragging = false;

            try {
                handle.setPointerCapture(event.pointerId);
            } catch (error) {
                // Ignore if pointer capture is unsupported on synthetic events
            }
        });

        handle.addEventListener('pointermove', (event) => {
            if (!handle.hasPointerCapture || !handle.hasPointerCapture(event.pointerId)) return;

            const movedEnough = Math.hypot(event.clientX - startX, event.clientY - startY) >= RecorderUI.DRAG_THRESHOLD_PX;
            if (!isDragging && !movedEnough) return;

            if (!isDragging) {
                isDragging = true;
                handle.classList.add('dragging');
            }
            this._movePillTo(event.clientX - offsetX, event.clientY - offsetY);
        });

        handle.addEventListener('lostpointercapture', () => {
            if (isDragging) {
                this._announce('Recording controls moved');
            }
            isDragging = false;
            handle.classList.remove('dragging');
        });

        // Double-click snaps the pill back to its default corner
        handle.addEventListener('dblclick', () => {
            this._resetPillPosition();
            this._announce('Recording controls reset to bottom right');
        });

        // Arrow-key movement for keyboard accessibility
        handle.addEventListener('keydown', (event) => {
            const step = RecorderUI.KEYBOARD_STEP_PX;
            let dx = 0;
            let dy = 0;
            let direction = '';

            if (event.key === 'ArrowLeft') { dx = -step; direction = 'left'; }
            else if (event.key === 'ArrowRight') { dx = step; direction = 'right'; }
            else if (event.key === 'ArrowUp') { dy = -step; direction = 'up'; }
            else if (event.key === 'ArrowDown') { dy = step; direction = 'down'; }
            else return;

            event.preventDefault();
            const rect = pill.getBoundingClientRect();
            this._movePillTo(rect.left + dx, rect.top + dy);
            this._announce(`Recording controls moved ${direction}`);
        });
    }

    /**
     * Moves the floating pill to viewport coordinates clamped within safe bounds.
     * @param {number} left - Desired left pixel offset
     * @param {number} top - Desired top pixel offset
     * @private
     */
    _movePillTo(left, top) {
        if (!this.pill) return;
        const margin = RecorderUI.VIEWPORT_MARGIN_PX;
        const maxLeft = Math.max(margin, window.innerWidth - this.pill.offsetWidth - margin);
        const maxTop = Math.max(margin, window.innerHeight - this.pill.offsetHeight - margin);
        const clampedLeft = Math.max(margin, Math.min(left, maxLeft));
        const clampedTop = Math.max(margin, Math.min(top, maxTop));

        this._pillCustomPosition = true;
        this.pill.style.right = 'auto';
        this.pill.style.bottom = 'auto';
        this.pill.style.left = `${clampedLeft}px`;
        this.pill.style.top = `${clampedTop}px`;
    }

    /**
     * Resets the pill back to its default CSS corner position.
     * @private
     */
    _resetPillPosition() {
        if (!this.pill) return;
        this._pillCustomPosition = false;
        this.pill.style.left = '';
        this.pill.style.top = '';
        this.pill.style.right = '';
        this.pill.style.bottom = '';
    }

    /**
     * Re-clamps a manually positioned pill inside the viewport after resize/rotation.
     * @private
     */
    _clampPillToViewport() {
        if (!this.pill || this.pill.hidden || !this._pillCustomPosition) return;
        const rect = this.pill.getBoundingClientRect();
        this._movePillTo(rect.left, rect.top);
    }

    /**
     * Keeps a manually dragged pill reachable across window resize / orientation changes.
     * @private
     */
    _bindResizeClamp() {
        window.addEventListener('resize', () => {
            this._clampPillToViewport();
        });
    }

    /**
     * Creates and opens the native <dialog> preview modal with playback and download controls.
     * @param {Object} recording - Finalized recording snapshot from AudioRecorder
     * @private
     */
    _showPreviewDialog(recording) {
        if (!this.dialog) {
            this.dialog = this._createPreviewDialog();
            document.body.appendChild(this.dialog);
        }

        const titleEl = this.dialog.querySelector('.recorder-dialog-tune');
        const metaEl = this.dialog.querySelector('.recorder-dialog-meta');
        const filenameEl = this.dialog.querySelector('.recorder-dialog-filename');

        const tuneName = recording.tuneTitle || 'Recording';
        const duration = AudioRecorder.formatDuration(recording.durationMs);
        const size = AudioRecorder.formatFileSize(recording.blob?.size || 0);
        const ext = AudioRecorder.getFileExtension(recording.mimeType).toUpperCase();

        if (titleEl) titleEl.textContent = tuneName;
        if (metaEl) metaEl.textContent = `${duration} · ${size} · ${ext}`;
        if (filenameEl) {
            filenameEl.textContent = recording.filename || '';
            filenameEl.title = recording.filename || '';
        }

        const shareBtn = this.dialog.querySelector('#recorder-share-btn');
        if (shareBtn) {
            shareBtn.hidden = !this.player.audioRecorder?.canShare();
        }

        if (this.audioEl) {
            this.audioEl.src = recording.url;
            this.audioEl.load();
        }

        if (!this.dialog.open) {
            if (typeof this.dialog.showModal === 'function') {
                this.dialog.showModal();
            } else {
                this.dialog.setAttribute('open', '');
            }
        }
    }

    /**
     * Builds the native <dialog> element for previewing, downloading, or discarding a recording.
     * Uses closedby="any" with a pointerdown/pointerup backdrop fallback for browsers
     * without closedBy support (e.g. Safari).
     * @returns {HTMLDialogElement}
     * @private
     */
    _createPreviewDialog() {
        const dialog = document.createElement('dialog');
        dialog.id = 'recorder-preview-dialog';
        dialog.className = 'recorder-dialog';
        dialog.setAttribute('aria-labelledby', 'recorder-dialog-title');
        dialog.setAttribute('closedby', 'any');

        dialog.innerHTML = `
            <div class="recorder-dialog-surface">
                <div class="recorder-dialog-header">
                    <div class="recorder-dialog-heading">
                        <span class="recorder-dialog-badge" aria-hidden="true"></span>
                        <h1 id="recorder-dialog-title" class="recorder-dialog-title">Recording Ready</h1>
                    </div>
                    <button type="button" class="recorder-dialog-close" aria-label="Close">&times;</button>
                </div>
                <div class="recorder-dialog-body">
                    <div class="recorder-dialog-info">
                        <div class="recorder-dialog-tune"></div>
                        <div class="recorder-dialog-meta"></div>
                    </div>
                    <audio controls preload="metadata" class="recorder-audio-player"></audio>
                    <div class="recorder-dialog-filename"></div>
                </div>
                <div class="recorder-dialog-footer">
                    <button type="button" class="recorder-btn recorder-btn-primary" id="recorder-download-btn" autofocus>Download</button>
                    <button type="button" class="recorder-btn" id="recorder-share-btn" hidden>Share</button>
                    <button type="button" class="recorder-btn" id="recorder-again-btn">Record again</button>
                    <button type="button" class="recorder-btn recorder-btn-danger" id="recorder-discard-btn">Discard</button>
                </div>
            </div>
        `;

        this.audioEl = dialog.querySelector('.recorder-audio-player');

        // Pause app backing playback cleanly if the user plays back their recording
        this.audioEl.addEventListener('play', () => {
            if (this.player.midiPlayer?.isPlaying) {
                this.player.midiPlayer.pausePlayback();
            }
        });

        dialog.querySelector('.recorder-dialog-close').addEventListener('click', () => {
            this._closePreviewDialog();
        });

        dialog.querySelector('#recorder-download-btn').addEventListener('click', () => {
            if (this.player.audioRecorder?.download()) {
                Utils.showFeedback('Recording download started');
            }
        });

        dialog.querySelector('#recorder-share-btn').addEventListener('click', () => {
            this.player.audioRecorder?.share();
        });

        dialog.querySelector('#recorder-again-btn').addEventListener('click', () => {
            const recorder = this.player.audioRecorder;
            this._skipDiscardOnClose = true;
            this._closePreviewDialog();
            recorder?.discard();
            this.openArmed();
        });

        dialog.querySelector('#recorder-discard-btn').addEventListener('click', () => {
            this._closePreviewDialog();
        });

        // Clean up audio element and blob URL whenever the dialog closes (button, Esc, backdrop)
        dialog.addEventListener('close', () => {
            dialog.returnValue = '';
            this._cleanupPreviewAudio();
            if (this._skipDiscardOnClose) {
                this._skipDiscardOnClose = false;
                return;
            }
            const recorder = this.player.audioRecorder;
            if (recorder && !recorder.isRecording && !recorder.isStarting) {
                recorder.discard();
            }
        });

        // Fallback light-dismiss when native closedBy is not supported (e.g. Safari)
        if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
            const isOutside = (event) => {
                const rect = dialog.getBoundingClientRect();
                return (
                    event.clientX < rect.left ||
                    event.clientX > rect.right ||
                    event.clientY < rect.top ||
                    event.clientY > rect.bottom
                );
            };
            let pressedOutside = false;
            dialog.addEventListener('pointerdown', (event) => {
                pressedOutside = isOutside(event);
            });
            dialog.addEventListener('pointerup', (event) => {
                if (pressedOutside && isOutside(event)) {
                    this._closePreviewDialog();
                }
                pressedOutside = false;
            });
        }

        return dialog;
    }

    /**
     * Closes the preview dialog cleanly.
     * @private
     */
    _closePreviewDialog() {
        if (!this.dialog) return;
        if (typeof this.dialog.close === 'function' && this.dialog.open) {
            this.dialog.close();
        } else {
            this.dialog.removeAttribute('open');
            this._cleanupPreviewAudio();
            if (!this._skipDiscardOnClose) {
                this.player.audioRecorder?.discard();
            }
        }
    }

    /**
     * Pauses and resets the preview <audio> element.
     * @private
     */
    _cleanupPreviewAudio() {
        if (!this.audioEl) return;
        try {
            this.audioEl.pause();
            this.audioEl.removeAttribute('src');
            this.audioEl.load();
        } catch (error) {
            // Ignore media reset errors
        }
    }

    /**
     * Creates a visually hidden polite live region on load for screen reader announcements.
     * @private
     */
    _setupLiveRegion() {
        if (this.liveRegion || !document.body) return;
        const region = document.createElement('div');
        region.className = 'recorder-sr-only';
        region.setAttribute('aria-live', 'polite');
        region.setAttribute('aria-atomic', 'true');
        document.body.appendChild(region);
        this.liveRegion = region;
    }

    /**
     * Announces a brief status message to assistive technology.
     * @param {string} message - Announcement text
     * @private
     */
    _announce(message) {
        if (!this.liveRegion) return;
        this.liveRegion.textContent = message;
        clearTimeout(this._liveTimer);
        this._liveTimer = setTimeout(() => {
            if (this.liveRegion) {
                this.liveRegion.textContent = '';
            }
        }, 1200);
    }
}
