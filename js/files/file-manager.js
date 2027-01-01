/**
 * Manages loading ABC files
 */
class FileManager {
    constructor(player, userDataManager) {
        this.player = player;
        this.userDataManager = userDataManager;
        this.metadataUI = new SongMetadataUI(userDataManager, this);
        this.fileList = AbcFileList.getFiles();
        this.categorizedFiles = this.categorizeFiles();
        this.currentFilter = 'favorites'; // Current filter: 'all', 'favorites', 'needs-practice', 'practicing', 'good', 'mastered', 'new', 'recent', 'collection'
        this.filterChosen = false; // True once the user picks a filter tab
        this.currentCollectionId = null; // Active collection ID when viewing collection
        this.currentFilePath = null; // Currently loaded file path (null when loaded from paste/share)
        this._loadRequestId = 0; // Monotonic id to drop stale overlapping loads
        this._pendingFilePath = null; // Target file while loadFile() is in flight
        this._loadPromise = null; // Active loadFile() promise so Backspace/Play can wait for it
        this.lastOpenRegion = null; // Region left expanded, so reopening the dialog resumes there
        this.noteIndex = AbcNoteIndex.get(); // file path -> written MIDI pitches the tune uses
        this.selectedNotes = new Set(); // MIDI pitches picked in the note filter
        this.noteMode = 'contains'; // 'contains' (has all picked) or 'only' (uses nothing else)
        this.noteView = 'piano'; // note picker layout: 'piano' or 'fingering'
    }

    /**
     * Fall back from the default Favorites filter to All while there are no
     * favorites, unless the user picked a filter themselves. Checked on use,
     * since favorites may arrive later from sync.
     */
    applyDefaultFilter() {
        if (this.filterChosen) return;
        const hasFavorites = this.userDataManager.getFavoriteSongs().length > 0;
        this.currentFilter = hasFavorites ? 'favorites' : 'all';
    }

    /**
     * Organizes files by category
     * @returns {Object} Files organized by category
     */
    categorizeFiles() {
        const categories = {};

        this.fileList.forEach(file => {
            if (!categories[file.category]) {
                categories[file.category] = [];
            }
            categories[file.category].push(file);
        });

        return categories;
    }

    /**
     * Load a specific ABC file by path
     * @param {string} filePath - Path to the file to load
     * @returns {Promise<boolean>} Success status
     */
    async loadFile(filePath) {
        const requestId = ++this._loadRequestId;
        this._pendingFilePath = filePath;
        const run = async () => {
        try {
            // The content hash lets the service worker answer from its cache
            // at once when that copy is current, instead of asking the network
            const hash = this.fileList.find(f => f.file === filePath)?.hash;
            const response = await fetch(hash ? `abc/${filePath}?v=${hash}` : `abc/${filePath}`);
            if (!response.ok) {
                throw new Error(`HTTP error ${response.status}`);
            }
            const fetchedAbc = await response.text();
            if (requestId !== this._loadRequestId) return false;
            // A tune saved from this device can take a minute or two to deploy
            const abcContent = this.player.githubSync.recentSave(filePath, fetchedAbc) ?? fetchedAbc;

            // Make sure it's valid ABC notation
            if (abcContent.includes('X:') && abcContent.includes('K:')) {
                // Update the notation
                // The new tune must start cleanly: silence the old one and
                // drop its paused position so Play does not resume mid-tune
                const midi = this.player.midiPlayer;
                await midi.stopPlayback();
                if (requestId !== this._loadRequestId) return false;
                if (midi.midiPlayer) midi.midiPlayer.pausedTimeSec = undefined;
                midi.autoScrollManager?.reset();

                this.player.mobileUI.endTransposeMode(true);
                this.player.mobileUI.resetTransposeSteps();
                this.player.notationParser.currentAbc = abcContent;

                // Apply transposition if currently in dizi mode
                // Files are assumed to be written for recorder (baroque/german)
                // so we need to transpose down when loading in dizi mode
                const currentSystem = this.player.fingeringManager.currentFingeringSystem;
                if (currentSystem === 'diziD') {
                    this.player.applyAutoTransposition('baroque', 'diziD');
                }

                this.player.tuneManager.resetToFirstTune();
                // Reset tempo to 100% BEFORE render() so render() triggers a
                // single clean synth/MIDI init at 100% instead of two racing inits
                if (this.player.midiPlayer.playbackSettings.tempo !== 100) {
                    this.player.midiPlayer.playbackSettings.tempo = 100;
                    const slider = document.getElementById('tempo-slider');
                    if (slider) slider.value = '100';
                    const value = document.getElementById('tempo-value');
                    if (value) value.textContent = '100%';
                    const mobileButton = document.getElementById('mobile-tempo-button');
                    if (mobileButton) mobileButton.textContent = '100%';
                    this.player.mobileUI.updateTransposeSaveButton();
                }

                // Set currentFilePath before render() so MidiPlayer / BackingSourceManager
                // resolves the new tune's optional MIDI/Audio accompaniment immediately
                this.currentFilePath = filePath;
                this.player.render();

                // Record playback in user data
                if (this.userDataManager) {
                    this.userDataManager.recordPlayback(filePath);
                }

                // Update inline tag button and backing source controls
                this.metadataUI.updateInlineTagButton(filePath);
                this.player.uiControls?.updateBackingSourceControls?.();

                // Extract filename for feedback
                const filename = filePath.split('/').pop();
                Utils.showFeedback(`Loaded ${filename}`);
                return true;
            } else {
                throw new Error("Invalid ABC notation format");
            }
        } catch (error) {
            if (requestId !== this._loadRequestId) return false;
            console.error(`Error loading ABC file ${filePath}:`, error);
            Utils.showFeedback(`Error loading file`);
            return false;
        } finally {
            if (requestId === this._loadRequestId) {
                this._pendingFilePath = null;
            }
        }
        };
        const promise = run();
        this._loadPromise = promise;
        try {
            return await promise;
        } finally {
            if (this._loadPromise === promise) {
                this._loadPromise = null;
            }
        }
    }

    /**
     * Loads the next (direction=1) or previous (direction=-1) ABC file in the
     * same folder matching the current filter, wrapping around.
     * @param {number} [direction=1] - 1 for next, -1 for previous
     * @returns {Promise<boolean>} Success status
     */
    async loadNextFileInFolder(direction = 1) {
        const step = direction < 0 ? -1 : 1;
        const activePath = this._pendingFilePath || this.currentFilePath;
        if (!activePath) {
            Utils.showFeedback('No folder file loaded');
            return false;
        }

        const currentEntry = this.fileList.find(f => f.file === activePath);
        if (!currentEntry) {
            Utils.showFeedback('Current file not found in file list');
            return false;
        }

        this.applyDefaultFilter();
        const folderFiles = this.categorizedFiles[currentEntry.category] || [];
        const currentIndex = folderFiles.findIndex(f => f.file === activePath);
        if (currentIndex === -1) {
            return false;
        }

        const filterCtx = this._buildFilterContext();
        const matches = (file) => this.shouldShowFile(file.file, filterCtx) && this.matchesNoteFilter(file.file);

        let nextFile = null;
        for (let offset = 1; offset < folderFiles.length; offset++) {
            const idx = (currentIndex + offset * step + folderFiles.length) % folderFiles.length;
            const candidate = folderFiles[idx];
            if (matches(candidate)) {
                nextFile = candidate;
                break;
            }
        }

        if (!nextFile) {
            const isFiltered = this.currentFilter !== 'all' || this.selectedNotes.size > 0;
            if (!isFiltered) {
                Utils.showFeedback('Only one file in this folder');
            } else {
                const suffix = this.currentFilter !== 'all' ? ` (${this.currentFilter})` : '';
                Utils.showFeedback(matches(currentEntry)
                    ? `Only one matching file in this folder${suffix}`
                    : `No matching files in this folder${suffix}`);
            }
            return false;
        }

        return this.loadFile(nextFile.file);
    }

    /**
     * Creates the file selector UI including search functionality
     * @returns {HTMLElement} The container element with the dropdown and button
     */
    createFileSelector() {
        // Create a container for the Files button
        const container = document.createElement('div');
        container.className = 'file-selector-container';

        // Create the Files button
        const filesButton = document.createElement('button');
        filesButton.id = 'files-button';
        filesButton.className = 'files-button';
        filesButton.textContent = 'Files';
        filesButton.title = 'Browse and select files (F or Ctrl+K)';
        filesButton.addEventListener('click', () => this.openFilesDialog());

        // Create the "Random" button
        const randomButton = document.createElement('button');
        randomButton.id = 'random-abc-button';
        randomButton.textContent = '🎲';
        randomButton.title = 'Load a random ABC file (R)';

        // Add event listener to the random button
        randomButton.addEventListener('click', async () => {
            this.applyDefaultFilter();
            const filteredFiles = this.getFilteredFiles();
            if (filteredFiles && filteredFiles.length > 0) {
                const randomIndex = Math.floor(Math.random() * filteredFiles.length);
                const randomFile = filteredFiles[randomIndex];

                if (randomFile && randomFile.file) {
                    const ok = await this.loadFile(randomFile.file);
                    if (ok) {
                        Utils.showFeedback(`Loaded random file: ${randomFile.name}`);
                    }
                }
            } else {
                const filterName = this.currentFilter === 'all' ? 'files' : `${this.currentFilter} files`;
                Utils.showFeedback(`No ${filterName} available to choose from.`, true);
            }
        });

        // Create the "Help" button
        const helpButton = document.createElement('button');
        helpButton.id = 'help-button';
        helpButton.type = 'button';
        helpButton.textContent = '❓';
        helpButton.title = 'Open help documentation';
        helpButton.setAttribute('aria-label', 'Open help documentation');

        // Add event listener to the help button
        helpButton.addEventListener('click', () => {
            window.open('docs/index.html', '_blank');
        });

        // Append buttons to the container
        container.appendChild(filesButton);
        container.appendChild(randomButton);
        container.appendChild(helpButton);

        return container;
    }

    /**
     * Opens the files/folder dialog.
     * @param {Object} [options] - Dialog options
     * @param {boolean} [options.focusSearch=false] - Focus the search input immediately
     *   (used when opened via the keyboard shortcut, avoided for button taps so mobile
     *   doesn't pop up the on-screen keyboard)
     */
    openFilesDialog({ focusSearch = false } = {}) {
        // Prevent stacking duplicate overlays
        const existingOverlay = document.querySelector('.files-dialog-overlay');
        if (existingOverlay) {
            if (focusSearch) {
                existingOverlay.querySelector('.files-search-input')?.focus({ preventScroll: true });
            }
            return;
        }

        this.applyDefaultFilter();
        // Create dialog overlay
        const dialogOverlay = document.createElement('div');
        dialogOverlay.className = 'files-dialog-overlay';
        
        // Close dialog and detach its escape listener cleanly
        const closeDialog = () => {
            if (dialogOverlay.parentNode) {
                dialogOverlay.parentNode.removeChild(dialogOverlay);
            }
            document.removeEventListener('keydown', handleEscape);
            if (this._closeActiveDialog === closeDialog) {
                this._closeActiveDialog = null;
            }
        };
        this._closeActiveDialog = closeDialog;
        dialogOverlay._closeDialog = closeDialog;

        // Add escape key handler to close dialog (only when no nested modal/popup is above it)
        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                if (document.querySelector('.notes-dialog-overlay, .song-status-selector, .file-context-menu')) {
                    return;
                }
                closeDialog();
            }
        };
        document.addEventListener('keydown', handleEscape);
        
        dialogOverlay.addEventListener('click', (e) => {
            if (e.target === dialogOverlay) {
                closeDialog();
            }
        });

        // Create dialog container
        const dialog = document.createElement('div');
        dialog.className = 'files-dialog';

        // Create dialog header
        const header = document.createElement('div');
        header.className = 'files-dialog-header';

        const titleContainer = document.createElement('div');
        titleContainer.className = 'files-dialog-title-container';

        const title = document.createElement('h2');
        title.textContent = 'ABC Files';
        titleContainer.appendChild(title);

        header.appendChild(titleContainer);

        // Create search input with debounced filtering + ArrowDown/Up/Enter quick-open
        const searchContainer = document.createElement('div');
        searchContainer.className = 'files-search-container';

        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.className = 'files-search-input';
        searchInput.placeholder = 'Search tunes... (↑/↓ + Enter)';

        let activeResultIndex = -1;
        const getVisibleItems = () => Array.from(filesList.querySelectorAll('.file-item:not(.hidden)'))
            .filter(el => el.offsetParent !== null);
        const setKeyboardActive = (nextIdx) => {
            const visible = getVisibleItems();
            filesList.querySelectorAll('.file-item.kbd-active').forEach(el => el.classList.remove('kbd-active'));
            if (!visible.length || nextIdx < 0) {
                activeResultIndex = -1;
                return;
            }
            activeResultIndex = ((nextIdx % visible.length) + visible.length) % visible.length;
            const target = visible[activeResultIndex];
            target.classList.add('kbd-active');
            target.scrollIntoView({ block: 'nearest' });
        };

        const debouncedFilter = Utils.debounce((val) => {
            this.filterFilesList(val, filesList);
            activeResultIndex = -1;
            filesList.querySelectorAll('.file-item.kbd-active').forEach(el => el.classList.remove('kbd-active'));
        }, 100);

        searchInput.addEventListener('input', (e) => {
            debouncedFilter(e.target.value);
        });
        searchInput.addEventListener('keydown', (e) => {
            if (e.isComposing) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setKeyboardActive(activeResultIndex + 1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setKeyboardActive(activeResultIndex <= 0 ? getVisibleItems().length - 1 : activeResultIndex - 1);
            } else if (e.key === 'Enter') {
                // Flush pending filter immediately so Enter works on fast typing
                this.filterFilesList(searchInput.value, filesList);
                const visible = getVisibleItems();
                const chosen = (activeResultIndex >= 0 && visible[activeResultIndex])
                    || (visible.length > 0 && (searchInput.value.trim() !== '' || visible.length === 1) ? visible[0] : null);
                if (chosen) {
                    e.preventDefault();
                    this.loadFile(chosen.dataset.file);
                    closeDialog();
                }
            }
        });

        const searchIcon = document.createElement('span');
        searchIcon.className = 'files-search-icon';
        searchIcon.innerHTML = '🔍';

        searchContainer.appendChild(searchIcon);
        searchContainer.appendChild(searchInput);
        header.appendChild(searchContainer);

        const noteToggle = document.createElement('button');
        const notePicker = this.createNotePicker(() => {
            noteToggle.classList.toggle('active', this.selectedNotes.size > 0);
            this.filterFilesList(searchInput.value, filesList);
        });
        noteToggle.className = 'files-note-toggle';
        noteToggle.textContent = '♪';
        noteToggle.title = 'Find tunes by the notes they use';
        noteToggle.classList.toggle('active', this.selectedNotes.size > 0);
        noteToggle.addEventListener('click', () => {
            notePicker.classList.toggle('open');
        });
        header.appendChild(noteToggle);

        // Create close button
        const closeButton = document.createElement('button');
        closeButton.className = 'files-dialog-close';
        closeButton.innerHTML = '×';
        closeButton.addEventListener('click', closeDialog);
        header.appendChild(closeButton);

        // Create filter tabs
        const filterContainer = document.createElement('div');
        filterContainer.className = 'filter-container';
        this.metadataUI.createFilterTabs(filterContainer, (filter) => {
            this.currentFilter = filter;
            this.filterChosen = true;
            this.populateFilesList(filesList, handleEscape);
            if (searchInput.value || this.selectedNotes.size > 0) {
                this.filterFilesList(searchInput.value, filesList);
            }
        });

        // Create files list container with delegated interactions (replaces ~4,850 listeners)
        const filesList = document.createElement('div');
        filesList.className = 'files-list';
        this._bindFilesListDelegation(filesList);

        // Populate files list by category
        this.populateFilesList(filesList, handleEscape);
        if (this.selectedNotes.size > 0) {
            this.filterFilesList('', filesList);
        }

        // Assemble dialog
        dialog.appendChild(header);
        dialog.appendChild(notePicker);
        dialog.appendChild(filterContainer);
        dialog.appendChild(filesList);
        dialogOverlay.appendChild(dialog);

        // Add dialog to body
        document.body.appendChild(dialogOverlay);

        this.revealCurrentFile(filesList);

        if (focusSearch) {
            searchInput.focus({ preventScroll: true });
        }
    }

    /**
     * Binds single delegated click, contextmenu, and passive touch long-press
     * handlers on the .files-list container instead of 5 listeners per <li>.
     * @param {HTMLElement} filesList
     * @private
     */
    _bindFilesListDelegation(filesList) {
        let pressTimer = null;
        let feedbackTimer = null;
        let pressedItem = null;
        let longPressTriggered = false;

        const clearPress = () => {
            if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
            if (feedbackTimer) { clearTimeout(feedbackTimer); feedbackTimer = null; }
            if (pressedItem) {
                pressedItem.classList.remove('long-pressing');
                pressedItem = null;
            }
        };

        filesList.addEventListener('click', (e) => {
            const badge = e.target.closest('.song-status-badge');
            if (badge) {
                e.stopPropagation();
                const fileItem = badge.closest('.file-item');
                if (fileItem) {
                    const rect = badge.getBoundingClientRect();
                    this.metadataUI.showStatusSelector(fileItem.dataset.file, fileItem, rect.left, rect.bottom + 5);
                }
                return;
            }
            if (e.target.closest('.song-favorite-star, .song-notes-indicator')) return;

            const fileItem = e.target.closest('.file-item');
            if (!fileItem) return;

            if (longPressTriggered) {
                longPressTriggered = false;
                return;
            }

            this.loadFile(fileItem.dataset.file);
            if (this._closeActiveDialog) {
                this._closeActiveDialog();
            } else {
                const dialog = document.querySelector('.files-dialog-overlay');
                dialog?._closeDialog ? dialog._closeDialog() : dialog?.remove();
            }
        });

        filesList.addEventListener('contextmenu', (e) => {
            const fileItem = e.target.closest('.file-item');
            if (!fileItem) return;
            e.preventDefault();
            this.metadataUI.showContextMenu(fileItem.dataset.file, fileItem, e.clientX, e.clientY);
        });

        filesList.addEventListener('touchstart', (e) => {
            if (e.target.closest('.song-favorite-star, .song-status-badge, .song-notes-indicator')) return;
            const fileItem = e.target.closest('.file-item');
            if (!fileItem) return;

            clearPress();
            longPressTriggered = false;
            pressedItem = fileItem;
            const touch = e.touches[0];
            const tx = touch ? touch.clientX : 0;
            const ty = touch ? touch.clientY : 0;

            feedbackTimer = setTimeout(() => {
                if (pressedItem === fileItem) fileItem.classList.add('long-pressing');
            }, 300);

            pressTimer = setTimeout(() => {
                longPressTriggered = true;
                fileItem.classList.remove('long-pressing');
                if (navigator.vibrate) navigator.vibrate(50);
                this.metadataUI.showContextMenu(fileItem.dataset.file, fileItem, tx, ty);
                pressedItem = null;
                pressTimer = null;
                feedbackTimer = null;
            }, 500);
        }, { passive: true });

        filesList.addEventListener('touchend', () => {
            clearPress();
            if (longPressTriggered) {
                setTimeout(() => { longPressTriggered = false; }, 100);
            }
        }, { passive: true });

        filesList.addEventListener('touchmove', clearPress, { passive: true });
        filesList.addEventListener('touchcancel', clearPress, { passive: true });
    }

    /**
     * Whether a tune passes the note filter. With nothing picked every tune
     * passes. 'contains' wants every picked note in the tune; 'only' wants the
     * tune to use nothing outside the picked notes. Pitches are written ones,
     * octave included, so C4 and C5 differ.
     * @param {string} filePath - Path to the file
     * @returns {boolean}
     */
    matchesNoteFilter(filePath) {
        if (this.selectedNotes.size === 0) return true;
        const pitches = this.noteIndex[filePath];
        if (!pitches) return false;
        if (this.noteMode === 'only') {
            for (let i = 0; i < pitches.length; i++) {
                if (!this.selectedNotes.has(pitches[i])) return false;
            }
            return true;
        }
        for (const needed of this.selectedNotes) {
            if (!pitches.includes(needed)) return false;
        }
        return true;
    }

    /**
     * Builds the collapsible note picker: the recorder's range (C4 to D6, the
     * extent of the fingering charts) as a piano keyboard or as fingering
     * diagrams, plus a mode switch. Shift-click picks the whole span from the
     * last picked note.
     * @param {Function} onChange - Called after the selection or mode changes
     * @returns {HTMLElement}
     */
    createNotePicker(onChange) {
        const LOW = 60, HIGH = 86;
        const BLACK = new Set([1, 3, 6, 8, 10]);
        const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
        const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
        // ABC spelling of each pitch class, for looking up fingerings
        const ABC_NAMES = ['C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B'];
        const abcName = (midi) => {
            const pc = ABC_NAMES[midi % 12];
            const octave = Math.floor(midi / 12) - 1;
            if (octave === 5) return pc.replace(/[A-G]/, c => c.toLowerCase());
            if (octave === 6) return pc.replace(/[A-G]/, c => c.toLowerCase()) + "'";
            return pc;
        };
        const noteName = (midi) => `${SHARP_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

        const panel = document.createElement('div');
        panel.className = 'note-picker';
        if (this.selectedNotes.size > 0) panel.classList.add('open');

        const cells = new Map(); // midi -> every element standing for that note
        const register = (midi, el) => {
            if (!cells.has(midi)) cells.set(midi, []);
            cells.get(midi).push(el);
            el.addEventListener('click', (e) => pick(midi, e.shiftKey));
        };
        let lastPicked = null;
        const pick = (midi, span) => {
            if (span && lastPicked !== null) {
                const [from, to] = [lastPicked, midi].sort((a, b) => a - b);
                for (let m = from; m <= to; m++) this.selectedNotes.add(m);
            } else if (this.selectedNotes.has(midi)) {
                this.selectedNotes.delete(midi);
            } else {
                this.selectedNotes.add(midi);
            }
            lastPicked = midi;
            refresh();
        };

        // Piano view
        const keyboard = document.createElement('div');
        keyboard.className = 'note-keyboard';
        let whiteCount = 0;
        for (let midi = LOW; midi <= HIGH; midi++) {
            if (!BLACK.has(midi % 12)) whiteCount++;
        }
        keyboard.style.setProperty('--white-keys', whiteCount);

        let whiteIndex = 0;
        for (let midi = LOW; midi <= HIGH; midi++) {
            const pc = midi % 12;
            const octave = Math.floor(midi / 12) - 1;
            const key = document.createElement('button');
            key.type = 'button';
            key.className = 'note-key ' + (BLACK.has(pc) ? 'black' : 'white');
            key.title = BLACK.has(pc)
                ? `${SHARP_NAMES[pc]}${octave} / ${FLAT_NAMES[pc]}${octave}`
                : `${SHARP_NAMES[pc]}${octave}`;
            if (BLACK.has(pc)) {
                // Straddles the boundary after the previous white key
                key.style.setProperty('--after', whiteIndex);
            } else {
                key.style.setProperty('--index', whiteIndex);
                whiteIndex++;
                if (pc === 0) key.textContent = `C${octave}`;
            }
            register(midi, key);
            keyboard.appendChild(key);
        }

        // Fingering view: built on first use, since it needs the fingering
        // tables and most people will stay on the piano
        const fingerings = document.createElement('div');
        fingerings.className = 'note-fingerings';
        const buildFingerings = () => {
            const fm = this.player.fingeringManager;
            // Tunes are written for recorder, so show recorder fingerings
            // even while the app is set to dizi
            const system = fm.currentFingeringSystem;
            if (system === 'diziD') fm.currentFingeringSystem = 'german';
            for (let midi = LOW; midi <= HIGH; midi++) {
                const data = fm.getFingeringForNote(abcName(midi));
                if (!data) continue;
                const cell = document.createElement('button');
                cell.type = 'button';
                cell.className = 'note-fingering';
                cell.title = BLACK.has(midi % 12)
                    ? `${SHARP_NAMES[midi % 12]}${Math.floor(midi / 12) - 1} / ${FLAT_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`
                    : noteName(midi);
                const label = document.createElement('span');
                label.textContent = noteName(midi);
                cell.appendChild(label);
                cell.appendChild(fm._createSimpleFingeringDiagram(data, abcName(midi)));
                register(midi, cell);
                fingerings.appendChild(cell);
            }
            fm.currentFingeringSystem = system;
            sync();
        };

        const controls = document.createElement('div');
        controls.className = 'note-picker-controls';

        const addButton = (className, text, title, onClick) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = className;
            button.textContent = text;
            if (title) button.title = title;
            button.addEventListener('click', onClick);
            controls.appendChild(button);
            return button;
        };

        const views = [['piano', 'Piano'], ['fingering', 'Fingering']];
        const viewButtons = views.map(([view, label]) => [view,
            addButton('note-mode', label, '', () => {
                this.noteView = view;
                if (view === 'fingering' && !fingerings.children.length) buildFingerings();
                refresh(false);
            })]);

        const modes = [
            ['contains', 'Contains', 'Tunes that use every picked note, and maybe more'],
            ['only', 'Only these', 'Tunes that use no note outside the picked ones; they need not use all of them']
        ];
        const modeButtons = modes.map(([mode, label, title]) => [mode,
            addButton('note-mode', label, title, () => {
                this.noteMode = mode;
                refresh();
            })]);

        const clear = addButton('note-clear', 'Clear', '', () => {
            this.selectedNotes.clear();
            lastPicked = null;
            refresh();
        });

        const count = document.createElement('span');
        count.className = 'note-count';
        controls.appendChild(count);

        // Separate the view switch from the mode switch
        modeButtons[0][1].classList.add('note-group-start');

        const sync = () => {
            cells.forEach((els, midi) => {
                els.forEach(el => el.classList.toggle('selected', this.selectedNotes.has(midi)));
            });
        };
        const update = () => {
            sync();
            viewButtons.forEach(([view, button]) => {
                button.classList.toggle('active', view === this.noteView);
            });
            keyboard.hidden = this.noteView !== 'piano';
            fingerings.hidden = this.noteView !== 'fingering';
            modeButtons.forEach(([mode, button]) => {
                button.classList.toggle('active', mode === this.noteMode);
            });
            clear.disabled = this.selectedNotes.size === 0;
            if (this.selectedNotes.size === 0) {
                count.textContent = 'Pick notes to filter';
            } else {
                const matching = this.fileList.filter(f => this.matchesNoteFilter(f.file)).length;
                count.textContent = `${matching} tune${matching === 1 ? '' : 's'}`;
            }
        };
        const refresh = (changed = true) => {
            update();
            if (changed) onChange();
        };

        panel.appendChild(keyboard);
        panel.appendChild(fingerings);
        panel.appendChild(controls);
        if (this.noteView === 'fingering') buildFingerings();
        update();
        return panel;
    }

    populateFilesList(container, handleEscape) {
        // Clear existing content
        container.innerHTML = '';

        if (this.currentFilter === 'recent') {
            container.appendChild(this.createRecentList(handleEscape));
            return;
        }

        if (this.currentFilter === 'new') {
            container.appendChild(this.createNewList(handleEscape));
            return;
        }

        // Sort categories alphabetically
        const sortedCategories = Object.keys(this.categorizedFiles).sort();

        // One section per world region, each holding its country folders. The
        // flat 40-folder list this replaced was searchable but not browsable.
        RegionMap.group(sortedCategories).forEach(({ region, categories }) => {
            const section = this.createRegionSection(region, categories, handleEscape);
            if (section) container.appendChild(section);
        });
    }

    /**
     * Builds the Recent view: one flat list, last played first. Folders would
     * scatter a handful of tunes across regions and hide the order they were
     * played in, so each row names its folder instead.
     * @param {Function} handleEscape - Dialog's escape handler, to detach on load
     * @returns {HTMLUListElement}
     */
    createRecentList(handleEscape) {
        const list = document.createElement('ul');
        list.className = 'files-items files-recent-list';
        const byPath = new Map(this.fileList.map(file => [file.file, file]));
        this.userDataManager.getRecentSongs().forEach(({ filePath }) => {
            const file = byPath.get(filePath);
            // A tune renamed or removed since it was played has no entry left
            if (!file) return;
            const item = this.createFileItem(file, handleEscape);
            const folder = document.createElement('span');
            folder.className = 'file-item-folder';
            folder.textContent = file.category;
            item.firstChild.after(folder);
            list.appendChild(item);
        });
        if (!list.children.length) {
            const empty = document.createElement('li');
            empty.className = 'no-results-message';
            empty.textContent = 'No recently played tunes.';
            list.appendChild(empty);
        }
        return list;
    }

    /**
     * Whether the user has marked this tune up in any way: starred, given a
     * practice status, written notes on, put it in a collection, or colored
     * any of its notes. Merely playing it does not count.
     * @param {string} filePath - Path to the file
     * @returns {boolean}
     */
    isAnnotated(filePath) {
        const data = this.userDataManager.data;
        const song = data.songs[filePath];
        return Boolean(song && (song.favorite || song.status || song.notes)) ||
            Boolean(data.markStates && data.markStates[filePath]) ||
            Object.values(data.collections || {})
                .some(collection => collection.songPaths?.includes(filePath));
    }

    /**
     * The latest additions to the repertoire the user has not annotated yet,
     * newest first. Like Recent, one flat list with each tune's folder beside
     * the name; a tune drops out once it is starred, statused, noted,
     * collected or marked.
     * @param {number} limit - How many tunes to return
     * @returns {Array} File entries, newest added first
     */
    getLatestAdditions(limit = 20) {
        return this.fileList
            .filter(file => file.added && !this.isAnnotated(file.file))
            .sort((a, b) => b.added.localeCompare(a.added) ||
                a.category.localeCompare(b.category) ||
                a.name.localeCompare(b.name))
            .slice(0, limit);
    }

    /**
     * Builds the New view: one flat list of the most recently added tunes.
     * Reuses the Recent list styling, so search and note filtering apply too.
     * @param {Function} handleEscape - Dialog's escape handler, to detach on load
     * @returns {HTMLUListElement}
     */
    createNewList(handleEscape) {
        const list = document.createElement('ul');
        list.className = 'files-items files-recent-list';
        const latest = this.getLatestAdditions();
        latest.forEach(file => {
            const item = this.createFileItem(file, handleEscape);
            const folder = document.createElement('span');
            folder.className = 'file-item-folder';
            folder.textContent = file.category;
            item.firstChild.after(folder);
            list.appendChild(item);
        });
        if (!latest.length) {
            const empty = document.createElement('li');
            empty.className = 'no-results-message';
            empty.textContent = 'No new tunes left unannotated.';
            list.appendChild(empty);
        }
        return list;
    }

    /**
     * Builds one collapsible region section wrapping its country folders
     * @param {Object} region - Descriptor from RegionMap.REGIONS
     * @param {string[]} categories - Folder names belonging to this region
     * @param {Function} handleEscape - Dialog's escape handler, to detach on load
     * @returns {HTMLElement|null} The section, or null if the filter hid everything
     */
    createRegionSection(region, categories, handleEscape) {
        const section = document.createElement('section');
        section.className = 'files-region';
        section.dataset.region = region.id;
        section.dataset.regionLabel = region.label.toLowerCase();
        section.style.setProperty('--region-accent', region.accent);
        if (region.muted) section.classList.add('files-region-muted');

        const columns = document.createElement('div');
        columns.className = 'files-columns';

        let placeCount = 0;

        categories.forEach(category => {
            const categoryContainer = this.createCategoryContainer(category, handleEscape, region);
            // createCategoryContainer hides a folder whose files are all
            // filtered out; don't count those towards the region either
            if (categoryContainer.style.display === 'none') return;
            // A genre region's own top folder ("tv" under TV) repeats the region
            // name, so its tunes show directly under the region header
            if (category === region.id) {
                categoryContainer.classList.add('files-category-root');
            }
            placeCount++;
            columns.appendChild(categoryContainer);
        });

        // A region with nothing left after filtering is not worth a header
        if (placeCount === 0) return null;

        const header = document.createElement('button');
        header.className = 'region-button';
        header.setAttribute('aria-expanded', 'false');

        const label = document.createElement('span');
        label.className = 'region-label';
        label.textContent = region.label;

        header.appendChild(label);
        header.addEventListener('click', () => this.toggleRegion(section, header));

        section.appendChild(header);
        section.appendChild(columns);

        // Reopen whichever region was last browsed, so the dialog picks up
        // where it left off instead of always starting fully collapsed
        if (region.id === this.lastOpenRegion) {
            this.toggleRegion(section, header, { scroll: false });
        }

        return section;
    }

    /**
     * Expands or collapses a region, keeping at most one open at a time
     * @param {HTMLElement} section - The region section
     * @param {HTMLElement} header - Its header button
     * @param {Object} [options] - `scroll: false` to skip scrolling into view
     */
    toggleRegion(section, header, options = {}) {
        const isExpanded = header.getAttribute('aria-expanded') === 'true';

        // A region opens onto its country folders, closed. Expanding them all
        // was tried and rejected: it buries the country names you are trying
        // to choose between under every tune they contain.
        const collapseFolders = (target) => {
            target.querySelectorAll('.files-items').forEach(items => {
                items.classList.add('collapsed');
            });
            target.querySelectorAll('.folder-button').forEach(button => {
                button.setAttribute('aria-expanded', 'false');
            });
            target.querySelectorAll('.files-category.open').forEach(c => c.classList.remove('open'));
        };

        if (isExpanded) {
            section.classList.remove('expanded');
            header.setAttribute('aria-expanded', 'false');
            collapseFolders(section);
            this.lastOpenRegion = null;
            return;
        }

        // Accordion: only one region open, so the list never grows past a
        // screenful of headers plus the one region being browsed
        const list = section.parentElement;
        list?.querySelectorAll('.files-region.expanded').forEach(other => {
            other.classList.remove('expanded');
            other.querySelector('.region-button')?.setAttribute('aria-expanded', 'false');
            collapseFolders(other);
        });

        section.classList.add('expanded');
        header.setAttribute('aria-expanded', 'true');
        collapseFolders(section);
        this.lastOpenRegion = section.dataset.region;

        if (options.scroll !== false) {
            header.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    createCategoryContainer(category, handleEscape, region) {
        const files = this.categorizedFiles[category];

        const categoryContainer = document.createElement('div');
        categoryContainer.className = 'files-category';
        categoryContainer.dataset.category = category;

        // Create folder button (clickable category header)
        const categoryButton = document.createElement('button');
        categoryButton.className = 'folder-button';
        // "classical/bach" under the Classical header shows as "bach"; the
        // region already names the parent folder
        const prefix = region ? region.id + '/' : '';
        categoryButton.textContent = prefix && category.startsWith(prefix)
            ? category.slice(prefix.length)
            : category;
        categoryButton.setAttribute('aria-expanded', 'false');
        categoryButton.addEventListener('click', () => {
            this.toggleFolder(categoryContainer, categoryButton);
        });
        categoryContainer.appendChild(categoryButton);

        // Create collapsible file items container
        const fileItems = document.createElement('ul');
        fileItems.className = 'files-items collapsed';

        let visibleFileCount = 0;
        const filterCtx = this._buildFilterContext();

        files.forEach(file => {
            // Check if file should be shown based on current filter
            if (!this.shouldShowFile(file.file, filterCtx)) {
                return;
            }

            visibleFileCount++;
            fileItems.appendChild(this.createFileItem(file));
        });

        categoryContainer.appendChild(fileItems);

        // Hide category if no files are visible
        if (visibleFileCount === 0) {
            categoryContainer.style.display = 'none';
        }

        return categoryContainer;
    }

    /**
     * Builds one tune row: name, star, status badge, notes indicator.
     * Interactions are handled via delegation on .files-list.
     * @param {{name: string, file: string, category: string}} file - Entry of the tune list
     * @returns {HTMLLIElement}
     */
    createFileItem(file) {
        const fileItem = document.createElement('li');
        fileItem.className = 'file-item';

        const textNode = document.createTextNode(file.name);
        fileItem.appendChild(textNode);

        fileItem.dataset.file = file.file;
        fileItem.dataset.name = file.name.toLowerCase();
        fileItem.dataset.category = file.category.toLowerCase();
        if (file.file === this.currentFilePath) {
            fileItem.classList.add('current');
        }

        const starButton = this.metadataUI.createStarButton(file.file, fileItem);
        fileItem.appendChild(starButton);

        const statusBadge = this.metadataUI.createStatusBadge(file.file);
        if (statusBadge) {
            fileItem.appendChild(statusBadge);
        }

        const notesIndicator = this.metadataUI.createNotesIndicator(file.file);
        if (notesIndicator) {
            fileItem.appendChild(notesIndicator);
        }

        return fileItem;
    }

    /**
     * Opens the region and folder holding the tune that is open right now and
     * scrolls it into view, so a tune loaded via random can be found (and
     * long-pressed to tag it) without hunting for it
     * @param {HTMLElement} container - The files list
     */
    revealCurrentFile(container) {
        const item = container.querySelector('.file-item.current');
        if (!item) return;

        const section = item.closest('.files-region');
        const regionHeader = section?.querySelector('.region-button');
        if (regionHeader && regionHeader.getAttribute('aria-expanded') !== 'true') {
            this.toggleRegion(section, regionHeader, { scroll: false });
        }

        const category = item.closest('.files-category');
        category?.querySelector('.files-items')?.classList.remove('collapsed');
        category?.querySelector('.folder-button')?.setAttribute('aria-expanded', 'true');
        category?.classList.add('open');

        item.scrollIntoView({ block: 'center' });
    }

    toggleFolder(categoryContainer, folderButton) {
        const fileItems = categoryContainer.querySelector('.files-items');
        const isExpanded = folderButton.getAttribute('aria-expanded') === 'true';

        if (isExpanded) {
            // Collapse folder
            fileItems.classList.add('collapsed');
            folderButton.setAttribute('aria-expanded', 'false');
            categoryContainer.classList.remove('open');
        } else {
            // Accordion: one open folder per region, so its files get the full row
            categoryContainer.parentElement
                ?.querySelectorAll('.files-category.open')
                .forEach(other => {
                    other.classList.remove('open');
                    other.querySelector('.files-items')?.classList.add('collapsed');
                    other.querySelector('.folder-button')?.setAttribute('aria-expanded', 'false');
                });

            // Expand folder
            fileItems.classList.remove('collapsed');
            folderButton.setAttribute('aria-expanded', 'true');
            categoryContainer.classList.add('open');

            // Scroll folder button into view so the file names are visible
            folderButton.scrollIntoView({
                behavior: 'smooth',
                block: 'start'
            });
        }
    }

    /**
     * Precomputes O(1) lookup sets for 'new', 'recent', and 'collection' filters
     * so iterating all 811 tunes stays O(N) instead of O(N^2 log N).
     * @private
     */
    _buildFilterContext() {
        if (this.currentFilter === 'new') {
            return { newSet: new Set(this.getLatestAdditions().map(f => f.file)) };
        }
        if (this.currentFilter === 'recent') {
            return { recentSet: new Set(this.userDataManager.getRecentSongs().map(i => i.filePath)) };
        }
        if (this.currentFilter === 'collection' && this.currentCollectionId) {
            const col = this.userDataManager.getCollection(this.currentCollectionId);
            return { colSet: new Set(col ? col.songPaths : []) };
        }
        return null;
    }

    /**
     * Check if a file should be shown based on current filter
     * @param {string} filePath - Path to the file
     * @param {Object|null} [ctx=null] - Precomputed filter context from _buildFilterContext()
     * @returns {boolean} True if file should be shown
     */
    shouldShowFile(filePath, ctx = null) {
        if (this.currentFilter === 'all') {
            return true;
        }

        const songData = this.userDataManager.getSongData(filePath);

        switch (this.currentFilter) {
            case 'favorites':
                return songData.favorite === true;

            case 'needs-practice':
            case 'practicing':
            case 'good':
            case 'mastered':
                return songData.status === this.currentFilter;

            case 'new':
                return ctx?.newSet
                    ? ctx.newSet.has(filePath)
                    : this.getLatestAdditions().some(file => file.file === filePath);

            case 'recent':
                return ctx?.recentSet
                    ? ctx.recentSet.has(filePath)
                    : this.userDataManager.getRecentSongs().some(item => item.filePath === filePath);

            case 'collection':
                if (ctx?.colSet) return ctx.colSet.has(filePath);
                if (this.currentCollectionId) {
                    const collection = this.userDataManager.getCollection(this.currentCollectionId);
                    return collection && collection.songPaths.includes(filePath);
                }
                return false;

            default:
                return true;
        }
    }

    /**
     * Gets all files that match the current filter
     * @returns {Array} Filtered list of file paths
     */
    getFilteredFiles() {
        const ctx = this._buildFilterContext();
        return this.fileList.filter(file => this.shouldShowFile(file.file, ctx));
    }

    filterFilesList(searchTerm, container) {
        const lowerSearchTerm = searchTerm.toLowerCase();
        const regions = container.querySelectorAll('.files-region');
        // Picked notes narrow the list the way a search term does, so they
        // open the matching folders too
        const filtering = lowerSearchTerm !== '' || this.selectedNotes.size > 0;

        let totalVisible = 0;

        // The Recent view is one flat list, without regions or folders
        container.querySelectorAll('.files-recent-list > .file-item').forEach(item => {
            const matches = (item.dataset.name.includes(lowerSearchTerm) ||
                item.dataset.category.includes(lowerSearchTerm)) &&
                this.matchesNoteFilter(item.dataset.file);
            item.classList.toggle('hidden', !matches);
            if (matches) totalVisible++;
        });

        regions.forEach(region => {
            // A region name is a legitimate search term of its own: typing
            // "africa" should surface every African tune, not nothing
            const regionMatches = lowerSearchTerm !== '' &&
                region.dataset.regionLabel.includes(lowerSearchTerm);
            let visibleInRegion = 0;

            region.querySelectorAll('.files-category').forEach(category => {
                let visibleInCategory = 0;
                const fileItems = category.querySelectorAll('.file-item');

                fileItems.forEach(item => {
                    const fileName = item.dataset.name;
                    const categoryName = item.dataset.category;

                    const matches = (regionMatches ||
                        fileName.includes(lowerSearchTerm) ||
                        categoryName.includes(lowerSearchTerm)) &&
                        this.matchesNoteFilter(item.dataset.file);

                    if (matches) {
                        item.classList.remove('hidden');
                        visibleInCategory++;
                        totalVisible++;
                    } else {
                        item.classList.add('hidden');
                    }
                });

                // Show/hide category based on whether it has visible items
                if (visibleInCategory > 0) {
                    category.classList.remove('hidden');
                    visibleInRegion += visibleInCategory;
                } else {
                    category.classList.add('hidden');
                }
            });

            // While searching, open every region holding a hit and reveal the
            // matching folders — a hit buried inside a collapsed section reads
            // as no hit at all. Clearing the box restores the accordion.
            region.classList.toggle('hidden', visibleInRegion === 0);
            region.classList.toggle('searching', filtering);
            if (!filtering) {
                const header = region.querySelector('.region-button');
                const stillOpen = region.dataset.region === this.lastOpenRegion;
                region.classList.toggle('expanded', stillOpen);
                header?.setAttribute('aria-expanded', String(stillOpen));
                region.querySelectorAll('.files-items').forEach(items => {
                    items.classList.add('collapsed');
                });
                region.querySelectorAll('.folder-button').forEach(button => {
                    button.setAttribute('aria-expanded', 'false');
                });
                region.querySelectorAll('.files-category.open')
                    .forEach(c => c.classList.remove('open'));
            } else {
                region.querySelectorAll('.files-category:not(.hidden)')
                    .forEach(c => c.classList.add('open'));
                region.querySelectorAll('.files-category:not(.hidden) .files-items')
                    .forEach(items => items.classList.remove('collapsed'));
                region.querySelectorAll('.files-category:not(.hidden) .folder-button')
                    .forEach(button => button.setAttribute('aria-expanded', 'true'));
            }
        });

        // Show a "no results" message if needed
        let noResults = container.querySelector('.no-results-message');

        if (totalVisible === 0 && filtering) {
            if (!noResults) {
                noResults = document.createElement('div');
                noResults.className = 'no-results-message';
                noResults.textContent = 'No matching files found.';
                container.appendChild(noResults);
            }
            noResults.classList.remove('hidden');
            noResults.classList.add('visible');
        } else if (noResults) {
            noResults.classList.add('hidden');
            noResults.classList.remove('visible');
        }
    }
}