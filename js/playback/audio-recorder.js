/**
 * AudioRecorder: Records ambient room audio (app speakers + user's recorder/flute)
 * through the microphone using MediaRecorder with raw audio capture constraints.
 */
class AudioRecorder {
    static MIME_CANDIDATES = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4'
    ];

    static TIMER_INTERVAL_MS = 200;

    /**
     * @param {AbcPlayer} player - Main application controller
     */
    constructor(player) {
        this.player = player;
        this.isRecording = false;
        this.isStarting = false;
        this.mediaStream = null;
        this.mediaRecorder = null;
        this.chunks = [];
        this.startTimeMs = 0;
        this.elapsedMs = 0;
        this._timerInterval = null;
        this._sessionToken = 0;
        this._discardOnStop = false;

        this.currentBlob = null;
        this.currentUrl = null;
        this.currentMimeType = '';
        this.currentFilename = '';
        this.currentTuneTitle = '';
        this.currentDurationMs = 0;

        /** @type {Function|null} Callback invoked on recorder state transitions */
        this.onStateChange = null;
        /** @type {Function|null} Callback invoked periodically with elapsed ms while recording */
        this.onTick = null;

        this._handlePageHide = () => {
            this.discard();
        };
        window.addEventListener('pagehide', this._handlePageHide);
    }

    /**
     * Checks whether the current browser supports microphone recording via MediaRecorder.
     * @returns {boolean} True when getUserMedia and MediaRecorder are available
     */
    static isSupported() {
        return !!(
            typeof navigator !== 'undefined' &&
            navigator.mediaDevices &&
            typeof navigator.mediaDevices.getUserMedia === 'function' &&
            typeof window !== 'undefined' &&
            typeof window.MediaRecorder === 'function'
        );
    }

    /**
     * Selects the best supported audio MIME type for MediaRecorder.
     * @returns {string} Supported MIME type string, or empty string for browser default
     */
    static getSupportedMimeType() {
        if (typeof window === 'undefined' || typeof window.MediaRecorder !== 'function') {
            return '';
        }
        if (typeof window.MediaRecorder.isTypeSupported !== 'function') {
            return '';
        }

        for (const candidate of AudioRecorder.MIME_CANDIDATES) {
            try {
                if (window.MediaRecorder.isTypeSupported(candidate)) {
                    return candidate;
                }
            } catch (error) {
                // Ignore unsupported probe error and continue to next candidate
            }
        }
        return '';
    }

    /**
     * Maps a recording MIME type to an appropriate file extension.
     * @param {string} mimeType - MIME type reported by MediaRecorder or Blob
     * @returns {string} File extension without leading dot
     */
    static getFileExtension(mimeType) {
        const base = (mimeType || '').toLowerCase().split(';')[0].trim();
        if (base === 'audio/webm' || base === 'video/webm') return 'webm';
        if (base === 'audio/mp4' || base === 'video/mp4') return 'm4a';
        if (base === 'audio/x-m4a' || base === 'audio/aac') return 'm4a';
        if (base === 'audio/ogg') return 'ogg';
        if (base === 'audio/wav' || base === 'audio/wave') return 'wav';
        return 'webm';
    }

    /**
     * Formats milliseconds into M:SS (e.g. 0:00, 1:05, 12:34).
     * @param {number} ms - Duration in milliseconds
     * @returns {string} Formatted duration string
     */
    static formatDuration(ms) {
        const totalSeconds = Math.max(0, Math.floor((ms || 0) / 1000));
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes}:${String(seconds).padStart(2, '0')}`;
    }

    /**
     * Formats byte size into a compact human-readable label (e.g. 240 KB, 1.4 MB).
     * @param {number} bytes - Size in bytes
     * @returns {string} Human-readable file size
     */
    static formatFileSize(bytes) {
        if (!bytes || bytes < 0) return '0 B';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    /**
     * Resolves a human-readable title for the currently loaded tune.
     * @returns {string} Tune title or fallback name
     */
    getCurrentTuneTitle() {
        try {
            const title = this.player?.tuneManager?.getCurrentTuneTitle?.();
            if (title && title.trim() && !/^Tune \d+$/.test(title.trim())) {
                return title.trim();
            }

            const filePath = this.player?.fileManager?.currentFilePath;
            if (filePath) {
                const baseName = filePath.split('/').pop().replace(/\.abc$/i, '');
                const cleaned = baseName.replace(/[_-]+/g, ' ').trim();
                if (cleaned) return cleaned;
            }

            if (title && title.trim()) {
                return title.trim();
            }
        } catch (error) {
            console.warn('Could not read tune title for recording:', error);
        }
        return 'Recording';
    }

    /**
     * Builds a sanitized download filename from the current tune title and local timestamp.
     * @param {string} mimeType - Recording MIME type
     * @param {string} [tuneTitle] - Optional pre-captured tune title
     * @returns {string} Safe filename with matching extension
     */
    buildFilename(mimeType, tuneTitle = null) {
        const rawTitle = tuneTitle || this.getCurrentTuneTitle();
        const slug = rawTitle
            .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^[-.]+|[-.]+$/g, '')
            .slice(0, 60) || 'recording';

        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
            `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

        const ext = AudioRecorder.getFileExtension(mimeType);
        return `${slug}-${stamp}.${ext}`;
    }

    /**
     * Pre-acquires and warms the raw microphone stream without starting MediaRecorder yet.
     * Lets permission prompts happen before a count-in so recording starts cleanly on beat 1.
     * @returns {Promise<boolean>} True if a microphone stream is ready
     */
    async prepareStream() {
        if (this.mediaStream) {
            const hasLiveTrack = this.mediaStream.getAudioTracks().some(t => t.readyState === 'live');
            if (hasLiveTrack) {
                return true;
            }
            this._releaseStream();
        }

        if (!AudioRecorder.isSupported()) {
            const msg = 'Audio recording is not supported in this browser.';
            Utils.showFeedback(msg, true);
            this._emitState('error', { error: msg });
            return false;
        }

        const token = ++this._sessionToken;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });

            if (token !== this._sessionToken) {
                stream.getTracks().forEach(track => track.stop());
                return false;
            }

            this.mediaStream = stream;
            return true;
        } catch (error) {
            console.error('Error accessing microphone:', error);
            const message = this._formatStartError(error);
            Utils.showFeedback(message, true);
            this._emitState('error', { error: message });
            return false;
        }
    }

    /**
     * Releases any pre-acquired microphone stream when not actively recording.
     */
    releasePreparedStream() {
        if (this.isRecording || this.isStarting) {
            return;
        }
        this._sessionToken++;
        this._releaseStream();
    }

    /**
     * Requests raw microphone access (or reuses a stream prepared via prepareStream())
     * and starts recording via MediaRecorder.
     * Disables echo cancellation, noise suppression, and auto-gain control so
     * the app's speaker output and the acoustic instrument are captured together.
     * @returns {Promise<boolean>} True if recording started successfully
     */
    async start() {
        if (this.isRecording || this.isStarting) {
            return false;
        }

        if (!AudioRecorder.isSupported()) {
            const msg = 'Audio recording is not supported in this browser.';
            Utils.showFeedback(msg, true);
            this._emitState('error', { error: msg });
            return false;
        }

        const token = ++this._sessionToken;
        this.isStarting = true;
        this._discardOnStop = false;
        this._emitState('starting');

        try {
            let stream = this.mediaStream;
            const hasLiveTrack = stream && stream.getAudioTracks().some(t => t.readyState === 'live');
            if (!hasLiveTrack) {
                this._releaseStream();
                stream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false
                    }
                });
            }

            // If stop() or discard() ran while awaiting mic permission, release tracks immediately
            if (token !== this._sessionToken) {
                stream.getTracks().forEach(track => track.stop());
                return false;
            }

            this.mediaStream = stream;
            const preferredMimeType = AudioRecorder.getSupportedMimeType();
            const recorder = this._createMediaRecorder(stream, preferredMimeType);

            this.mediaRecorder = recorder;
            this.chunks = [];
            this.currentTuneTitle = this.getCurrentTuneTitle();

            recorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) {
                    this.chunks.push(event.data);
                }
            };

            recorder.onerror = (event) => {
                const detail = event?.error?.message || 'Unexpected audio recording error';
                console.error('MediaRecorder error:', event?.error || event);
                this._stopTimer();
                this.isRecording = false;
                this.isStarting = false;
                this.mediaRecorder = null;
                this.chunks = [];
                this._releaseStream();
                Utils.showFeedback(`Recording failed: ${detail}`, true);
                this._emitState('error', { error: detail });
            };

            recorder.onstop = () => {
                this._handleRecorderStop(recorder, preferredMimeType, token);
            };

            // Gracefully finalize if the user revokes mic access or unplugs the mic mid-recording
            stream.getAudioTracks().forEach(track => {
                track.onended = () => {
                    if (this.isRecording && token === this._sessionToken) {
                        Utils.showFeedback('Microphone disconnected — saving recording', 2500);
                        this.stop();
                    }
                };
            });

            recorder.start();

            this.isStarting = false;
            this.isRecording = true;
            this.startTimeMs = Date.now();
            this.elapsedMs = 0;
            this._startTimer();
            this._emitState('recording');

            return true;
        } catch (error) {
            console.error('Error starting audio recording:', error);
            this._stopTimer();
            this.isStarting = false;
            this.isRecording = false;
            this.mediaRecorder = null;
            this.chunks = [];
            this._releaseStream();

            const message = this._formatStartError(error);
            Utils.showFeedback(message, true);
            this._emitState('error', { error: message });
            return false;
        }
    }

    /**
     * Stops the active recording (or cancels a pending permission request).
     * Finalized audio is emitted via onStateChange with state === 'stopped'.
     * @returns {boolean} True if an active or starting recording was stopped
     */
    stop() {
        if (this.isStarting) {
            this._sessionToken++;
            this.isStarting = false;
            this._releaseStream();
            this._emitState('idle');
            return true;
        }

        if (!this.isRecording) {
            return false;
        }

        this.isRecording = false;
        this.elapsedMs = Date.now() - this.startTimeMs;
        this._stopTimer();

        try {
            if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
                this.mediaRecorder.stop();
                return true;
            }
        } catch (error) {
            console.error('Error stopping MediaRecorder:', error);
        }

        this.mediaRecorder = null;
        this._releaseStream();
        this._emitState('idle');
        return true;
    }

    /**
     * Toggles recording on or off.
     * @returns {Promise<boolean>} True if recording started, false if stopped or failed
     */
    async toggle() {
        if (this.isRecording || this.isStarting) {
            this.stop();
            return false;
        }
        return this.start();
    }

    /**
     * Triggers a browser download of the latest recorded audio file.
     * @returns {boolean} True if a download was initiated
     */
    download() {
        if (!this.currentUrl || !this.currentBlob) {
            Utils.showFeedback('No recording available to download.', true);
            return false;
        }

        try {
            const link = document.createElement('a');
            link.href = this.currentUrl;
            link.download = this.currentFilename || this.buildFilename(this.currentMimeType);
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            link.remove();
            return true;
        } catch (error) {
            console.error('Error downloading recording:', error);
            Utils.showFeedback('Could not download recording.', true);
            return false;
        }
    }

    /**
     * Builds a shareable File object for the current recording using a base MIME type
     * (some browsers, including Android Chrome, reject codec parameters in canShare).
     * @returns {File|null}
     * @private
     */
    _createShareFile() {
        if (!this.currentBlob || typeof File !== 'function') {
            return null;
        }
        const filename = this.currentFilename || this.buildFilename(this.currentMimeType);
        const rawType = this.currentMimeType || this.currentBlob.type || 'audio/webm';
        const baseType = rawType.split(';')[0].trim() || 'audio/webm';
        return new File([this.currentBlob], filename, { type: baseType });
    }

    /**
     * Checks whether the current browser can share the recorded audio file via the Web Share API.
     * @returns {boolean} True when navigator.share supports sharing this recording file
     */
    canShare() {
        if (typeof navigator === 'undefined' ||
            typeof navigator.share !== 'function' ||
            typeof navigator.canShare !== 'function') {
            return false;
        }
        const file = this._createShareFile();
        if (!file) return false;
        try {
            return navigator.canShare({ files: [file] });
        } catch (error) {
            return false;
        }
    }

    /**
     * Opens the native OS share sheet for the current recording (e.g. Android share sheet).
     * @returns {Promise<boolean>} True if shared, false if unsupported, cancelled, or failed
     */
    async share() {
        if (!this.currentBlob) {
            Utils.showFeedback('No recording available to share.', true);
            return false;
        }

        const file = this._createShareFile();
        if (!file || !this.canShare()) {
            Utils.showFeedback('Sharing audio files is not supported in this browser.', true);
            return false;
        }

        try {
            await navigator.share({
                files: [file],
                title: this.currentTuneTitle || 'Recording'
            });
            return true;
        } catch (error) {
            if (error?.name === 'AbortError') {
                return false;
            }
            console.error('Error sharing recording:', error);
            Utils.showFeedback('Could not share recording.', true);
            return false;
        }
    }

    /**
     * Discards any current recording, revokes its object URL, and stops any active capture.
     */
    discard() {
        if (this.isRecording || this.isStarting) {
            this._discardOnStop = true;
            this.stop();
        }
        this._clearRecordingData();
        this._emitState('idle');
    }

    /**
     * Returns whether a finalized recording is currently stored in memory.
     * @returns {boolean}
     */
    hasRecording() {
        return !!(this.currentBlob && this.currentUrl);
    }

    /**
     * Instantiates MediaRecorder, falling back to browser defaults if options are rejected.
     * @param {MediaStream} stream
     * @param {string} mimeType
     * @returns {MediaRecorder}
     * @private
     */
    _createMediaRecorder(stream, mimeType) {
        if (mimeType) {
            try {
                return new window.MediaRecorder(stream, { mimeType });
            } catch (error) {
                console.warn(`MediaRecorder rejected mimeType "${mimeType}", using browser default:`, error);
            }
        }
        return new window.MediaRecorder(stream);
    }

    /**
     * Finalizes the recorded Blob and releases microphone tracks when MediaRecorder stops.
     * @param {MediaRecorder} recorder
     * @param {string} preferredMimeType
     * @param {number} token
     * @private
     */
    _handleRecorderStop(recorder, preferredMimeType, token) {
        this._stopTimer();
        this.isRecording = false;
        this.isStarting = false;
        this.mediaRecorder = null;
        this._releaseStream();

        if (this._discardOnStop || token !== this._sessionToken) {
            this._discardOnStop = false;
            this.chunks = [];
            return;
        }

        const effectiveMimeType = recorder.mimeType || preferredMimeType || 'audio/webm';
        const blob = new Blob(this.chunks, { type: effectiveMimeType });
        this.chunks = [];

        if (!blob.size) {
            Utils.showFeedback('Recording was too short to save.', true);
            this._emitState('idle');
            return;
        }

        // Release any previous recording URL before creating a new one
        this._revokeCurrentUrl();

        this.currentBlob = blob;
        this.currentMimeType = effectiveMimeType;
        this.currentUrl = URL.createObjectURL(blob);
        this.currentDurationMs = Math.max(this.elapsedMs, Date.now() - this.startTimeMs);
        this.currentFilename = this.buildFilename(effectiveMimeType, this.currentTuneTitle);

        this._emitState('stopped');
    }

    /**
     * Translates getUserMedia / MediaRecorder errors into user-facing feedback.
     * @param {Error} error
     * @returns {string}
     * @private
     */
    _formatStartError(error) {
        const name = error?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            return 'Microphone access denied. Please allow microphone permission to record.';
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            return 'No microphone found. Please connect a microphone and try again.';
        }
        if (name === 'NotReadableError' || name === 'TrackStartError') {
            return 'Microphone is currently in use by another app or unavailable.';
        }
        if (name === 'OverconstrainedError') {
            return 'Microphone does not support raw audio recording settings.';
        }
        if (name === 'SecurityError') {
            return 'Microphone recording requires a secure (HTTPS or localhost) connection.';
        }
        return error?.message ? `Could not start recording: ${error.message}` : 'Could not start recording.';
    }

    /**
     * Starts the elapsed-time ticker while recording.
     * @private
     */
    _startTimer() {
        this._stopTimer();
        this._timerInterval = setInterval(() => {
            if (!this.isRecording) return;
            this.elapsedMs = Date.now() - this.startTimeMs;
            if (typeof this.onTick === 'function') {
                this.onTick(this.elapsedMs);
            }
        }, AudioRecorder.TIMER_INTERVAL_MS);
    }

    /**
     * Stops the elapsed-time ticker.
     * @private
     */
    _stopTimer() {
        if (this._timerInterval) {
            clearInterval(this._timerInterval);
            this._timerInterval = null;
        }
    }

    /**
     * Stops and releases all active microphone tracks so the browser mic indicator turns off.
     * @private
     */
    _releaseStream() {
        if (!this.mediaStream) return;
        try {
            this.mediaStream.getTracks().forEach(track => {
                track.onended = null;
                track.stop();
            });
        } catch (error) {
            console.error('Error stopping microphone tracks:', error);
        }
        this.mediaStream = null;
    }

    /**
     * Revokes the current Blob object URL if one exists.
     * @private
     */
    _revokeCurrentUrl() {
        if (!this.currentUrl) return;
        try {
            URL.revokeObjectURL(this.currentUrl);
        } catch (error) {
            // Ignore revoke failures
        }
        this.currentUrl = null;
    }

    /**
     * Clears in-memory recording Blob and metadata.
     * @private
     */
    _clearRecordingData() {
        this._revokeCurrentUrl();
        this.chunks = [];
        this.currentBlob = null;
        this.currentMimeType = '';
        this.currentFilename = '';
        this.currentTuneTitle = '';
        this.currentDurationMs = 0;
        this.elapsedMs = 0;
    }

    /**
     * Notifies the state change listener with a snapshot of recorder state.
     * @param {'idle'|'starting'|'recording'|'stopped'|'error'} state
     * @param {Object} [extra={}]
     * @private
     */
    _emitState(state, extra = {}) {
        if (typeof this.onStateChange !== 'function') return;
        this.onStateChange({
            state,
            isRecording: this.isRecording,
            elapsedMs: this.elapsedMs,
            blob: this.currentBlob,
            url: this.currentUrl,
            mimeType: this.currentMimeType,
            filename: this.currentFilename,
            tuneTitle: this.currentTuneTitle,
            durationMs: this.currentDurationMs,
            ...extra
        });
    }
}
