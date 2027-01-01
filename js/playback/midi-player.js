/**
 * Manages MIDI playback functionality with enhanced controls
 */
class MidiPlayer {
    // Lead before the count-in's first click, long enough for the scheduler to
    // place it and for the synth buffer to be handed to the audio thread
    static COUNT_IN_LEAD_SEC = 0.06;

    constructor() {
        this.midiPlayer = null;
        this.isPlaying = false;
        this.audioContext = null;
        this.playbackSettings = {
            chordsOn: false,
            voicesOn: false,
            metronomeOn: true,
            tempo: 100, // Default tempo percentage (100%)
            loopEnabled: true // Loop playback when song ends
        };

        // Add custom metronome. Its clicks follow the music's own beat grid
        // rather than free-running, so an A-B region of any length loops
        // without the beat sliding away from the notes.
        this.customMetronome = new CustomMetronome();
        this.customMetronome.setBeatGridProvider(() => this.getBeatGrid());
        this.lastTimeSignature = 4; // Default 4/4 time
        this.lastTempo = 120;       // Default tempo

        // Add tuning manager
        this.tuningManager = new TuningManager();

        // Initialize tuning manager with shared audio context when MIDI player is initialized
        this.tuningManagerInitialized = false;

        // Track onEnded callback to prevent duplicates
        this.onEndedCallbackActive = false;

        // Whether the synth has been initialized and primed for the current tune.
        // CreateSynth has no public property that reflects this, so track it here;
        // re-initializing on resume would reset the paused position to 0.
        this.synthInitialized = false;

        // Monotonic token identifying the latest play/pause/seek action. A start
        // attempt records the token before its awaits (prep delay, count-in) and
        // aborts if a newer action bumped it, so two starts can never overlap.
        this.playSession = 0;

        // Tracks a pending restart() waiting on an in-flight file load so
        // loadFile()'s own stopPlayback()/init() cannot cancel the user's Backspace
        this._restartToken = 0;

        // Same idea for init(): render() fires it without awaiting, and startup
        // renders twice (saved tune, then the URL's copy 100ms later). The first,
        // cold init -- audio context, soundfonts -- can finish last and would then
        // hand the timing callbacks the discarded SVG: audio plays, but the notes
        // it highlights are no longer in the page. A superseded init bails.
        this.initSession = 0;

        // Set while _disengageLoopKeepingPosition swaps the seamless loop
        // back to plain playback, so a stray onEnded from the old source
        // can't be misread as the tune actually finishing
        this._suspendEndedCallback = false;

        // Track whether this is the first play (for count-in bar)
        // First play always gets count-in, loop repeats don't
        this.isFirstPlay = true;

        // In-flight init() promise so clicking Play mid-load waits cleanly instead
        // of playing a stale buffer or spawning a competing init
        this._initPromise = null;

        // Tracks whether an in-flight updatePlaybackSettings() should resume
        // playback once the latest init() settles (preserved across overlapping
        // toggles, cleared by explicit stop/pause/song-load)
        this._resumeAfterUpdate = false;
        this._updateToken = 0;

        // Transient single-pass override (used by air-recording auto-stop):
        // plays one pass without looping even when loopEnabled is true, without
        // mutating the user's saved loop preference
        this.singlePassMode = false;

        /** @type {Function|null} Callback invoked when playback reaches a natural end */
        this.onPlaybackFinished = null;

        /** @type {Function|null} Callback invoked when music starts (after any count-in) */
        this.onMusicStart = null;

        // Track whether the current synth was initialized with count-in
        // Used for gapless looping - need to reinitialize once to remove count-in
        this.synthHasCountIn = false;

        // Auto-scroll manager reference (will be set by AbcPlayer)
        this.autoScrollManager = null;

        // Optional backing source manager for ABC / MIDI / Audio accompaniment (set by AbcPlayer)
        this.backingSourceManager = null;

        // Schedules loop repeats on the audio clock so the seam stays in time
        // (see SeamlessLooper); created lazily per synth instance
        this.looper = null;

        // Audio-clock time a scheduled-but-not-yet-sounding start will begin
        // at, so the count-in can be clicked out on the grid the music will
        // land on. Null whenever nothing is waiting on the clock.
        this.scheduledStartSec = null;

        // Track preparation delay state and timeout
        this.isPreparingToPlay = false;
        this.preparationTimeout = null;
        this.preparationDelayMs = 2000; // 2-second delay before playback starts
        this.resumeDelayMs = 300; // resuming a pause needs only a short buffer
    }

    /**
     * Creates the audio context
     */
    createAudioContext() {
        if (!this.audioContext) {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
        // The metronome has to be on the same clock as the synth, or the
        // positions it reads out of the synth mean nothing
        this.customMetronome.useAudioContext(this.audioContext);
        return this.audioContext;
    }

    /**
     * Where the music's beat grid currently sits on the audio clock.
     *
     * The synth's startTimeSec is the audio-clock time of music position 0, and
     * SeamlessLooper keeps it accurate across every loop seam, so a metronome
     * derived from it stays on the printed beats wherever an A-B region begins
     * and however many beats long it is.
     *
     * @returns {{originSec: number, pickupBeats: number}|null} null when no
     *   music is running or the clocks are not comparable, in which case the
     *   metronome free-runs (the count-in, and constant metronome mode)
     */
    getBeatGrid() {
        if (!this.audioContext || this.customMetronome.audioContext !== this.audioContext) {
            return null;
        }

        const synth = this.midiPlayer;
        let originSec = null;
        if (this.scheduledStartSec !== null
            && this.audioContext.currentTime < this.scheduledStartSec) {
            // The music is on the clock but not sounding yet (the count-in).
            // Using the time it will start at is what puts the count-in on the
            // same grid, and it also keeps a stale startTimeSec from a previous
            // pass out of the way.
            originSec = this.scheduledStartSec;
        } else if (synth && synth.isRunning && typeof synth.startTimeSec === 'number') {
            originSec = synth.startTimeSec;
        }
        if (originSec === null) return null;

        // A pickup shifts every bar line, so the accent has to shift with it
        return { originSec, pickupBeats: this.getPickupBeats() };
    }

    /**
     * Creates the MIDI player instance
     */
    createMidiPlayer() {
        if (!this.midiPlayer) {
            this.midiPlayer = new ABCJS.synth.CreateSynth();

        }
        return this.midiPlayer;
    }

    /**
     * Destroys current MIDI player and creates a new one
     * This prevents callback conflicts when reinitializing
     */
    recreateMidiPlayer() {
        // Clean up existing player
        if (this.midiPlayer) {
            try {
                // Stop any ongoing playback
                this.midiPlayer.stop();
            } catch (e) {
                // Ignore errors during cleanup
            }
        }
        
        // Create new player
        this.midiPlayer = new ABCJS.synth.CreateSynth();
        this.synthInitialized = false;
        return this.midiPlayer;
    }

    /**
     * Invalidates any in-flight start attempt (preparation delay or count-in)
     * so a seek or other takeover can start playback cleanly.
     */
    interruptPendingStart() {
        this.playSession++;
        this.cancelScheduledStart();
        if (this.preparationTimeout) {
            clearTimeout(this.preparationTimeout);
            this.preparationTimeout = null;
        }
        this.isPreparingToPlay = false;
    }

    /**
     * Calculates the tempo settings based on visual object metadata
     * @param {Object} visualObj - The ABC visual object
     * @returns {Object} Tempo settings including adjusted tempo and milliseconds per measure
     */
    calculateTempoSettings(visualObj) {
        // Validate that visualObj has the required methods
        if (!visualObj || typeof visualObj.getBpm !== 'function') {
            console.warn('Visual object missing getBpm method, using defaults');
            const adjustedTempo = (120 * this.playbackSettings.tempo) / 100;
            return {
                adjustedTempo,
                millisecondsPerMeasure: (60000 * 4) / adjustedTempo
            };
        }

        // Get the base tempo from the tune
        // getBpm() returns beats per minute in the time signature's beat unit
        // (e.g., half-note BPM for 2/2, dotted-quarter BPM for 6/8)
        const baseTempo = visualObj.getBpm() || 120;
        const adjustedTempo = (baseTempo * this.playbackSettings.tempo) / 100;

        // Use ABCJS's own millisecondsPerMeasure() which correctly handles all
        // time signatures (cut time, compound time, etc.) and Q: notations
        const millisecondsPerMeasure = typeof visualObj.millisecondsPerMeasure === 'function'
            ? visualObj.millisecondsPerMeasure(adjustedTempo)
            : (60000 * 4) / adjustedTempo;

        return {
            adjustedTempo,
            millisecondsPerMeasure
        };
    }


    /**
    * Updates metronome settings based on visual object data
    * @param {Object} visualObj - The ABC visual object
    */
    async updateMetronome(visualObj) {
        // Validate visual object
        if (!visualObj || typeof visualObj.getBpm !== 'function') {
            console.warn('Visual object missing required methods for metronome, using defaults');
            const adjustedTempo = (120 * this.playbackSettings.tempo) / 100;
            this.lastTempo = adjustedTempo;
            this.lastTimeSignature = 4;
            return;
        }

        // Extract beats per measure using ABCJS method (handles cut time, compound time, etc.)
        const beatsPerMeasure = typeof visualObj.getBeatsPerMeasure === 'function'
            ? visualObj.getBeatsPerMeasure()
            : 4;

        // Extract tempo from the visual object (same method as MIDI)
        const baseTempo = visualObj.getBpm() || 120;
        const adjustedTempo = (baseTempo * this.playbackSettings.tempo) / 100;

        // Update saved values
        this.lastTimeSignature = beatsPerMeasure;
        this.lastTempo = adjustedTempo;

        // Update metronome if it's running
        if (this.customMetronome.isPlaying) {
            this.customMetronome.setTimeSignature(beatsPerMeasure);
            // Only update tempo if it's different to avoid unnecessary restarts
            if (this.customMetronome.tempo !== adjustedTempo) {
                await this.customMetronome.setTempo(adjustedTempo);
            }
        } else {
            // Always update the metronome's internal tempo value when not playing
            this.customMetronome.tempo = adjustedTempo;
        }
    }

    /**
     * Resolves the current tune's backing mode and whether external MIDI/Audio
     * accompaniment should replace abcjs's built-in gchord playback.
     * @returns {{ filePath: string|null, mode: 'abc'|'midi'|'audio', useExternalBacking: boolean }}
     * @private
     */
    _getActiveBackingContext() {
        const filePath = window.app?.fileManager?.currentFilePath || null;
        const tuneIndex = window.app?.tuneManager?.currentTuneIndex || 0;
        // External midi/ and audio/ files correspond to Tune 0 of a file;
        // secondary tunes in multi-tune files (e.g. alternate keys in
        // detective_conan.abc or tune collections) use built-in ABC chords.
        const mode = (tuneIndex === 0 && this.backingSourceManager)
            ? this.backingSourceManager.getModeForFile(filePath)
            : 'abc';
        return {
            filePath,
            mode,
            useExternalBacking: Boolean(this.playbackSettings.chordsOn && mode !== 'abc')
        };
    }

    /**
     * Kicks off fetching/rendering the external MIDI or Audio backing track
     * immediately in parallel with abcjs init/prime. Does NOT require a running
     * AudioContext, so cold page loads finish preloading while the user is
     * looking at the sheet music instead of stalling when Play/Backspace is pressed.
     * @param {number} session - Active initSession token
     * @returns {Promise<{ mode: string, buffer: AudioBuffer|null, error: Error|null }|null>}
     * @private
     */
    _preloadExternalBacking(session) {
        const { filePath, mode, useExternalBacking } = this._getActiveBackingContext();
        if (!useExternalBacking || !this.backingSourceManager || !this.audioContext) {
            return null;
        }

        const manualSteps = window.app?.mobileUI?.transposeSteps || 0;
        const isDizi = window.app?.fingeringManager?.currentFingeringSystem === 'diziD';
        const diziShift = isDizi
            ? (window.app?.transposeManager?.getFingeringSystemShift('baroque', 'diziD') || 0)
            : 0;
        const fineTuningCents = this.tuningManager ? (this.tuningManager.getTuningOffset() || 0) : 0;

        // Only display a loading status if preloading actually takes noticeably
        // longer than an instant cache hit (avoids status-bar flicker)
        let statusShown = false;
        const statusTimer = setTimeout(() => {
            if (session === this.initSession) {
                statusShown = true;
                const label = this.backingSourceManager?.getModeLabel(mode, filePath) || BackingSourceManager.getModeLabel(mode);
                this.updateStatusDisplay(mode === 'audio' ? 'Loading audio backing…' : `Loading ${label}…`);
            }
        }, 150);

        return this.backingSourceManager.getBackingBuffer(
            this.audioContext,
            filePath,
            {
                tempoPercent: this.playbackSettings.tempo,
                transposeSemitones: manualSteps + diziShift,
                fineTuningCents
            }
        ).then((buffer) => {
            clearTimeout(statusTimer);
            if (statusShown && session === this.initSession) {
                this.updateStatusDisplay('');
            }
            return { mode, buffer, error: null };
        }).catch((error) => {
            clearTimeout(statusTimer);
            return { mode, buffer: null, error };
        });
    }

    /**
     * Mixes a preloaded MIDI or stretched Audio backing track into the primed
     * abcjs synth buffer so SeamlessLooper, count-in, anchors, seeking and
     * auto-scroll stay sample-accurately locked to one AudioBuffer.
     * @param {number} session - Active initSession token
     * @param {Promise|null} preloadPromise - Promise returned by _preloadExternalBacking()
     * @returns {Promise<void>}
     * @private
     */
    async _applyExternalBacking(session, preloadPromise = null) {
        const promise = preloadPromise || this._preloadExternalBacking(session);
        if (!promise || !this.midiPlayer || !this.audioContext) {
            return;
        }

        const result = await promise;
        if (!result || session !== this.initSession) return;

        if (result.error) {
            console.warn(`[MidiPlayer] Failed to load ${result.mode} backing, falling back:`, result.error);
            const filePath = window.app?.fileManager?.currentFilePath || null;
            const label = this.backingSourceManager?.getModeLabel(result.mode, filePath) || BackingSourceManager.getModeLabel(result.mode);
            this.updateStatusDisplay(`${label} backing unavailable`);
            return;
        }
        if (!result.buffer) return;

        const melodyBuffer = this.midiPlayer.getAudioBuffer ? this.midiPlayer.getAudioBuffer() : null;
        const targetDurationSec = (typeof this.midiPlayer.duration === 'number' && this.midiPlayer.duration > 0)
            ? this.midiPlayer.duration
            : (melodyBuffer ? melodyBuffer.duration : null);

        const mixed = BackingSourceManager.mixBuffers(
            this.audioContext,
            melodyBuffer,
            result.buffer,
            {
                includeMelody: this.playbackSettings.voicesOn,
                melodyGain: 0.85,
                backingGain: 1.0,
                targetDurationSec
            }
        );
        if (!mixed || session !== this.initSession) return;

        // Replace abcjs's internal audioBuffers[0] directly (where both
        // CreateSynth.prototype.start() and getAudioBuffer() read from)
        // without shadowing getAudioBuffer on the instance.
        if (Array.isArray(this.midiPlayer.audioBuffers)) {
            this.midiPlayer.audioBuffers[0] = mixed;
        } else {
            this.midiPlayer.audioBuffers = [mixed];
        }
        this.midiPlayer.audioBuffer = mixed;
        if (!(this.midiPlayer.duration > 0)) {
            this.midiPlayer.duration = mixed.duration;
        }
    }

    /**
     * Switches the active backing source ('abc', 'midi', or 'audio') for the
     * current tune and refreshes playback cleanly.
     * @param {'abc'|'midi'|'audio'} mode
     * @param {Object} visualObj
     * @returns {Promise<'abc'|'midi'|'audio'>} Effective mode applied
     */
    async setBackingMode(mode, visualObj) {
        const filePath = window.app?.fileManager?.currentFilePath || null;
        if (!this.backingSourceManager) return 'abc';

        const effective = this.backingSourceManager.setModeForFile(filePath, mode);

        // Selecting MIDI or Audio implies wanting accompaniment audible
        const nextSettings = {};
        if (effective !== 'abc' && !this.playbackSettings.chordsOn) {
            this.playbackSettings.chordsOn = true;
            nextSettings.chordsOn = true;
            window.app?.settingsManager?.set('chordsOn', true);
        }

        // Update UI immediately before async synth/MIDI rendering so the toggle
        // feels responsive and doesn't invite accidental double-clicks
        window.app?.uiControls?.updatePlaybackButtons?.();
        window.app?.uiControls?.updateBackingSourceControls?.();
        window.app?.uiControls?.checkConstantMetronomeMode?.();

        if (visualObj) {
            await this.updatePlaybackSettings(nextSettings, visualObj);
        }
        window.app?.uiControls?.updateBackingSourceControls?.();
        return effective;
    }

    /**
     * Prepares playback options based on current settings
     * @returns {Object} MIDI playback options
     */
    preparePlaybackOptions() {
        // Start with base octave transpose for recorder range
        let totalTranspose = 12; // Base octave up (12 semitones)

        // Add fine tuning if available (convert cents to semitones)
        if (this.tuningManager) {
            const tuningOffsetCents = this.tuningManager.getTuningOffset();
            if (Math.abs(tuningOffsetCents) > 5) { // Only apply if significant offset
                const additionalSemitones = Math.round(tuningOffsetCents / 100);
                totalTranspose += additionalSemitones;
            }
        }

        const { useExternalBacking } = this._getActiveBackingContext();

        const options = {
            // https://en.wikipedia.org/wiki/General_MIDI#Program_change_events
            program: 13, // Marimba for melody/voices
            // program: 73, // Flute instrument (MIDI program 73)
            chordprog: 106, // chords: Electric Piano 1 
            bassprog: 34, // bass notes (first beat): electric bass
            midiTranspose: totalTranspose,
            chordsOff: !this.playbackSettings.chordsOn || useExternalBacking,
            voicesOff: !this.playbackSettings.voicesOn,
            drum: "", // Disable ABCJS drum - using CustomMetronome instead
            drumBars: 1,
            drumIntro: 0, // No ABCJS drum intro - CustomMetronome handles count-in
            // Additional metronome settings
            drumOn: false, // Disable ABCJS drum - using CustomMetronome instead
            //soundFontUrl: "https://paulrosen.github.io/midi-js-soundfonts/FluidR3_GM/",
            // Define specific drum sounds
            preferredDrum: "hi-hat", // Options: "bass-drum", "snare-drum", "hi-hat", "tambourine", "woodblock"
            // Set volume levels for different beats
            staccato: 0.3,
            beatAccents: [0.75, 0.5, 0.5, 0.5]  // Accent patterns: first beat gets more emphasis
        };


        return options;
    }

    /**
     * Initializes the MIDI player with the provided visual object
     * @param {Object} visualObj - The ABC visual object
     * @returns {Promise<boolean>} Success state
     */
    async init(visualObj) {
        const session = ++this.initSession;
        const run = async () => {
        try {
            // Validate visual object before proceeding
            if (!visualObj || typeof visualObj !== 'object') {
                console.error('Invalid visual object provided to MIDI player');
                this.updateStatusDisplay("Error: Invalid music data");
                return false;
            }

            // Check if visual object has the required structure for MIDI playback
            if (!visualObj.lines || !Array.isArray(visualObj.lines) || visualObj.lines.length === 0) {
                console.warn('Visual object missing required lines array for MIDI playback');
                this.updateStatusDisplay("No playable content found");
                return false;
            }

            // Ensure audio context exists
            this.createAudioContext();

            // Cancel any pending count-in or scheduled start before tearing
            // down the synth: otherwise a count-in timer that wakes up after
            // recreateMidiPlayer() would think audio is already scheduled and
            // start note highlighting in complete silence.
            this.interruptPendingStart();

            // Always start from a fresh CreateSynth instance so no audioBuffers,
            // callbacks, or looper bindings from a previous song can ever linger
            this.stopSeamlessLoop();
            this.recreateMidiPlayer();

            // Kick off MIDI/Audio backing fetch, sample decode, and synthesis
            // immediately in parallel with abcjs init/prime — this also runs to
            // completion while AudioContext is suspended on cold page loads
            // (where abcjs prime() parks waiting for audioContext.resume()).
            const backingPromise = this._preloadExternalBacking(session);

            // Calculate tempo settings
            const { millisecondsPerMeasure } = this.calculateTempoSettings(visualObj);

            // Get playback options
            const options = this.preparePlaybackOptions();

            // Add onEnded callback to handle playback completion
            options.onEnded = () => this._handlePlaybackEnded();


            // Initialize MIDI with all current settings
            this.synthInitialized = false;
            try {
                await this.midiPlayer.init({
                    visualObj: visualObj,
                    audioContext: this.audioContext,
                    millisecondsPerMeasure: millisecondsPerMeasure,
                    options: options
                });
                // Synth no longer has count-in (handled by CustomMetronome externally)
                this.synthHasCountIn = false;
            } catch (synthError) {
                if (session !== this.initSession) return false;
                console.error('ABCJS synth initialization failed:', synthError);
                this.updateStatusDisplay("MIDI playback not available for this tune");
                return false;
            }
            if (session !== this.initSession) return false;

            // Update metronome with the current time signature and tempo from the visual object
            await this.updateMetronome(visualObj);
            if (session !== this.initSession) return false;

            // Load and prepare the synth
            try {
                await this.midiPlayer.prime();
            } catch (primeError) {
                if (session !== this.initSession) return false;
                console.error('MIDI player prime failed:', primeError);
                this.updateStatusDisplay("MIDI initialization failed");
                return false;
            }
            if (session !== this.initSession) return false;

            // Layer optional full MIDI or stretched Audio accompaniment into the synth buffer
            await this._applyExternalBacking(session, backingPromise);
            if (session !== this.initSession) return false;

            this.synthInitialized = true;

            // Initialize auto-scroll manager if available
            if (this.autoScrollManager) {
                // Pass the adjusted tempo so auto-scroll timing matches playback
                const baseTempo = visualObj.getBpm ? visualObj.getBpm() : 120;
                const adjustedTempo = (baseTempo * this.playbackSettings.tempo) / 100;
                // No count-in in MIDI synth (handled externally by CustomMetronome)
                this.autoScrollManager.init(visualObj, adjustedTempo, false);
            }

            // Initialize tuning manager with shared audio context (only when
            // running so a suspended context before the first user gesture
            // never blocks init() from completing)
            if (!this.tuningManagerInitialized && this.audioContext.state === 'running') {
                await this.tuningManager.init(this.audioContext);
                this.tuningManagerInitialized = true;
            }

            // Apply fine tuning after synth is initialized
            this.applyFineTuning();

            this.updatePlayButtonState(false);
            return true;
        } catch (error) {
            console.error("Error initializing MIDI player:", error);
            this.updateStatusDisplay("Error initializing audio");
            return false;
        }
        };
        const promise = run();
        this._initPromise = promise;
        try {
            return await promise;
        } finally {
            if (this._initPromise === promise) {
                this._initPromise = null;
            }
        }
    }

    /**
     * Waits for any in-flight init() to settle and initializes the synth if
     * it is still not ready. Ensures callers never start playback against a
     * half-primed voice-only buffer while external MIDI/Audio is rendering.
     * @param {Object} visualObj - The ABC visual object
     * @returns {Promise<boolean>} Whether the synth is ready for playback
     */
    async ensureInitialized(visualObj) {
        while (this._initPromise) {
            await this._initPromise;
        }
        if (!this.synthInitialized && visualObj) {
            await this.init(visualObj);
            while (this._initPromise) {
                await this._initPromise;
            }
        }
        return Boolean(this.synthInitialized && this.midiPlayer);
    }

    /**
     * Initializes the MIDI player with a fresh player instance to prevent callback conflicts
     * @param {Object} visualObj - The ABC visual object
     * @returns {Promise<boolean>} Success state
     */
    async initWithNewPlayer(visualObj) {
        // init() already stops seamless looping, recreates CreateSynth, and
        // tracks _initPromise + initSession in one unified path.
        return this.init(visualObj);
    }

    /**
     * Updates the play button state
     * @param {boolean} disabled - Whether the button should be disabled
     */
    updatePlayButtonState(disabled = false) {
        this.onPlayStateChange?.();
        const playButton = document.getElementById('play-button');
        if (playButton) {
            playButton.disabled = disabled;
            if (this.isPreparingToPlay) {
                playButton.textContent = '⏱';
                playButton.title = 'Preparing to play...';
            } else {
                playButton.textContent = this.isPlaying ? '⏸' : '▶';
                playButton.title = (this.isPlaying ? 'Pause' : 'Play') +
                    '\nHold to restart (or press Backspace)';
            }
        }
    }

    /**
     * Updates the status display with a message
     * @param {string} message - Message to display
     */
    updateStatusDisplay(message) {
        const statusEl = document.getElementById('midi-status');
        if (statusEl) {
            clearTimeout(this._statusTimeout);
            this._statusTimeout = null;
            statusEl.textContent = message;
            // Auto-hide after 3 seconds if non-empty and not an error
            if (message && !message.toLowerCase().includes('error')) {
                this._statusTimeout = setTimeout(() => {
                    this._statusTimeout = null;
                    statusEl.textContent = '';
                }, 3000);
            }
        }
    }

    /**
     * Cancels any pending preparation delay or count-in wait, resolving its
     * awaiting promise immediately so callers never hang.
     * @private
     */
    _cancelPendingWaits() {
        if (this.preparationTimeout) {
            clearTimeout(this.preparationTimeout);
            this.preparationTimeout = null;
        }
        if (this._prepResolve) {
            const resolve = this._prepResolve;
            this._prepResolve = null;
            resolve();
        }
        if (this._countInTimeout) {
            clearTimeout(this._countInTimeout);
            this._countInTimeout = null;
        }
        if (this._countInResolve) {
            const resolve = this._countInResolve;
            this._countInResolve = null;
            resolve();
        }
    }

    /**
     * Pauses the current playback
     * @returns {Promise<boolean>} Success state
     */
    async pausePlayback() {
        try {
            // Invalidate any in-flight start attempt or pending resume
            this.playSession++;
            this._restartToken++;
            this._resumeAfterUpdate = false;

            await this.midiPlayer.pause();

            // The synth's pause silences the loop's sources and records the
            // position; the looper only needs its pending repeats cancelled
            this.scheduledStartSec = null;
            this.stopSeamlessLoop();

            // Keep metronome and playing state in sync even for direct callers
            if (this.customMetronome.isPlaying) {
                this.customMetronome.stop();
            }

            // Pause auto-scroll
            if (this.autoScrollManager) {
                this.autoScrollManager.pause();
            }

            this.isPlaying = false;
            this.updatePlayButtonState();
            this.updateStatusDisplay("Playback paused");
            return true;
        } catch (error) {
            console.error("Error pausing playback:", error);
            return false;
        }
    }

    /**
     * Plays the count-in bar and hands over to the music without a seam.
     *
     * The music's start is placed on the audio clock up front, so the count-in
     * clicks and the first note come off one grid. Waiting out the count-in and
     * only then telling abcjs to "start now" — which is all abcjs offers — put
     * the main thread's latency between the last click and the first note.
     *
     * @param {number} bpm - Tempo the count-in and the music run at
     * @param {number} numerator - Beats in the count-in bar
     * @param {number} startFromSec - Position in the tune the music begins at
     * @returns {Promise<boolean>} Whether the music was placed on the clock
     *   (false means the caller still has to start it the ordinary way)
     */
    async playCountIn(bpm, numerator, startFromSec, session) {
        // currentTime does not advance while suspended, so the clock has to be
        // running before anything can be scheduled against it
        if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
            if (session !== undefined && session !== this.playSession) return false;
        }

        // Nothing may be sounding when the new start goes on the clock
        this.stopSeamlessLoop();
        if (this.midiPlayer.isRunning) {
            this.midiPlayer.stop();
        }

        const secondsPerBeat = 60.0 / bpm;
        const pickupBeats = this.getPickupBeats();
        // The count-in always clicks one full bar first. Without a pickup the
        // music follows straight on; with one, the clicks carry on into the
        // pickup's bar and the pickup comes in on its own beat, so a 3-beat
        // pickup in 4/4 still gets 4 + 1 clicks rather than a lone one.
        const leadInBeats = pickupBeats > 0
            ? 2 * numerator - pickupBeats
            : numerator;
        const musicStartAt = this.audioContext.currentTime
            + MidiPlayer.COUNT_IN_LEAD_SEC
            + leadInBeats * secondsPerBeat;

        // Publish the grid before the first click is scheduled, so the count-in
        // is already on the beat the music will land on
        this.scheduledStartSec = musicStartAt;
        await this.customMetronome.start(bpm, numerator);
        if (session !== undefined && session !== this.playSession) return false;

        const scheduled = this.startSeamlessLoop(startFromSec, musicStartAt)
            || this.startSynthAt(musicStartAt, startFromSec);
        if (!scheduled) {
            // No buffer to schedule: fall back to the plain start, which the
            // caller does once the count-in has been waited out
            this.scheduledStartSec = null;
        }

        const waitMs = Math.max(0, (musicStartAt - this.audioContext.currentTime) * 1000);
        await new Promise(resolve => {
            this._countInResolve = resolve;
            this._countInTimeout = setTimeout(() => {
                this._countInTimeout = null;
                this._countInResolve = null;
                resolve();
            }, waitMs);
        });
        return scheduled;
    }

    /**
     * Starts the synth's audio at an exact moment on the audio clock.
     *
     * abcjs can only start "now", so this schedules the buffer itself and then
     * describes it to the synth, the same way SeamlessLooper does at a seam.
     * The synth's own pause, seek and stop keep working on it.
     *
     * @param {number} atSec - Audio-clock time to begin at
     * @param {number} offsetSec - Position in the tune to begin at
     * @returns {boolean} Whether the start could be scheduled
     */
    startSynthAt(atSec, offsetSec) {
        const synth = this.midiPlayer;
        const buffer = synth?.getAudioBuffer?.();
        if (!buffer || !this.audioContext) return false;

        const source = this.audioContext.createBufferSource();
        source.buffer = buffer;
        source.connect(this.audioContext.destination);
        source.start(atSec, offsetSec || 0);
        if (typeof synth.onEnded === 'function') {
            source.onended = () => synth.onEnded(synth.callbackContext);
        }

        synth.directSource = [source];
        synth.isRunning = true;
        synth.startTimeSec = atSec - (offsetSec || 0);
        synth.pausedTimeSec = undefined;
        return true;
    }

    /**
     * Silences a start that is on the clock but not yet sounding
     */
    cancelScheduledStart() {
        if (this.scheduledStartSec === null) return;
        this.scheduledStartSec = null;
        this.stopSeamlessLoop();
        if (this.midiPlayer && this.midiPlayer.isRunning) {
            this.midiPlayer.stop();
        }
    }

    /**
     * How many beats of pickup precede the music's first bar line
     * @returns {number} Beats, 0 when the tune starts on a downbeat
     */
    getPickupBeats() {
        const visualObj = window.app?.renderManager?.currentVisualObj;
        const beatLength = visualObj?.getBeatLength?.();
        if (!visualObj || !(beatLength > 0)) return 0;

        let pickupLength = visualObj.getPickupLength?.() || 0;
        if (!(pickupLength > 0)) {
            // abcjs (6.4.4) measures the first bar only up to the first bar
            // element, so a tune opening with a repeat sign ("|:EAB|...") is
            // read as an empty bar and reports no pickup, which throws the
            // whole metronome grid off by the pickup. Measure it ourselves.
            pickupLength = this.measureFirstBarLength(visualObj);
        }
        return pickupLength > 0 ? pickupLength / beatLength : 0;
    }

    /**
     * Duration of the music before the first interior bar line, in whole
     * notes, or 0 when the tune starts on a downbeat. Leading bar elements
     * (a repeat sign before the first note) belong to no measure and are
     * skipped; the sum is clamped so a full first bar counts as no pickup.
     *
     * @param {object} visualObj - abcjs tune object from the render manager
     * @returns {number} Pickup length in whole notes
     */
    measureFirstBarLength(visualObj) {
        for (const line of visualObj.lines || []) {
            const voice = line?.staff?.[0]?.voices?.[0];
            if (!voice) continue;

            let length = 0;
            let started = false;
            for (const el of voice) {
                if (el.el_type === 'bar') {
                    if (started) break; // reached the first bar line
                    continue;           // bar line before any note ("|:")
                }
                if (el.el_type === 'note') {
                    started = true;
                    length += el.duration || 0;
                }
            }
            if (started) {
                const barLength = visualObj.getBarLength?.();
                return (barLength && length >= barLength) ? 0 : length;
            }
        }
        return 0;
    }

    /**
     * Starts or resumes playback
     * @returns {Promise<boolean>} Success state
     */
    async startPlayback() {
        try {
            // Record this attempt; any later play/pause/seek action bumps the
            // session and makes this attempt abort instead of double-starting
            const session = ++this.playSession;

            // Always unlock the AudioContext on playback start (including
            // non-count-in starts/resumes and anchor starts)
            if (this.audioContext && this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
                if (session !== this.playSession) return false;
            }

            // Wait for any in-flight file load before reading currentVisualObj
            while (window.app?.fileManager?._loadPromise) {
                await window.app.fileManager._loadPromise;
                if (session !== this.playSession) return false;
            }

            // Get the current visual object to calculate tempo and time signature
            const visualObj = window.app?.renderManager?.currentVisualObj;

            // Never start against a half-primed buffer (e.g. voice-only while
            // external MIDI piano backing is still rendering)
            if (!this.synthInitialized || this._initPromise) {
                const ready = await this.ensureInitialized(visualObj);
                if (!ready || session !== this.playSession) return false;
            }
            const initSessionAtStart = this.initSession;
            let adjustedTempo = this.lastTempo;
            let numerator = this.lastTimeSignature;

            // Decide the start position BEFORE touching the synth: resuming a
            // pause keeps the synth's own paused position; a fresh start (after
            // stop, restart or song end) begins at the long-press anchor when
            // one is set, otherwise at the top.
            const isResume = this.midiPlayer.pausedTimeSec !== undefined && this.midiPlayer.pausedTimeSec !== null;
            let startFromSec = 0;
            if (!isResume) {
                const anchorMs = window.app?.renderManager?.getAnchorStartMs?.();
                if (typeof anchorMs === 'number' && !isNaN(anchorMs)) {
                    startFromSec = anchorMs / 1000;
                }
            }
            const startsAtAnchor = !isResume && startFromSec > 0;

            if (visualObj && typeof visualObj.getBpm === 'function') {
                // Calculate the correct tempo directly from the current piece
                const baseTempo = visualObj.getBpm() || 120;
                adjustedTempo = (baseTempo * this.playbackSettings.tempo) / 100;

                // Update our saved tempo values
                this.lastTempo = adjustedTempo;

                // Get beats per measure (handles cut time, compound time, etc.)
                numerator = typeof visualObj.getBeatsPerMeasure === 'function'
                    ? visualObj.getBeatsPerMeasure()
                    : 4;
                this.lastTimeSignature = numerator;
            }

            // ALWAYS play a count-in bar (even if metronomeOn is false) —
            // except when starting at the long-press anchor: the player is
            // already in the groove, so jump straight in
            const needsCountIn = !this.customMetronome.isPlaying && this.isFirstPlay && !startsAtAnchor;
            let startedOnSchedule = false;

            if (needsCountIn) {
                // The count-in is part of "preparing": another play press
                // during it cancels this start (see togglePlay)
                this.isPreparingToPlay = true;
                this.updatePlayButtonState();

                startedOnSchedule = await this.playCountIn(adjustedTempo, numerator, startFromSec, session);

                // If superseded by another action (play/pause/stop/seek), bail immediately
                // without touching shared state that now belongs to the newer session.
                if (session !== this.playSession || initSessionAtStart !== this.initSession) {
                    return false;
                }
                this.isPreparingToPlay = false;

                // After count-in, stop metronome if metronomeOn is false
                if (!this.playbackSettings.metronomeOn) {
                    this.customMetronome.stop();
                }
                // If metronomeOn is true, CustomMetronome keeps running

                // Count-in is done; resuming from a pause must not replay it
                this.isFirstPlay = false;
            } else if (this.playbackSettings.metronomeOn && !this.customMetronome.isPlaying) {
                // Resume case: start metronome if it should be on
                await this.customMetronome.start(adjustedTempo, numerator);
            }

            // Abort if another action or synth re-init superseded this start while waiting
            if (session !== this.playSession || initSessionAtStart !== this.initSession) {
                return false;
            }

            const audioScheduledAndLive = startedOnSchedule &&
                (this.isSeamlessLoopActive() || Boolean(this.midiPlayer?.isRunning));

            if (!audioScheduledAndLive) {
                // Never layer a second audio source over a running one (isRunning
                // also stays true after a natural end, where stop() is harmless)
                this.stopSeamlessLoop();
                if (this.midiPlayer.isRunning) {
                    this.midiPlayer.stop();
                }

                // In loop mode the repeats are scheduled on the audio clock, so
                // the seam has no JavaScript round trip in it and stays in time
                const resumeSec = isResume ? (this.midiPlayer.pausedTimeSec || 0) : startFromSec;
                if (!this.startSeamlessLoop(resumeSec)) {
                    // Fresh start at the anchor: position the synth before starting
                    if (startsAtAnchor) {
                        this.midiPlayer.seek(startFromSec, "seconds");
                    }

                    // Start MIDI player after count-in
                    await this.midiPlayer.start();
                }
            }

            if (typeof this.onMusicStart === 'function') {
                this.onMusicStart();
            }

            // Start timing callbacks for note highlighting (always) and auto-scroll (mobile only)
            if (this.autoScrollManager) {
                this.autoScrollManager.start();
                // On a fresh start, align highlighting with the actual position
                // (resume keeps the timing callbacks' own paused position)
                if (!isResume && this.autoScrollManager.timingCallbacks) {
                    this.autoScrollManager.timingCallbacks.setProgress(startFromSec, "seconds");
                }
            }

            this.updateStatusDisplay("Playing");

            // A fresh start counts as practice; resuming a pause does not
            if (!isResume) {
                const fileManager = window.app?.fileManager;
                if (fileManager?.currentFilePath) {
                    fileManager.userDataManager?.recordPractice(fileManager.currentFilePath);
                }
            }

            return true;
        } catch (error) {
            console.error("Error starting playback:", error);
            return false;
        }
    }

    /**
     * Toggles play/pause state
     * @returns {Promise<boolean>} Success state
     */
    async togglePlay() {
        try {
            // Unlock AudioContext synchronously within the user gesture so an
            // in-flight abcjs prime() waiting on resume() never deadlocks
            if (this.audioContext && this.audioContext.state === 'suspended') {
                this.audioContext.resume().catch(() => {});
            }
            this._restartToken++;

            if (!this.midiPlayer) {
                this.updateStatusDisplay("MIDI player not initialized");
                return false;
            }

            let success;

            // Check if we're in constant metronome mode (only metronome enabled)
            const isConstantMetronomeMode = this.customMetronome.isConstantMode() &&
                this.playbackSettings.metronomeOn &&
                !this.playbackSettings.chordsOn &&
                !this.playbackSettings.voicesOn;

            // Handle canceling if the button is pressed during the preparation
            // delay or the count-in bar
            if (this.isPreparingToPlay) {
                // Abort the in-flight start attempt (see startPlayback)
                this.playSession++;
                this._resumeAfterUpdate = false;
                this._cancelPendingWaits();
                this.isPreparingToPlay = false;
                // Silence a count-in that is already ticking, and the music
                // waiting on the clock behind it
                this.cancelScheduledStart();
                if (this.customMetronome.isPlaying && !this.customMetronome.isConstantMode()) {
                    this.customMetronome.stop();
                }
                this.updatePlayButtonState();
                this.updateStatusDisplay("Playback canceled");
                return true;
            }

            if (this.isPlaying) {
                if (isConstantMetronomeMode) {
                    // In constant mode, stop the metronome and auto-scroll manager
                    this.customMetronome.stop();
                    if (this.autoScrollManager) {
                        this.autoScrollManager.stop();
                    }
                    this.isPlaying = false;
                    this.updatePlayButtonState();
                    success = true;
                } else {
                    // Normal playback mode
                    success = await this.pausePlayback();

                    // Stop metronome if it's on (always stop when pausing playback)
                    if (this.playbackSettings.metronomeOn && this.customMetronome.isPlaying) {
                        this.customMetronome.stop();
                    }

                    if (success) {
                        this.isPlaying = false;
                        this.updatePlayButtonState();
                    }
                }
            } else {
                // Resuming a pause skips the long preparation wait — the player
                // is already set up and "in the groove"
                const isResume = !!this.midiPlayer &&
                    this.midiPlayer.pausedTimeSec !== undefined && this.midiPlayer.pausedTimeSec !== null;
                const prepDelayMs = isResume ? this.resumeDelayMs : this.preparationDelayMs;
                const toggleSession = ++this.playSession;

                // Set preparing state and update UI
                this.isPreparingToPlay = true;
                this.updatePlayButtonState();
                this.updateStatusDisplay(isResume ? "Resuming..." : "Preparing to play...");

                // Wait before starting playback (cancellable via _cancelPendingWaits)
                await new Promise((resolve) => {
                    this._prepResolve = resolve;
                    this.preparationTimeout = setTimeout(() => {
                        this.preparationTimeout = null;
                        this._prepResolve = null;
                        resolve();
                    }, prepDelayMs);
                });

                // Check if preparation was canceled or superseded during the delay
                if (!this.isPreparingToPlay || toggleSession !== this.playSession) {
                    return false;
                }

                // Re-evaluate constant metronome mode in case user toggled settings during prep
                const constantNow = this.customMetronome.isConstantMode() &&
                    this.playbackSettings.metronomeOn &&
                    !this.playbackSettings.chordsOn &&
                    !this.playbackSettings.voicesOn;

                if (constantNow) {
                    this.isPreparingToPlay = false;
                    // In constant mode, start metronome and note highlighter
                    const visualObj = window.app?.renderManager?.currentVisualObj;
                    if (visualObj && typeof visualObj.getBpm === 'function') {
                        const baseTempo = visualObj.getBpm() || 120;
                        const adjustedTempo = (baseTempo * this.playbackSettings.tempo) / 100;
                        const beatsPerMeasure = typeof visualObj.getBeatsPerMeasure === 'function'
                            ? visualObj.getBeatsPerMeasure()
                            : 4;

                        if (this.autoScrollManager) {
                            this.autoScrollManager.init(visualObj, adjustedTempo, false);
                            this.autoScrollManager.start();
                        }

                        await this.customMetronome.start(adjustedTempo, beatsPerMeasure);
                    } else {
                        await this.customMetronome.start(120, 4);
                    }
                    if (toggleSession !== this.playSession) return false;
                    this.isPlaying = true;
                    this.updatePlayButtonState();
                    success = true;
                } else {
                    // Normal playback mode - ensure proper initialization first
                    const visualObj = window.app?.renderManager?.currentVisualObj;
                    if (!this.midiPlayer || !visualObj) {
                        this.isPreparingToPlay = false;
                        this.updatePlayButtonState();
                        this.updateStatusDisplay("MIDI player not ready");
                        return false;
                    }

                    // Keep preparing state active while waiting for any in-flight
                    // MIDI/Audio backing render so Play stays cancelable and can't
                    // be double-clicked into overlapping starts
                    const ready = await this.ensureInitialized(visualObj);
                    if (!this.isPreparingToPlay || toggleSession !== this.playSession) {
                        return false;
                    }
                    this.isPreparingToPlay = false;

                    if (!ready) {
                        this.updatePlayButtonState();
                        this.updateStatusDisplay("MIDI player not ready");
                        return false;
                    }

                    // Use startPlayback for proper resume functionality
                    success = await this.startPlayback();

                    if (success) {
                        this.isPlaying = true;
                        this.updatePlayButtonState();
                    } else {
                        this.updatePlayButtonState();
                    }
                }
            }

            return success;
        } catch (error) {
            console.error("Error in togglePlay:", error);
            this.updateStatusDisplay("Error during playback");
            // Reset preparation state on error
            this.isPreparingToPlay = false;
            if (this.preparationTimeout) {
                clearTimeout(this.preparationTimeout);
                this.preparationTimeout = null;
            }
            this.updatePlayButtonState();
            return false;
        }
    }

    /**
     * Stops current playback
     * @param {Object} [options={}]
     * @param {boolean} [options.keepPendingResume=false] - Preserve pending resume during internal setting updates
     * @returns {Promise<boolean>} Success state
     */
    async stopPlayback(options = {}) {
        try {
            // Invalidate any in-flight start attempt and synchronously reset state
            // so callers that don't await stopPlayback() can't be clobbered 50ms later.
            const session = ++this.playSession;
            if (!options.keepPendingResume) {
                this._resumeAfterUpdate = false;
            }

            const wasSounding = Boolean(
                this.isPlaying ||
                this.isPreparingToPlay ||
                this.scheduledStartSec !== null ||
                this.isSeamlessLoopActive() ||
                this.midiPlayer?.isRunning
            );

            this._cancelPendingWaits();
            this.isPreparingToPlay = false;
            this.isPlaying = false;
            this.singlePassMode = false;
            this.onEndedCallbackActive = false;
            this.isFirstPlay = true;
            this.updatePlayButtonState();

            // Make sure metronome is stopped first
            this.customMetronome.stop();

            // Cancel scheduled loop repeats before silencing the synth
            this.scheduledStartSec = null;
            this.stopSeamlessLoop();

            // Stop auto-scroll
            if (this.autoScrollManager) {
                this.autoScrollManager.stop();
            }

            // Ensure we completely stop the MIDI player
            const synth = this.midiPlayer;
            if (synth) {
                await synth.stop();
                if (session !== this.playSession) return true;
                // Only settle after silencing live audio; skip dead sleep when already stopped
                if (wasSounding) {
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
            }

            return true;
        } catch (error) {
            console.error("Error stopping playback:", error);
            return false;
        }
    }

    /**
     * Restarts playback from the beginning
     * @param {Object} [options={}]
     * @param {boolean} [options.singlePass=false] - Play one pass and stop naturally even if loop is enabled
     * @returns {Promise<boolean>} Success state
     */
    async restart(options = {}) {
        const singlePass = Boolean(options?.singlePass);
        try {
            // Unlock AudioContext synchronously within the Backspace/hold gesture
            // so any suspended abcjs prime() or looper immediately wakes up
            if (this.audioContext && this.audioContext.state === 'suspended') {
                this.audioContext.resume().catch(() => {});
            }

            const myRestart = ++this._restartToken;
            this._resumeAfterUpdate = false;

            // If a new file is mid-load (fetch / stopPlayback / render), wait
            // for it to finish before restarting so Backspace plays the new tune
            // cleanly instead of racing loadFile()'s own render() -> init().
            // Guard with _restartToken (not playSession) because loadFile()
            // itself bumps playSession during its own cleanup & render().
            if (window.app?.fileManager?._loadPromise) {
                this.isPreparingToPlay = true;
                this.updatePlayButtonState();
                while (window.app?.fileManager?._loadPromise) {
                    await window.app.fileManager._loadPromise;
                }
                if (myRestart !== this._restartToken) {
                    return false;
                }
                this.isPreparingToPlay = false;
            }

            if (!this.midiPlayer) {
                this.updateStatusDisplay("MIDI player not initialized");
                return false;
            }

            // First, fully stop current playback (preserve any in-flight init
            // for the freshly loaded tune — stopPlayback only silences audio)
            const wasActive = Boolean(
                this.isPlaying ||
                this.isPreparingToPlay ||
                this.scheduledStartSec !== null ||
                this.isSeamlessLoopActive() ||
                this.midiPlayer?.isRunning
            );
            await this.stopPlayback();
            if (myRestart !== this._restartToken) {
                return false;
            }

            // Ensure everything is reset
            this.isPlaying = false;
            this.singlePassMode = singlePass;
            this.updatePlayButtonState();
            this.customMetronome.stop();

            // Drop any paused position, or startPlayback() below reads this as
            // a resume and picks up mid-tune instead of restarting (and skips
            // the start anchor with it)
            if (this.midiPlayer) {
                this.midiPlayer.pausedTimeSec = undefined;
            }

            // Reset auto-scroll position for loop restart
            if (this.autoScrollManager) {
                this.autoScrollManager.reset();
            }

            // Small delay only when interrupting active playback (skip dead wait on fresh start)
            const restartSession = ++this.playSession;
            if (wasActive) {
                await new Promise(resolve => setTimeout(resolve, this.playbackSettings.loopEnabled ? 5 : 50));
                if (restartSession !== this.playSession || myRestart !== this._restartToken) {
                    return false;
                }
            }

            // Wait for any in-flight MIDI/Audio backing render so Backspace never
            // starts against a half-primed voice-only buffer
            const visualObj = window.app?.renderManager?.currentVisualObj;
            if (!this.synthInitialized || this._initPromise) {
                this.isPreparingToPlay = true;
                this.updatePlayButtonState();
                const ready = await this.ensureInitialized(visualObj);
                if (!this.isPreparingToPlay || restartSession !== this.playSession || myRestart !== this._restartToken) {
                    return false;
                }
                this.isPreparingToPlay = false;
                if (!ready) {
                    this.updatePlayButtonState();
                    return false;
                }
            }

            // Start from beginning
            const startSuccess = await this.startPlayback();

            if (startSuccess) {
                // Update playing state
                this.isPlaying = true;
                this.updatePlayButtonState();

                // Note: Metronome is already started by startPlayback() if enabled
                this.updateStatusDisplay("Playback restarted");
            }

            return startSuccess;
        } catch (error) {
            console.error("Error in restart:", error);
            this.updateStatusDisplay("Error restarting playback");
            return false;
        }
    }

    /**
     * The stretch of the tune that loop mode repeats: the A-B practice region
     * when anchors are set, otherwise the whole tune. The tail abcjs appends
     * to the buffer for the final fade is excluded — looping through it would
     * add silence to every repeat.
     * @returns {{start: number, end: number}|null} Bounds in seconds, or null
     *   when no usable window exists
     */
    getLoopWindowSec() {
        const synth = this.midiPlayer;
        if (!synth || typeof synth.duration !== 'number' || !(synth.duration > 0)) {
            return null;
        }
        const musicalEndSec = synth.duration - (synth.fadeLength || 0) / 1000;

        const renderManager = window.app?.renderManager;
        const startMs = renderManager?.getAnchorStartMs?.();
        const endMs = renderManager?.getAnchorEndBoundaryMs?.();

        const start = (typeof startMs === 'number' && !isNaN(startMs)) ? startMs / 1000 : 0;
        let end = (typeof endMs === 'number' && !isNaN(endMs)) ? endMs / 1000 : musicalEndSec;
        end = Math.min(end, musicalEndSec);

        // Too short a window would thrash the scheduler instead of making music
        return (end > start + 0.1) ? { start, end } : null;
    }

    /**
     * @returns {boolean} Whether the audio-clock loop is currently driving playback
     */
    isSeamlessLoopActive() {
        return !!(this.looper && this.looper.active);
    }

    /**
     * Returns the looper bound to the current synth, creating it if the synth
     * was replaced since last time
     * @returns {SeamlessLooper|null}
     */
    _getLooper() {
        if (typeof SeamlessLooper === 'undefined' || !this.midiPlayer || !this.audioContext) {
            return null;
        }
        if (!this.looper || this.looper.synth !== this.midiPlayer) {
            if (this.looper) this.looper.stop();
            this.looper = new SeamlessLooper(this.audioContext, this.midiPlayer);
            this.looper.onWrap = (loopStartSec) => {
                this.autoScrollManager?.restartAt(loopStartSec);
            };
        }
        return this.looper;
    }

    /**
     * Starts looped playback that repeats on the audio clock instead of
     * waiting for the previous pass to end.
     * @param {number} fromSec - Position to begin at
     * @param {number} [atSec] - Audio-clock time to begin at; defaults to as
     *   soon as a repeat can be scheduled
     * @returns {boolean} Whether the seamless loop took over
     */
    startSeamlessLoop(fromSec, atSec) {
        if (!this.playbackSettings.loopEnabled || this.singlePassMode) return false;
        const loopWindow = this.getLoopWindowSec();
        const looper = loopWindow ? this._getLooper() : null;
        return !!looper && looper.start(loopWindow, fromSec, atSec);
    }

    /**
     * Enables or disables transient single-pass mode without altering the user's
     * saved loop preference. When playback is already running, smoothly disengages
     * or re-engages the seamless loop at the current position.
     * @param {boolean} enabled
     */
    async setSinglePassMode(enabled) {
        const next = Boolean(enabled);
        if (this.singlePassMode === next) return;
        this.singlePassMode = next;

        if (!this.isPlaying || !this.playbackSettings.loopEnabled) return;
        if (next && this.isSeamlessLoopActive()) {
            await this._disengageLoopKeepingPosition();
        } else if (!next && !this.isSeamlessLoopActive()) {
            this._engageLoopAtCurrentPosition();
        }
    }

    /**
     * Stops the audio-clock loop (playback control returns to the synth)
     */
    stopSeamlessLoop() {
        if (this.looper) {
            this.looper.stop();
        }
    }

    /**
     * Points a running loop at the current anchors, e.g. after the user moved
     * an A-B marker while the music kept playing
     */
    refreshLoopWindow() {
        if (!this.isSeamlessLoopActive()) return;
        const loopWindow = this.getLoopWindowSec();
        if (loopWindow) {
            this.looper.retarget(loopWindow);
        } else {
            this.stopSeamlessLoop();
        }
    }

    /**
     * Called when playback passes the A-B region's end anchor: wraps to the
     * start anchor in loop mode, otherwise stops (next play starts at the
     * start anchor again).
     */
    handleRegionBoundary() {
        if (!this.isPlaying || this._handlingRegionBoundary) {
            return;
        }
        // The seamless loop already wraps the audio (and the highlighting)
        // exactly on the beat; reacting here would only fight it
        if (this.isSeamlessLoopActive()) {
            return;
        }
        // Several timing events can pass the boundary in the same tick;
        // handle the crossing only once
        const now = performance.now();
        if (this._lastRegionBoundaryAt && now - this._lastRegionBoundaryAt < 250) {
            return;
        }
        this._lastRegionBoundaryAt = now;
        this._handlingRegionBoundary = true;
        try {
            if (this.playbackSettings.loopEnabled && !this.singlePassMode) {
                const anchorMs = window.app?.renderManager?.getAnchorStartMs?.();
                const anchorSec = (typeof anchorMs === 'number' && !isNaN(anchorMs)) ? anchorMs / 1000 : 0;

                this.midiPlayer.stop();
                if (anchorSec > 0) {
                    this.midiPlayer.seek(anchorSec, "seconds");
                }
                this.midiPlayer.start();

                if (this.autoScrollManager && this.autoScrollManager.timingCallbacks) {
                    this.autoScrollManager.timingCallbacks.setProgress(anchorSec, "seconds");
                }
            } else {
                const wasSinglePass = this.singlePassMode;
                this.singlePassMode = false;
                this.stopPlayback();
                this.updateStatusDisplay("Reached end marker");
                this.onPlaybackFinished?.({ reason: 'region-end', singlePass: wasSinglePass });
            }
        } finally {
            this._handlingRegionBoundary = false;
        }
    }

    /**
     * Handles playback ended event (shared callback for loop/stop logic)
     * @private
     */
    _handlePlaybackEnded() {
        // A seamless loop schedules its own repeats and never reaches an end
        if (this.isSeamlessLoopActive()) {
            return;
        }

        // Handing playback from the seamless loop back to plain synth
        // playback (see _disengageLoopKeepingPosition) stops and restarts
        // the synth source; the resulting onEnded can land after that
        // restart's own bookkeeping update is still in flight, defeating the
        // elapsed-time check below. Ignore onEnded entirely during that
        // narrow window.
        if (this._suspendEndedCallback) {
            return;
        }

        // abcjs fires onEnded whenever the audio source stops — including our
        // own pause(), stop() and seek() calls, not just the natural end of the
        // song. Reacting to those (e.g. loop restarting after a pause) is how
        // overlapping playback used to happen. Only proceed when playback
        // actually reached the end of the tune.
        const synth = this.midiPlayer;
        if (synth && this.audioContext &&
            typeof synth.duration === 'number' && typeof synth.startTimeSec === 'number') {
            const elapsed = this.audioContext.currentTime - synth.startTimeSec;
            if (elapsed < synth.duration - 0.5) {
                return;
            }
        }

        // Prevent multiple simultaneous callbacks
        if (this.onEndedCallbackActive || !this.isPlaying) {
            return;
        }

        this.onEndedCallbackActive = true;
        this.isPlaying = false;
        this.updatePlayButtonState();

        if (this.playbackSettings.loopEnabled === true && !this.singlePassMode) {
            this.isFirstPlay = false;

            // Gapless fallback loop: reset auto-scroll position and restart synth
            if (this.autoScrollManager) {
                this.autoScrollManager.reset();
            }

            this.midiPlayer.stop();

            // Loop back to the long-press anchor when one is set
            const anchorMs = window.app?.renderManager?.getAnchorStartMs?.();
            const anchorSec = (typeof anchorMs === 'number' && !isNaN(anchorMs) && anchorMs > 0)
                ? anchorMs / 1000 : 0;
            if (anchorSec > 0) {
                this.midiPlayer.seek(anchorSec, "seconds");
            }
            this.midiPlayer.start();

            // Restart auto-scroll timing at the same position
            if (this.autoScrollManager) {
                this.autoScrollManager.start();
                if (this.autoScrollManager.timingCallbacks) {
                    this.autoScrollManager.timingCallbacks.setProgress(anchorSec, "seconds");
                }
            }

            this.isPlaying = true;
            this.updatePlayButtonState();
            this.onEndedCallbackActive = false;
            // Note: Metronome continues running - don't stop/restart it for seamless rhythm
        } else {
            const wasSinglePass = this.singlePassMode;
            this.singlePassMode = false;

            // The song finished, so the next play starts fresh with a count-in
            this.isFirstPlay = true;

            // Stop the metronome when the song ends, unless it's in constant mode
            if (this.playbackSettings.metronomeOn && this.customMetronome.isPlaying && !this.customMetronome.isConstantMode()) {
                this.customMetronome.stop();
            }

            // Scroll back to the beginning of the sheet music
            if (this.autoScrollManager) {
                this.autoScrollManager.scrollToTop();
            }

            this.updateStatusDisplay("Playback finished");
            this.onEndedCallbackActive = false;
            this.onPlaybackFinished?.({ reason: 'ended', singlePass: wasSinglePass });
        }
    }

    /**
     * Updates playback settings and reinitializes if needed
     * @param {Object} settings - New playback settings
     * @param {Object} visualObj - The ABC visual object
     * @returns {Promise<Object>} Updated settings
     */
    async updatePlaybackSettings(settings, visualObj) {
        try {
            const keys = Object.keys(settings || {});
            // Update the settings
            this.playbackSettings = {
                ...this.playbackSettings,
                ...settings
            };

            // Fast-path: CustomMetronome is completely independent of the synth
            // buffer, so toggling metronome never needs to stop or re-render MIDI.
            if (keys.length === 1 && keys[0] === 'metronomeOn') {
                if (!this.playbackSettings.metronomeOn) {
                    if (this.customMetronome.isPlaying) {
                        this.customMetronome.stop();
                    }
                } else if (this.isPlaying && !this.customMetronome.isPlaying) {
                    await this.customMetronome.start(this.lastTempo, this.lastTimeSignature);
                }
                return this.playbackSettings;
            }

            // Remember whether playback should resume once the latest update
            // completes — preserved across rapid overlapping toggles and cleared
            // if the user explicitly stops, pauses, cancels, or loads another song.
            const updateToken = ++this._updateToken;
            const shouldResume = this.isPlaying || this.isPreparingToPlay || this._resumeAfterUpdate;
            this._resumeAfterUpdate = shouldResume;

            // Stop playback if currently playing or preparing
            if (this.isPlaying || this.isPreparingToPlay) {
                await this.stopPlayback({ keepPendingResume: true });
                this.onEndedCallbackActive = false;
            }

            // Re-initialize with new settings. If a newer toggle or song load
            // supersedes this init(), init() returns false and we MUST bail
            // instead of starting playback on the newer tune's half-baked buffer.
            const ok = await this.init(visualObj);
            if (!ok) {
                if (updateToken === this._updateToken) {
                    this._resumeAfterUpdate = false;
                }
                return this.playbackSettings;
            }

            // Handle metronome toggle if bundled with other setting changes
            if (settings && settings.hasOwnProperty('metronomeOn')) {
                if (!this.playbackSettings.metronomeOn && this.customMetronome.isPlaying) {
                    this.customMetronome.stop();
                }
            }

            // Resume playback only if still requested and nothing superseded us
            if (this._resumeAfterUpdate && updateToken === this._updateToken) {
                this._resumeAfterUpdate = false;
                const isConstantMetronomeMode = this.customMetronome.isConstantMode() &&
                    this.playbackSettings.metronomeOn &&
                    !this.playbackSettings.chordsOn &&
                    !this.playbackSettings.voicesOn;
                if (isConstantMetronomeMode) {
                    await this.customMetronome.start(this.lastTempo, this.lastTimeSignature);
                    if (this.autoScrollManager) this.autoScrollManager.start();
                    this.isPlaying = true;
                    this.updatePlayButtonState();
                } else {
                    const started = await this.startPlayback();
                    if (started) {
                        this.isPlaying = true;
                        this.updatePlayButtonState();
                    }
                }
            }

            return this.playbackSettings;
        } catch (error) {
            console.error("Error updating playback settings:", error);
            this.updateStatusDisplay("Error updating playback settings");
            return this.playbackSettings;
        }
    }

    /**
     * Toggles loop mode without interrupting playback: a song already playing
     * keeps playing from its current position, it just starts or stops
     * wrapping at the end. Paused/stopped state is left untouched — the new
     * setting simply takes effect the next time playback starts.
     * @param {Object} [player] - The player instance (for saving settings)
     * @returns {Promise<boolean>} The new loop state
     */
    async toggleLoop(player) {
        this.playbackSettings.loopEnabled = !this.playbackSettings.loopEnabled;
        const loopEnabled = this.playbackSettings.loopEnabled;

        // Save to settings manager if player provided
        if (player && player.settingsManager) {
            player.settingsManager.set('loopEnabled', loopEnabled);
        }

        if (this.isPlaying) {
            if (loopEnabled && !this.isSeamlessLoopActive()) {
                this._engageLoopAtCurrentPosition();
            } else if (!loopEnabled && this.isSeamlessLoopActive()) {
                await this._disengageLoopKeepingPosition();
            }
        }

        this.updateStatusDisplay(loopEnabled ? "Loop: ON" : "Loop: OFF");
        return loopEnabled;
    }

    /**
     * Switches a currently-playing song onto the seamless loop at its current
     * position, without restarting it (see toggleLoop)
     * @private
     */
    _engageLoopAtCurrentPosition() {
        // Verify we can actually start a seamless loop before stopping live audio
        const loopWindow = this.getLoopWindowSec();
        if (!loopWindow || !this.midiPlayer?.getAudioBuffer?.()) return;

        const positionSec = (this.audioContext && typeof this.midiPlayer.startTimeSec === 'number')
            ? Math.max(0, this.audioContext.currentTime - this.midiPlayer.startTimeSec)
            : 0;

        this.stopSeamlessLoop();
        if (this.midiPlayer.isRunning) {
            this.midiPlayer.stop();
        }
        this.startSeamlessLoop(positionSec);
    }

    /**
     * Hands control from the seamless loop back to plain playback at the same
     * position, without restarting (see toggleLoop)
     * @private
     */
    async _disengageLoopKeepingPosition() {
        const rawPos = this.looper ? this.looper.positionSec() : 0;
        const maxPos = Math.max(0, (this.midiPlayer?.duration || 0) - 0.05);
        const positionSec = Math.max(0, Math.min(rawPos, maxPos));

        // onEnded from the stop() below can otherwise land after this
        // function returns but before the restarted source's bookkeeping is
        // settled, defeating _handlePlaybackEnded's elapsed-time guard
        this._suspendEndedCallback = true;
        try {
            // The synth's stop() still targets the loop's live voices (via
            // directSource) at this point; only after that do we tear down
            // the looper's own bookkeeping and timers — same ordering as
            // pausePlayback
            this.midiPlayer.stop();
            this.stopSeamlessLoop();

            this.midiPlayer.seek(positionSec, "seconds");
            await this.midiPlayer.start();
        } finally {
            this._suspendEndedCallback = false;
        }

        if (this.autoScrollManager && this.autoScrollManager.timingCallbacks) {
            this.autoScrollManager.timingCallbacks.setProgress(positionSec, "seconds");
        }
    }

    /**
     * Apply fine tuning by manipulating the synth's audio output
     */
    applyFineTuning() {
        if (!this.tuningManager || !this.audioContext) {
            return;
        }

        const tuningOffsetCents = this.tuningManager.getTuningOffset();

        if (Math.abs(tuningOffsetCents) > 0.1) {
            // Try to access and modify the synth's audio nodes
            if (this.midiPlayer && this.midiPlayer.audioNode) {
                this.createTuningEffect(tuningOffsetCents);
            } else {
                // If we can't access the audio node directly, store for later application
                this.pendingTuningOffset = tuningOffsetCents;
            }
        }
    }

    /**
     * Create a tuning effect using Web Audio API
     * @param {number} centsOffset - Tuning offset in cents
     */
    createTuningEffect(centsOffset) {
        try {
            // Calculate frequency multiplier
            const frequencyMultiplier = Math.pow(2, centsOffset / 1200);

            // Create a custom audio effect by modifying sample playback rate
            // Note: This is a simplified approach - actual implementation would depend on ABCJS internals
            if (this.audioContext.createScriptProcessor) {
                // Store the multiplier for any custom audio processing
                this.tuningFrequencyMultiplier = frequencyMultiplier;
            }
        } catch (error) {
            console.warn('Could not apply fine tuning:', error);
        }
    }

    /**
     * Get the current tuning frequency multiplier
     * @returns {number} Frequency multiplier
     */
    getTuningMultiplier() {
        return this.tuningFrequencyMultiplier || 1.0;
    }

}
