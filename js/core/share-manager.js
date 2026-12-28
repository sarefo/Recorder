/**
 * Adds URL parameter handling and sharing functionality
 */
class ShareManager {
    constructor(player) {
        this.player = player;

        // Add debounced update function to avoid excessive URL updates
        this.updateUrlDebounced = Utils.debounce(() => {
            this.updateUrlWithCurrentContent();
        }, 1000); // Update URL after 1 second of inactivity
    }

    // btoa/atob only handle Latin1; tunes can contain non-Latin1 text (e.g. Yiddish lyrics)
    static encodeAbc(str) {
        const bytes = new TextEncoder().encode(str);
        let binary = '';
        bytes.forEach(b => binary += String.fromCharCode(b));
        return btoa(binary);
    }

    static decodeAbc(base64) {
        const binary = atob(base64);
        const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
        return new TextDecoder().decode(bytes);
    }

    updateUrlWithCurrentContent() {
        // Get current tune ABC notation instead of entire file
        const abcNotation = this.player.tuneManager.getCurrentTuneAbc();
        const encodedAbc = ShareManager.encodeAbc(abcNotation);

        // Preserve non-tune query params (e.g. theme, style, voices)
        const url = new URL(window.location.href);
        url.searchParams.set('abc', encodedAbc);

        // Remember which file the tune came from, so a reload can still tag
        // it and find it in the file list
        const filePath = this.player.fileManager?.currentFilePath;
        if (filePath) {
            url.searchParams.set('file', filePath);
            // How far the key is from the file, so the cloud save still knows after a reload
            const steps = this.player.mobileUI?.transposeSteps;
            if (steps) {
                url.searchParams.set('t', steps);
            } else {
                url.searchParams.delete('t');
            }
        } else {
            url.searchParams.delete('file');
            url.searchParams.delete('t');
        }

        // Update browser URL without reloading the page
        window.history.replaceState({}, '', url.toString());
    }

    loadFromUrlParams() {
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const abcParam = urlParams.get('abc');

            if (abcParam) {
                // Decode the base64 encoded ABC notation
                const decodedAbc = ShareManager.decodeAbc(abcParam);

                // Validate basic ABC structure
                if (decodedAbc.includes('X:') && decodedAbc.includes('K:')) {
                    this.player.notationParser.currentAbc = decodedAbc;

                    // Only trust a file param that names a real file
                    const fileParam = urlParams.get('file');
                    const fileManager = this.player.fileManager;
                    const filePath = fileManager.fileList.some(f => f.file === fileParam)
                        ? fileParam : null;
                    fileManager.currentFilePath = filePath;
                    fileManager.metadataUI.updateInlineTagButton(filePath);
                    this.player.uiControls?.updateBackingSourceControls?.();
                    const steps = filePath ? parseInt(urlParams.get('t'), 10) || 0 : 0;
                    this.player.mobileUI.resetTransposeSteps(steps);
                    this.player.render();

                    // Add a small message to indicate successful loading
                    this.showLoadMessage("ABC notation loaded from URL");
                    return true;
                }
            } else {
                // A file param alone (the reload button) loads that file fresh
                const fileParam = urlParams.get('file');
                if (fileParam && this.player.fileManager.fileList.some(f => f.file === fileParam)) {
                    this.player.fileManager.loadFile(fileParam);
                    return true;
                }
            }
        } catch (e) {
            console.error("Error decoding ABC from URL:", e);
            this.showLoadMessage("Error loading ABC from URL", true);
        }
        return false;
    }

    showLoadMessage(message, isError = false) {
        const statusEl = document.getElementById('midi-status');
        if (statusEl) {
            statusEl.textContent = message;
            if (isError) {
                statusEl.classList.add('status-error');
                statusEl.classList.remove('status-normal');
            } else {
                statusEl.classList.add('status-normal');
                statusEl.classList.remove('status-error');
            }
            setTimeout(() => {
                statusEl.textContent = '';
                statusEl.classList.remove('status-error');
                statusEl.classList.add('status-normal');
            }, 3000);
        }
    }

    generateShareUrl() {
        // Get current tune ABC notation instead of entire file
        const abcNotation = this.player.tuneManager.getCurrentTuneAbc();
        const encodedAbc = ShareManager.encodeAbc(abcNotation);

        // Create URL with the encoded ABC as a parameter
        const url = new URL(window.location.href.split('?')[0]); // Remove existing query params
        url.searchParams.set('abc', encodedAbc);

        return url.toString();
    }

    async copyShareUrl() {
        // Update URL before copying to ensure it's current
        this.updateUrlWithCurrentContent();
        return Utils.copyToClipboard(window.location.href);
    }
}
