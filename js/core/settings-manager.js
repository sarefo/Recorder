class SettingsManager {
    constructor() {
        this.storageKey = 'abc-player-settings';
        this.defaults = {
            fingeringVisible: true,
            fingeringStyle: 'baroque',
            baroqueDiffHints: false,
            voicesOn: true,
            chordsOn: false,
            metronomeOn: true,
            loopEnabled: true,
            autoScrollEnabled: true,
            scaleRulerVisible: false,
            scaleHighlightNotes: false,
            scaleStaffVisible: false,
            scaleChordOrder: 'pitch',   // 'pitch' (C to B) or 'play' (order of appearance)
            theme: 'auto',   // 'auto' follows the OS; 'light' / 'dark' override it
            backingSourcesByFile: {},   // per-tune backing preference: 'abc' | 'midi' | 'audio'
            recordAutoStop: true,   // auto-stop air recording when the piece finishes
            magnifierMode: 'off'    // 'off' | 'strip' | 'loupe'
        };
        this.settings = {};
        this.urlParams = {};
        this.callbacks = {};
        
        this.loadSettings();
    }
    
    loadSettings() {
        // Start with defaults
        this.settings = { ...this.defaults };
        
        // Override with localStorage if available
        try {
            const saved = localStorage.getItem(this.storageKey);
            if (saved) {
                const parsed = JSON.parse(saved);
                this.settings = { ...this.settings, ...parsed };
            }
        } catch (e) {
            console.warn('Failed to load settings from localStorage:', e);
        }
        
        // Parse URL parameters
        this.parseUrlParams();
        
        // Override with URL parameters (highest priority)
        this.settings = { ...this.settings, ...this.urlParams };
    }
    
    parseUrlParams() {
        const params = new URLSearchParams(window.location.search);
        this.urlParams = {};
        
        // Parse fingering visibility
        const fingering = params.get('fingering');
        if (fingering === 'visible' || fingering === 'hidden') {
            this.urlParams.fingeringVisible = fingering === 'visible';
        }
        
        // Parse fingering style
        const style = params.get('style');
        if (style === 'baroque' || style === 'german') {
            this.urlParams.fingeringStyle = style;
        }
        
        // Parse voices setting
        const voices = params.get('voices');
        if (voices === 'on' || voices === 'off') {
            this.urlParams.voicesOn = voices === 'on';
        }
        
        // Parse chords setting
        const chords = params.get('chords');
        if (chords === 'on' || chords === 'off') {
            this.urlParams.chordsOn = chords === 'on';
        }
        
        // Parse metronome setting
        const metronome = params.get('metronome');
        if (metronome === 'on' || metronome === 'off') {
            this.urlParams.metronomeOn = metronome === 'on';
        }

        // Parse theme setting
        const theme = params.get('theme');
        if (theme === 'auto' || theme === 'light' || theme === 'dark') {
            this.urlParams.theme = theme;
        }

        // Parse magnifier mode
        const magnifier = params.get('magnifier');
        if (magnifier === 'off' || magnifier === 'strip' || magnifier === 'loupe') {
            this.urlParams.magnifierMode = magnifier;
        }
    }
    
    get(key) {
        return this.settings[key];
    }
    
    set(key, value) {
        // Don't save to localStorage if value is overridden by URL
        const shouldSave = !(key in this.urlParams);
        
        this.settings[key] = value;
        
        if (shouldSave) {
            this.saveToStorage();
        }
        
        // Notify listeners
        if (this.callbacks[key]) {
            this.callbacks[key].forEach(callback => callback(value));
        }
    }
    
    saveToStorage() {
        try {
            // Preserve stored preferences for keys currently overridden by URL params
            let existing = {};
            const saved = localStorage.getItem(this.storageKey);
            if (saved) {
                try { existing = JSON.parse(saved) || {}; } catch (e) { existing = {}; }
            }
            const toSave = {};
            Object.keys(this.settings).forEach(key => {
                if (key in this.urlParams) {
                    if (key in existing) toSave[key] = existing[key];
                } else {
                    toSave[key] = this.settings[key];
                }
            });
            localStorage.setItem(this.storageKey, JSON.stringify(toSave));
        } catch (e) {
            console.warn('Failed to save settings to localStorage:', e);
        }
    }
    
    onChange(key, callback) {
        if (!this.callbacks[key]) {
            this.callbacks[key] = [];
        }
        this.callbacks[key].push(callback);
    }
    
    isUrlOverridden(key) {
        return key in this.urlParams;
    }
    
    getAll() {
        return { ...this.settings };
    }
    
    reset() {
        this.settings = { ...this.defaults };
        this.saveToStorage();
        
        // Notify all listeners
        Object.keys(this.callbacks).forEach(key => {
            if (this.callbacks[key]) {
                this.callbacks[key].forEach(callback => callback(this.settings[key]));
            }
        });
    }
}