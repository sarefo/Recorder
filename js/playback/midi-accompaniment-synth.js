/**
 * Expressive Standard MIDI File (SMF) parser and pure-JS stereo multi-instrument
 * General MIDI accompaniment synthesizer.
 *
 * Features:
 * - Zero external JS dependencies (parses SMF Format 0 & 1 directly)
 * - Full General MIDI melodic instrument support (Programs 0..127) via
 *   paulrosen.github.io MusyngKite soundfonts (permanently cached by sw.js)
 *   with automatic fallback to FluidR3_GM
 * - Instrument-family acoustic profiles (piano, electric piano, harpsichord,
 *   plucked guitar/harp, upright/electric/fretless bass, orchestral strings,
 *   warm pads/choir, organ/accordion, mallets, winds, brass)
 * - Equal-power crossfade sustain looping for sustained instruments (strings,
 *   pads, organs, winds, brass) so long held chords never drop out
 * - True sustain pedal (CC64), soft pedal / una corda (CC67), pan (CC10),
 *   volume (CC7), and expression (CC11) handling
 * - Musical velocity curves + velocity-coupled warmth lowpass + ensemble stereo
 *   staging + warm cross-coupled damped hall reverb
 * - Exact tempo scaling and transposition without the recorder's +12 octave shift
 */
class MidiAccompanimentSynth {
    static NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
    static PRIMARY_SOUNDFONT_BASE = 'https://paulrosen.github.io/midi-js-soundfonts/MusyngKite/';
    static FALLBACK_SOUNDFONT_BASE = 'https://paulrosen.github.io/midi-js-soundfonts/FluidR3_GM/';
    static PRIMARY_SOUNDFONT = 'https://paulrosen.github.io/midi-js-soundfonts/MusyngKite/acoustic_grand_piano-mp3/';
    static FALLBACK_SOUNDFONT = 'https://paulrosen.github.io/midi-js-soundfonts/FluidR3_GM/acoustic_grand_piano-mp3/';

    /** Exact General MIDI 0..127 soundfont folder names on paulrosen.github.io */
    static GM_INSTRUMENTS = [
        'acoustic_grand_piano', 'bright_acoustic_piano', 'electric_grand_piano', 'honkytonk_piano',
        'electric_piano_1', 'electric_piano_2', 'harpsichord', 'clavinet',
        'celesta', 'glockenspiel', 'music_box', 'vibraphone',
        'marimba', 'xylophone', 'tubular_bells', 'dulcimer',
        'drawbar_organ', 'percussive_organ', 'rock_organ', 'church_organ',
        'reed_organ', 'accordion', 'harmonica', 'tango_accordion',
        'acoustic_guitar_nylon', 'acoustic_guitar_steel', 'electric_guitar_jazz', 'electric_guitar_clean',
        'electric_guitar_muted', 'overdriven_guitar', 'distortion_guitar', 'guitar_harmonics',
        'acoustic_bass', 'electric_bass_finger', 'electric_bass_pick', 'fretless_bass',
        'slap_bass_1', 'slap_bass_2', 'synth_bass_1', 'synth_bass_2',
        'violin', 'viola', 'cello', 'contrabass',
        'tremolo_strings', 'pizzicato_strings', 'orchestral_harp', 'timpani',
        'string_ensemble_1', 'string_ensemble_2', 'synth_strings_1', 'synth_strings_2',
        'choir_aahs', 'voice_oohs', 'synth_choir', 'orchestra_hit',
        'trumpet', 'trombone', 'tuba', 'muted_trumpet',
        'french_horn', 'brass_section', 'synth_brass_1', 'synth_brass_2',
        'soprano_sax', 'alto_sax', 'tenor_sax', 'baritone_sax',
        'oboe', 'english_horn', 'bassoon', 'clarinet',
        'piccolo', 'flute', 'recorder', 'pan_flute',
        'blown_bottle', 'shakuhachi', 'whistle', 'ocarina',
        'lead_1_square', 'lead_2_sawtooth', 'lead_3_calliope', 'lead_4_chiff',
        'lead_5_charang', 'lead_6_voice', 'lead_7_fifths', 'lead_8_bass__lead',
        'pad_1_new_age', 'pad_2_warm', 'pad_3_polysynth', 'pad_4_choir',
        'pad_5_bowed', 'pad_6_metallic', 'pad_7_halo', 'pad_8_sweep',
        'fx_1_rain', 'fx_2_soundtrack', 'fx_3_crystal', 'fx_4_atmosphere',
        'fx_5_brightness', 'fx_6_goblins', 'fx_7_echoes', 'fx_8_scifi',
        'sitar', 'banjo', 'shamisen', 'koto',
        'kalimba', 'bagpipe', 'fiddle', 'shanai',
        'tinkle_bell', 'agogo', 'steel_drums', 'woodblock',
        'taiko_drum', 'melodic_tom', 'synth_drum', 'reverse_cymbal',
        'guitar_fret_noise', 'breath_noise', 'seashore', 'bird_tweet',
        'telephone_ring', 'helicopter', 'applause', 'gunshot'
    ];

    /** Curated upgrades for harsh GM synth patches -> warm acoustic equivalents */
    static PROGRAM_REMAP = {
        50: 48, // synth_strings_1 -> string_ensemble_1
        51: 49, // synth_strings_2 -> string_ensemble_2
        54: 52, // synth_choir -> choir_aahs
        62: 61, // synth_brass_1 -> brass_section
        63: 61  // synth_brass_2 -> brass_section
    };

    /** Shared LRU-bounded decoded sample cache across tunes: `${instrument}:${noteName}` -> AudioBuffer */
    static _sampleCache = new Map();
    static _maxSampleCache = 360;
    /** In-flight sample fetches to deduplicate concurrent loads */
    static _samplePromises = new Map();

    /**
     * Resolves a GM program number (0..127) to a MusyngKite/FluidR3_GM
     * soundfont folder name, or null for non-musical SFX programs (119..127).
     * @param {number} program - GM program 0..127
     * @returns {string|null}
     */
    static programToInstrument(program) {
        const raw = Math.max(0, Math.min(127, Math.round(program || 0)));
        if (raw >= 119) return null; // skip sound effects (helicopter, gunshot, applause, etc.)
        const mapped = MidiAccompanimentSynth.PROGRAM_REMAP[raw] ?? raw;
        return MidiAccompanimentSynth.GM_INSTRUMENTS[mapped] || 'acoustic_grand_piano';
    }

    /**
     * Returns acoustic synthesis parameters for a GM program's instrument family
     * (envelope, sustain looping, mix gain, brightness lowpass, stereo staging).
     * @param {number} program - GM program 0..127
     * @returns {Object}
     * @private
     */
    static _getInstrumentProfile(program) {
        const p = MidiAccompanimentSynth.PROGRAM_REMAP[program] ?? Math.max(0, Math.min(127, Math.round(program || 0)));

        // Acoustic / electric grand pianos (0..3) — preserves exact solo piano sound
        if (p <= 3) {
            return {
                family: 'piano',
                isDefaultPiano: p === 0,
                gain: 1.0,
                velExp: 1.5,
                attackSec: 0.004,
                minHoldSec: 0.04,
                sustainLoop: false,
                panMode: 'keyboard'
            };
        }
        // Electric pianos (4..5: Rhodes / DX)
        if (p === 4 || p === 5) {
            return {
                family: 'epiano',
                gain: 0.86,
                velExp: 1.35,
                attackSec: 0.006,
                minHoldSec: 0.05,
                releaseSec: 0.20,
                sustainLoop: false,
                cutoffMin: 2400,
                cutoffMax: 9500,
                panMode: 'epiano'
            };
        }
        // Harpsichord & Clavinet (6..7)
        if (p === 6 || p === 7) {
            return {
                family: 'harpsichord',
                gain: p === 6 ? 0.72 : 0.78,
                velExp: 0.75,
                attackSec: 0.002,
                minHoldSec: 0.04,
                releaseSec: 0.09,
                sustainLoop: false,
                cutoffMin: 4500,
                cutoffMax: 11000,
                panMode: 'right_mid'
            };
        }
        // Chromatic percussion / mallets (8..15)
        if (p >= 8 && p <= 15) {
            return {
                family: 'mallet',
                gain: 0.78,
                velExp: 1.3,
                attackSec: 0.003,
                minHoldSec: 0.05,
                releaseSec: 0.30,
                sustainLoop: false,
                cutoffMin: 4000,
                cutoffMax: 14000,
                panMode: 'right_mid'
            };
        }
        // Organs & Accordions (16..23)
        if (p >= 16 && p <= 23) {
            return {
                family: 'organ',
                gain: 0.68,
                velExp: 0.7,
                attackSec: 0.018,
                minHoldSec: 0.06,
                releaseSec: 0.11,
                sustainLoop: true,
                cutoffMin: 2800,
                cutoffMax: 7200,
                panMode: 'left_mid'
            };
        }
        // Guitars (24..31) & Harp (46) & Plucked strings (45 pizzicato, 104..108)
        if ((p >= 24 && p <= 31) || p === 45 || p === 46 || (p >= 104 && p <= 108)) {
            const isHarp = p === 46;
            return {
                family: 'plucked',
                gain: isHarp ? 0.88 : 0.90,
                velExp: 1.35,
                attackSec: 0.004,
                minHoldSec: 0.05,
                releaseSec: isHarp ? 0.34 : 0.24,
                sustainLoop: false,
                cutoffMin: 3000,
                cutoffMax: 11000,
                panMode: isHarp ? 'left_mid' : 'right_mid'
            };
        }
        // Basses (32..39) & Contrabass (43)
        if ((p >= 32 && p <= 39) || p === 43) {
            return {
                family: 'bass',
                gain: 1.10,
                velExp: 1.25,
                attackSec: 0.008,
                minHoldSec: 0.06,
                releaseSec: 0.13,
                sustainLoop: p === 43,
                cutoffMin: 1800,
                cutoffMax: 4800,
                panMode: 'center'
            };
        }
        // Bowed solo strings & ensembles (40..44, 48..51, 110 fiddle)
        if ((p >= 40 && p <= 44) || (p >= 48 && p <= 51) || p === 110) {
            const isSolo = p >= 40 && p <= 42;
            return {
                family: 'strings',
                gain: isSolo ? 0.76 : 0.62,
                velExp: 1.1,
                attackSec: isSolo ? 0.048 : 0.072,
                minHoldSec: 0.08,
                releaseSec: isSolo ? 0.22 : 0.30,
                sustainLoop: true,
                cutoffMin: 2400,
                cutoffMax: 6200,
                panMode: 'orchestra'
            };
        }
        // Choir & Synth Pads (52..54, 88..95)
        if ((p >= 52 && p <= 54) || (p >= 88 && p <= 95)) {
            return {
                family: 'pad',
                gain: 0.54,
                velExp: 1.05,
                attackSec: 0.095,
                minHoldSec: 0.10,
                releaseSec: 0.38,
                sustainLoop: true,
                cutoffMin: 2000,
                cutoffMax: 4600,
                panMode: 'wide'
            };
        }
        // Brass (56..63)
        if (p >= 56 && p <= 63) {
            return {
                family: 'brass',
                gain: 0.66,
                velExp: 1.2,
                attackSec: 0.028,
                minHoldSec: 0.06,
                releaseSec: 0.15,
                sustainLoop: true,
                cutoffMin: 2400,
                cutoffMax: 6000,
                panMode: 'orchestra'
            };
        }
        // Winds / Reeds / Pipes (64..79, 109, 111)
        if ((p >= 64 && p <= 79) || p === 109 || p === 111) {
            return {
                family: 'wind',
                gain: 0.68,
                velExp: 1.15,
                attackSec: 0.032,
                minHoldSec: 0.06,
                releaseSec: 0.15,
                sustainLoop: true,
                cutoffMin: 2600,
                cutoffMax: 6400,
                panMode: 'orchestra'
            };
        }
        // Timpani & melodic percussion (47, 112..118)
        if (p === 47 || (p >= 112 && p <= 118)) {
            return {
                family: 'perc',
                gain: 0.85,
                velExp: 1.35,
                attackSec: 0.004,
                minHoldSec: 0.06,
                releaseSec: 0.32,
                sustainLoop: false,
                cutoffMin: 2200,
                cutoffMax: 7500,
                panMode: 'center'
            };
        }
        // Fallback (leads / fx 80..87, 96..103)
        return {
            family: 'synth',
            gain: 0.62,
            velExp: 1.15,
            attackSec: 0.015,
            minHoldSec: 0.05,
            releaseSec: 0.20,
            sustainLoop: true,
            cutoffMin: 2400,
            cutoffMax: 6500,
            panMode: 'left_mid'
        };
    }

    /**
     * Converts a MIDI note number (21..108) to the soundfont filename stem (e.g. 61 -> 'Db4').
     * @param {number} midi - MIDI pitch number
     * @returns {string}
     */
    static midiToNoteName(midi) {
        const clamped = Math.max(21, Math.min(108, Math.round(midi)));
        const name = MidiAccompanimentSynth.NOTE_NAMES[clamped % 12];
        const octave = Math.floor(clamped / 12) - 1;
        return `${name}${octave}`;
    }

    /**
     * Parses a Standard MIDI File (Format 0 or 1) ArrayBuffer into a list of
     * resolved expressive note events with exact start/end times in seconds
     * (including GM Program Change, sustain-pedal CC64, soft pedal CC67,
     * pan CC10, and CC7/CC11 dynamics).
     *
     * @param {ArrayBuffer} arrayBuffer - Raw .mid file bytes
     * @returns {{ notes: Array<Object>, durationSec: number, ticksPerQuarter: number, instruments: string[] }}
     */
    static parseMidi(arrayBuffer) {
        const view = new DataView(arrayBuffer);
        const len = view.byteLength;
        let offset = 0;

        const readStr = (n) => {
            let s = '';
            for (let i = 0; i < n && offset < len; i++) {
                s += String.fromCharCode(view.getUint8(offset++));
            }
            return s;
        };
        const readU32 = () => { const v = view.getUint32(offset); offset += 4; return v; };
        const readU16 = () => { const v = view.getUint16(offset); offset += 2; return v; };
        const readVLQ = () => {
            let val = 0;
            while (offset < len) {
                const b = view.getUint8(offset++);
                val = (val << 7) | (b & 0x7f);
                if ((b & 0x80) === 0) break;
            }
            return val;
        };

        if (readStr(4) !== 'MThd') {
            throw new Error('Invalid MIDI file: missing MThd header');
        }
        const headerLen = readU32();
        /* const format = */ readU16();
        const numTracks = readU16();
        const division = readU16();
        if (division & 0x8000) {
            throw new Error('SMPTE time division MIDI files are not supported');
        }
        const ticksPerQuarter = division || 480;
        offset = 8 + headerLen;

        const tempoEvents = []; // { tick, usPerQuarter }
        const rawEvents = [];   // { tick, order, type, ch, pitch, vel, cc, val }
        let order = 0;

        for (let t = 0; t < numTracks && offset + 8 <= len; t++) {
            const chunkId = readStr(4);
            const chunkLen = readU32();
            const chunkEnd = Math.min(len, offset + chunkLen);

            if (chunkId !== 'MTrk') {
                offset = chunkEnd;
                continue;
            }

            let tick = 0;
            let runningStatus = 0;

            while (offset < chunkEnd) {
                tick += readVLQ();
                if (offset >= chunkEnd) break;

                let status = view.getUint8(offset);
                if (status < 0x80) {
                    status = runningStatus;
                } else {
                    offset++;
                    if (status < 0xf0) {
                        runningStatus = status;
                    }
                }

                if (status === 0xff) {
                    if (offset >= chunkEnd) break;
                    const metaType = view.getUint8(offset++);
                    const metaLen = readVLQ();
                    if (metaType === 0x51 && metaLen === 3 && offset + 3 <= chunkEnd) {
                        const usPerQuarter =
                            (view.getUint8(offset) << 16) |
                            (view.getUint8(offset + 1) << 8) |
                            view.getUint8(offset + 2);
                        tempoEvents.push({ tick, usPerQuarter });
                    }
                    offset = Math.min(chunkEnd, offset + metaLen);
                } else if (status === 0xf0 || status === 0xf7) {
                    const syxLen = readVLQ();
                    offset = Math.min(chunkEnd, offset + syxLen);
                } else {
                    const evType = status & 0xf0;
                    const ch = status & 0x0f;
                    if (evType === 0xc0) {
                        if (offset + 1 > chunkEnd) break;
                        const prog = view.getUint8(offset++);
                        rawEvents.push({ tick, order: order++, type: 'prog', ch, prog });
                    } else if (evType === 0xd0) {
                        offset = Math.min(chunkEnd, offset + 1);
                    } else {
                        if (offset + 2 > chunkEnd) break;
                        const d1 = view.getUint8(offset++);
                        const d2 = view.getUint8(offset++);
                        if (evType === 0x90 && d2 > 0) {
                            rawEvents.push({ tick, order: order++, type: 'on', ch, pitch: d1, vel: d2 });
                        } else if (evType === 0x80 || (evType === 0x90 && d2 === 0)) {
                            rawEvents.push({ tick, order: order++, type: 'off', ch, pitch: d1 });
                        } else if (evType === 0xb0) {
                            rawEvents.push({ tick, order: order++, type: 'cc', ch, cc: d1, val: d2 });
                        }
                    }
                }
            }

            offset = chunkEnd;
        }

        // Build piecewise-linear tempo map: sorted segments { tick, sec, usPerQuarter }
        tempoEvents.sort((a, b) => a.tick - b.tick);
        const tempoMap = [{ tick: 0, sec: 0, usPerQuarter: 500000 }];
        for (const te of tempoEvents) {
            const last = tempoMap[tempoMap.length - 1];
            if (te.tick === last.tick) {
                last.usPerQuarter = te.usPerQuarter;
            } else {
                const sec = last.sec + ((te.tick - last.tick) / ticksPerQuarter) * (last.usPerQuarter / 1e6);
                tempoMap.push({ tick: te.tick, sec, usPerQuarter: te.usPerQuarter });
            }
        }

        const tickToSec = (tick) => {
            let lo = 0;
            let hi = tempoMap.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (tempoMap[mid].tick <= tick) lo = mid;
                else hi = mid - 1;
            }
            const seg = tempoMap[lo];
            return seg.sec + ((tick - seg.tick) / ticksPerQuarter) * (seg.usPerQuarter / 1e6);
        };

        // Sort all musical events chronologically; at identical ticks process:
        // program changes -> note-offs -> CCs (pedal/volume/pan) -> note-ons
        const typePriority = { prog: 0, off: 1, cc: 2, on: 3 };
        rawEvents.sort((a, b) =>
            (a.tick - b.tick) ||
            (typePriority[a.type] - typePriority[b.type]) ||
            (a.order - b.order)
        );

        const notes = [];
        const activeByKey = new Map();   // `${ch}:${pitch}` -> note object currently held by finger
        const sustainedByCh = new Map(); // ch -> Set<note> held only by sustain pedal
        const pedalDown = new Map();     // ch -> boolean (CC64 >= 64)
        const softDown = new Map();      // ch -> boolean (CC67 >= 64)
        const chVolume = new Map();      // ch -> 0..1 (CC7)
        const chExpr = new Map();        // ch -> 0..1 (CC11)
        const chPan = new Map();         // ch -> -1..+1 (CC10)
        const chProgram = new Map();     // ch -> 0..127 (Program Change)
        const instrumentsUsed = new Set();

        const releaseSustained = (ch, sec) => {
            const set = sustainedByCh.get(ch);
            if (!set) return;
            for (const note of set) {
                if (note.endSec === null) {
                    note.endSec = Math.max(note.startSec + 0.04, sec);
                }
            }
            set.clear();
        };

        let maxSec = 0;

        for (const ev of rawEvents) {
            const sec = tickToSec(ev.tick);
            if (sec > maxSec) maxSec = sec;

            if (ev.type === 'prog') {
                chProgram.set(ev.ch, ev.prog & 0x7f);
            } else if (ev.type === 'cc') {
                if (ev.cc === 64) {
                    const down = ev.val >= 64;
                    const wasDown = pedalDown.get(ev.ch) === true;
                    pedalDown.set(ev.ch, down);
                    if (wasDown && !down) {
                        releaseSustained(ev.ch, sec);
                    }
                } else if (ev.cc === 67) {
                    softDown.set(ev.ch, ev.val >= 64);
                } else if (ev.cc === 7) {
                    chVolume.set(ev.ch, ev.val / 127);
                } else if (ev.cc === 11) {
                    chExpr.set(ev.ch, ev.val / 127);
                } else if (ev.cc === 10) {
                    chPan.set(ev.ch, (ev.val - 64) / 63);
                }
            } else if (ev.type === 'on') {
                if (ev.ch === 9) continue; // skip percussion channel
                const program = chProgram.has(ev.ch) ? chProgram.get(ev.ch) : 0;
                const instName = MidiAccompanimentSynth.programToInstrument(program);
                if (!instName) continue;
                instrumentsUsed.add(instName);

                const key = `${ev.ch}:${ev.pitch}`;

                // Gently damp any previous sounding/sustained instance of the same pitch
                const prev = activeByKey.get(key);
                if (prev && prev.endSec === null) {
                    prev.endSec = Math.max(prev.startSec + 0.03, sec);
                }
                const sustSet = sustainedByCh.get(ev.ch);
                if (sustSet) {
                    for (const sn of sustSet) {
                        if (sn.pitch === ev.pitch && sn.endSec === null) {
                            sn.endSec = Math.max(sn.startSec + 0.03, sec);
                            sustSet.delete(sn);
                        }
                    }
                }

                const vol = chVolume.has(ev.ch) ? chVolume.get(ev.ch) : 1.0;
                const expr = chExpr.has(ev.ch) ? chExpr.get(ev.ch) : 1.0;
                const note = {
                    ch: ev.ch,
                    program,
                    instrument: instName,
                    pitch: ev.pitch,
                    vel: ev.vel,
                    startSec: sec,
                    endSec: null,
                    unaCorda: softDown.get(ev.ch) === true,
                    gainScale: vol * expr,
                    pan: chPan.has(ev.ch) ? chPan.get(ev.ch) : null
                };
                notes.push(note);
                activeByKey.set(key, note);
            } else if (ev.type === 'off') {
                if (ev.ch === 9) continue;
                const key = `${ev.ch}:${ev.pitch}`;
                const note = activeByKey.get(key);
                if (!note) continue;
                activeByKey.delete(key);

                if (pedalDown.get(ev.ch)) {
                    if (!sustainedByCh.has(ev.ch)) sustainedByCh.set(ev.ch, new Set());
                    sustainedByCh.get(ev.ch).add(note);
                } else {
                    note.endSec = Math.max(note.startSec + 0.04, sec);
                }
            }
        }

        // Close any still-open notes cleanly at track end
        for (const note of notes) {
            if (note.endSec === null) {
                note.endSec = Math.max(note.startSec + 0.25, maxSec);
            }
        }

        return {
            notes,
            durationSec: maxSec,
            ticksPerQuarter,
            instruments: [...instrumentsUsed]
        };
    }

    /**
     * Transforms a Standard MIDI File binary by transposing non-percussion
     * notes and/or scaling tempo meta events, returning a valid SMF Uint8Array
     * that preserves all tracks, sustain/soft pedals, velocities, and timing.
     *
     * @param {ArrayBuffer|Uint8Array} input - Raw .mid bytes
     * @param {Object} [options={}]
     * @param {number} [options.semitones=0] - Semitone shift for non-percussion notes
     * @param {number} [options.tempoPercent=100] - Tempo scale percentage (e.g. 120 = 20% faster)
     * @returns {Uint8Array}
     */
    static transformMidi(input, { semitones = 0, tempoPercent = 100 } = {}) {
        const shift = Math.round(semitones || 0);
        const pct = tempoPercent || 100;
        const scaleTempo = Math.abs(pct - 100) > 0.01;
        const src = input instanceof Uint8Array ? input : new Uint8Array(input);
        if (shift === 0 && !scaleTempo) return src.slice();

        const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
        const len = src.byteLength;
        let offset = 0;

        const readStr = (n) => {
            let s = '';
            for (let i = 0; i < n && offset < len; i++) s += String.fromCharCode(src[offset++]);
            return s;
        };
        const readU32 = () => { const v = view.getUint32(offset); offset += 4; return v; };
        const readVLQ = () => {
            let val = 0;
            while (offset < len) {
                const b = src[offset++];
                val = (val << 7) | (b & 0x7f);
                if ((b & 0x80) === 0) break;
            }
            return val;
        };
        const pushVLQ = (out, val) => {
            let v = Math.max(0, Math.floor(val));
            const bytes = [v & 0x7f];
            v >>= 7;
            while (v > 0) {
                bytes.push((v & 0x7f) | 0x80);
                v >>= 7;
            }
            for (let i = bytes.length - 1; i >= 0; i--) out.push(bytes[i]);
        };

        if (len < 14 || readStr(4) !== 'MThd') {
            throw new Error('Invalid MIDI file: missing MThd header');
        }
        const headerLen = readU32();
        const headerChunk = src.slice(0, 8 + headerLen);
        const numTracks = view.getUint16(10);
        offset = 8 + headerLen;

        const chunks = [];
        let foundTempo = false;

        for (let t = 0; t < numTracks && offset + 8 <= len; t++) {
            const chunkStart = offset;
            const chunkId = readStr(4);
            const chunkLen = readU32();
            const chunkEnd = Math.min(len, offset + chunkLen);

            if (chunkId !== 'MTrk') {
                chunks.push({ type: chunkId, raw: src.slice(chunkStart, chunkEnd) });
                offset = chunkEnd;
                continue;
            }

            const out = [];
            let runningStatus = 0;

            while (offset < chunkEnd) {
                const delta = readVLQ();
                if (offset >= chunkEnd) break;
                pushVLQ(out, delta);

                let status = src[offset];
                if (status < 0x80) {
                    status = runningStatus;
                } else {
                    offset++;
                    if (status < 0xf0) runningStatus = status;
                }

                if (status === 0xff) {
                    if (offset >= chunkEnd) break;
                    const metaType = src[offset++];
                    const metaLen = readVLQ();
                    const dataEnd = Math.min(chunkEnd, offset + metaLen);
                    out.push(0xff, metaType);
                    if (metaType === 0x51 && metaLen === 3 && offset + 3 <= chunkEnd && scaleTempo) {
                        const us = (src[offset] << 16) | (src[offset + 1] << 8) | src[offset + 2];
                        const newUs = Math.max(1, Math.min(0xffffff, Math.round(us * 100 / pct)));
                        out.push(0x03, (newUs >> 16) & 0xff, (newUs >> 8) & 0xff, newUs & 0xff);
                        foundTempo = true;
                    } else {
                        pushVLQ(out, dataEnd - offset);
                        for (let i = offset; i < dataEnd; i++) out.push(src[i]);
                    }
                    offset = dataEnd;
                } else if (status === 0xf0 || status === 0xf7) {
                    const syxLen = readVLQ();
                    const dataEnd = Math.min(chunkEnd, offset + syxLen);
                    out.push(status);
                    pushVLQ(out, dataEnd - offset);
                    for (let i = offset; i < dataEnd; i++) out.push(src[i]);
                    offset = dataEnd;
                } else {
                    const evType = status & 0xf0;
                    const ch = status & 0x0f;
                    if (evType === 0xc0 || evType === 0xd0) {
                        if (offset + 1 > chunkEnd) break;
                        out.push(status, src[offset++]);
                    } else {
                        if (offset + 2 > chunkEnd) break;
                        let d1 = src[offset++];
                        const d2 = src[offset++];
                        if (shift !== 0 && ch !== 9 && (evType === 0x80 || evType === 0x90 || evType === 0xa0)) {
                            d1 = Math.max(21, Math.min(108, d1 + shift));
                        }
                        out.push(status, d1, d2);
                    }
                }
            }

            chunks.push({ type: 'MTrk', body: out });
            offset = chunkEnd;
        }

        // If tempo was scaled on a file without any tempo meta event, prepend one to track 0
        if (scaleTempo && !foundTempo) {
            const firstTrack = chunks.find(c => c.type === 'MTrk');
            if (firstTrack) {
                const newUs = Math.max(1, Math.min(0xffffff, Math.round(500000 * 100 / pct)));
                firstTrack.body.unshift(0x00, 0xff, 0x51, 0x03, (newUs >> 16) & 0xff, (newUs >> 8) & 0xff, newUs & 0xff);
            }
        }

        let totalSize = headerChunk.byteLength;
        for (const c of chunks) {
            totalSize += c.raw ? c.raw.byteLength : 8 + c.body.length;
        }

        const result = new Uint8Array(totalSize);
        const outView = new DataView(result.buffer);
        let pos = 0;
        result.set(headerChunk, pos);
        pos += headerChunk.byteLength;

        for (const c of chunks) {
            if (c.raw) {
                result.set(c.raw, pos);
                pos += c.raw.byteLength;
            } else {
                result[pos++] = 0x4d; result[pos++] = 0x54; result[pos++] = 0x72; result[pos++] = 0x6b;
                outView.setUint32(pos, c.body.length);
                pos += 4;
                result.set(c.body, pos);
                pos += c.body.length;
            }
        }
        return result;
    }

    /**
     * Fetches and decodes grand piano MP3 samples for all requested MIDI pitches.
     * Kept for backwards compatibility; delegates to `loadInstrumentSamples`.
     *
     * @param {BaseAudioContext} audioContext - AudioContext for decoding MP3s
     * @param {Iterable<number>} pitches - MIDI pitches required
     * @returns {Promise<Map<string, AudioBuffer>>} Map of `${instrument}:${noteName}` -> AudioBuffer
     */
    static async loadSamples(audioContext, pitches) {
        const keys = new Set();
        for (const p of pitches) {
            keys.add(`acoustic_grand_piano:${MidiAccompanimentSynth.midiToNoteName(p)}`);
        }
        return MidiAccompanimentSynth.loadInstrumentSamples(audioContext, keys);
    }

    /**
     * Fetches and decodes soundfont MP3 samples for any set of `${instrument}:${noteName}`
     * keys, caching them in an LRU memory cache (and permanently in sw.js SOUNDFONT_CACHE).
     *
     * @param {BaseAudioContext} audioContext - AudioContext for decoding MP3s
     * @param {Iterable<string>} sampleKeys - Unique `${instrument}:${noteName}` keys
     * @returns {Promise<Map<string, AudioBuffer>>} Shared sample cache
     */
    static async loadInstrumentSamples(audioContext, sampleKeys) {
        const missing = [];
        for (const key of sampleKeys) {
            if (MidiAccompanimentSynth._sampleCache.has(key)) {
                // Touch LRU
                const hit = MidiAccompanimentSynth._sampleCache.get(key);
                MidiAccompanimentSynth._sampleCache.delete(key);
                MidiAccompanimentSynth._sampleCache.set(key, hit);
            } else {
                missing.push(key);
            }
        }

        if (missing.length > 0) {
            // Worker pool of up to 12 concurrent fetches/decodes (avoids
            // head-of-line batch stalls while staying gentle on mobile)
            const concurrency = Math.min(12, missing.length);
            let cursor = 0;
            const worker = async () => {
                while (cursor < missing.length) {
                    const key = missing[cursor++];
                    const sep = key.indexOf(':');
                    const instrument = sep > 0 ? key.slice(0, sep) : 'acoustic_grand_piano';
                    const noteName = sep > 0 ? key.slice(sep + 1) : key;
                    await MidiAccompanimentSynth._loadOneSample(audioContext, instrument, noteName);
                }
            };
            await Promise.all(Array.from({ length: concurrency }, worker));
        }

        return MidiAccompanimentSynth._sampleCache;
    }

    /**
     * Inserts a decoded sample into the LRU-bounded cache.
     * @param {string} cacheKey
     * @param {AudioBuffer} buffer
     * @private
     */
    static _putSampleCache(cacheKey, buffer) {
        const cache = MidiAccompanimentSynth._sampleCache;
        if (cache.has(cacheKey)) cache.delete(cacheKey);
        cache.set(cacheKey, buffer);
        while (cache.size > MidiAccompanimentSynth._maxSampleCache) {
            const oldestKey = cache.keys().next().value;
            cache.delete(oldestKey);
        }
    }

    /**
     * Loads and decodes a single instrument note sample, trying MusyngKite first
     * and falling back to FluidR3_GM.
     * @param {BaseAudioContext} audioContext
     * @param {string} instrument - GM soundfont folder stem (e.g. 'string_ensemble_1')
     * @param {string} noteName - Note stem (e.g. 'C4')
     * @returns {Promise<AudioBuffer|null>}
     * @private
     */
    static async _loadOneSample(audioContext, instrument, noteName) {
        const cacheKey = `${instrument}:${noteName}`;
        if (MidiAccompanimentSynth._sampleCache.has(cacheKey)) {
            return MidiAccompanimentSynth._sampleCache.get(cacheKey);
        }
        if (MidiAccompanimentSynth._samplePromises.has(cacheKey)) {
            return MidiAccompanimentSynth._samplePromises.get(cacheKey);
        }

        const promise = (async () => {
            const urls = [
                `${MidiAccompanimentSynth.PRIMARY_SOUNDFONT_BASE}${instrument}-mp3/${noteName}.mp3`,
                `${MidiAccompanimentSynth.FALLBACK_SOUNDFONT_BASE}${instrument}-mp3/${noteName}.mp3`
            ];
            for (const url of urls) {
                try {
                    const resp = await fetch(url);
                    if (!resp.ok) continue;
                    const buf = await resp.arrayBuffer();
                    const decoded = await audioContext.decodeAudioData(buf);
                    MidiAccompanimentSynth._putSampleCache(cacheKey, decoded);
                    return decoded;
                } catch (e) {
                    // Try fallback soundfont
                }
            }
            console.warn(`[MidiAccompanimentSynth] Could not load sample for ${cacheKey}`);
            return null;
        })();

        MidiAccompanimentSynth._samplePromises.set(cacheKey, promise);
        try {
            return await promise;
        } finally {
            MidiAccompanimentSynth._samplePromises.delete(cacheKey);
        }
    }

    /**
     * Computes stereo pan (-1..+1) for a note using explicit CC10 pan if present,
     * otherwise tasteful ensemble staging by instrument family and pitch.
     * @param {Object} note
     * @param {Object} profile
     * @param {number} pitch
     * @param {boolean} isEnsemble
     * @returns {number}
     * @private
     */
    static _computeNotePan(note, profile, pitch, isEnsemble) {
        if (note.pan !== null && note.pan !== undefined) {
            return Math.max(-0.55, Math.min(0.55, note.pan * 0.55));
        }
        switch (profile.panMode) {
            case 'center':
                return 0.0;
            case 'keyboard': {
                const kb = Math.max(-0.24, Math.min(0.24, ((pitch - 28) / 68 - 0.5) * 0.48));
                return isEnsemble ? kb * 0.7 - 0.08 : kb;
            }
            case 'epiano':
                return Math.max(-0.28, Math.min(0.10, -0.12 + ((pitch - 48) / 48 - 0.5) * 0.16));
            case 'left_mid':
                return -0.18;
            case 'right_mid':
                return 0.20;
            case 'orchestra':
                return Math.max(-0.36, Math.min(0.36, ((pitch - 42) / 40 - 0.5) * 0.56));
            case 'wide':
                return Math.max(-0.34, Math.min(0.34, ((pitch - 48) / 36 - 0.5) * 0.52));
            default:
                return 0.0;
        }
    }

    /**
     * Renders a Standard MIDI File ArrayBuffer into a lush stereo AudioBuffer
     * (solo piano or multi-instrument GM ensemble) locked to the requested tempo
     * percentage, transposition, and target length.
     *
     * Uses direct Float32Array stereo synthesis + equal-power crossfade sustain
     * looping for sustained instruments + cross-coupled damped hall reverb
     * instead of OfflineAudioContext: ~40x faster on desktop & mobile, yields
     * periodically so UI stays smooth, and supports cooperative cancellation.
     *
     * @param {AudioContext} audioContext - Live AudioContext (used for sample decoding & sampleRate)
     * @param {ArrayBuffer} arrayBuffer - Raw .mid bytes
     * @param {Object} [options={}]
     * @param {number} [options.tempoPercent=100] - Tempo scale percentage
     * @param {number} [options.transposeSemitones=0] - Transposition in semitones
     * @param {number} [options.fineTuningCents=0] - Fine tuning offset in cents
     * @param {number|null} [options.targetDurationSec=null] - Exact buffer length to match abcjs synth
     * @param {number} [options.gain=0.88] - Master accompaniment gain
     * @param {Function|null} [options.shouldAbort=null] - Optional abort predicate checked between chunks
     * @returns {Promise<AudioBuffer|null>}
     */
    static async render(audioContext, arrayBuffer, options = {}) {
        const {
            tempoPercent = 100,
            transposeSemitones = 0,
            fineTuningCents = 0,
            targetDurationSec = null,
            gain = 0.88,
            shouldAbort = null
        } = options;

        const parsed = MidiAccompanimentSynth.parseMidi(arrayBuffer);
        const timeScale = 100 / (Math.max(25, Math.min(300, tempoPercent || 100)));
        const shift = Math.round(transposeSemitones || 0);
        const isEnsemble = parsed.instruments.length > 1;

        // Compute shifted pitches and gather unique `${instrument}:${noteName}` samples
        const sampleKeys = new Set();
        for (const n of parsed.notes) {
            const p = Math.max(21, Math.min(108, n.pitch + shift));
            const inst = n.instrument || 'acoustic_grand_piano';
            sampleKeys.add(`${inst}:${MidiAccompanimentSynth.midiToNoteName(p)}`);
        }

        const samples = await MidiAccompanimentSynth.loadInstrumentSamples(audioContext, sampleKeys);
        if (shouldAbort?.()) return null;

        const sr = audioContext.sampleRate || 44100;
        const scaledMidiDur = parsed.durationSec * timeScale;
        const renderDur = Math.max(
            0.5,
            targetDurationSec ? Math.max(targetDurationSec, scaledMidiDur + 0.5) : scaledMidiDur + 1.8
        );
        const renderFrames = Math.ceil(renderDur * sr);
        const out = audioContext.createBuffer(2, renderFrames, sr);
        const outL = out.getChannelData(0);
        const outR = out.getChannelData(1);

        const detuneRatio = Math.abs(fineTuningCents) > 0.1 ? Math.pow(2, fineTuningCents / 1200) : 1.0;
        const sampleTailFade = Math.max(1, Math.round(0.01 * sr));
        const twoPiOverSr = (2 * Math.PI) / sr;
        const halfPi = Math.PI * 0.5;

        // Pre-fetch channel data and loop points per loaded sample key
        const sampleChannels = new Map();
        for (const key of sampleKeys) {
            const buf = samples.get(key);
            if (!buf) continue;
            const ch0 = buf.getChannelData(0);
            const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
            const sLen = ch0.length;
            const sRate = buf.sampleRate || sr;
            // Steady-state sustain loop window (30%..72%) with equal-power crossfade
            const loopStart = Math.round(sLen * 0.30);
            const loopEnd = Math.round(sLen * 0.72);
            const loopSpan = Math.max(0, loopEnd - loopStart);
            const xfadeLen = Math.min(Math.round(sRate * 0.28), Math.floor(loopSpan * 0.35));
            const loopPeriod = Math.max(1, loopSpan - xfadeLen);
            const canLoop = sLen > sRate * 0.65 && xfadeLen >= 64 && loopPeriod > xfadeLen;
            sampleChannels.set(key, {
                ch0, ch1, len: sLen, rate: sRate,
                loopStart, loopEnd, xfadeLen, loopPeriod, canLoop
            });
        }

        // Cache instrument profiles by program number
        const profileCache = new Map();
        const getProfile = (prog) => {
            let prof = profileCache.get(prog);
            if (!prof) {
                prof = MidiAccompanimentSynth._getInstrumentProfile(prog);
                profileCache.set(prog, prof);
            }
            return prof;
        };

        let scheduledNotes = 0;
        let sliceStart = performance.now();
        const notes = parsed.notes;

        for (let idx = 0; idx < notes.length; idx++) {
            // Yield briefly every ~18ms so mobile scrolling/taps stay smooth and
            // rapid tune switches abort immediately
            if ((idx & 31) === 31 && performance.now() - sliceStart > 18) {
                if (shouldAbort?.()) return null;
                await new Promise(resolve => setTimeout(resolve, 0));
                if (shouldAbort?.()) return null;
                sliceStart = performance.now();
            }

            const n = notes[idx];
            const pitch = Math.max(21, Math.min(108, n.pitch + shift));
            const inst = n.instrument || 'acoustic_grand_piano';
            const sObj = sampleChannels.get(`${inst}:${MidiAccompanimentSynth.midiToNoteName(pitch)}`);
            if (!sObj) continue;

            const startIdx = Math.max(0, Math.round(n.startSec * timeScale * sr));
            if (startIdx >= renderFrames - 1) continue;

            const profile = getProfile(n.program || 0);
            const normVel = Math.max(0.05, Math.min(1.0, n.vel / 127));
            const velGain = Math.pow(normVel, profile.velExp) * (n.gainScale ?? 1.0) * (n.unaCorda ? 0.78 : 1.0);
            const noteAmp = velGain * 1.45 * profile.gain * gain;
            if (noteAmp <= 0.0002) continue;

            // Constant-power stereo staging
            const pan = MidiAccompanimentSynth._computeNotePan(n, profile, pitch, isEnsemble);
            const angle = (pan + 1) * (Math.PI * 0.25);
            const gL = noteAmp * Math.cos(angle);
            const gR = noteAmp * Math.sin(angle);

            // Velocity-coupled warmth lowpass
            const effVel = n.unaCorda ? normVel * 0.65 : normVel;
            let fc;
            if (profile.family === 'piano') {
                fc = effVel < 0.36 ? 2600 : (effVel < 0.56 ? 5000 : (effVel < 0.76 ? 9000 : 18000));
            } else {
                fc = profile.cutoffMin + (profile.cutoffMax - profile.cutoffMin) * effVel;
            }
            const useFilter = fc < 16000;
            const alpha = useFilter ? (1 - Math.exp(-twoPiOverSr * fc)) : 1.0;
            const oneMinusA = 1 - alpha;

            const step = (sObj.rate / sr) * detuneRatio;
            const maxSampleOut = Math.floor((sObj.len - 1) / step);
            if (maxSampleOut <= 1) continue;

            const atkSamples = Math.max(1, Math.round(profile.attackSec * sr));
            const minHoldSamples = Math.max(1, Math.round(profile.minHoldSec * sr));
            const rawEndIdx = Math.round(n.endSec * timeScale * sr);
            const endIdx = Math.min(renderFrames, Math.max(startIdx + minHoldSamples, rawEndIdx));
            const relSec = profile.family === 'piano'
                ? Math.min(0.22, 0.11 + (1 - Math.min(1, (pitch - 21) / 87)) * 0.10)
                : profile.releaseSec;
            const relSamples = Math.max(1, Math.round(relSec * sr));

            const useLoop = profile.sustainLoop && sObj.canLoop && (endIdx + relSamples - startIdx) > Math.floor((sObj.loopEnd - sObj.xfadeLen) / step);
            const stopIdx = useLoop
                ? Math.min(renderFrames, endIdx + relSamples)
                : Math.min(renderFrames, startIdx + maxSampleOut, endIdx + relSamples);
            if (stopIdx <= startIdx) continue;

            const atkEnd = Math.min(stopIdx, startIdx + atkSamples);
            const relStart = Math.min(stopIdx, endIdx);
            const sampleEndFadeStart = useLoop
                ? stopIdx
                : Math.max(startIdx, startIdx + maxSampleOut - sampleTailFade);
            const sL = sObj.ch0;
            const sR = sObj.ch1;

            if (useLoop) {
                // Sustained instrument path with equal-power crossfade looping
                const loopStart = sObj.loopStart;
                const xfadeStart = sObj.loopEnd - sObj.xfadeLen;
                const xfadeLen = sObj.xfadeLen;
                const period = sObj.loopPeriod;
                const invXfade = halfPi / xfadeLen;
                let lpL = 0;
                let lpR = 0;
                let pos = 0;
                const isUnitStep = Math.abs(step - 1.0) < 1e-6;

                for (let i = startIdx, j = 0; i < stopIdx; i++, j++, pos += step) {
                    let xL, xR;
                    if (pos < xfadeStart) {
                        if (isUnitStep) {
                            xL = sL[j];
                            xR = sR[j];
                        } else {
                            const k = pos | 0;
                            const frac = pos - k;
                            const k1 = k + 1 < sObj.len ? k + 1 : k;
                            xL = sL[k] + (sL[k1] - sL[k]) * frac;
                            xR = sR[k] + (sR[k1] - sR[k]) * frac;
                        }
                    } else {
                        const u = (pos - xfadeStart) % period;
                        if (u < xfadeLen) {
                            const pA = xfadeStart + u;
                            const pB = loopStart + u;
                            const kA = pA | 0;
                            const kB = pB | 0;
                            const fA = pA - kA;
                            const fB = pB - kB;
                            const kA1 = kA + 1 < sObj.len ? kA + 1 : kA;
                            const kB1 = kB + 1 < sObj.len ? kB + 1 : kB;
                            const aL = sL[kA] + (sL[kA1] - sL[kA]) * fA;
                            const aR = sR[kA] + (sR[kA1] - sR[kA]) * fA;
                            const bL = sL[kB] + (sL[kB1] - sL[kB]) * fB;
                            const bR = sR[kB] + (sR[kB1] - sR[kB]) * fB;
                            const theta = u * invXfade;
                            const wA = Math.cos(theta);
                            const wB = Math.sin(theta);
                            xL = aL * wA + bL * wB;
                            xR = aR * wA + bR * wB;
                        } else {
                            const pB = loopStart + u;
                            const kB = pB | 0;
                            const fB = pB - kB;
                            const kB1 = kB + 1 < sObj.len ? kB + 1 : kB;
                            xL = sL[kB] + (sL[kB1] - sL[kB]) * fB;
                            xR = sR[kB] + (sR[kB1] - sR[kB]) * fB;
                        }
                    }

                    if (useFilter) {
                        lpL = lpL * oneMinusA + xL * alpha;
                        lpR = lpR * oneMinusA + xR * alpha;
                        xL = lpL;
                        xR = lpR;
                    }
                    let e = 1.0;
                    if (i < atkEnd) {
                        // Gentle smooth attack ramp for bowed/pad instruments
                        const at = (j + 1) / atkSamples;
                        e = at * (2 - at);
                    } else if (i >= relStart) {
                        const t = 1 - (i - relStart) / relSamples;
                        e = t > 0 ? t * t : 0;
                    }
                    outL[i] += xL * gL * e;
                    outR[i] += xR * gR * e;
                }
            } else if (Math.abs(step - 1.0) < 1e-6) {
                // Fast path: 1:1 sample rate, no fine-tuning detune, non-looped
                if (!useFilter) {
                    let i = startIdx;
                    let j = 0;
                    for (; i < atkEnd; i++, j++) {
                        const e = (j + 1) / atkSamples;
                        outL[i] += sL[j] * gL * e;
                        outR[i] += sR[j] * gR * e;
                    }
                    const flatEnd = Math.min(relStart, sampleEndFadeStart);
                    for (; i < flatEnd; i++, j++) {
                        outL[i] += sL[j] * gL;
                        outR[i] += sR[j] * gR;
                    }
                    for (; i < stopIdx; i++, j++) {
                        let e = 1.0;
                        if (i >= relStart) {
                            const t = 1 - (i - relStart) / relSamples;
                            e = t > 0 ? t * t * t : 0;
                        }
                        if (i >= sampleEndFadeStart) {
                            e *= Math.max(0, (startIdx + maxSampleOut - i) / sampleTailFade);
                        }
                        outL[i] += sL[j] * gL * e;
                        outR[i] += sR[j] * gR * e;
                    }
                } else {
                    let lpL = 0;
                    let lpR = 0;
                    for (let i = startIdx, j = 0; i < stopIdx; i++, j++) {
                        lpL = lpL * oneMinusA + sL[j] * alpha;
                        lpR = lpR * oneMinusA + sR[j] * alpha;
                        let e = 1.0;
                        if (i < atkEnd) {
                            e = (j + 1) / atkSamples;
                        } else if (i >= relStart) {
                            const t = 1 - (i - relStart) / relSamples;
                            e = t > 0 ? t * t * t : 0;
                        }
                        if (i >= sampleEndFadeStart) {
                            e *= Math.max(0, (startIdx + maxSampleOut - i) / sampleTailFade);
                        }
                        outL[i] += lpL * gL * e;
                        outR[i] += lpR * gR * e;
                    }
                }
            } else {
                // Linear-interpolated resampling path (fine tuning detune or sample-rate mismatch)
                let lpL = 0;
                let lpR = 0;
                let pos = 0;
                for (let i = startIdx, j = 0; i < stopIdx; i++, j++, pos += step) {
                    const k = pos | 0;
                    const frac = pos - k;
                    const k1 = k + 1 < sObj.len ? k + 1 : k;
                    let xL = sL[k] + (sL[k1] - sL[k]) * frac;
                    let xR = sR[k] + (sR[k1] - sR[k]) * frac;
                    if (useFilter) {
                        lpL = lpL * oneMinusA + xL * alpha;
                        lpR = lpR * oneMinusA + xR * alpha;
                        xL = lpL;
                        xR = lpR;
                    }
                    let e = 1.0;
                    if (i < atkEnd) {
                        e = (j + 1) / atkSamples;
                    } else if (i >= relStart) {
                        const t = 1 - (i - relStart) / relSamples;
                        e = t > 0 ? t * t * t : 0;
                    }
                    if (i >= sampleEndFadeStart) {
                        e *= Math.max(0, (startIdx + maxSampleOut - i) / sampleTailFade);
                    }
                    outL[i] += xL * gL * e;
                    outR[i] += xR * gR * e;
                }
            }
            scheduledNotes++;
        }

        // If samples failed to load (e.g. offline without soundfont cache),
        // throw so BackingSourceManager falls back to abcjs instead of caching silence!
        if (notes.length > 0 && scheduledNotes === 0) {
            throw new Error('MIDI soundfont samples unavailable (offline or load failed)');
        }
        if (shouldAbort?.()) return null;

        // Warm stereo recital-hall reverb (2 cross-coupled damped delay loops,
        // identical topology to the Web Audio graph: 37/53/71/89ms, 3.4kHz damping)
        const dL = new Float32Array(Math.max(1, Math.round(0.037 * sr)));
        const dR = new Float32Array(Math.max(1, Math.round(0.053 * sr)));
        const dL2 = new Float32Array(Math.max(1, Math.round(0.071 * sr)));
        const dR2 = new Float32Array(Math.max(1, Math.round(0.089 * sr)));
        const n1 = dL.length;
        const n2 = dR.length;
        const n3 = dL2.length;
        const n4 = dR2.length;
        let p1 = 0;
        let p2 = 0;
        let p3 = 0;
        let p4 = 0;

        const revAlpha = 1 - Math.exp(-twoPiOverSr * 3400);
        const revOneMinus = 1 - revAlpha;
        let rfL = 0;
        let rfR = 0;

        for (let i = 0; i < renderFrames; i++) {
            const dryL = outL[i];
            const dryR = outR[i];
            rfL = rfL * revOneMinus + dryL * 0.22 * revAlpha;
            rfR = rfR * revOneMinus + dryR * 0.22 * revAlpha;

            const yL = dL[p1];
            const yR = dR[p2];
            const yL2 = dL2[p3];
            const yR2 = dR2[p4];

            dL[p1] = rfL + yL2 * 0.36;
            dR[p2] = rfR + yR2 * 0.35;
            dL2[p3] = yR * 0.42;
            dR2[p4] = yL * 0.44;

            if (++p1 === n1) p1 = 0;
            if (++p2 === n2) p2 = 0;
            if (++p3 === n3) p3 = 0;
            if (++p4 === n4) p4 = 0;

            outL[i] = dryL * 0.88 + yL + yL2;
            outR[i] = dryR * 0.88 + yR + yR2;
        }

        // Trim/pad to exact targetDurationSec if explicitly requested
        let finalBuf = out;
        if (targetDurationSec && targetDurationSec > 0) {
            const targetFrames = Math.ceil(targetDurationSec * sr);
            if (out.length !== targetFrames) {
                const trimmed = audioContext.createBuffer(2, targetFrames, sr);
                const copyLen = Math.min(out.length, targetFrames);
                trimmed.getChannelData(0).set(outL.subarray(0, copyLen));
                trimmed.getChannelData(1).set(outR.subarray(0, copyLen));
                finalBuf = trimmed;
            }
        }

        // Normalize rendered stereo piano cleanly into a musical listening range
        // while preserving 100% of internal pp..ff dynamic contrast
        MidiAccompanimentSynth._normalizeMusical(finalBuf, 0.78);
        return finalBuf;
    }

    /**
     * Normalizes the rendered stereo buffer so its peak sits at `targetPeak`
     * (capped at +24 dB gain boost for near-silent inputs), preserving full
     * internal pp..ff dynamic range and preventing digital clipping.
     * @param {AudioBuffer} buffer
     * @param {number} targetPeak
     * @private
     */
    static _normalizeMusical(buffer, targetPeak = 0.78) {
        let peak = 0;
        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
            const data = buffer.getChannelData(ch);
            for (let i = 0; i < data.length; i++) {
                const a = Math.abs(data[i]);
                if (a > peak) peak = a;
            }
        }
        if (peak < 1e-6) return;

        const scale = Math.min(16.0, targetPeak / peak);
        if (Math.abs(scale - 1.0) < 0.02) return;

        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
            const data = buffer.getChannelData(ch);
            for (let i = 0; i < data.length; i++) {
                data[i] *= scale;
            }
        }
    }
}
