class DiagramRenderer {
    // Gap kept between the leading clef/key signature/meter and the first
    // marker zone of a line, wide enough to clear the invisible tap rect
    // KeySignatureHighlighter pads the key signature with
    static STAFF_EXTRA_GAP = 8;

    constructor(fingeringManager, config) {
        this.fingeringManager = fingeringManager;
        this.config = config;
        // Cached data-index values of notes in the current score whose
        // Baroque and German fingerings differ (for O(1) single-note updates)
        this.diffNoteIndices = new Set();
    }

    createDiagramLayer() {
        const layer = document.createElement('div');
        layer.id = 'fingering-layer';
        layer.className = 'absolute-positioning';
        return layer;
    }

    addFingeringDiagrams(abcContainer, notesData) {
        // Clear any existing diagrams
        this.clearFingeringDiagrams();

        // Get or create the layer for fingering diagrams
        let layer = document.getElementById('fingering-layer');
        if (!layer) {
            layer = this.createDiagramLayer();
            if (!abcContainer.classList.contains('relative-position')) {
                abcContainer.style.position = 'relative';
            }
            abcContainer.appendChild(layer);
        }

        // Find note elements
        const noteElements = this.findNoteElements();
        if (!noteElements.length) return;

        // Create a mapping from data-index to note data
        const noteDataMap = this.buildNoteDataMapping(notesData);

        // Map notes to staff lines
        const staffMap = this.mapNotesToStaffLines(noteElements);

        // Get container dimensions
        const containerRect = abcContainer.getBoundingClientRect();

        // Add diagrams for each staff line
        this.renderDiagramsByStaff(staffMap, noteDataMap, containerRect, layer);
    }

    /**
     * Collects the rendered note elements of the score
     * @param {boolean} includeRests - Keep rests in the result. Rests never get
     *   a fingering diagram, but they do get a marker zone so they can be
     *   long-pressed (e.g. to end an A-B loop region on a rest).
     * @returns {HTMLElement[]} The note elements
     */
    findNoteElements(includeRests = false) {
        const elements = document.querySelectorAll("#abc-notation .abcjs-note, #abc-notation .abcjs-rest");
        const seen = new Set();
        const validNotes = Array.from(elements).filter(el => {
            if (el.classList.contains('abcjs-clef') ||
                el.classList.contains('abcjs-key-signature') ||
                el.classList.contains('abcjs-time-signature') ||
                el.classList.contains('abcjs-tempo')) {
                return false;
            }
            if (this.isRestElement(el) && !includeRests) return false;
            // A rest can match both selectors (or sit inside a note group);
            // keep one element per data-index
            const dataIndex = el.getAttribute('data-index');
            if (dataIndex !== null) {
                if (seen.has(dataIndex)) return false;
                seen.add(dataIndex);
            }
            return true;
        });

        return validNotes;
    }

    /**
     * @param {HTMLElement} el - A rendered score element
     * @returns {boolean} Whether it represents a rest
     */
    isRestElement(el) {
        return el.classList.contains('abcjs-rest') ||
            !!el.querySelector('[data-name="rest"]');
    }

    buildNoteDataMapping(notesData) {
        // Create a map of extracted notes where the key is the position in the array
        const noteDataMap = new Map();

        notesData.forEach((note, index) => {
            // Handle both old string format and new object format
            const noteData = typeof note === 'string' ? { name: note, suppressDiagram: false } : note;
            noteDataMap.set(index, noteData);
            
        });

        return noteDataMap;
    }

    mapNotesToStaffLines(noteElements) {
        // Group notes by staff line (abcjs-l0, abcjs-l1, etc.)
        const staffMap = new Map();

        noteElements.forEach(noteEl => {
            // Find the staff line number from classes
            const lineClass = Array.from(noteEl.classList)
                .find(cls => cls.match(/abcjs-l\d+/));

            if (!lineClass) return;

            const lineNumber = parseInt(lineClass.replace('abcjs-l', ''), 10);

            if (!staffMap.has(lineNumber)) {
                staffMap.set(lineNumber, {
                    lineNumber: lineNumber,
                    notes: [],
                    bottom: null
                });
            }

            const rect = noteEl.getBoundingClientRect();
            staffMap.get(lineNumber).notes.push({
                element: noteEl,
                dataIndex: parseInt(noteEl.getAttribute('data-index') || '-1', 10),
                left: rect.left,
                top: rect.top,
                width: rect.width,
                measure: this.getMeasureNumber(noteEl)
            });
        });

        // Set the bottom position for each staff line
        staffMap.forEach(staff => {
            // Find the staff element related to this line
            const staffEl = document.querySelector(`#abc-notation .abcjs-staff.abcjs-l${staff.lineNumber}`);
            if (staffEl) {
                const staffRect = staffEl.getBoundingClientRect();
                staff.bottom = staffRect.bottom;
            }
        });

        return staffMap;
    }

    getMeasureNumber(element) {
        const measureClass = Array.from(element.classList)
            .find(cls => cls.match(/abcjs-m\d+/));

        if (measureClass) {
            return parseInt(measureClass.replace('abcjs-m', ''), 10);
        }

        return -1;
    }

    renderDiagramsByStaff(staffMap, noteDataMap, containerRect, layer) {
        const mode = this.fingeringManager.fingeringDisplayMode;
        const diffHintsActive = this.fingeringManager.isDiffHintsActive();
        const diffTooltip = this.fingeringManager.currentFingeringSystem === 'baroque'
            ? 'Baroque fingering (differs from German)'
            : 'German fingering (differs from Baroque)';
        const seenDiffPitches = new Set();

        // Walk staff lines top-to-bottom so "first occurrence" of each
        // differing pitch always lands on its earliest appearance in the tune
        const sortedStaves = Array.from(staffMap.values())
            .sort((a, b) => a.lineNumber - b.lineNumber);

        sortedStaves.forEach(staff => {
            if (!staff.notes.length) return;

            // Sort notes by horizontal position within each staff
            staff.notes.sort((a, b) => a.left - b.left);

            // Find the top position of the staff (scoped to the score: the
            // scale ribbon's staff carries the same abcjs-l0 class and comes
            // first in the document)
            const staffEl = document.querySelector(`#abc-notation .abcjs-staff.abcjs-l${staff.lineNumber}`);
            if (!staffEl) return;

            const staffRect = staffEl.getBoundingClientRect();

            // Position for diagrams is above the staff
            const diagramsTopPosition = staffRect.top - containerRect.top - this.config.verticalOffset;

            // Add diagrams for each note in this staff
            staff.notes.forEach(note => {
                // Get the corresponding note data using data-index
                const noteData = noteDataMap.get(note.dataIndex);

                if (noteData && noteData.name !== 'rest' && !noteData.suppressDiagram) {
                    const isDiff = diffHintsActive && this.fingeringManager.differsFromGerman(noteData.name);
                    let isFirstDiff = false;
                    if (isDiff) {
                        const canonical = this.fingeringManager.canonicalNoteName(noteData.name);
                        if (canonical && !seenDiffPitches.has(canonical)) {
                            seenDiffPitches.add(canonical);
                            isFirstDiff = true;
                        }
                    }

                    const markerZone = document.querySelector(`[data-note-index="${note.dataIndex}"].note-marker-zone`);
                    const markerState = markerZone ? markerZone.getAttribute('data-state') : 'neutral';

                    if (mode === 'off') {
                        if (!isFirstDiff) return;
                    } else if (mode === 'marked') {
                        if (markerState !== 'red' && !isFirstDiff) return;
                    }

                    // Create and position the diagram
                    const fingeringData = this.fingeringManager.getFingeringForNote(noteData.name);
                    if (!fingeringData) return;

                    const diagram = this.fingeringManager.createFingeringDiagram(fingeringData, noteData.name);

                    // Add note index for coupling with marker zones
                    diagram.setAttribute('data-note-index', note.dataIndex);

                    if (isDiff) {
                        diagram.classList.add('baroque-diff');
                        diagram.title = diffTooltip;
                        if (isFirstDiff) {
                            diagram.dataset.diffHint = 'true';
                        }
                    }

                    // Carry over a red/green mark the note already has
                    if (markerState === 'red' || markerState === 'green') {
                        diagram.setAttribute('data-state', markerState);
                        diagram.style.backgroundColor = markerState === 'red' ? this.config.redColor : this.config.greenColor;
                        if (markerState === 'green') diagram.classList.add('clicked');
                    }

                    // Position the diagram
                    diagram.style.position = 'absolute';
                    diagram.style.left = `${note.left - containerRect.left + (note.width / 2)}px`;
                    diagram.style.top = `${diagramsTopPosition}px`;
                    diagram.style.transform = `translate(-50%, -100%) scale(${this.config.scale})`;
                    diagram.style.transformOrigin = 'center bottom';

                    layer.appendChild(diagram);
                }
            });

        });
    }

    /**
     * Draws (or clears) soft highlight bubbles behind noteheads for red/green
     * practice marks and Baroque↔German differing notes. Placed in a dedicated
     * <g class="note-bubbles"> at the bottom of each staff wrapper so staff
     * lines and noteheads (including key-sig blue, scale-fit green, and
     * playing orange) stay completely untouched on top.
     * @param {Array} notesData - Extracted notes array from NotationParser
     */
    updateNoteBubbles(notesData) {
        this.clearNoteBubbles();
        this.diffNoteIndices.clear();

        const noteElements = this.findNoteElements();
        if (!noteElements.length) return;

        const noteDataMap = this.buildNoteDataMapping(notesData);
        const diffActive = this.fingeringManager.isDiffHintsActive();

        noteElements.forEach(noteEl => {
            const dataIndex = parseInt(noteEl.getAttribute('data-index') || '-1', 10);
            if (dataIndex < 0) return;

            const noteData = noteDataMap.get(dataIndex);
            const isDiff = Boolean(
                noteData && noteData.name !== 'rest' && !noteData.suppressDiagram
                && this.fingeringManager.differsFromGerman(noteData.name)
            );
            if (isDiff) {
                this.diffNoteIndices.add(dataIndex);
            }

            const zone = document.querySelector(`[data-note-index="${dataIndex}"].note-marker-zone`);
            const markState = zone ? zone.getAttribute('data-state') : 'neutral';
            this._drawBubbleForNote(noteEl, dataIndex, markState, diffActive && isDiff);
        });
    }

    /**
     * Updates the notehead bubble for a single note when its red/green mark
     * changes, without rebuilding bubbles for the rest of the score.
     * @param {string|number} noteIndex - The note's data-index
     * @param {string} markState - 'red', 'green', or 'neutral'
     */
    updateSingleNoteBubble(noteIndex, markState) {
        const idx = parseInt(noteIndex, 10);
        if (Number.isNaN(idx)) return;

        document.querySelectorAll(`#abc-notation .note-bubble[data-note-index="${idx}"]`)
            .forEach(el => el.remove());

        const isDiff = this.fingeringManager.isDiffHintsActive() && this.diffNoteIndices.has(idx);
        if (markState !== 'red' && markState !== 'green' && !isDiff) return;

        const noteEl = document.querySelector(`#abc-notation .abcjs-note[data-index="${idx}"]`);
        if (!noteEl) return;

        this._drawBubbleForNote(noteEl, idx, markState, isDiff);
    }

    /**
     * Appends the bubble <rect> for one notehead into its staff wrapper's
     * <g class="note-bubbles"> layer when a mark or diff hint applies.
     * @param {Element} noteEl - The rendered .abcjs-note SVG group
     * @param {number} dataIndex - Note index
     * @param {string} markState - 'red', 'green', or 'neutral'
     * @param {boolean} showDiff - Whether Baroque↔German diff styling applies
     * @private
     */
    _drawBubbleForNote(noteEl, dataIndex, markState, showDiff) {
        const hasRed = markState === 'red';
        const hasGreen = markState === 'green';
        if (!hasRed && !hasGreen && !showDiff) return;

        const host = noteEl.closest('.abcjs-staff-wrapper') || noteEl.closest('svg');
        if (!host) return;

        const svgNs = 'http://www.w3.org/2000/svg';
        let group = host.querySelector(':scope > .note-bubbles');
        if (!group) {
            group = document.createElementNS(svgNs, 'g');
            group.setAttribute('class', 'note-bubbles');
            host.insertBefore(group, host.firstChild);
        }

        const classes = ['note-bubble'];
        if (hasRed) classes.push('note-bubble-red');
        if (hasGreen) classes.push('note-bubble-green');
        if (showDiff) classes.push('note-bubble-diff');
        const classAttr = classes.join(' ');

        const padX = 4;
        const padY = 3.5;
        const heads = noteEl.querySelectorAll('.abcjs-notehead');
        const targets = heads.length ? heads : [noteEl];

        targets.forEach(head => {
            try {
                const bbox = head.getBBox();
                if (!bbox.width || !bbox.height) return;
                const rect = document.createElementNS(svgNs, 'rect');
                rect.setAttribute('class', classAttr);
                rect.setAttribute('data-note-index', String(dataIndex));
                rect.setAttribute('x', (bbox.x - padX).toFixed(2));
                rect.setAttribute('y', (bbox.y - padY).toFixed(2));
                rect.setAttribute('width', (bbox.width + 2 * padX).toFixed(2));
                rect.setAttribute('height', (bbox.height + 2 * padY).toFixed(2));
                rect.setAttribute('rx', '6');
                rect.setAttribute('ry', '6');
                group.appendChild(rect);
            } catch (error) {
                // getBBox throws on detached/hidden SVG; ignore
            }
        });
    }

    /**
     * Removes all notehead highlight bubbles from the score SVG
     */
    clearNoteBubbles() {
        document.querySelectorAll('#abc-notation .note-bubbles')
            .forEach(el => el.remove());
    }

    renderNoteMarkerZones(staff, staffRect, containerRect, layer) {
        if (!staff.notes.length) return;

        // Calculate the horizontal span for marker zones
        const leftmostNote = Math.min(...staff.notes.map(n => n.left));
        const rightmostNote = Math.max(...staff.notes.map(n => n.left + n.width));
        const totalWidth = rightmostNote - leftmostNote;
        const zoneWidth = totalWidth / staff.notes.length;

        // Position marker zones to extend from above staff to below staff
        const markerTopPosition = staffRect.top - containerRect.top - 20;

        // The first note's zone reaches half a zone to the left of the note,
        // which on a dense line lands on top of the clef and key signature and
        // swallows taps meant for them (the key signature toggles its own
        // highlight). Keep every zone clear of that leading block.
        const leftLimit = this.getStaffExtraRight(staff.lineNumber, containerRect, leftmostNote);

        // Create marker zones for each note
        staff.notes.forEach((note, index) => {
            const markerZone = this.fingeringManager.createNoteMarkerZone(note.dataIndex);

            const noteLeft = note.left - containerRect.left;
            const rawLeft = noteLeft + (note.width / 2) - (zoneWidth / 2);
            // Never clamp past the note itself — the note stays tappable
            const zoneLeft = Math.min(Math.max(rawLeft, leftLimit), noteLeft);

            // Position the marker zone to align with the note center (same as fingering diagrams)
            markerZone.style.position = 'absolute';
            markerZone.style.left = `${zoneLeft}px`;
            markerZone.style.top = `${markerTopPosition}px`;
            markerZone.style.width = `${rawLeft + zoneWidth - zoneLeft}px`;
            markerZone.style.height = `${this.config.noteMarkingHeight}px`;
            
            // Set initial z-index based on whether any fingering diagrams are shown
            if (this.fingeringManager.hasVisibleDiagrams()) {
                markerZone.style.zIndex = '5'; // Lower when fingering diagrams are visible
            } else {
                markerZone.style.zIndex = '15'; // Higher when fingering diagrams are hidden
            }

            layer.appendChild(markerZone);
        });
    }

    /**
     * Finds where a staff line's leading block (clef, key signature, meter)
     * ends, so marker zones can start to the right of it
     * @param {number} lineNumber - The abcjs staff line number
     * @param {DOMRect} containerRect - Bounding rect of the notation container
     * @param {number} leftmostNote - Viewport x of the line's first note; a
     *   mid-line key or meter change sits to the right of it and is ignored,
     *   so only the leading block counts
     * @returns {number} Right edge in container coordinates, 0 if none found
     */
    getStaffExtraRight(lineNumber, containerRect, leftmostNote) {
        let right = 0;
        document.querySelectorAll(`#abc-notation .abcjs-staff-extra.abcjs-l${lineNumber}`)
            .forEach(el => {
                const rect = el.getBoundingClientRect();
                if (rect.right > leftmostNote) return;
                right = Math.max(right, rect.right - containerRect.left);
            });
        return right ? right + DiagramRenderer.STAFF_EXTRA_GAP : 0;
    }

    addMarkerZones(abcContainer, notesData) {
        // Get or create the layer for marker zones
        let layer = document.getElementById('fingering-layer');
        if (!layer) {
            layer = this.createDiagramLayer();
            if (!abcContainer.classList.contains('relative-position')) {
                abcContainer.style.position = 'relative';
            }
            abcContainer.appendChild(layer);
        }

        // Find note elements (rests included: they get no fingering diagram,
        // but must be long-pressable to serve as loop anchors)
        const noteElements = this.findNoteElements(true);
        if (!noteElements.length) return;

        // Create a mapping from data-index to note data
        const noteDataMap = this.buildNoteDataMapping(notesData);

        // Map notes to staff lines
        const staffMap = this.mapNotesToStaffLines(noteElements);

        // Get container dimensions
        const containerRect = abcContainer.getBoundingClientRect();

        // Add marker zones for each staff line
        staffMap.forEach(staff => {
            if (!staff.notes.length) return;

            // Sort notes by horizontal position within each staff
            staff.notes.sort((a, b) => a.left - b.left);

            // Find the top position of the staff
            const staffEl = document.querySelector(`#abc-notation .abcjs-staff.abcjs-l${staff.lineNumber}`);
            if (!staffEl) return;

            const staffRect = staffEl.getBoundingClientRect();
            this.renderNoteMarkerZones(staff, staffRect, containerRect, layer);
        });
    }

    clearFingeringDiagrams() {
        const layer = document.getElementById('fingering-layer');
        if (layer) {
            // Only remove fingering diagrams, keep marker zones
            const diagrams = layer.querySelectorAll('.fingering-diagram-container');
            diagrams.forEach(diagram => diagram.remove());
        }
    }

    clearAllDiagrams() {
        const existing = document.getElementById('fingering-layer');
        if (existing) existing.remove();
    }

    /**
     * Adds a single fingering diagram for a specific note index
     * @param {number} noteIndex - The note index
     * @param {Array} notesData - All notes data
     */
    addSingleDiagram(noteIndex, notesData) {
        const abcContainer = document.getElementById('abc-notation');
        const layer = document.getElementById('fingering-layer');
        if (!layer || !abcContainer) return;

        // Avoid stacking a duplicate when a diff-hint diagram is already shown
        if (document.querySelector(`[data-note-index="${noteIndex}"].fingering-diagram-container`)) {
            return;
        }

        // Convert noteIndex to integer for map lookup
        const noteIndexInt = parseInt(noteIndex, 10);

        // Find the note element with this index
        const noteElement = document.querySelector(`#abc-notation .abcjs-note[data-index="${noteIndex}"]`);
        if (!noteElement) return;

        // Get note data
        const noteDataMap = this.buildNoteDataMapping(notesData);
        const noteData = noteDataMap.get(noteIndexInt);
        if (!noteData || noteData.name === 'rest' || noteData.suppressDiagram) return;

        // Get fingering data
        const fingeringData = this.fingeringManager.getFingeringForNote(noteData.name);
        if (!fingeringData) return;

        // Find the staff line number
        const lineClass = Array.from(noteElement.classList).find(cls => cls.match(/abcjs-l\d+/));
        if (!lineClass) return;

        const lineNumber = parseInt(lineClass.replace('abcjs-l', ''), 10);
        const staffEl = document.querySelector(`#abc-notation .abcjs-staff.abcjs-l${lineNumber}`);
        if (!staffEl) return;

        // Calculate positions
        const noteRect = noteElement.getBoundingClientRect();
        const staffRect = staffEl.getBoundingClientRect();
        const containerRect = abcContainer.getBoundingClientRect();

        const diagramsTopPosition = staffRect.top - containerRect.top - this.config.verticalOffset;

        // Create the diagram
        const diagram = this.fingeringManager.createFingeringDiagram(fingeringData, noteData.name);
        diagram.setAttribute('data-note-index', noteIndex);

        const isDiff = this.fingeringManager.isDiffHintsActive()
            && this.fingeringManager.differsFromGerman(noteData.name);
        if (isDiff) {
            diagram.classList.add('baroque-diff');
            diagram.title = this.fingeringManager.currentFingeringSystem === 'baroque'
                ? 'Baroque fingering (differs from German)'
                : 'German fingering (differs from Baroque)';
        }

        // Check if this note already has a marked state and apply it
        const markerZone = document.querySelector(`[data-note-index="${noteIndex}"].note-marker-zone`);
        if (markerZone) {
            const markerState = markerZone.getAttribute('data-state');
            diagram.setAttribute('data-state', markerState);
            if (markerState === 'red') {
                diagram.style.backgroundColor = this.config.redColor;
            } else if (markerState === 'green') {
                diagram.style.backgroundColor = this.config.greenColor;
                diagram.classList.add('clicked');
            }
        }

        // Position the diagram
        diagram.style.position = 'absolute';
        diagram.style.left = `${noteRect.left - containerRect.left + (noteRect.width / 2)}px`;
        diagram.style.top = `${diagramsTopPosition}px`;
        diagram.style.transform = `translate(-50%, -100%) scale(${this.config.scale})`;
        diagram.style.transformOrigin = 'center bottom';

        layer.appendChild(diagram);
    }

    /**
     * Removes a single fingering diagram for a specific note index
     * @param {number} noteIndex - The note index
     */
    removeSingleDiagram(noteIndex) {
        const diagram = document.querySelector(`[data-note-index="${noteIndex}"].fingering-diagram-container`);
        if (diagram) {
            diagram.remove();
        }
    }
}