/**
 * Shows which build of the app is running, and whether it is the latest.
 *
 * The running build is APP_BUILD from main.js, bumped by the pre-commit hook
 * on every commit. To learn the deployed build we fetch main.js again and read
 * its APP_BUILD: the service worker serves the app shell network-first, so
 * online this returns what is currently on the server, while the running copy
 * is whatever the page loaded with. An installed PWA can sit in the
 * background for days on an old build, so we re-check whenever the app comes
 * back to the foreground.
 */
class VersionChecker {
    /**
     * @param {string} currentBuild - The build this page is running
     */
    constructor(currentBuild) {
        this.currentBuild = currentBuild;
        this.latestBuild = null;
        this.dismissedBuild = null;
        this.isUpdating = false;
        this.lastCheck = 0;
        this.minCheckInterval = 60 * 1000;

        this.label = this.createLabel();
        this.banner = null;
        this.bannerDetail = null;
        this.reloadButton = null;
        this.dismissButton = null;
        this.render('checking...');

        this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
        document.addEventListener('visibilitychange', this.handleVisibilityChange);

        // Let the tune load first; the check is not urgent.
        setTimeout(() => this.check(), 3000);
    }

    /**
     * Creates the build label at the bottom of the page
     * @returns {HTMLElement} The label element
     */
    createLabel() {
        const label = document.createElement('div');
        label.id = 'app-version';
        label.className = 'app-version';
        label.title = 'Tap to check for a newer version';
        label.addEventListener('click', () => this.check(true));
        document.body.appendChild(label);
        return label;
    }

    /**
     * Updates the label text
     * @param {string} status - Short status shown after the build
     */
    render(status) {
        this.label.textContent = `Build ${this.currentBuild} · ${status}`;
    }

    /**
     * Re-checks when the app returns to the foreground
     */
    handleVisibilityChange() {
        if (document.visibilityState === 'visible') {
            this.check();
        }
    }

    /**
     * Fetches the deployed main.js and compares its APP_BUILD with ours
     * @param {boolean} force - Skip the rate limit (user tapped the label)
     */
    async check(force = false) {
        const now = Date.now();
        if (!force && now - this.lastCheck < this.minCheckInterval) return;
        this.lastCheck = now;

        if (!navigator.onLine) {
            this.render('offline, cannot check');
            return;
        }
        if (force) this.render('checking...');

        try {
            const response = await fetch('js/core/main.js', { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const source = await response.text();
            const match = source.match(/APP_BUILD = '([^']+)'/);
            if (!match) throw new Error('APP_BUILD not found in main.js');
            this.latestBuild = match[1];
        } catch (error) {
            console.warn('[Version] check failed:', error.message);
            this.render('could not check');
            return;
        }

        if (this.latestBuild === this.currentBuild) {
            this.dismissedBuild = null;
            this.render('latest');
            this.hideBanner();
        } else {
            this.render(`newer build ${this.latestBuild} available`);
            if (force || this.dismissedBuild !== this.latestBuild) {
                this.showBanner();
            }
        }
    }

    /**
     * Shows a polished toast card with a Reload action and Dismiss button
     * when the deployed build is newer than the running page.
     */
    showBanner() {
        if (!this.banner) {
            const banner = document.createElement('div');
            banner.className = 'update-banner';
            banner.setAttribute('role', 'status');
            banner.setAttribute('aria-live', 'polite');

            const icon = document.createElement('span');
            icon.className = 'update-banner-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.innerHTML =
                '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="M21 12a9 9 0 1 1-2.64-6.36"/>' +
                '<polyline points="21 3 21 9 15 9"/>' +
                '</svg>';

            const textWrap = document.createElement('div');
            textWrap.className = 'update-banner-text';

            const title = document.createElement('span');
            title.className = 'update-banner-title';
            title.textContent = 'Update available';

            const detail = document.createElement('span');
            detail.className = 'update-banner-detail';
            this.bannerDetail = detail;

            textWrap.append(title, detail);

            const actions = document.createElement('div');
            actions.className = 'update-banner-actions';

            const reloadBtn = document.createElement('button');
            reloadBtn.type = 'button';
            reloadBtn.className = 'update-banner-reload';
            reloadBtn.textContent = 'Reload';
            reloadBtn.addEventListener('click', () => this.reload());
            this.reloadButton = reloadBtn;

            const dismissBtn = document.createElement('button');
            dismissBtn.type = 'button';
            dismissBtn.className = 'update-banner-dismiss';
            dismissBtn.setAttribute('aria-label', 'Dismiss update notice');
            dismissBtn.title = 'Dismiss';
            dismissBtn.innerHTML = '&times;';
            dismissBtn.addEventListener('click', () => {
                this.dismissedBuild = this.latestBuild;
                this.hideBanner();
            });
            this.dismissButton = dismissBtn;

            actions.append(reloadBtn, dismissBtn);
            banner.append(icon, textWrap, actions);
            document.body.appendChild(banner);
            this.banner = banner;
        }

        if (this.bannerDetail) {
            this.bannerDetail.textContent = this.latestBuild ? `Build ${this.latestBuild}` : 'Tap Reload to update';
        }
        if (this.reloadButton) {
            this.reloadButton.disabled = this.isUpdating;
            this.reloadButton.textContent = this.isUpdating ? 'Updating…' : 'Reload';
        }
        if (this.dismissButton) {
            this.dismissButton.disabled = this.isUpdating;
        }
        this.banner.classList.toggle('is-updating', this.isUpdating);
        this.banner.hidden = false;
    }

    hideBanner() {
        if (this.banner) this.banner.hidden = true;
    }

    /**
     * Updates the service worker, drops the cached copies of the app's own
     * files, then reloads the page. Without the cached copies the service
     * worker has to wait for the network, instead of falling back to the old
     * build when the network takes longer than its timeout. Other cached
     * files (the abcjs library, soundfonts, tunes) are kept.
     */
    async reload() {
        if (this.isUpdating) return;
        this.isUpdating = true;
        if (this.banner) this.banner.classList.add('is-updating');
        if (this.reloadButton) {
            this.reloadButton.disabled = true;
            this.reloadButton.textContent = 'Updating…';
        }
        if (this.dismissButton) {
            this.dismissButton.disabled = true;
        }
        try {
            const registration = await navigator.serviceWorker?.getRegistration();
            await registration?.update();
        } catch (error) {
            console.warn('[Version] service worker update failed:', error.message);
        }
        try {
            const names = (await caches.keys()).filter(name => name.endsWith('-app-shell'));
            for (const name of names) {
                const cache = await caches.open(name);
                for (const request of await cache.keys()) {
                    if (new URL(request.url).pathname.startsWith('/Recorder/')) {
                        await cache.delete(request);
                    }
                }
            }
        } catch (error) {
            console.warn('[Version] clearing cached app files failed:', error.message);
        }
        window.location.reload();
    }
}
