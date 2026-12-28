/**
 * Manages fingering diagrams and their display
 */
class FingeringManager {
    constructor(config) {
        this.config = config;
        this.fingeringData = {
            'C': { left: ['c', 'c', 'c', 'c'], right: ['c', 'c', 'c', 'c'] },
            '^C': { left: ['c', 'c', 'c', 'c'], right: ['c', 'c', 'c', 'p'] },
            'D': { left: ['c', 'c', 'c', 'c'], right: ['c', 'c', 'c', 'o'] },
            '^D': { left: ['c', 'c', 'c', 'c'], right: ['c', 'c', 'p', 'o'] },
            'E': { left: ['c', 'c', 'c', 'c'], right: ['c', 'c', 'o', 'o'] },
            'F': { left: ['c', 'c', 'c', 'c'], right: ['c', 'o', 'c', 'c'] },
            '^F': { left: ['c', 'c', 'c', 'c'], right: ['o', 'c', 'c', 'o'] },
            'G': { left: ['c', 'c', 'c', 'c'], right: ['o', 'o', 'o', 'o'] },
            '^G': { left: ['c', 'c', 'c', 'o'], right: ['c', 'c', 'o', 'o'] },
            'A': { left: ['c', 'c', 'c', 'o'], right: ['o', 'o', 'o', 'o'] },
            '^A': { left: ['c', 'c', 'o', 'c'], right: ['c', 'o', 'o', 'o'] },
            'B': { left: ['c', 'c', 'o', 'o'], right: ['o', 'o', 'o', 'o'] },
            'c': { left: ['c', 'o', 'c', 'o'], right: ['o', 'o', 'o', 'o'] },
            '^c': { left: ['o', 'c', 'c', 'o'], right: ['o', 'o', 'o', 'o'] },
            'd': { left: ['o', 'o', 'c', 'o'], right: ['o', 'o', 'o', 'o'] },
            '^d': { left: ['o', 'o', 'c', 'c'], right: ['c', 'c', 'c', 'o'] },
            'e': { left: ['p', 'c', 'c', 'c'], right: ['c', 'c', 'o', 'o'] },
            'f': { left: ['p', 'c', 'c', 'c'], right: ['c', 'o', 'c', 'o'] },
            '^f': { left: ['p', 'c', 'c', 'c'], right: ['o', 'c', 'o', 'o'] },
            'g': { left: ['p', 'c', 'c', 'c'], right: ['o', 'o', 'o', 'o'] },
            '^g': { left: ['p', 'c', 'c', 'o'], right: ['c', 'o', 'o', 'o'] },
            'a': { left: ['p', 'c', 'c', 'o'], right: ['o', 'o', 'o', 'o'] },
            '^a': { left: ['p', 'c', 'c', 'o'], right: ['c', 'c', 'c', 'o'] },
            'b': { left: ['p', 'c', 'c', 'o'], right: ['c', 'c', 'o', 'o'] },
            'c\'': { left: ['p', 'c', 'o', 'o'], right: ['c', 'c', 'o', 'o'] },
            '^c\'': { left: ['p', 'c', 'p', 'c'], right: ['c', 'o', 'c', 'c'] },
            'd\'': { left: ['p', 'c', 'o', 'c'], right: ['c', 'o', 'c', 'p'] }
        };

        // German fingering variations
        this.fingeringDataGerman = {
            'F': { left: ['c', 'c', 'c', 'c'], right: ['c', 'o', 'o', 'o'] },
            '^F': { left: ['c', 'c', 'c', 'c'], right: ['o', 'c', 'c', 'c'] },
            '^c': { left: ['c', 'o', 'o', 'o'], right: ['o', 'o', 'o', 'o'] },
            'f': { left: ['p', 'c', 'c', 'c'], right: ['c', 'o', 'o', 'o'] },
            '^f': { left: ['p', 'c', 'c', 'c'], right: ['o', 'c', 'o', 'c'] },
            '^g': { left: ['p', 'c', 'c', 'c'], right: ['o', 'c', 'c', 'c'] }
        };

        // Dizi D fingering data (6 holes total, 3 per hand, no thumb hole)
        this.fingeringDataDiziD = {
            'A,': { left: ['c', 'c', 'c'], right: ['c', 'c', 'c'] },
            '^A,': { left: ['c', 'c', 'c'], right: ['c', 'c', 'p'] },
            'B,': { left: ['c', 'c', 'c'], right: ['c', 'c', 'o'] },
            'C': { left: ['c', 'c', 'c'], right: ['c', 'p', 'o'] },
            '^C': { left: ['c', 'c', 'c'], right: ['c', 'o', 'o'] },
            'D': { left: ['c', 'c', 'c'], right: ['o', 'o', 'o'] },
            '^D': { left: ['c', 'c', 'p'], right: ['o', 'o', 'o'] },
            'E': { left: ['c', 'c', 'o'], right: ['o', 'o', 'o'] },
            'F': { left: ['c', 'o', 'c'], right: ['c', 'o', 'o'] },
            '^F': { left: ['c', 'o', 'o'], right: ['o', 'o', 'o'] },
            'G': { left: ['o', 'c', 'c'], right: ['o', 'o', 'o'] },
            '^G': { left: ['o', 'o', 'o'], right: ['o', 'o', 'o'] },
            'A': { left: ['o', 'c', 'c'], right: ['c', 'c', 'c'] },
            '^A': { left: ['c', 'c', 'c'], right: ['c', 'c', 'p'] },
            'B': { left: ['c', 'c', 'c'], right: ['c', 'c', 'o'] },
            'c': { left: ['c', 'c', 'c'], right: ['c', 'p', 'o'] },
            '^c': { left: ['c', 'c', 'c'], right: ['c', 'o', 'o'] },
            'd': { left: ['c', 'c', 'c'], right: ['o', 'o', 'o'] },
            '^d': { left: ['c', 'c', 'p'], right: ['o', 'o', 'o'] },
            'e': { left: ['c', 'c', 'o'], right: ['o', 'o', 'o'] },
            'f': { left: ['c', 'p', 'o'], right: ['o', 'o', 'o'] },
            '^f': { left: ['c', 'o', 'o'], right: ['o', 'o', 'o'] },
            'g': { left: ['o', 'c', 'c'], right: ['c', 'c', 'o'] },
            '^g': { left: ['o', 'o', 'o'], right: ['c', 'p', 'o'] },
            'a': { left: ['o', 'c', 'c'], right: ['c', 'c', 'c'] },
            '^a': { left: ['c', 'c', 'p'], right: ['c', 'c', 'p'] },
            'b': { left: ['c', 'c', 'o'], right: ['c', 'c', 'o'] },
            'c\'': { left: ['c', 'p', 'o'], right: ['c', 'p', 'o'] },
            '^c\'': { left: ['c', 'o', 'c'], right: ['c', 'o', 'c'] },
            'd\'': { left: ['c', 'o', 'c'], right: ['o', 'o', 'o'] }
        };

        this.currentFingeringSystem = 'german';
        this.fingeringDisplayMode = 'off'; // 'off', 'full', or 'marked'
        this.diffHintsEnabled = false; // Highlight & show diagrams for Baroque↔German differing notes
        this.onNoteMarkingChanged = null; // Callback for when note marking changes
    }

    /**
     * Creates a hole element for fingering diagrams
     * @param {string} state - State of the hole ('c' = closed, 'o' = open, 'p' = partially closed)
     * @param {boolean} isFirstLeftHole - Whether this is the thumb hole
     * @returns {HTMLElement} - The created hole element
     */
    createHole(state, isFirstLeftHole = false) {
        const config = this.config;
        const hole = document.createElement('div');

        this._applyHoleStyles(hole, config);
        this._applyHoleState(hole, state, isFirstLeftHole);

        return hole;
    }

    /**
     * Applies base styles to a hole element
     * @param {HTMLElement} hole - The hole element
     * @param {Object} config - Configuration object
     * @private
     */
    _applyHoleStyles(hole, config) {
        hole.className = 'fingering-hole';
        // Override default sizes if config specifies different values
        if (config.holeSize !== 6) {
            hole.style.width = `${config.holeSize}px`;
            hole.style.height = `${config.holeSize}px`;
        }
        if (config.holeBorder !== 1) {
            hole.style.borderWidth = `${config.holeBorder}px`;
        }
        if (config.holeSpacing !== 1) {
            hole.style.margin = `${config.holeSpacing}px 0`;
        }
    }

    /**
     * Applies state-specific styles to a hole element
     * @param {HTMLElement} hole - The hole element
     * @param {string} state - State of the hole
     * @param {boolean} isFirstLeftHole - Whether this is the thumb hole
     * @private
     */
    _applyHoleState(hole, state, isFirstLeftHole) {
        // Remove existing state classes
        hole.classList.remove('closed', 'half-hole');

        if (state === 'c') {
            hole.classList.add('closed');
            // Only apply gray color for thumb hole in recorder/baroque modes, not dizi
            if (isFirstLeftHole && this.currentFingeringSystem !== 'diziD') {
                hole.style.backgroundColor = '#888';
            }
        } else if (state === 'p') {
            hole.classList.add('half-hole');
            // Only apply gray gradient for thumb hole in recorder/baroque modes, not dizi
            if (isFirstLeftHole && this.currentFingeringSystem !== 'diziD') {
                hole.style.background = 'linear-gradient(45deg, #888 50%, white 50%)';
            }
        }
    }

    /**
     * Creates a complete fingering diagram for a note
     * @param {Object} fingeringData - Fingering data for the note
     * @param {string} noteName - Name of the note
     * @returns {HTMLElement} - The created diagram element
     */
    createFingeringDiagram(fingeringData, noteName) {
        const diagram = this._createDiagramContainer();

        const columnsContainer = this._createColumnsContainer();
        const leftColumn = this._createHandColumn(fingeringData.left, true);
        const rightColumn = this._createHandColumn(fingeringData.right, false);

        columnsContainer.appendChild(leftColumn);
        columnsContainer.appendChild(rightColumn);
        diagram.appendChild(columnsContainer);

        return diagram;
    }

    /**
     * Creates the main container for a fingering diagram
     * @returns {HTMLElement} - The diagram container
     * @private
     */
    _createDiagramContainer() {
        const config = this.config;
        const diagram = document.createElement('div');

        diagram.className = 'fingering-diagram-container clickable';
        diagram.setAttribute('data-state', 'neutral');

        // Override default styles if config differs
        if (config.backgroundColor !== 'rgba(255, 255, 255, 0.9)') {
            diagram.style.backgroundColor = config.backgroundColor;
        }
        if (config.borderRadius !== 4) {
            diagram.style.borderRadius = `${config.borderRadius}px`;
        }

        return diagram;
    }

    /**
     * Adds tap/long-press behavior to a diagram. Diagrams can overlap the
     * note marker zones, so they must support the same gestures.
     * @param {HTMLElement} diagram - The diagram element
     * @private
     */
    _addClickBehavior(diagram) {
        this._addNoteInteraction(diagram);
    }

    /**
     * Creates a note marker zone for note marking functionality
     * @param {number} noteIndex - The index of the note this marker represents
     * @returns {HTMLElement} - The created marker zone element
     */
    createNoteMarkerZone(noteIndex) {
        const markerZone = document.createElement('div');
        markerZone.className = 'note-marker-zone';
        markerZone.setAttribute('data-state', 'neutral');
        markerZone.setAttribute('data-note-index', noteIndex);
        return markerZone;
    }

    /**
     * Cancels any in-flight long-press timer (e.g., when re-rendering tears down the layer)
     */
    cancelActivePress() {
        if (this._activePressTimer) {
            clearTimeout(this._activePressTimer);
            this._activePressTimer = null;
        }
    }

    /**
     * Binds delegated tap & long-press handlers once on #fingering-layer
     * (replaces ~2,000+ per-note listeners on dense tunes).
     * @param {HTMLElement} layer - The #fingering-layer container
     */
    bindLayerInteractions(layer) {
        const LONG_PRESS_MS = 500;
        const MOVE_TOLERANCE_PX = 10;
        let longPressFired = false;
        let pressStartX = 0;
        let pressStartY = 0;

        const cancelPress = () => this.cancelActivePress();

        layer.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return; // Ignore right/middle click
            const target = e.target.closest('[data-note-index]');
            if (!target) return;
            longPressFired = false;
            pressStartX = e.clientX;
            pressStartY = e.clientY;
            cancelPress();
            this._activePressTimer = setTimeout(() => {
                this._activePressTimer = null;
                longPressFired = true;
                const noteIndex = parseInt(target.getAttribute('data-note-index'), 10);
                if (!Number.isNaN(noteIndex)) {
                    window.app?.renderManager?.handleNoteLongPress(noteIndex);
                }
            }, LONG_PRESS_MS);
        });

        layer.addEventListener('pointermove', (e) => {
            if (this._activePressTimer &&
                (Math.abs(e.clientX - pressStartX) > MOVE_TOLERANCE_PX ||
                    Math.abs(e.clientY - pressStartY) > MOVE_TOLERANCE_PX)) {
                cancelPress();
            }
        });

        layer.addEventListener('pointerup', cancelPress);
        layer.addEventListener('pointercancel', cancelPress);
        layer.addEventListener('pointerleave', cancelPress);
        layer.addEventListener('contextmenu', (e) => {
            if (e.target.closest('[data-note-index]')) e.preventDefault();
        });

        layer.addEventListener('click', (e) => {
            const target = e.target.closest('[data-note-index]');
            if (!target) return;
            e.stopPropagation();
            if (longPressFired) {
                longPressFired = false;
                return;
            }
            const noteIndex = target.getAttribute('data-note-index');
            this._updateCoupledState(noteIndex, target);
        });
    }

    /**
     * Resets every red/green note mark back to neutral
     * @returns {number} How many notes were cleared
     */
    clearAllMarks() {
        let cleared = 0;
        document.querySelectorAll('.note-marker-zone').forEach(markerZone => {
            const oldState = markerZone.getAttribute('data-state');
            if (!oldState || oldState === 'neutral') return;

            const noteIndex = markerZone.getAttribute('data-note-index');
            markerZone.setAttribute('data-state', 'neutral');

            const diagram = document.querySelector(`[data-note-index="${noteIndex}"].fingering-diagram-container`);
            if (diagram) {
                diagram.setAttribute('data-state', 'neutral');
                diagram.classList.remove('clicked');
                diagram.style.backgroundColor = this.config.backgroundColor;
            }

            if (this.onNoteMarkingChanged) {
                this.onNoteMarkingChanged(noteIndex, 'neutral', oldState);
            }
            cleared++;
        });
        return cleared;
    }

    /**
     * Updates the state of both fingering diagram and marker zone for a note
     * @param {string} noteIndex - The note index
     * @param {HTMLElement} clickedElement - The element that was clicked
     * @private
     */
    _updateCoupledState(noteIndex, clickedElement) {
        // Get current state from the clicked element
        const currentState = clickedElement.getAttribute('data-state');
        let newState;

        if (currentState === 'neutral') {
            newState = 'red';
        } else if (currentState === 'red') {
            newState = 'green';
        } else {
            newState = 'neutral';
        }

        this.setNoteMarkState(noteIndex, newState);
    }

    /**
     * Sets the red/green marking of a note on both its fingering diagram and
     * marker zone, and notifies the marking callback
     * @param {string|number} noteIndex - The note index
     * @param {string} newState - 'red', 'green', or 'neutral'
     */
    setNoteMarkState(noteIndex, newState, options = {}) {
        // Find both elements for this note
        const diagram = document.querySelector(`[data-note-index="${noteIndex}"].fingering-diagram-container`);
        const markerZone = document.querySelector(`[data-note-index="${noteIndex}"].note-marker-zone`);
        const currentState = markerZone?.getAttribute('data-state')
            || diagram?.getAttribute('data-state') || 'neutral';
        if (currentState === newState) return;

        // Update diagram state and appearance
        if (diagram) {
            diagram.setAttribute('data-state', newState);
            diagram.classList.remove('clicked');

            if (newState === 'red') {
                diagram.style.backgroundColor = this.config.redColor;
            } else if (newState === 'green') {
                diagram.style.backgroundColor = this.config.greenColor;
                diagram.classList.add('clicked');
            } else {
                diagram.style.backgroundColor = this.config.backgroundColor;
            }
        }

        // Update marker zone state
        if (markerZone) {
            markerZone.setAttribute('data-state', newState);
        }

        // Notify callback if set (for dynamic diagram updates in 'marked' mode)
        if (this.onNoteMarkingChanged) {
            this.onNoteMarkingChanged(String(noteIndex), newState, currentState, options);
        }
    }

    /**
     * Creates the container for the left and right hand columns
     * @returns {HTMLElement} - The columns container
     * @private
     */
    _createColumnsContainer() {
        const container = document.createElement('div');
        container.className = 'fingering-hands-container';

        // Override default gap if config differs
        if (this.config.columnSpacing !== 4) {
            container.style.gap = `${this.config.columnSpacing}px`;
        }

        return container;
    }

    /**
     * Creates a column for either left or right hand
     * @param {Array} states - Array of hole states
     * @param {boolean} isLeftHand - Whether this is the left hand column
     * @returns {HTMLElement} - The hand column element
     * @private
     */
    _createHandColumn(states, isLeftHand) {
        const column = document.createElement('div');
        column.className = 'fingering-hand-column';

        states.forEach((state, index) => {
            // For left hand, first hole is the thumb hole
            const isThumbHole = isLeftHand && index === 0;
            column.appendChild(this.createHole(state, isThumbHole));
        });

        return column;
    }

    /**
     * Converts any ABC note name (including =, ^, _, ^^, __, Cb, B#, E#, Fb
     * across any octave) to its exact MIDI pitch number.
     * @param {string} noteName
     * @returns {number|null}
     * @private
     */
    _noteToMidi(noteName) {
        if (!noteName || noteName === 'rest') return null;
        const m = String(noteName).trim().match(/^(\^\^|\^|__|_|==|=)?([A-Ga-g])([,']*)$/);
        if (!m) return null;
        const [, acc = '', letter, marks = ''] = m;
        const semiMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
        const accDelta = { '^^': 2, '^': 1, '=': 0, '==': 0, '': 0, '_': -1, '__': -2 }[acc] ?? 0;
        const isLower = letter === letter.toLowerCase();
        let octave = isLower ? 5 : 4;
        for (const ch of marks) {
            if (ch === "'") octave++;
            else if (ch === ',') octave--;
        }
        return (octave + 1) * 12 + semiMap[letter.toUpperCase()] + accDelta;
    }

    /**
     * Maps a MIDI pitch number to the canonical sharp-based ABC key used in
     * fingeringData tables (e.g. 60 -> 'C', 61 -> '^C', 72 -> 'c', 84 -> "c'").
     * @param {number} midi
     * @returns {string}
     * @private
     */
    _midiToCanonicalKey(midi) {
        const names = ['C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B'];
        const pc = ((midi % 12) + 12) % 12;
        const octave = Math.floor(midi / 12) - 1;
        const base = names[pc];
        if (octave >= 5) {
            return base.toLowerCase() + "'".repeat(octave - 5);
        }
        return base + ','.repeat(Math.max(0, 4 - octave));
    }

    /**
     * Returns the active fingering dictionary for the current instrument.
     * @private
     */
    _getActiveTable() {
        if (this.currentFingeringSystem === 'diziD') return this.fingeringDataDiziD;
        if (this.currentFingeringSystem === 'german') return this.fingeringDataGerman;
        return this.fingeringData;
    }

    /**
     * Gets the fingering data for a specific note
     * @param {string} noteName - Name of the note
     * @returns {Object|null} - Fingering data for the note or null if not found
     */
    getFingeringForNote(noteName) {
        if (!noteName || noteName === 'rest') return null;

        const table = this._getActiveTable();
        const fallback = this.currentFingeringSystem === 'german' ? this.fingeringData : null;

        // Try direct lookup (for standard keys) then canonical MIDI-pitch lookup
        // (handles ^^, __, =, Cb, B#, E#, Fb across all octaves accurately)
        const midi = this._noteToMidi(noteName);
        if (midi !== null) {
            const canonical = this._midiToCanonicalKey(midi);
            if (table[canonical]) return table[canonical];
            if (fallback && fallback[canonical]) return fallback[canonical];
        }

        const clean = noteName.replace(/^=+/, '');
        if (table[clean]) return table[clean];
        if (fallback && fallback[clean]) return fallback[clean];

        console.warn('No fingering found for:', noteName);
        return null;
    }

    /**
     * Resolves an ABC note name (including natural prefixes, double accidentals,
     * and enharmonic spellings across octaves) to the canonical key in fingeringData
     * @param {string} noteName - ABC note name
     * @returns {string|null} Canonical note key (e.g. 'F', '^F', '^c') or null
     */
    canonicalNoteName(noteName) {
        const midi = this._noteToMidi(noteName);
        if (midi === null) return null;
        const canonical = this._midiToCanonicalKey(midi);
        return this.fingeringData[canonical] ? canonical : null;
    }

    /**
     * Whether Baroque↔German diff hints are currently active (enabled and
     * viewing a recorder fingering system, not Dizi D)
     * @returns {boolean}
     */
    isDiffHintsActive() {
        return this.diffHintsEnabled
            && (this.currentFingeringSystem === 'baroque' || this.currentFingeringSystem === 'german');
    }

    /**
     * Whether any fingering diagrams may be displayed on the score
     * @returns {boolean}
     */
    hasVisibleDiagrams() {
        return this.fingeringDisplayMode !== 'off' || this.isDiffHintsActive();
    }

    /**
     * Returns whether a note's Baroque fingering differs from its German fingering.
     * Handles natural prefixes (`=F`) and enharmonic spellings (`_G`, `_d`, etc.).
     * @param {string} noteName - ABC note name (e.g. 'F', '^F', '_G', '^c')
     * @returns {boolean} True when Baroque and German use different fingerings
     */
    differsFromGerman(noteName) {
        const canonical = this.canonicalNoteName(noteName);
        if (!canonical) return false;
        const baroque = this.fingeringData[canonical];
        const german = this.fingeringDataGerman[canonical];
        if (!baroque || !german) return false;
        return baroque.left.some((v, i) => v !== german.left[i])
            || baroque.right.some((v, i) => v !== german.right[i]);
    }

    /**
     * Sets the fingering system to a specific type
     * @param {string} system - The fingering system ('baroque', 'german', or 'diziD')
     */
    setFingeringSystem(system) {
        if (system === 'baroque' || system === 'german' || system === 'diziD') {
            this.currentFingeringSystem = system;
        }
    }

    /**
     * Clears all fingering diagrams from the display
     */
    clearFingeringDiagrams() {
        const existing = document.getElementById('fingering-layer');
        if (existing) existing.remove();
    }

    /**
     * Populates the reference row with fingering diagrams for all notes
     */
    populateReferenceRow() {
        const referenceRow = document.getElementById('reference-row');
        if (!referenceRow) return;

        // Clear any existing content
        referenceRow.innerHTML = '';

        const referenceNotes = this._getReferenceNotesList();
        this._populateNoteDiagrams(referenceRow, referenceNotes);

        // Start with reference row minimized
        document.querySelector('.abcjs-container')?.classList.add('minimized');
    }

    /**
     * Gets the list of reference notes to display
     * @returns {Array} - List of note names
     * @private
     */
    _getReferenceNotesList() {
        if (this.currentFingeringSystem === 'diziD') {
            // Define reference notes for Dizi D (A3 to D6)
            return [
                'A,', '^A,', 'B,',
                'C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B',
                'c', '^c', 'd', '^d', 'e', 'f', '^f', 'g', '^g', 'a', '^a', 'b',
                'c\'', '^c\'', 'd\''
            ];
        } else {
            // Define reference notes for Baroque and German (C4 to D6)
            return [
                'C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B',
                'c', '^c', 'd', '^d', 'e', 'f', '^f', 'g', '^g', 'a', '^a', 'b',
                'c\'', '^c\'', 'd\''
            ];
        }
    }

    /**
     * Creates and adds diagram containers for each note
     * @param {HTMLElement} referenceRow - The reference row element
     * @param {Array} referenceNotes - List of note names
     * @private
     */
    _populateNoteDiagrams(referenceRow, referenceNotes) {
        // Create a fingering diagram for each reference note
        referenceNotes.forEach(noteName => {
            const fingeringData = this.getFingeringForNote(noteName);
            if (!fingeringData) return;

            const container = this._createClickableNoteContainer(noteName);
            const noteLabel = this._createNoteLabel(noteName);
            const diagram = this._createSimpleFingeringDiagram(fingeringData, noteName);

            container.appendChild(noteLabel);
            container.appendChild(diagram);
            referenceRow.appendChild(container);
        });
    }

    /**
     * Creates a simple fingering diagram for the reference row (without click handlers)
     * @param {Object} fingeringData - Fingering data for the note
     * @param {string} noteName - Name of the note
     * @returns {HTMLElement} - The created diagram element
     */
    _createSimpleFingeringDiagram(fingeringData, noteName) {
        const diagram = this._createDiagramContainer();
        diagram.classList.remove('clickable'); // Remove the sheet music clickable behavior
        diagram.classList.add('reference-diagram');
        diagram.setAttribute('data-state', 'neutral');

        const columnsContainer = this._createColumnsContainer();
        const leftColumn = this._createHandColumn(fingeringData.left, true);
        const rightColumn = this._createHandColumn(fingeringData.right, false);

        columnsContainer.appendChild(leftColumn);
        columnsContainer.appendChild(rightColumn);
        diagram.appendChild(columnsContainer);

        return diagram;
    }

    /**
     * Toggles the red state for reference row containers
     * @param {HTMLElement} container - The container element to toggle
     * @private
     */
    _toggleReferenceContainerState(container) {
        const currentState = container.getAttribute('data-state');
        const newState = currentState === 'neutral' ? 'red' : 'neutral';

        container.setAttribute('data-state', newState);

        // Find the diagram inside this container and update its state too
        const diagram = container.querySelector('.reference-diagram');
        if (diagram) {
            diagram.setAttribute('data-state', newState);

            if (newState === 'red') {
                diagram.style.backgroundColor = this.config.redColor;
                container.style.backgroundColor = this.config.redColor;
            } else {
                diagram.style.backgroundColor = this.config.backgroundColor;
                container.style.backgroundColor = '';
            }
        }
    }

    /**
     * Creates a clickable container for a note in the reference row
     * @param {string} noteName - Name of the note
     * @returns {HTMLElement} - The clickable note container
     * @private
     */
    _createClickableNoteContainer(noteName) {
        const container = document.createElement('div');
        container.className = 'reference-fingering-container clickable-reference-container';
        container.setAttribute('data-state', 'neutral');

        if (noteName.includes('^')) {
            container.setAttribute('data-accidental', 'sharp');
        }

        // Add click behavior to the entire container
        container.addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleReferenceContainerState(container);
        });

        return container;
    }

    /**
     * Creates a label for a note in the reference row
     * @param {string} noteName - Name of the note
     * @returns {HTMLElement} - The note label
     * @private
     */
    _createNoteLabel(noteName) {
        const noteLabel = document.createElement('div');
        noteLabel.className = 'note-label';

        // Hide note names for sharp notes (black keys)
        if (noteName.includes('^')) {
            noteLabel.textContent = '•';
        } else {
            noteLabel.textContent = noteName;
        }

        return noteLabel;
    }
}
