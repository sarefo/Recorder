/**
 * RecorderUI: Manages the Record button in the overlay, the compact floating
 * recording status pill (draggable via pointer or keyboard), and the native
 * <dialog> preview/download modal shown when a recording finishes.
 */
class RecorderUI {
    static DRAG_THRESHOLD_PX = 4;
    static KEYBOARD_STEP_PX = 16;
    static VIEWPORT_MARGIN_PX = 8;

    /**
     * @param {AbcPlayer} player - Main application controller
     */
    constructor(player) {
        this.player = player;
        this.recordButton = null;
        this.pill = null;
        this.timerEl = null;
        this.dialog = null;
        this.audioEl = null;
        this.liveRegion = null;
        this._liveTimer = null;
        this._pillCustomPosition = false;
        this._skipDiscardOnClose = false;

        this._bindRecorderCallbacks();
        this._setupLiveRegion();
        this._bindResizeClamp();
    }

    /**
     * Creates the Record toggle button placed inside the overlay playback group.
     * @returns {HTMLButtonElement} The record button element
     */
    createButton() {
        const button = document.createElement('button');
        button.id = 'record-button';
        button.type = 'button';
        button.title = 'Record audio (speakers + instrument)';
        button.setAttribute('aria-label', 'Record audio');
        button.setAttribute('aria-pressed', 'false');
        button.innerHTML =
            '<span class="record-btn-dot" aria-hidden="true"></span>' +
            '<span class="record-btn-label">Rec</span>';

        button.addEventListener('click', async () => {
            const recorder = this.player.audioRecorder;
            if (!recorder) return;

            if (recorder.isRecording || recorder.isStarting) {
                this.player.mobileUI?.setOverlayOpen(false);
                recorder.stop();
                return;
            }

            // Close the overlay immediately so the score is unobstructed
            this.player.mobileUI?.setOverlayOpen(false);
            await recorder.start();
        });

        this.recordButton = button;
        return button;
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
     * Updates the button, floating pill, and preview dialog on state transitions.
     * @param {Object} snapshot - Recorder state snapshot
     * @private
     */
    _handleStateChange(snapshot) {
        const { state } = snapshot;

        this._updateRecordButton(state === 'recording' || state === 'starting');

        if (state === 'recording') {
            this._showPill();
            this._updateTimer(snapshot.elapsedMs || 0);
            this._announce('Recording started');
        } else if (state === 'stopped') {
            this._hidePill();
            this._announce('Recording stopped. Preview ready.');
            this._showPreviewDialog(snapshot);
        } else if (state === 'idle' || state === 'error') {
            this._hidePill();
        }
    }

    /**
     * Syncs the #record-button appearance and accessibility state.
     * @param {boolean} recording - Whether recording is active
     * @private
     */
    _updateRecordButton(recording) {
        const btn = this.recordButton || document.getElementById('record-button');
        if (!btn) return;

        btn.classList.toggle('recording', recording);
        btn.setAttribute('aria-pressed', String(recording));
        btn.setAttribute('aria-label', recording ? 'Stop recording' : 'Record audio');
        btn.title = recording ? 'Stop recording' : 'Record audio (speakers + instrument)';

        const label = btn.querySelector('.record-btn-label');
        if (label) {
            label.textContent = recording ? 'Stop' : 'Rec';
        }
    }

    /**
     * Creates (lazily) and shows the compact floating recording pill.
     * @private
     */
    _showPill() {
        if (!this.pill) {
            this.pill = this._createPill();
            document.body.appendChild(this.pill);
        }

        this.pill.hidden = false;
        document.body.classList.add('audio-recording');
        if (this._pillCustomPosition) {
            this._clampPillToViewport();
        }
    }

    /**
     * Hides the floating recording pill.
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
     * Builds the compact floating recording pill with a dedicated drag handle,
     * pulsing red indicator dot, monospace timer, and Stop button.
     * @returns {HTMLElement} The pill element
     * @private
     */
    _createPill() {
        const pill = document.createElement('div');
        pill.id = 'recorder-pill';
        pill.className = 'recorder-pill';
        pill.hidden = true;
        pill.setAttribute('role', 'region');
        pill.setAttribute('aria-label', 'Active audio recording');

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

        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'recorder-stop-btn';
        stopBtn.title = 'Stop recording';
        stopBtn.setAttribute('aria-label', 'Stop recording');
        stopBtn.innerHTML =
            '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">' +
            '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/>' +
            '</svg>' +
            '<span>Stop</span>';
        stopBtn.addEventListener('click', () => {
            this.player.audioRecorder?.stop();
        });

        pill.append(dragHandle, statusWrap, stopBtn);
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
                    <button type="button" class="recorder-btn" id="recorder-again-btn">Record again</button>
                    <button type="button" class="recorder-btn recorder-btn-danger" id="recorder-discard-btn">Discard</button>
                </div>
            </div>
        `;

        this.audioEl = dialog.querySelector('.recorder-audio-player');

        // Pause app backing playback if the user plays back their recording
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

        dialog.querySelector('#recorder-again-btn').addEventListener('click', async () => {
            const recorder = this.player.audioRecorder;
            this._skipDiscardOnClose = true;
            this._closePreviewDialog();
            recorder?.discard();
            await recorder?.start();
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
            this.player.audioRecorder?.discard();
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
