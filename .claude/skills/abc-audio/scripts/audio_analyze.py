#!/usr/bin/env python3
"""Global audio analysis for ABC transcription (stdlib + numpy only).

Estimates:
  1. Concert tuning offset (A4 in Hz / cents from 440 Hz)
  2. Global pitch-class & bass chroma histograms (optionally per time window)
  3. Tempo via log-compressed spectral flux autocorrelation
  4. Fine BPM + beat-1 phase comb-filter search over a chosen BPM band

Usage:
  py audio_analyze.py part1_mono.wav
  py audio_analyze.py part1_mono.wav --window 6:33 --window 34:94 --bpm-range 140:165 --tempo-window 34:86
"""

import argparse
import wave
import numpy as np

NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def load_mono_wav(path):
    with wave.open(path, 'rb') as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if sw != 2:
        raise ValueError(f"Expected 16-bit PCM WAV, got {sw*8}-bit; convert with ffmpeg -ac 1 -ar 44100")
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return sr, x


def estimate_tuning(x, sr):
    win_len = 16384
    hop = max(1, int(sr * 0.10))
    freqs = np.fft.rfftfreq(win_len, 1.0 / sr)
    win = np.hanning(win_len)
    mask = (freqs >= 200.0) & (freqs <= 2000.0)
    f_sub = freqs[mask]
    midi_sub = 69.0 + 12.0 * np.log2(f_sub / 440.0)
    cents_sub = np.clip(np.round((midi_sub - np.round(midi_sub)) * 100).astype(int) + 50, 0, 99)

    cent_hist = np.zeros(100)
    for start in range(0, len(x) - win_len, hop):
        mag = np.abs(np.fft.rfft(x[start:start + win_len] * win))[mask]
        if mag.size < 3:
            continue
        p95 = np.percentile(mag, 95)
        peaks = (mag[1:-1] > mag[:-2]) & (mag[1:-1] > mag[2:]) & (mag[1:-1] > p95)
        for i in np.where(peaks)[0] + 1:
            cent_hist[cents_sub[i]] += mag[i]

    best_cent = int(np.argmax(cent_hist)) - 50
    a4 = 440.0 * (2.0 ** (best_cent / 1200.0))
    return best_cent, a4


def compute_midi_spec(x, sr, a4, hop_ms=50, midi_min=28, midi_max=96):
    hop = max(1, int(sr * hop_ms / 1000.0))
    n_fft = 16384
    win = np.hanning(n_fft)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    bins = []
    for m in range(midi_min, midi_max + 1):
        f0 = a4 * (2.0 ** ((m - 69) / 12.0))
        fl = f0 * (2.0 ** (-0.4 / 12.0))
        fh = f0 * (2.0 ** (0.4 / 12.0))
        bins.append(np.where((freqs >= fl) & (freqs <= fh))[0])

    times, rows = [], []
    for start in range(0, len(x) - n_fft, hop):
        times.append((start + n_fft / 2) / sr)
        mag = np.abs(np.fft.rfft(x[start:start + n_fft] * win))
        rows.append([float(np.max(mag[b])) if len(b) else 0.0 for b in bins])
    return np.array(times), np.array(rows), midi_min


def pc_hist(times, spec, midi_min, t0, t1, m_lo=36, m_hi=90):
    mask = (times >= t0) & (times <= t1)
    if not np.any(mask):
        return "(empty window)"
    sub = spec[mask, m_lo - midi_min:m_hi - midi_min + 1]
    pc = np.zeros(12)
    for j in range(sub.shape[1]):
        pc[(m_lo + j) % 12] += np.sum(sub[:, j])
    mx = pc.max()
    if mx > 0:
        pc /= mx
    order = np.argsort(-pc)
    return ", ".join(f"{NOTE_NAMES[k]}:{pc[k]:.2f}" for k in order[:8])


def tempo_autocorr(times, spec, t0, t1, hop_ms=50):
    flux = np.maximum(0.0, np.diff(np.log1p(spec * 20.0), axis=0)).sum(axis=1)
    mask = (times[:-1] >= t0) & (times[:-1] <= t1)
    f = flux[mask]
    if f.size < 20:
        return []
    f = f - np.mean(f)
    ac = np.correlate(f, f, mode='full')[len(f) - 1:]
    if ac[0] <= 0:
        return []
    ac /= ac[0]
    fps = 1000.0 / hop_ms
    lo, hi = int(0.25 * fps), min(len(ac) - 2, int(2.2 * fps))
    peaks = [l for l in range(lo, hi) if ac[l] > ac[l - 1] and ac[l] > ac[l + 1]]
    peaks.sort(key=lambda l: -ac[l])
    return [(l / fps, 60.0 / (l / fps), float(ac[l])) for l in peaks[:10]]


def comb_beat_grid(x, sr, t0, t1, bpm_lo, bpm_hi):
    hop = max(1, int(sr * 0.010))
    n_fft = 4096
    win = np.hanning(n_fft)
    s0 = max(0, int(t0 * sr))
    s1 = min(len(x), int(t1 * sr))
    mags, ts = [], []
    for pos in range(s0, s1 - n_fft, hop):
        mags.append(np.abs(np.fft.rfft(x[pos:pos + n_fft] * win))[:512])
        ts.append((pos + n_fft / 2) / sr)
    if len(mags) < 10:
        return []
    mags = np.array(mags)
    ts = np.array(ts)
    flux = np.maximum(0.0, np.diff(np.log1p(mags * 50.0), axis=0)).sum(axis=1)
    tf = ts[1:]
    dt_step = tf[1] - tf[0]

    best = []
    n_bpms = max(20, int((bpm_hi - bpm_lo) * 20) + 1)
    for bpm in np.linspace(bpm_lo, bpm_hi, n_bpms):
        period = 60.0 / bpm
        for ph in np.linspace(0.0, period, 40, endpoint=False):
            n_beats = int((t1 - t0) / period)
            if n_beats < 4:
                continue
            bt = t0 + ph + np.arange(n_beats) * period
            idx = np.round((bt - tf[0]) / dt_step).astype(int)
            idx = idx[(idx >= 0) & (idx < len(flux))]
            if idx.size:
                best.append((float(np.mean(flux[idx])), float(bpm), float(t0 + ph)))
    best.sort(reverse=True)
    return best[:8]


def parse_range(s):
    a, b = s.split(':')
    return float(a), float(b)


def main():
    ap = argparse.ArgumentParser(description="Global tuning, chroma, and tempo analysis for audio transcription.")
    ap.add_argument("wav", help="Path to 16-bit PCM WAV file")
    ap.add_argument("--window", action="append", default=[],
                    help="Time window start:end in seconds for chroma summary (repeatable)")
    ap.add_argument("--tempo-window", default=None,
                    help="Time window start:end in seconds for tempo/beat analysis (defaults to full file)")
    ap.add_argument("--bpm-range", default=None,
                    help="Fine comb-filter BPM search band lo:hi (e.g. 140:165)")
    args = ap.parse_args()

    sr, x = load_mono_wav(args.wav)
    dur = len(x) / sr
    print(f"File: {args.wav}  SR={sr} Hz  duration={dur:.2f}s")

    cents, a4 = estimate_tuning(x, sr)
    print(f"Estimated tuning: {cents:+d} cents (A4 = {a4:.2f} Hz)")

    times, spec, midi_min = compute_midi_spec(x, sr, a4)
    windows = [parse_range(w) for w in args.window] or [(0.0, dur)]
    print("\n=== Pitch-Class & Bass Chroma ===")
    for t0, t1 in windows:
        print(f"[{t0:.1f}s - {t1:.1f}s] full (C2-F#6): {pc_hist(times, spec, midi_min, t0, t1, 36, 90)}")
        print(f"[{t0:.1f}s - {t1:.1f}s] bass (C2-G3) : {pc_hist(times, spec, midi_min, t0, t1, 36, 55)}")

    tt0, tt1 = parse_range(args.tempo_window) if args.tempo_window else (0.0, dur)
    print(f"\n=== Spectral-Flux Autocorrelation ({tt0:.1f}s - {tt1:.1f}s) ===")
    for sec, bpm, ac in tempo_autocorr(times, spec, tt0, tt1):
        print(f"  lag={sec:.3f}s ({bpm:6.1f} BPM)  ac={ac:.3f}")

    if args.bpm_range:
        blo, bhi = parse_range(args.bpm_range)
        print(f"\n=== Fine Comb-Filter Beat Grid ({blo:.1f}-{bhi:.1f} BPM, {tt0:.1f}s-{tt1:.1f}s) ===")
        for score, bpm, first_beat in comb_beat_grid(x, sr, tt0, tt1, blo, bhi):
            print(f"  BPM={bpm:6.2f} (beat={60.0/bpm:.4f}s)  first_beat={first_beat:.3f}s  score={score:.2f}")


if __name__ == "__main__":
    main()
