/**
 * Handles horizontal swipe gestures for multi-tune files on touch devices,
 * without ever blocking native vertical touch scrolling.
 */
class SwipeHandler {
    constructor(player) {
        this.player = player;
        this.touchStartX = 0;
        this.touchStartY = 0;
        this.touchStartTime = 0;
        this.minSwipeDistance = 60;
        this.maxSwipeDuration = 300;
        this.isInitialized = false;
        this.isSwiping = false;
    }

    /**
     * Initialize passive horizontal swipe detection
     */
    init() {
        if (this.isInitialized) return;

        const abcContainer = document.getElementById('abc-notation');
        if (!abcContainer) return;

        // Always passive so native touch scrolling is never delayed or cancelled
        abcContainer.addEventListener('touchstart', this.handleTouchStart.bind(this), { passive: true });
        abcContainer.addEventListener('touchend', this.handleTouchEnd.bind(this), { passive: true });
        abcContainer.addEventListener('touchcancel', () => { this.isSwiping = false; }, { passive: true });

        this.isInitialized = true;
    }

    /**
     * Records the starting touch position and time
     * @param {TouchEvent} event - The touch event
     */
    handleTouchStart(event) {
        if (event.touches.length !== 1 ||
            this.player.tuneManager.getTuneCount() <= 1 ||
            this.player.mobileUI?.overlayOpen ||
            event.target.closest('.control-container, button, input, .anchor-choice-popup')) {
            this.isSwiping = false;
            return;
        }

        const touch = event.changedTouches[0];
        this.touchStartX = touch.clientX;
        this.touchStartY = touch.clientY;
        this.touchStartTime = Date.now();
        this.isSwiping = true;
    }

    /**
     * Handles the touch end event and switches tunes on deliberate horizontal swipes
     * @param {TouchEvent} event - The touch event
     */
    handleTouchEnd(event) {
        if (!this.isSwiping) return;
        this.isSwiping = false;

        if (this.player.tuneManager.getTuneCount() <= 1) return;

        const touch = event.changedTouches[0];
        const swipeDuration = Date.now() - this.touchStartTime;
        if (swipeDuration > this.maxSwipeDuration) return;

        const dx = touch.clientX - this.touchStartX;
        const dy = touch.clientY - this.touchStartY;

        if (Math.abs(dx) >= this.minSwipeDistance && Math.abs(dx) > 2 * Math.abs(dy)) {
            this.player.midiPlayer.stopPlayback();
            this.player.markTracker?.cancelTimers();
            if (dx > 0) {
                this.player.tuneManager.previousTune();
                this.player.render();
                this.showFeedback('Previous tune');
            } else {
                this.player.tuneManager.nextTune();
                this.player.render();
                this.showFeedback('Next tune');
            }
        }
    }

    /**
     * Shows a brief feedback message
     * @param {string} message - The message to display
     */
    showFeedback(message) {
        Utils.showFeedback(message);
    }
}
