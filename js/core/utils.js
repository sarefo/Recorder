/**
 * Utility functions for the application
 */
const Utils = {
    debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    },

    showFeedback(message, durationOrIsError = 2000) {
        const feedback = document.getElementById('feedback');
        if (!feedback) return;
        const isError = durationOrIsError === true;
        const duration = typeof durationOrIsError === 'number' ? durationOrIsError : (isError ? 2800 : 2000);
        feedback.textContent = message;
        feedback.classList.toggle('error', isError);
        feedback.classList.remove('hidden');
        feedback.classList.add('visible');
        // A newer message must not be hidden by an older message's timer
        clearTimeout(this.feedbackTimer);
        this.feedbackTimer = setTimeout(() => {
            feedback.classList.add('hidden');
            feedback.classList.remove('visible', 'error');
        }, duration);
    },

    async copyToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text);
            this.showFeedback('ABC notation copied to clipboard!');
            return true;
        } catch (err) {
            console.error('Failed to copy:', err);
            alert('Could not copy to clipboard. Please check browser permissions.');
            return false;
        }
    },

    async readFromClipboard() {
        try {
            return await navigator.clipboard.readText();
        } catch (err) {
            console.error('Failed to paste:', err);
            alert('Could not access clipboard. Please check browser permissions.');
            return null;
        }
    }
};
