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
        this.fingeringManager.bindLayerInteractions(layer);
        return layer;
    }

    /**
     * Single read-only geometry pass over the rendered SVG (staves, notes,
     * rests, and leading clef/keysig blocks) so marker zones and fingering
     * diagrams share one measurement without interleaved layout thrashing.
     * @param {HTMLElement} abcContainer
     * @returns {{containerRect: DOMRect, staffMap: Map}|null}
     */
    measureStaffGeometry(abcContainer) {
        if (!abcContainer) return null;
        const noteElements = this.findNoteElements(true);
        if (!noteElements.length) return null;

        const containerRect = abcContainer.getBoundingClientRect();
        const staffMap = this.mapNotesToStaffLines(noteElements, containerRect);
        return { containerRect, staffMap };
    }

    addFingeringDiagrams(abcContainer, notesData, premeasured = null) {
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

        const geom = premeasured || this.measureStaffGeometry(abcContainer);
        if (!geom) return;

        // Create a mapping from data-index to note data
        const noteDataMap = this.buildNoteDataMapping(notesData);

        // Add diagrams for each staff line
        this.renderDiagramsByStaff(geom.staffMap, noteDataMap, geom.containerRect, layer);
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

    mapNotesToStaffLines(noteElements, containerRect = null) {
        // Group notes by staff line (abcjs-l0, abcjs-l1, etc.) — pure READ pass
        const staffMap = new Map();

        noteElements.forEach(noteEl => {
            const lineClass = Array.from(noteEl.classList)
                .find(cls => /^abcjs-l\d+$/.test(cls));
            if (!lineClass) return;

            const lineNumber = parseInt(lineClass.slice(7), 10);
            let staff = staffMap.get(lineNumber);
            if (!staff) {
                staff = { lineNumber, notes: [], staffTop: null, extraRight: 0 };
                staffMap.set(lineNumber, staff);
            }

            const rect = noteEl.getBoundingClientRect();
            staff.notes.push({
                element: noteEl,
                isRest: this.isRestElement(noteEl),
                dataIndex: parseInt(noteEl.getAttribute('data-index') || '-1', 10),
                left: rect.left,
                top: rect.top,
                width: rect.width
            });
        });

        // Read staff top + leading clef/keysig right edge in the same read phase
        staffMap.forEach(staff => {
            if (!staff.notes.length) return;
            staff.notes.sort((a, b) => a.left - b.left);
            const staffEl = document.querySelector(`#abc-notation .abcjs-staff.abcjs-l${staff.lineNumber}`);
            if (staffEl) {
                staff.staffTop = staffEl.getBoundingClientRect().top;
            }
            if (containerRect) {
                const leftmostNote = staff.notes[0].left;
                staff.extraRight = this.getStaffExtraRight(staff.lineNumber, containerRect, leftmostNote);
            }
        });

        return staffMap;
    }

    renderDiagramsByStaff(staffMap, noteDataMap, containerRect, layer) {
        const mode = this.fingeringManager.fingeringDisplayMode;
        const diffHintsActive = this.fingeringManager.isDiffHintsActive();
        const diffTooltip = this.fingeringManager.currentFingeringSystem === 'baroque'
            ? 'Baroque fingering (differs from German)'
            : 'German fingering (differs from Baroque)';
        const seenDiffPitches = new Set();

        // Snapshot marker states once (O(N) instead of O(N^2) querySelector)
        const markerStateByIndex = new Map();
        layer.querySelectorAll('.note-marker-zone').forEach(z => {
            markerStateByIndex.set(parseInt(z.getAttribute('data-note-index'), 10), z.getAttribute('data-state') || 'neutral');
        });

        // Walk staff lines top-to-bottom so "first occurrence" of each
        // differing pitch always lands on its earliest appearance in the tune
        const sortedStaves = Array.from(staffMap.values())
            .sort((a, b) => a.lineNumber - b.lineNumber);

        const frag = document.createDocumentFragment();

        sortedStaves.forEach(staff => {
            if (!staff.notes.length || staff.staffTop === null) return;

            const diagramsTopPosition = staff.staffTop - containerRect.top - this.config.verticalOffset;

            staff.notes.forEach(note => {
                if (note.isRest) return;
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

                    const markerState = markerStateByIndex.get(note.dataIndex) || 'neutral';

                    if (mode === 'off') {
                        if (!isFirstDiff) return;
                    } else if (mode === 'marked') {
                        if (markerState !== 'red' && !isFirstDiff) return;
                    }

                    const fingeringData = this.fingeringManager.getFingeringForNote(noteData.name);
                    if (!fingeringData) return;

                    const diagram = this.fingeringManager.createFingeringDiagram(fingeringData, noteData.name);
                    diagram.setAttribute('data-note-index', note.dataIndex);

                    if (isDiff) {
                        diagram.classList.add('baroque-diff');
                        diagram.title = diffTooltip;
                        if (isFirstDiff) {
                            diagram.dataset.diffHint = 'true';
                        }
                    }

                    if (markerState === 'red' || markerState === 'green') {
                        diagram.setAttribute('data-state', markerState);
                        diagram.style.backgroundColor = markerState === 'red' ? this.config.redColor : this.config.greenColor;
                        if (markerState === 'green') diagram.classList.add('clicked');
                    }

                    diagram.style.position = 'absolute';
                    diagram.style.left = `${note.left - containerRect.left + (note.width / 2)}px`;
                    diagram.style.top = `${diagramsTopPosition}px`;
                    diagram.style.transform = `translate(-50%, -100%) scale(${this.config.scale})`;
                    diagram.style.transformOrigin = 'center bottom';

                    frag.appendChild(diagram);
                }
            });
        });

        layer.appendChild(frag);
    }

    /**
     * Draws (or clears) soft highlight bubbles behind noteheads for red/green
     * practice marks and Baroque↔German differing notes. Batches all getBBox()
     * reads before any SVG DOM writes to avoid per-notehead reflows.
     * @param {Array} notesData - Extracted notes array from NotationParser
     */
    updateNoteBubbles(notesData) {
        this.clearNoteBubbles();
        this.diffNoteIndices.clear();

        const noteElements = this.findNoteElements();
        if (!noteElements.length) return;

        const noteDataMap = this.buildNoteDataMapping(notesData);
        const diffActive = this.fingeringManager.isDiffHintsActive();

        // Snapshot marker states once (O(N))
        const markerStateByIndex = new Map();
        document.querySelectorAll('.note-marker-zone').forEach(z => {
            markerStateByIndex.set(parseInt(z.getAttribute('data-note-index'), 10), z.getAttribute('data-state') || 'neutral');
        });

        // Phase 1: Pure READ pass — collect all bboxes before mutating SVG DOM
        const pending = [];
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

            const markState = markerStateByIndex.get(dataIndex) || 'neutral';
            const hasRed = markState === 'red';
            const hasGreen = markState === 'green';
            const showDiff = diffActive && isDiff;
            if (!hasRed && !hasGreen && !showDiff) return;

            const host = noteEl.closest('.abcjs-staff-wrapper') || noteEl.closest('svg');
            if (!host) return;

            const heads = noteEl.querySelectorAll('.abcjs-notehead');
            const targets = heads.length ? heads : [noteEl];
            const boxes = [];
            targets.forEach(head => {
                try {
                    const bbox = head.getBBox();
                    if (bbox.width && bbox.height) boxes.push(bbox);
                } catch (e) { /* detached/hidden SVG */ }
            });
            if (boxes.length) {
                pending.push({ host, dataIndex, hasRed, hasGreen, showDiff, boxes });
            }
        });

        if (!pending.length) return;

        // Phase 2: Pure WRITE pass — batch-insert bubble <rect>s per staff host
        const svgNs = 'http://www.w3.org/2000/svg';
        const padX = 4;
        const padY = 3.5;
        const groupByHost = new Map();

        pending.forEach(({ host, dataIndex, hasRed, hasGreen, showDiff, boxes }) => {
            let group = groupByHost.get(host);
            if (!group) {
                group = document.createElementNS(svgNs, 'g');
                group.setAttribute('class', 'note-bubbles');
                groupByHost.set(host, group);
            }
            const classes = ['note-bubble'];
            if (hasRed) classes.push('note-bubble-red');
            if (hasGreen) classes.push('note-bubble-green');
            if (showDiff) classes.push('note-bubble-diff');
            const classAttr = classes.join(' ');

            boxes.forEach(bbox => {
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
            });
        });

        groupByHost.forEach((group, host) => {
            host.insertBefore(group, host.firstChild);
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

    renderNoteMarkerZones(staff, containerRect, target) {
        if (!staff.notes.length || staff.staffTop === null) return;

        // Calculate the horizontal span for marker zones
        const leftmostNote = staff.notes[0].left;
        let rightmostNote = staff.notes[0].left + staff.notes[0].width;
        for (let i = 1; i < staff.notes.length; i++) {
            const r = staff.notes[i].left + staff.notes[i].width;
            if (r > rightmostNote) rightmostNote = r;
        }
        const totalWidth = rightmostNote - leftmostNote;
        const zoneWidth = totalWidth / staff.notes.length;

        // Position marker zones to extend from above staff to below staff
        const markerTopPosition = staff.staffTop - containerRect.top - 20;
        const leftLimit = staff.extraRight || 0;
        const zIndex = this.fingeringManager.hasVisibleDiagrams() ? '5' : '15';

        // Create marker zones for each note
        staff.notes.forEach(note => {
            const markerZone = this.fingeringManager.createNoteMarkerZone(note.dataIndex);

            const noteLeft = note.left - containerRect.left;
            const rawLeft = noteLeft + (note.width / 2) - (zoneWidth / 2);
            const zoneLeft = Math.min(Math.max(rawLeft, leftLimit), noteLeft);

            markerZone.style.position = 'absolute';
            markerZone.style.left = `${zoneLeft}px`;
            markerZone.style.top = `${markerTopPosition}px`;
            markerZone.style.width = `${rawLeft + zoneWidth - zoneLeft}px`;
            markerZone.style.height = `${this.config.noteMarkingHeight}px`;
            markerZone.style.zIndex = zIndex;

            target.appendChild(markerZone);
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

    addMarkerZones(abcContainer, notesData, premeasured = null) {
        // Get or create the layer for marker zones
        let layer = document.getElementById('fingering-layer');
        if (!layer) {
            layer = this.createDiagramLayer();
            if (!abcContainer.classList.contains('relative-position')) {
                abcContainer.style.position = 'relative';
            }
            abcContainer.appendChild(layer);
        } else {
            // Never stack duplicate marker zones
            layer.querySelectorAll('.note-marker-zone').forEach(z => z.remove());
        }

        const geom = premeasured || this.measureStaffGeometry(abcContainer);
        if (!geom) return;

        // Pure WRITE pass via DocumentFragment (zero interleaved reflows)
        const frag = document.createDocumentFragment();
        geom.staffMap.forEach(staff => {
            this.renderNoteMarkerZones(staff, geom.containerRect, frag);
        });
        layer.appendChild(frag);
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
        this.fingeringManager.cancelActivePress?.();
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