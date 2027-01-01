/**
 * Highlights the notes that the key signature silently alters — e.g. with
 * one sharp, every printed F sounds as F# without showing an accidental.
 * Toggled by tapping the key signature at the start of a line; on by
 * default and reset to on when a different tune is loaded.
 *
 * Turning it on also marks the first occurrence of each altered pitch red,
 * so its fingering diagram shows in 'marked' fingering mode; turning it
 * off clears those marks again.
 */
class KeySignatureHighlighter {
    static TAP_PADDING = 6;

    constructor(player) {
        this.player = player;
        this.enabled = true;
        this.pendingAutoMark = true;
        // Note indices this highlighter marked red, so toggling off only
        // clears its own marks
        this.markedIndices = new Set();
    }

    /**
     * Forgets the toggle state (called when a different tune is loaded)
     */
    reset() {
        this.enabled = true;
        this.pendingAutoMark = true;
        this.markedIndices.clear();
    }

    /**
     * Wires tap handlers onto the rendered key-signature glyphs and
     * re-applies the highlight state. Call after every render — the SVG
     * is rebuilt each time, so listeners never stack.
     */
    setup(options = {}) {
        const container = document.getElementById('abc-notation');
        if (!container) return;

        // Read all bounding boxes first, then write tap rects (avoids per-line SVG reflows)
        const groups = Array.from(container.querySelectorAll('.abcjs-key-signature'))
            .filter(g => !g.dataset.keysigBound);
        const pad = KeySignatureHighlighter.TAP_PADDING;
        const bboxes = groups.map(group => {
            try { return group.getBBox(); } catch (e) { return null; }
        });

        groups.forEach((group, i) => {
            group.dataset.keysigBound = '1';
            const bbox = bboxes[i];
            if (bbox) {
                const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                rect.setAttribute('x', bbox.x - pad);
                rect.setAttribute('y', bbox.y - pad);
                rect.setAttribute('width', bbox.width + 2 * pad);
                rect.setAttribute('height', bbox.height + 2 * pad);
                rect.setAttribute('fill', 'transparent');
                group.appendChild(rect);
            }
            group.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggle();
            });
        });

        this.apply();

        // Freshly loaded tune: marker zones now exist, so add the red marks
        if (this.pendingAutoMark) {
            this.pendingAutoMark = false;
            if (this.enabled) this.markFirstOccurrences(options.deferRefresh);
        }
    }

    /**
     * Flips the highlight on or off and repaints
     */
    toggle() {
        this.enabled = !this.enabled;
        this.apply();
        this.player.sheetMagnifier?.syncNoteClasses();
        if (this.enabled) {
            this.markFirstOccurrences(false);
        } else {
            this.clearMarks();
        }
    }

    /**
     * Marks every note the key signature alters with the .keysig-affected
     * class (or clears all marks when disabled)
     */
    apply() {
        document.querySelectorAll('#abc-notation .keysig-affected')
            .forEach(el => el.classList.remove('keysig-affected'));
        if (!this.enabled) return;

        this.forEachAffectedNote(element => {
            (element.abselem?.elemset || []).forEach(svg =>
                svg.classList?.add('keysig-affected'));
        });
    }

    /**
     * Marks red the first note of each distinct pitch the key signature
     * alters (F#4 and F#5 finger differently, so both count). Notes the
     * user already marked are left alone.
     */
    markFirstOccurrences(deferRefresh = false) {
        const fingeringManager = this.player.fingeringManager;
        const selectables = this.player.renderManager?.currentVisualObj?.engraver?.selectables;
        if (!fingeringManager || !selectables) return;

        const indexByAbsElem = new Map();
        selectables.forEach((sel, index) => indexByAbsElem.set(sel.absEl, index));

        // Build zone map once instead of querying DOM per altered pitch
        const zonesByIndex = new Map();
        document.querySelectorAll('.note-marker-zone').forEach(z => {
            zonesByIndex.set(parseInt(z.getAttribute('data-note-index'), 10), z);
        });

        const seenPitches = new Set();
        let changed = false;
        this.forEachAffectedNote((element, affectedPitches) => {
            const newPitches = affectedPitches.filter(p => !seenPitches.has(p));
            if (!newPitches.length) return;
            newPitches.forEach(p => seenPitches.add(p));

            const noteIndex = indexByAbsElem.get(element.abselem);
            if (noteIndex === undefined) return;
            const zone = zonesByIndex.get(noteIndex);
            if (!zone || zone.getAttribute('data-state') !== 'neutral') return;

            // Automated key-sig marks must not pollute MarkTracker user trouble data
            // or trigger per-note layout reflows
            fingeringManager.setNoteMarkState(noteIndex, 'red', { track: false, batch: true });
            this.markedIndices.add(noteIndex);
            changed = true;
        });

        if (changed && !deferRefresh) {
            this.player.refreshFingeringDisplay?.();
        }
    }

    /**
     * Clears the red marks this highlighter set, unless the user has since
     * changed them
     */
    clearMarks() {
        const fingeringManager = this.player.fingeringManager;
        let changed = false;
        this.markedIndices.forEach(noteIndex => {
            const zone = document.querySelector(`[data-note-index="${noteIndex}"].note-marker-zone`);
            if (zone?.getAttribute('data-state') === 'red') {
                fingeringManager?.setNoteMarkState(noteIndex, 'neutral', { track: false, batch: true });
                changed = true;
            }
        });
        this.markedIndices.clear();
        if (changed) {
            this.player.refreshFingeringDisplay?.();
        }
    }

    /**
     * Walks the score in order and calls back for every note the key
     * signature alters
     * @param {Function} callback - Called with (element, affectedPitches),
     *   affectedPitches being the abcjs pitch numbers altered on that note
     */
    forEachAffectedNote(callback) {
        const visualObj = this.player.renderManager?.currentVisualObj;
        if (!visualObj || !visualObj.lines) return;

        visualObj.lines.forEach(line => {
            (line.staff || []).forEach(staff => {
                staff.voices.forEach(voice => {
                    let keyMap = this.buildKeyMap(staff.key);
                    const measureAccidentals = new Map();
                    voice.forEach(element => {
                        if (element.el_type === 'bar') {
                            measureAccidentals.clear();
                        } else if (element.el_type === 'key') {
                            keyMap = this.buildKeyMap(element);
                        } else if (element.el_type === 'note' && !element.rest) {
                            const affectedPitches = this.affectedPitches(
                                element, keyMap, measureAccidentals);
                            if (affectedPitches.length) {
                                callback(element, affectedPitches);
                            }
                        }
                    });
                });
            });
        });
    }

    /**
     * Reduces an abcjs key object to { letter: true } for the letters its
     * sharps/flats alter. Reading the parsed accidentals (not the K: text)
     * keeps modal keys like A dorian correct.
     * @param {Object} key - abcjs key object with an accidentals array
     * @returns {Object} Letters altered by the signature
     */
    buildKeyMap(key) {
        const map = {};
        (key?.accidentals || []).forEach(acc => {
            if (acc.acc === 'sharp' || acc.acc === 'flat') {
                map[acc.note.charAt(0).toUpperCase()] = true;
            }
        });
        return map;
    }

    /**
     * Finds the pitches of a note that sound altered by the key signature alone —
     * i.e. nothing is printed on it, no earlier accidental in the measure
     * governs that specific octave/pitch, but the signature does
     * @param {Object} element - abcjs note element
     * @param {Object} keyMap - Letters altered by the signature
     * @param {Map<number, string>} measureAccidentals - Octave-specific pitch -> accidental
     * @returns {number[]} abcjs pitch numbers of the altered pitches
     */
    affectedPitches(element, keyMap, measureAccidentals) {
        const affected = [];
        (element.pitches || []).forEach(pitch => {
            const letter = pitch.name.replace(/^[=^_]+/, '').charAt(0).toUpperCase();
            if (pitch.accidental) {
                measureAccidentals.set(pitch.pitch, pitch.accidental);
            } else if (!measureAccidentals.has(pitch.pitch) && keyMap[letter]) {
                affected.push(pitch.pitch);
            }
        });
        return affected;
    }
}
