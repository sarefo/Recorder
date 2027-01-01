/**
 * SongMetadataUI - Handles UI components for song metadata (stars, status, notes)
 */
class SongMetadataUI {
    static STATUS_COLORS = {
        'needs-practice': '#f44336',
        'practicing': '#ff9800',
        'good': '#4caf50',
        'mastered': '#9c27b0'
    };

    static STAR_ICON_PATH = 'M12 2.5l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.4l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.5z';

    constructor(userDataManager, fileManager) {
        this.userDataManager = userDataManager;
        this.fileManager = fileManager;
    }

    /**
     * Create a star button for favoriting songs
     * @param {string} filePath - Path to the song file
     * @param {HTMLElement} fileItem - The file item element
     * @returns {HTMLElement} Star button
     */
    createStarButton(filePath, fileItem) {
        const songData = this.userDataManager.getSongData(filePath);

        const starButton = document.createElement('button');
        starButton.className = 'song-favorite-star';
        starButton.innerHTML = songData.favorite ? '⭐' : '☆';
        starButton.title = songData.favorite ? 'Remove from favorites' : 'Add to favorites';

        // Removing a favorite takes a second tap: the first one arms the star
        let disarmTimer = null;
        const disarm = () => {
            clearTimeout(disarmTimer);
            disarmTimer = null;
            starButton.classList.remove('confirming');
            starButton.innerHTML = '⭐';
            starButton.title = 'Remove from favorites';
        };

        starButton.addEventListener('click', (e) => {
            e.stopPropagation(); // Prevent file from loading

            const isFavorite = this.userDataManager.getSongData(filePath).favorite === true;
            if (isFavorite && !disarmTimer) {
                starButton.classList.add('confirming');
                starButton.innerHTML = '✕';
                starButton.title = 'Tap again to remove from favorites';
                disarmTimer = setTimeout(disarm, 3000);
                if (navigator.vibrate) {
                    navigator.vibrate(15);
                }
                return;
            }
            if (disarmTimer) {
                clearTimeout(disarmTimer);
                disarmTimer = null;
                starButton.classList.remove('confirming');
            }

            const newState = this.userDataManager.toggleFavorite(filePath);
            starButton.innerHTML = newState ? '⭐' : '☆';
            starButton.title = newState ? 'Remove from favorites' : 'Add to favorites';

            // Add animation
            starButton.classList.add('toggling');
            setTimeout(() => starButton.classList.remove('toggling'), 400);

            // Haptic feedback
            if (navigator.vibrate) {
                navigator.vibrate(30);
            }

            // Keep inline score title star and tag button synced if this is the open tune
            if (filePath === this.fileManager.currentFilePath) {
                this.updateInlineTagButton(filePath);
            }

            // Only refresh if we're in favorites filter (item should disappear)
            // For other filters, the star just updates in place
            if (this.fileManager.currentFilter === 'favorites') {
                const filesList = document.querySelector('.files-list');
                if (filesList) {
                    const expandedFolders = this.saveExpandedFolders();
                    this.fileManager.populateFilesList(filesList);
                    this.restoreExpandedFolders(expandedFolders);
                }
            }
        });

        return starButton;
    }

    /**
     * Create a status badge for a song
     * @param {string} filePath - Path to the song file
     * @returns {HTMLElement|null} Status badge or null if no status
     */
    createStatusBadge(filePath) {
        const songData = this.userDataManager.getSongData(filePath);

        if (!songData.status) {
            return null;
        }

        const badge = document.createElement('div');
        badge.className = `song-status-badge status-${songData.status}`;
        badge.title = this.getStatusLabel(songData.status);

        return badge;
    }

    /**
     * Create notes indicator icon
     * @param {string} filePath - Path to the song file
     * @returns {HTMLElement|null} Notes icon or null if no notes
     */
    createNotesIndicator(filePath) {
        const songData = this.userDataManager.getSongData(filePath);

        if (!songData.notes || songData.notes.trim() === '') {
            return null;
        }

        const icon = document.createElement('button');
        icon.className = 'song-notes-indicator';
        icon.innerHTML = '📝';
        icon.title = 'View notes';

        icon.addEventListener('click', (e) => {
            e.stopPropagation();
            this.showNotesDialog(filePath);
        });

        return icon;
    }

    /**
     * Create status selector menu
     * @param {string} filePath - Path to the song file
     * @param {HTMLElement} fileItem - The file item element
     * @returns {HTMLElement} Status selector
     */
    createStatusSelector(filePath, fileItem) {
        const songData = this.userDataManager.getSongData(filePath);

        const selector = document.createElement('div');
        selector.className = 'song-status-selector';

        const statuses = [
            { value: null, label: 'No Status', color: '' },
            { value: 'needs-practice', label: 'Needs Practice', color: '#f44336' },
            { value: 'practicing', label: 'Practicing', color: '#ff9800' },
            { value: 'good', label: 'Good', color: '#4caf50' },
            { value: 'mastered', label: 'Mastered', color: '#9c27b0' }
        ];

        statuses.forEach(status => {
            const option = document.createElement('button');
            option.className = 'status-option';
            option.textContent = status.label;
            if (status.color) {
                option.style.borderLeft = `4px solid ${status.color}`;
            }
            if (songData.status === status.value) {
                option.classList.add('active');
            }

            option.addEventListener('click', (e) => {
                e.stopPropagation();
                this.userDataManager.setSongStatus(filePath, status.value);

                // Close selector cleanly (detaching its document listeners)
                if (typeof selector._closePopup === 'function') selector._closePopup();
                else selector.remove();

                // Update in place unless a status-specific filter could hide/reveal this row
                const filesList = document.querySelector('.files-list');
                const filesDialog = document.querySelector('.files-dialog-overlay');
                if (filesList && filesDialog) {
                    const f = this.fileManager.currentFilter;
                    if (['needs-practice', 'practicing', 'good', 'mastered'].includes(f)) {
                        const expandedFolders = this.saveExpandedFolders();
                        this.fileManager.populateFilesList(filesList);
                        this.restoreExpandedFolders(expandedFolders);
                    } else if (fileItem) {
                        this.refreshFileItem(filePath, fileItem);
                    }
                }
            });

            selector.appendChild(option);
        });

        return selector;
    }

    /**
     * Show status selector menu at a specific position, clamped to viewport
     * @param {string} filePath - Path to the song file
     * @param {HTMLElement} fileItem - The file item element
     * @param {number} x - X position
     * @param {number} y - Y position
     */
    showStatusSelector(filePath, fileItem, x, y) {
        // Close any existing selector cleanly (removing its document listeners)
        const existing = document.querySelector('.song-status-selector');
        if (existing) {
            if (typeof existing._closePopup === 'function') existing._closePopup();
            else existing.remove();
        }

        const selector = this.createStatusSelector(filePath, fileItem);
        document.body.appendChild(selector);

        // Clamp position inside viewport bounds
        const rect = selector.getBoundingClientRect();
        const finalX = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
        const finalY = y + rect.height > window.innerHeight - 8
            ? Math.max(8, window.innerHeight - rect.height - 8)
            : Math.max(8, y);
        selector.style.left = `${finalX}px`;
        selector.style.top = `${finalY}px`;

        let clickTimer = null;
        const closeHandler = (e) => {
            if (!selector.contains(e.target)) close();
        };
        const escapeHandler = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            }
        };
        const close = () => {
            clearTimeout(clickTimer);
            document.removeEventListener('click', closeHandler);
            document.removeEventListener('keydown', escapeHandler, true);
            if (selector.parentNode) selector.remove();
        };
        selector._closePopup = close;

        clickTimer = setTimeout(() => {
            if (selector.isConnected) document.addEventListener('click', closeHandler);
        }, 50);
        document.addEventListener('keydown', escapeHandler, true);
    }

    /**
     * Show notes dialog for a song
     * @param {string} filePath - Path to the song file
     */
    showNotesDialog(filePath) {
        const songData = this.userDataManager.getSongData(filePath);
        const filename = filePath.split('/').pop();

        // Create dialog overlay
        const overlay = document.createElement('div');
        overlay.className = 'notes-dialog-overlay';

        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            }
        };
        const close = () => {
            document.removeEventListener('keydown', handleEscape, true);
            if (overlay.parentNode) overlay.remove();
        };
        overlay._closeDialog = close;

        const dialog = document.createElement('div');
        dialog.className = 'notes-dialog';

        // Header
        const header = document.createElement('div');
        header.className = 'notes-dialog-header';

        const title = document.createElement('h3');
        title.textContent = `Notes: ${filename}`;
        header.appendChild(title);

        const closeButton = document.createElement('button');
        closeButton.className = 'notes-dialog-close';
        closeButton.innerHTML = '×';
        closeButton.addEventListener('click', close);
        header.appendChild(closeButton);

        // Textarea
        const textarea = document.createElement('textarea');
        textarea.className = 'notes-dialog-textarea';
        textarea.placeholder = 'Add practice notes here...';
        textarea.value = songData.notes || '';

        // Buttons
        const buttonContainer = document.createElement('div');
        buttonContainer.className = 'notes-dialog-buttons';

        const saveButton = document.createElement('button');
        saveButton.className = 'notes-dialog-save';
        saveButton.textContent = 'Save';
        saveButton.addEventListener('click', () => {
            this.userDataManager.setSongNotes(filePath, textarea.value);

            // Update notes indicator in file list
            const fileItem = document.querySelector(`.file-item[data-file="${CSS.escape(filePath)}"]`);
            if (fileItem) {
                const existingIndicator = fileItem.querySelector('.song-notes-indicator');
                if (textarea.value.trim() !== '') {
                    if (!existingIndicator) {
                        const newIndicator = this.createNotesIndicator(filePath);
                        if (newIndicator) fileItem.appendChild(newIndicator);
                    }
                } else if (existingIndicator) {
                    existingIndicator.remove();
                }
            }

            close();
            Utils.showFeedback('Notes saved');
        });

        const cancelButton = document.createElement('button');
        cancelButton.className = 'notes-dialog-cancel';
        cancelButton.textContent = 'Cancel';
        cancelButton.addEventListener('click', close);

        buttonContainer.appendChild(saveButton);
        buttonContainer.appendChild(cancelButton);

        // Assemble dialog
        dialog.appendChild(header);
        dialog.appendChild(textarea);
        dialog.appendChild(buttonContainer);
        overlay.appendChild(dialog);

        // Add to body
        document.body.appendChild(overlay);

        // Focus textarea
        setTimeout(() => textarea.focus(), 50);

        // Close on overlay click or Escape
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close();
        });
        document.addEventListener('keydown', handleEscape, true);
    }

    /**
     * Create filter tabs for the files dialog
     * @param {HTMLElement} container - Container to add tabs to
     * @param {Function} onFilterChange - Callback when filter changes
     */
    createFilterTabs(container, onFilterChange) {
        const tabBar = document.createElement('div');
        tabBar.className = 'filter-tabs';

        const stats = this.userDataManager.getStatistics();

        const tabs = [
            { id: 'all', label: 'All', icon: '📁', count: null },
            { id: 'favorites', label: 'Favorites', icon: '⭐', count: stats.favoriteSongs },
            { id: 'needs-practice', label: 'Needs Practice', icon: '🔴', count: stats.needsPractice },
            { id: 'practicing', label: 'Practicing', icon: '🟠', count: stats.practicing },
            { id: 'good', label: 'Good', icon: '🟢', count: stats.good },
            { id: 'mastered', label: 'Mastered', icon: '🟣', count: stats.mastered },
            { id: 'new', label: 'New', icon: '🆕', count: null },
            { id: 'recent', label: 'Recent', icon: '🕐', count: stats.recentlyPlayed }
        ];

        tabs.forEach(tab => {
            const button = document.createElement('button');
            button.className = 'filter-tab';
            button.dataset.filter = tab.id;

            if (this.fileManager.currentFilter === tab.id) {
                button.classList.add('active');
            }

            const iconSpan = document.createElement('span');
            iconSpan.className = 'filter-tab-icon';
            iconSpan.textContent = tab.icon;
            button.appendChild(iconSpan);

            const labelSpan = document.createElement('span');
            labelSpan.className = 'filter-tab-label';
            labelSpan.textContent = tab.label;
            button.appendChild(labelSpan);

            if (tab.count !== null && tab.count > 0) {
                const countSpan = document.createElement('span');
                countSpan.className = 'filter-tab-count';
                countSpan.textContent = `(${tab.count})`;
                button.appendChild(countSpan);
            }

            button.addEventListener('click', () => {
                // Update active state
                tabBar.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
                button.classList.add('active');

                // Call callback
                onFilterChange(tab.id);
            });

            tabBar.appendChild(button);
        });

        container.appendChild(tabBar);
    }

    /**
     * Show settings menu with export/import options
     */
    showSettingsMenu() {
        const overlay = document.createElement('div');
        overlay.className = 'settings-menu-overlay';

        const menu = document.createElement('div');
        menu.className = 'settings-menu';

        const title = document.createElement('h3');
        title.textContent = 'User Data Management';
        menu.appendChild(title);

        // Export button
        const exportButton = document.createElement('button');
        exportButton.className = 'settings-menu-button';
        exportButton.textContent = '📥 Export Data';
        exportButton.addEventListener('click', () => {
            this.exportUserData();
            document.body.removeChild(overlay);
        });
        menu.appendChild(exportButton);

        // Import button
        const importButton = document.createElement('button');
        importButton.className = 'settings-menu-button';
        importButton.textContent = '📤 Import Data';
        importButton.addEventListener('click', () => {
            this.importUserData();
            document.body.removeChild(overlay);
        });
        menu.appendChild(importButton);

        // Clear data button
        const clearButton = document.createElement('button');
        clearButton.className = 'settings-menu-button danger';
        clearButton.textContent = '🗑️ Clear All Data';
        clearButton.addEventListener('click', () => {
            if (confirm('Are you sure you want to clear all user data? This cannot be undone.')) {
                this.userDataManager.clearAllData();
                document.body.removeChild(overlay);
                Utils.showFeedback('User data cleared');

                // Refresh files dialog if open
                const filesDialog = document.querySelector('.files-dialog');
                if (filesDialog) {
                    location.reload(); // Simple refresh to update UI
                }
            }
        });
        menu.appendChild(clearButton);

        // Statistics
        const stats = this.userDataManager.getStatistics();
        const statsDiv = document.createElement('div');
        statsDiv.className = 'settings-stats';
        statsDiv.innerHTML = `
            <p><strong>Statistics:</strong></p>
            <ul>
                <li>Total songs tracked: ${stats.totalSongs}</li>
                <li>Favorites: ${stats.favoriteSongs}</li>
                <li>Collections: ${stats.totalCollections}</li>
                <li>Storage used: ${(stats.storageUsed / 1024).toFixed(2)} KB</li>
            </ul>
        `;
        menu.appendChild(statsDiv);

        menu.appendChild(this.createGitHubSection());

        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                closeSettings();
            }
        };
        const closeSettings = () => {
            document.removeEventListener('keydown', onKey, true);
            if (overlay.parentNode) overlay.remove();
        };
        overlay._closeDialog = closeSettings;

        // Close button
        const closeButton = document.createElement('button');
        closeButton.className = 'settings-menu-close';
        closeButton.innerHTML = '×';
        closeButton.addEventListener('click', closeSettings);
        menu.appendChild(closeButton);

        overlay.appendChild(menu);
        document.body.appendChild(overlay);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeSettings();
        });
        document.addEventListener('keydown', onKey, true);
    }

    /**
     * Builds the settings section for the GitHub token that lets transpose
     * mode save a new key to the tune file in the repo
     * @returns {HTMLElement} The section
     */
    createGitHubSection() {
        const githubSync = this.fileManager.player.githubSync;

        const section = document.createElement('div');
        section.className = 'settings-github';

        const heading = document.createElement('p');
        heading.innerHTML = '<strong>GitHub token</strong>';
        section.appendChild(heading);

        const help = document.createElement('p');
        help.className = 'settings-github-help';
        help.innerHTML = 'Lets transpose mode save a new key and tempo to the tune file, and ' +
            'syncs favorites, practice status and notes to your other devices. ' +
            '<a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Create a fine-grained token</a> ' +
            'for sarefo/Recorder with Contents: read and write. It stays in this browser.';
        section.appendChild(help);

        const status = document.createElement('p');
        status.className = 'settings-github-status';
        const showStatus = (text) => {
            status.textContent = text || (githubSync.hasToken() ? 'Token set on this device.' : 'No token set.');
        };
        showStatus();
        section.appendChild(status);

        const input = document.createElement('input');
        input.type = 'password';
        input.className = 'settings-github-input';
        input.placeholder = 'github_pat_…';
        input.autocomplete = 'off';
        input.spellcheck = false;
        section.appendChild(input);

        const row = document.createElement('div');
        row.className = 'settings-github-row';

        const saveButton = document.createElement('button');
        saveButton.className = 'settings-menu-button';
        saveButton.textContent = 'Save token';
        saveButton.addEventListener('click', async () => {
            const token = input.value.trim();
            if (!token) {
                showStatus('Paste a token first.');
                return;
            }
            const previous = githubSync.getToken();
            githubSync.setToken(token);
            showStatus('Checking…');
            try {
                await githubSync.checkToken();
                input.value = '';
                showStatus('Token works and is saved.');
            } catch (error) {
                githubSync.setToken(previous);
                showStatus(`Not saved: ${error.message}`);
            }
        });
        row.appendChild(saveButton);

        const removeButton = document.createElement('button');
        removeButton.className = 'settings-menu-button danger';
        removeButton.textContent = 'Remove';
        removeButton.addEventListener('click', () => {
            githubSync.setToken('');
            showStatus('Token removed.');
        });
        row.appendChild(removeButton);

        section.appendChild(row);
        return section;
    }

    /**
     * Export user data as JSON file
     */
    exportUserData() {
        const jsonData = this.userDataManager.exportData();
        const blob = new Blob([jsonData], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `abc-player-backup-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        Utils.showFeedback('Data exported successfully');
    }

    /**
     * Import user data from JSON file
     */
    importUserData() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json';

        input.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (event) => {
                const merge = confirm('Merge with existing data? Click OK to merge, Cancel to replace.');
                const success = this.userDataManager.importData(event.target.result, merge);

                if (success) {
                    Utils.showFeedback('Data imported successfully');

                    // Refresh files dialog if open
                    const filesDialog = document.querySelector('.files-dialog');
                    if (filesDialog) {
                        location.reload(); // Simple refresh to update UI
                    }
                }
            };
            reader.readAsText(file);
        });

        input.click();
    }

    /**
     * Get human-readable status label
     * @param {string} status - Status value
     * @returns {string} Label
     */
    getStatusLabel(status) {
        const labels = {
            'needs-practice': 'Needs Practice',
            'practicing': 'Practicing',
            'good': 'Good',
            'mastered': 'Mastered'
        };
        return labels[status] || '';
    }

    /**
     * Create context menu for file item (mobile long-press or right-click)
     * @param {string} filePath - Path to the song file
     * @param {HTMLElement} fileItem - The file item element
     * @param {number} x - X position
     * @param {number} y - Y position
     */
    showContextMenu(filePath, fileItem, x, y) {
        // Remove existing context menu if any
        const existing = document.querySelector('.file-context-menu');
        if (existing) {
            if (typeof existing._closePopup === 'function') existing._closePopup();
            else existing.remove();
        }

        const menu = document.createElement('div');
        menu.className = 'file-context-menu';

        let clickTimer = null;
        const closeMenuHandler = (e) => {
            if (!menu.contains(e.target)) closeMenu();
        };
        const escMenuHandler = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                closeMenu();
            }
        };
        const closeMenu = () => {
            clearTimeout(clickTimer);
            document.removeEventListener('click', closeMenuHandler);
            document.removeEventListener('keydown', escMenuHandler, true);
            if (menu.parentNode) menu.remove();
        };
        menu._closePopup = closeMenu;

        const songData = this.userDataManager.getSongData(filePath);

        // Favorite toggle
        const favoriteOption = document.createElement('button');
        favoriteOption.className = 'context-menu-option';
        favoriteOption.innerHTML = songData.favorite ? '☆ Remove from Favorites' : '⭐ Add to Favorites';
        favoriteOption.addEventListener('click', () => {
            this.userDataManager.toggleFavorite(filePath);
            closeMenu();
            this.updateInlineTagButton(filePath);

            if (this.fileManager.currentFilter === 'favorites') {
                const filesList = document.querySelector('.files-list');
                if (filesList) {
                    const expandedFolders = this.saveExpandedFolders();
                    this.fileManager.populateFilesList(filesList);
                    this.restoreExpandedFolders(expandedFolders);
                }
            } else if (fileItem) {
                this.refreshFileItem(filePath, fileItem);
            }
        });
        menu.appendChild(favoriteOption);

        // Status section header
        const statusHeader = document.createElement('div');
        statusHeader.className = 'context-menu-section-header';
        statusHeader.textContent = 'Status';
        menu.appendChild(statusHeader);

        // Status options inline
        const statusContainer = document.createElement('div');
        statusContainer.className = 'context-menu-status-container';

        const statuses = [
            { value: null, label: 'None', color: '#ccc' },
            { value: 'needs-practice', label: 'Needs Practice', color: '#f44336' },
            { value: 'practicing', label: 'Practicing', color: '#ff9800' },
            { value: 'good', label: 'Good', color: '#4caf50' },
            { value: 'mastered', label: 'Mastered', color: '#9c27b0' }
        ];

        statuses.forEach(status => {
            const option = document.createElement('button');
            option.className = 'context-menu-status-option';
            option.textContent = status.label;
            option.style.borderLeft = `4px solid ${status.color}`;

            if (songData.status === status.value) {
                option.classList.add('active');
            }

            option.addEventListener('click', (e) => {
                e.stopPropagation();
                this.userDataManager.setSongStatus(filePath, status.value);
                closeMenu();
                this.updateInlineTagButton(filePath);

                const filesList = document.querySelector('.files-list');
                const filesDialog = document.querySelector('.files-dialog-overlay');
                if (filesList && filesDialog) {
                    const f = this.fileManager.currentFilter;
                    if (['needs-practice', 'practicing', 'good', 'mastered'].includes(f)) {
                        const expandedFolders = this.saveExpandedFolders();
                        this.fileManager.populateFilesList(filesList);
                        this.restoreExpandedFolders(expandedFolders);
                    } else if (fileItem) {
                        this.refreshFileItem(filePath, fileItem);
                    }
                }
            });

            statusContainer.appendChild(option);
        });

        menu.appendChild(statusContainer);

        // Notes
        const notesOption = document.createElement('button');
        notesOption.className = 'context-menu-option';
        notesOption.innerHTML = '📝 Edit Notes';
        notesOption.addEventListener('click', () => {
            closeMenu();
            this.showNotesDialog(filePath);
        });
        menu.appendChild(notesOption);

        document.body.appendChild(menu);

        // Adjust position to keep menu within viewport
        const menuRect = menu.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        let finalX = x;
        let finalY = y;

        if (finalX + menuRect.width > viewportWidth) {
            finalX = viewportWidth - menuRect.width - 8;
        }
        if (finalX < 8) {
            finalX = 8;
        }
        if (finalY + menuRect.height > viewportHeight) {
            finalY = (viewportHeight - menuRect.height) / 2;
        }
        if (finalY < 8) {
            finalY = 8;
        }

        menu.style.left = `${finalX}px`;
        menu.style.top = `${finalY}px`;

        clickTimer = setTimeout(() => {
            if (menu.isConnected) document.addEventListener('click', closeMenuHandler);
        }, 50);
        document.addEventListener('keydown', escMenuHandler, true);
    }

    /**
     * Create the inline tag button for the control bar
     * @returns {HTMLElement} The tag button element
     */
    createInlineTagButton() {
        const button = document.createElement('button');
        button.id = 'inline-tag-button';
        button.type = 'button';
        button.className = 'inline-tag-button hidden';
        button.title = 'Song tags';
        button.setAttribute('aria-label', 'Song tags');

        // Star indicator (shown when favorited)
        const star = document.createElement('span');
        star.className = 'inline-tag-star';
        button.appendChild(star);

        button.addEventListener('click', (e) => {
            e.stopPropagation();
            const filePath = this.fileManager.currentFilePath;
            if (filePath) {
                const rect = button.getBoundingClientRect();
                this.showContextMenu(filePath, null, rect.right, rect.bottom + 5);
            }
        });

        this._inlineTagButton = button;
        return button;
    }

    /**
     * Update the inline tag button appearance based on current metadata
     * @param {string|null} filePath - Path to the song file, or null to hide
     * @param {Object} [options={}] - Update options
     * @param {boolean} [options.skipScoreTitle=false] - Skip rebuilding score-title controls
     */
    updateInlineTagButton(filePath, options = {}) {
        const button = this._inlineTagButton || document.getElementById('inline-tag-button');
        if (!button) return;

        if (!filePath) {
            button.classList.add('hidden');
            if (!options.skipScoreTitle) {
                this.updateScoreTitleMark();
            }
            return;
        }

        button.classList.remove('hidden');

        const songData = this.userDataManager.getSongData(filePath);

        // Update dot color based on status
        const statusColors = {
            'needs-practice': '#f44336',
            'practicing': '#ff9800',
            'good': '#4caf50',
            'mastered': '#9c27b0'
        };
        const color = statusColors[songData.status] || '#ccc';
        button.style.backgroundColor = color;

        // Update star indicator
        const star = button.querySelector('.inline-tag-star');
        if (star) {
            star.textContent = songData.favorite ? '★' : '';
        }

        // The mark and star toggle beside the score title show the same tags
        if (!options.skipScoreTitle) {
            this.updateScoreTitleMark();
        }
    }

    /**
     * Makes the engraved title in the score the handle for the open tune's
     * tags: tap, long-press or right-click it to open the tag menu. Call after
     * every render; the SVG is rebuilt each time, so listeners never stack.
     */
    setupScoreTitle() {
        const title = document.querySelector('#abc-notation .abcjs-title');
        const filePath = this.fileManager.currentFilePath;
        if (!title || !filePath) return;

        title.classList.add('score-title-taggable');
        this.bindScoreTagMenu(title);

        this.updateScoreTitleMark();
    }

    /**
     * Updates the visual and accessibility state of the inline score-title
     * star toggle button without rebuilding the SVG group.
     * @param {SVGElement} starButton - The `.score-title-star-toggle` group
     * @param {boolean} isStarred - Whether the tune is currently starred
     */
    applyScoreTitleStarState(starButton, isStarred) {
        if (!starButton) return;
        const starred = isStarred === true;
        const label = starred ? 'Unstar tune' : 'Star tune';

        starButton.classList.toggle('is-starred', starred);
        starButton.setAttribute('aria-pressed', String(starred));
        starButton.setAttribute('aria-label', label);
        starButton.setAttribute('title', label);
        starButton.dataset.starred = String(starred);

        const svgTitle = starButton.querySelector('title');
        if (svgTitle) {
            svgTitle.textContent = label;
        }
    }

    /**
     * Creates the direct inline Star / Unstar SVG toggle button placed beside
     * the engraved score title. Tapping or pressing Enter/Space toggles the
     * tune's favorite status immediately without opening the title popup.
     * @param {string} filePath - Path to the open tune file
     * @param {number} cx - Horizontal center in SVG coordinates
     * @param {number} cy - Vertical center in SVG coordinates
     * @param {number} radius - Base scale unit derived from title height
     * @param {number} hitWidth - Width of the invisible tap target in SVG units
     * @param {number} hitHeight - Height of the invisible tap target in SVG units
     * @param {boolean} isStarred - Initial favorite state
     * @returns {SVGGElement} The interactive star toggle group
     */
    createScoreTitleStarButton(filePath, cx, cy, radius, hitWidth, hitHeight, isStarred) {
        const svgNs = 'http://www.w3.org/2000/svg';
        const starButton = document.createElementNS(svgNs, 'g');
        starButton.setAttribute('class', 'score-title-star-toggle');
        starButton.setAttribute('role', 'button');
        starButton.setAttribute('tabindex', '0');

        const svgTitle = document.createElementNS(svgNs, 'title');
        starButton.appendChild(svgTitle);

        // Local coordinate group centered at (cx, cy) so hover/tap scale
        // animations stay anchored on (0, 0) in every SVG engine
        const anchorGroup = document.createElementNS(svgNs, 'g');
        anchorGroup.setAttribute('transform', `translate(${cx}, ${cy})`);

        const bg = document.createElementNS(svgNs, 'circle');
        bg.setAttribute('cx', '0');
        bg.setAttribute('cy', '0');
        bg.setAttribute('r', radius * 1.9);
        bg.setAttribute('class', 'score-title-star-bg');
        anchorGroup.appendChild(bg);

        const starSize = radius * 2.8;
        const iconScale = starSize / 24;
        const iconGroup = document.createElementNS(svgNs, 'g');
        iconGroup.setAttribute('class', 'score-title-star-icon');
        iconGroup.setAttribute('aria-hidden', 'true');

        const starPath = document.createElementNS(svgNs, 'path');
        starPath.setAttribute('class', 'score-title-star-path');
        starPath.setAttribute('d', SongMetadataUI.STAR_ICON_PATH);
        starPath.setAttribute('transform', `scale(${iconScale}) translate(-12, -12)`);
        iconGroup.appendChild(starPath);
        anchorGroup.appendChild(iconGroup);

        const hit = document.createElementNS(svgNs, 'rect');
        hit.setAttribute('class', 'score-title-star-hit');
        hit.setAttribute('x', -hitWidth / 2);
        hit.setAttribute('y', -hitHeight / 2);
        hit.setAttribute('width', hitWidth);
        hit.setAttribute('height', hitHeight);
        hit.setAttribute('fill', 'transparent');
        hit.setAttribute('stroke', 'none');
        anchorGroup.appendChild(hit);

        starButton.appendChild(anchorGroup);

        this.applyScoreTitleStarState(starButton, isStarred);

        const toggleStar = (e) => {
            e.stopPropagation();
            try {
                const activePath = this.fileManager.currentFilePath;
                if (!activePath) return;

                // Close any open title popup so it cannot display stale state
                const openMenu = document.querySelector('.file-context-menu');
                if (openMenu) {
                    if (typeof openMenu._closePopup === 'function') openMenu._closePopup();
                    else openMenu.remove();
                }

                const nextStarred = this.userDataManager.toggleFavorite(activePath);
                this.applyScoreTitleStarState(starButton, nextStarred);

                // Brief visual pop without rebuilding the element (preserves focus)
                clearTimeout(starButton._popTimer);
                starButton.classList.remove('is-toggling');
                void starButton.getBoundingClientRect();
                starButton.classList.add('is-toggling');
                starButton._popTimer = setTimeout(() => {
                    starButton.classList.remove('is-toggling');
                }, 280);

                if (navigator.vibrate) {
                    navigator.vibrate(20);
                }

                // Sync the overlay tag button without tearing down the score star
                this.updateInlineTagButton(activePath, { skipScoreTitle: true });

                // If the files dialog is open in the background, sync its row too
                const fileItem = document.querySelector(`.file-item[data-file="${CSS.escape(activePath)}"]`);
                if (fileItem) {
                    if (this.fileManager.currentFilter === 'favorites') {
                        const filesList = document.querySelector('.files-list');
                        if (filesList) {
                            const expandedFolders = this.saveExpandedFolders();
                            this.fileManager.populateFilesList(filesList);
                            this.restoreExpandedFolders(expandedFolders);
                        }
                    } else {
                        this.refreshFileItem(activePath, fileItem);
                    }
                }
            } catch (error) {
                console.error('Error toggling tune star:', error);
            }
        };

        starButton.addEventListener('click', toggleStar);
        starButton.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                toggleStar(e);
            } else if (e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
            }
        });
        starButton.addEventListener('keyup', (e) => {
            if (e.key === ' ') {
                e.preventDefault();
                toggleStar(e);
            }
        });
        // Prevent long-press / right-click on the star from triggering the title popup
        starButton.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
        });

        return starButton;
    }

    /**
     * Draws the open tune's status (colored dot), direct star toggle button,
     * and action controls just right of the score title. An untagged tune gets
     * a hollow dot so the title always shows that it can be tagged.
     */
    updateScoreTitleMark() {
        const title = document.querySelector('#abc-notation .abcjs-title.score-title-taggable');
        document.querySelectorAll(
            '#abc-notation .score-title-mark, #abc-notation .score-title-star-toggle, ' +
            '#abc-notation .score-title-clear, #abc-notation .score-title-clean'
        ).forEach(m => m.remove());
        const filePath = this.fileManager.currentFilePath;
        if (!title || !filePath) return;

        let bbox;
        try {
            bbox = title.getBBox();
        } catch (error) {
            // getBBox throws on detached/hidden SVG; skip the mark
            return;
        }

        try {
            const songData = this.userDataManager.getSongData(filePath);
            const color = SongMetadataUI.STATUS_COLORS[songData.status];
            const svgNs = 'http://www.w3.org/2000/svg';
            const radius = Math.max(5, bbox.height * 0.22);
            const titleRight = bbox.x + bbox.width;
            const cy = bbox.y + bbox.height / 2;
            const hitHeight = Math.max(bbox.height + 16, 44);
            const hitY = cy - hitHeight / 2;
            const starSize = radius * 2.8;

            const svg = title.ownerSVGElement;
            const vbWidth = svg?.viewBox?.baseVal?.width || 0;
            const svgRenderedW = svg ? svg.getBoundingClientRect().width : 0;
            const svgScale = (vbWidth > 0 && svgRenderedW > 0) ? (svgRenderedW / vbWidth) : 1;
            // Ensure the star tap target is at least 26 CSS px wide even when the SVG scales down
            const minStarHitW = Math.max(radius * 4.4, Math.ceil(26 / Math.max(svgScale, 0.5)));

            let dotX = titleRight + radius * 1.9;
            let dotHitHalf = radius * 1.35;
            let starX = dotX + Math.max(radius * 3.8, dotHitHalf + minStarHitW / 2 + 0.5);
            let starOnLeft = false;

            // Keep the star button unclipped inside the SVG viewBox on ultra-long titles
            if (vbWidth > 0 && starX + starSize / 2 + 2 > vbWidth) {
                const compactDotX = titleRight + radius * 1.7;
                const compactStarX = compactDotX + radius * 3.4;
                if (compactStarX + starSize / 2 + 2 <= vbWidth) {
                    dotX = compactDotX;
                    dotHitHalf = radius * 1.25;
                    starX = compactStarX;
                } else if (bbox.x >= starSize + radius * 2) {
                    starX = bbox.x - radius * 2.4;
                    starOnLeft = true;
                }
            }

            const mark = document.createElementNS(svgNs, 'g');
            mark.setAttribute('class', 'score-title-mark');

            const dot = document.createElementNS(svgNs, 'circle');
            dot.setAttribute('cx', dotX);
            dot.setAttribute('cy', cy);
            dot.setAttribute('r', radius);
            dot.setAttribute('class', color ? 'score-title-dot' : 'score-title-dot untagged');
            if (color) dot.setAttribute('fill', color);
            mark.appendChild(dot);

            // Padded transparent rect so a finger tap lands reliably without overlapping the star
            const hit = document.createElementNS(svgNs, 'rect');
            hit.setAttribute('x', dotX - dotHitHalf);
            hit.setAttribute('y', hitY);
            hit.setAttribute('width', dotHitHalf * 2);
            hit.setAttribute('height', hitHeight);
            hit.setAttribute('fill', 'transparent');
            hit.setAttribute('stroke', 'none');
            mark.appendChild(hit);

            this.bindScoreTagMenu(mark);
            title.parentNode.insertBefore(mark, title.nextSibling);

            // Direct Star / Unstar toggle button (never opens the title popup)
            const maxStarHitW = starOnLeft
                ? Math.max(starSize + 6, bbox.x * 1.8)
                : (starX - (dotX + dotHitHalf) - 0.5) * 2;
            const starHitWidth = Math.max(starSize + 4, Math.min(minStarHitW, maxStarHitW));
            const starButton = this.createScoreTitleStarButton(
                filePath,
                starX,
                cy,
                radius,
                starHitWidth,
                hitHeight,
                songData.favorite === true
            );

            let anchor = mark;
            let x;
            if (starOnLeft) {
                title.parentNode.insertBefore(starButton, title);
                x = dotX + dotHitHalf + radius * 2.1;
            } else {
                mark.parentNode.insertBefore(starButton, mark.nextSibling);
                anchor = starButton;
                x = starX + Math.max(radius * 3.8, starHitWidth / 2 + radius * 1.5);
            }

            // With red or green marks on the tune, a button beside the tags clears them
            const marked = document.querySelectorAll(
                '.note-marker-zone[data-state="red"], .note-marker-zone[data-state="green"]').length;
            if (marked) {
                const clear = document.createElementNS(svgNs, 'g');
                clear.setAttribute('class', 'score-title-clear');

                const label = document.createElementNS(svgNs, 'title');
                label.textContent = 'Clear all marks on this tune';
                clear.appendChild(label);

                const ring = document.createElementNS(svgNs, 'circle');
                ring.setAttribute('cx', x);
                ring.setAttribute('cy', cy);
                ring.setAttribute('r', radius * 1.15);
                ring.setAttribute('class', 'score-title-clear-shape');
                clear.appendChild(ring);

                const cross = document.createElementNS(svgNs, 'path');
                const arm = radius * 0.5;
                cross.setAttribute('d', `M${x - arm},${cy - arm}L${x + arm},${cy + arm}M${x + arm},${cy - arm}L${x - arm},${cy + arm}`);
                cross.setAttribute('class', 'score-title-clear-shape');
                clear.appendChild(cross);

                const clearHit = document.createElementNS(svgNs, 'rect');
                clearHit.setAttribute('x', x - radius * 1.45);
                clearHit.setAttribute('y', bbox.y - 4);
                clearHit.setAttribute('width', radius * 2.9);
                clearHit.setAttribute('height', bbox.height + 8);
                clearHit.setAttribute('fill', 'transparent');
                clearHit.setAttribute('stroke', 'none');
                clear.appendChild(clearHit);

                clear.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const cleared = this.fileManager.player.markTracker.clearAll();
                    Utils.showFeedback(cleared ? `Cleared ${cleared} marked note${cleared === 1 ? '' : 's'}` : 'No marked notes');
                });
                // The score treats long-press and right-click as its own gestures
                clear.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                });
                anchor.parentNode.insertBefore(clear, anchor.nextSibling);
                anchor = clear;
                x += radius * 4.0;
            }

            this.addCleanRunButton(anchor, x, cy, radius, bbox);
        } catch (error) {
            console.error('Error updating score title controls:', error);
        }
    }

    /**
     * Draws the check mark to tap after playing the tune without a mistake,
     * with the fastest tempo already owned beside it. Only the first tune of
     * a file is tracked, like the note marks.
     * @param {Element} anchor - Element to insert after
     * @param {number} x - Center of the button
     * @param {number} cy - Vertical center of the title
     * @param {number} radius - Size unit of the title marks
     * @param {DOMRect} bbox - Box of the title
     * @private
     */
    addCleanRunButton(anchor, x, cy, radius, bbox) {
        const player = this.fileManager.player;
        const filePath = player.markTracker?.persistablePath();
        if (!filePath) return;

        const svgNs = 'http://www.w3.org/2000/svg';
        const target = PracticeDashboard.CLEAN_STREAK;
        const speed = this.userDataManager.getCleanSpeed(filePath, target);

        const button = document.createElementNS(svgNs, 'g');
        button.setAttribute('class', 'score-title-clean');

        const label = document.createElementNS(svgNs, 'title');
        label.textContent = `Played it without a mistake at this tempo (${target} in a row makes it yours)`;
        button.appendChild(label);

        const ring = document.createElementNS(svgNs, 'circle');
        ring.setAttribute('cx', x);
        ring.setAttribute('cy', cy);
        ring.setAttribute('r', radius * 1.15);
        ring.setAttribute('class', 'score-title-clean-shape');
        button.appendChild(ring);

        const check = document.createElementNS(svgNs, 'path');
        const arm = radius * 0.55;
        check.setAttribute('d', `M${x - arm},${cy}L${x - arm * 0.25},${cy + arm * 0.7}L${x + arm},${cy - arm * 0.6}`);
        check.setAttribute('class', 'score-title-clean-shape');
        button.appendChild(check);

        let width = radius * 4;
        if (speed?.best !== null && speed?.best !== undefined) {
            const text = document.createElementNS(svgNs, 'text');
            text.setAttribute('x', x + radius * 1.7);
            text.setAttribute('y', cy);
            text.setAttribute('class', 'score-title-clean-best');
            text.setAttribute('font-size', radius * 2);
            text.setAttribute('dominant-baseline', 'central');
            text.setAttribute('stroke', 'none');
            text.textContent = `${speed.best}%`;
            button.appendChild(text);
            width += radius * 5;
        }

        const hit = document.createElementNS(svgNs, 'rect');
        hit.setAttribute('x', x - radius * 2);
        hit.setAttribute('y', bbox.y - 4);
        hit.setAttribute('width', width);
        hit.setAttribute('height', bbox.height + 8);
        hit.setAttribute('fill', 'transparent');
        hit.setAttribute('stroke', 'none');
        button.appendChild(hit);

        button.addEventListener('click', (e) => {
            e.stopPropagation();
            const percent = player.midiPlayer.playbackSettings.tempo;
            // Same tempo the player computes, so a tempo later saved into the file still compares
            const base = player.renderManager.currentVisualObj?.getBpm?.() || 120;
            const streak = this.userDataManager.recordCleanRun(filePath, percent, Math.round(base * percent) / 100);
            const message = streak >= target
                ? `Clean at ${percent}%, ${streak} in a row. ${percent >= 100 ? 'Full speed!' : `Try ${Math.min(200, percent + PracticeDashboard.SPEED_STEP)}% next.`}`
                : `Clean at ${percent}%, ${streak} of ${target} in a row`;
            Utils.showFeedback(message);
            this.updateScoreTitleMark();
        });
        // The score treats long-press and right-click as its own gestures
        button.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
        anchor.parentNode.insertBefore(button, anchor.nextSibling);
    }

    /**
     * Opens the tag menu for the open tune on tap, long-press or right-click
     * @param {Element} element - Score title or its status mark
     */
    bindScoreTagMenu(element) {
        // Android long-press and desktop right-click both arrive as
        // contextmenu; a plain tap arrives as click
        let openedAt = 0;
        const open = () => {
            const filePath = this.fileManager.currentFilePath;
            if (!filePath) return;
            const title = document.querySelector('#abc-notation .abcjs-title') || element;
            const rect = title.getBoundingClientRect();
            this.showContextMenu(filePath, null, rect.left, rect.bottom + 5);
        };
        element.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openedAt = Date.now();
            open();
        });
        element.addEventListener('click', (e) => {
            // Keep the menu's own outside-click handler from seeing this
            e.stopPropagation();
            // The release after a long-press can still produce a click
            if (Date.now() - openedAt < 1000) return;
            open();
        });
    }

    /**
     * Refresh a file item with updated metadata
     * @param {string} filePath - Path to the song file
     * @param {HTMLElement} fileItem - The file item element
     */
    refreshFileItem(filePath, fileItem) {
        // Remove existing metadata elements
        const star = fileItem.querySelector('.song-favorite-star');
        const badge = fileItem.querySelector('.song-status-badge');
        const notes = fileItem.querySelector('.song-notes-indicator');

        if (star) star.remove();
        if (badge) badge.remove();
        if (notes) notes.remove();

        // Re-add metadata
        const newStar = this.createStarButton(filePath, fileItem);
        fileItem.appendChild(newStar);

        const newBadge = this.createStatusBadge(filePath);
        if (newBadge) {
            fileItem.appendChild(newBadge);
        }

        const newNotes = this.createNotesIndicator(filePath);
        if (newNotes) {
            fileItem.appendChild(newNotes);
        }
    }

    /**
     * Save the current expansion state of all folders
     * @returns {Array} Array of expanded folder categories
     */
    saveExpandedFolders() {
        const expandedFolders = [];
        const categories = document.querySelectorAll('.files-category');

        categories.forEach(category => {
            const button = category.querySelector('.folder-button');
            if (button && button.getAttribute('aria-expanded') === 'true') {
                expandedFolders.push(category.dataset.category);
            }
        });

        return expandedFolders;
    }

    /**
     * Restore the expansion state of folders
     * @param {Array} expandedFolders - Array of category names that should be expanded
     */
    restoreExpandedFolders(expandedFolders) {
        if (!expandedFolders || expandedFolders.length === 0) {
            return;
        }

        // Wait for DOM to update
        setTimeout(() => {
            expandedFolders.forEach(categoryName => {
                const category = document.querySelector(`.files-category[data-category="${categoryName}"]`);
                if (category) {
                    const button = category.querySelector('.folder-button');
                    const items = category.querySelector('.files-items');

                    if (button && items) {
                        items.classList.remove('collapsed');
                        button.setAttribute('aria-expanded', 'true');
                    }
                }
            });
        }, 50);
    }
}
