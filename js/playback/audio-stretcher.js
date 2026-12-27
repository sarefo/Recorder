/**
 * Pure-JS pitch-preserving time-stretcher and pitch-shifter for baked AudioBuffers.
 *
 * Uses stereo phase-locked WSOLA (Waveform Similarity Overlap-Add) with a
 * periodic Hann window for smooth, artifact-free time stretching on piano and
 * acoustic backing tracks, paired with Catmull-Rom cubic resampling when
 * transposition is requested. Zero external dependencies.
 */
class AudioStretcher {
    /**
     * Transforms an AudioBuffer to match a target playback tempo and optional
     * semitone transposition without altering the unaffected dimension.
     *
     * Fast path: returns the original buffer untouched at 100% tempo and 0 shift.
     *
     * @param {BaseAudioContext} audioContext - AudioContext for creating output buffer
     * @param {AudioBuffer} inputBuffer - Source decoded audio buffer
     * @param {number} [tempoPercent=100] - Playback speed percentage (e.g. 80 = slower)
     * @param {number} [semitoneShift=0] - Pitch shift in semitones (can be fractional for cents)
     * @returns {AudioBuffer} Processed stereo/mono AudioBuffer
     */
    static stretch(audioContext, inputBuffer, tempoPercent = 100, semitoneShift = 0) {
        if (!inputBuffer) return inputBuffer;

        const safeTempo = Math.max(25, Math.min(300, Number(tempoPercent) || 100));
        const safeShift = Number(semitoneShift) || 0;

        // Fast path: exact original speed and pitch
        if (Math.abs(safeTempo - 100) < 0.05 && Math.abs(safeShift) < 0.01) {
            return inputBuffer;
        }

        const sampleRate = inputBuffer.sampleRate;
        const numChannels = inputBuffer.numberOfChannels;
        const origLength = inputBuffer.length;

        // Extract channel data arrays
        let channels = [];
        for (let ch = 0; ch < numChannels; ch++) {
            channels.push(inputBuffer.getChannelData(ch));
        }

        // Step 1: If pitch shifting, resample first (shifts pitch by pitchRatio
        // and temporarily scales length by 1 / pitchRatio)
        if (Math.abs(safeShift) >= 0.01) {
            const pitchRatio = Math.pow(2, safeShift / 12);
            channels = channels.map(chData => AudioStretcher._resampleCubic(chData, pitchRatio));
        }

        // Step 2: WSOLA time-stretch to the exact target musical duration
        const targetLength = Math.max(1, Math.round(origLength * (100 / safeTempo)));
        const curLength = channels[0].length;

        let outChannels;
        if (Math.abs(targetLength - curLength) <= 2) {
            outChannels = channels;
        } else {
            outChannels = AudioStretcher._wsola(channels, targetLength, sampleRate);
        }

        const outBuffer = audioContext.createBuffer(numChannels, outChannels[0].length, sampleRate);
        for (let ch = 0; ch < numChannels; ch++) {
            outBuffer.copyToChannel(outChannels[ch], ch);
        }
        return outBuffer;
    }

    /**
     * Resamples a mono Float32Array by `ratio` (>1 raises pitch and shortens
     * duration; <1 lowers pitch and lengthens duration) using Catmull-Rom
     * cubic interpolation.
     *
     * @param {Float32Array} input
     * @param {number} ratio
     * @returns {Float32Array}
     * @private
     */
    static _resampleCubic(input, ratio) {
        const inLen = input.length;
        const outLen = Math.max(1, Math.round(inLen / ratio));
        const output = new Float32Array(outLen);

        for (let i = 0; i < outLen; i++) {
            const pos = i * ratio;
            const idx = Math.floor(pos);
            const frac = pos - idx;

            const y0 = input[idx > 0 ? idx - 1 : 0];
            const y1 = input[idx < inLen ? idx : inLen - 1];
            const y2 = input[idx + 1 < inLen ? idx + 1 : inLen - 1];
            const y3 = input[idx + 2 < inLen ? idx + 2 : inLen - 1];

            // Catmull-Rom spline
            const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
            const a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
            const a2 = -0.5 * y0 + 0.5 * y2;
            const a3 = y1;

            output[i] = ((a0 * frac + a1) * frac + a2) * frac + a3;
        }

        return output;
    }

    /**
     * Stereo phase-locked WSOLA time-stretching.
     *
     * Computes optimal waveform alignment once per grain on the mono mix so
     * stereo channels remain strictly phase-coherent.
     *
     * @param {Float32Array[]} channels - Input channels (all same length)
     * @param {number} targetLength - Desired output length in samples
     * @param {number} sampleRate - Audio sample rate
     * @returns {Float32Array[]} Stretched channels of length `targetLength`
     * @private
     */
    static _wsola(channels, targetLength, sampleRate) {
        const numChannels = channels.length;
        const inLen = channels[0].length;

        // 44 ms grain window (even length) with 50% overlap (22 ms hop)
        let winSize = Math.round(sampleRate * 0.044);
        if (winSize % 2 !== 0) winSize++;
        winSize = Math.max(256, Math.min(winSize, Math.floor(inLen / 2) * 2));
        if (winSize < 16) {
            return channels.map(ch => AudioStretcher._resampleCubic(ch, inLen / targetLength));
        }

        const hopOut = winSize >> 1;
        const searchRadius = Math.min(Math.round(sampleRate * 0.012), hopOut);

        // Periodic Hann window: 50% overlap sums to 1.0 everywhere
        const hann = new Float32Array(winSize);
        const twoPiOverN = (2 * Math.PI) / winSize;
        for (let i = 0; i < winSize; i++) {
            hann[i] = 0.5 * (1 - Math.cos(twoPiOverN * i));
        }

        // Build mono guide signal for fast phase-coherent cross-correlation
        let mono;
        if (numChannels === 1) {
            mono = channels[0];
        } else {
            mono = new Float32Array(inLen);
            const ch0 = channels[0];
            const ch1 = channels[1];
            for (let i = 0; i < inLen; i++) {
                mono[i] = 0.5 * (ch0[i] + ch1[i]);
            }
        }

        const outputs = [];
        for (let ch = 0; ch < numChannels; ch++) {
            outputs.push(new Float32Array(targetLength));
        }
        const norm = new Float32Array(targetLength);

        const stretchRatio = targetLength / inLen;
        // Stride for correlation search (4x speedup with negligible loss)
        const corrStep = sampleRate >= 32000 ? 4 : 2;
        const corrLen = hopOut;

        let outPos = 0;
        let prevInPos = 0;
        let firstFrame = true;

        while (outPos < targetLength) {
            const idealInPos = Math.round(outPos / stretchRatio);
            let bestInPos = Math.max(0, Math.min(inLen - winSize, idealInPos));

            if (!firstFrame) {
                // Natural continuation of the previous input frame
                const naturalPos = prevInPos + hopOut;
                if (naturalPos + corrLen <= inLen) {
                    const minCand = Math.max(0, idealInPos - searchRadius);
                    const maxCand = Math.min(inLen - winSize, idealInPos + searchRadius);

                    // Energy of natural continuation reference segment
                    let refEnergy = 1e-12;
                    for (let j = 0; j < corrLen; j += corrStep) {
                        const r = mono[naturalPos + j];
                        refEnergy += r * r;
                    }

                    let bestScore = -Infinity;
                    for (let cand = minCand; cand <= maxCand; cand += corrStep) {
                        let dot = 0;
                        let candEnergy = 1e-12;
                        for (let j = 0; j < corrLen; j += corrStep) {
                            const r = mono[naturalPos + j];
                            const c = mono[cand + j];
                            dot += r * c;
                            candEnergy += c * c;
                        }
                        const score = dot / Math.sqrt(refEnergy * candEnergy);
                        if (score > bestScore) {
                            bestScore = score;
                            bestInPos = cand;
                        }
                    }

                    // Fine-refine ±corrStep around coarse winner
                    const fineMin = Math.max(minCand, bestInPos - corrStep + 1);
                    const fineMax = Math.min(maxCand, bestInPos + corrStep - 1);
                    for (let cand = fineMin; cand <= fineMax; cand++) {
                        let dot = 0;
                        let candEnergy = 1e-12;
                        for (let j = 0; j < corrLen; j += corrStep) {
                            const r = mono[naturalPos + j];
                            const c = mono[cand + j];
                            dot += r * c;
                            candEnergy += c * c;
                        }
                        const score = dot / Math.sqrt(refEnergy * candEnergy);
                        if (score > bestScore) {
                            bestScore = score;
                            bestInPos = cand;
                        }
                    }
                }
            }

            // Overlap-add chosen grain across all channels
            const writeLen = Math.min(winSize, targetLength - outPos, inLen - bestInPos);
            for (let ch = 0; ch < numChannels; ch++) {
                const src = channels[ch];
                const dst = outputs[ch];
                for (let i = 0; i < writeLen; i++) {
                    dst[outPos + i] += src[bestInPos + i] * hann[i];
                }
            }
            for (let i = 0; i < writeLen; i++) {
                norm[outPos + i] += hann[i];
            }

            prevInPos = bestInPos;
            firstFrame = false;
            outPos += hopOut;
        }

        // Normalize boundary regions where overlap sum < 1
        for (let i = 0; i < targetLength; i++) {
            const w = norm[i];
            if (w > 1e-4 && Math.abs(w - 1.0) > 1e-3) {
                const inv = 1.0 / w;
                for (let ch = 0; ch < numChannels; ch++) {
                    outputs[ch][i] *= inv;
                }
            }
        }

        return outputs;
    }
}
