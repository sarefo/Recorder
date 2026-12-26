#!/usr/bin/env python3
"""Beat- and sub-beat-aligned pitch & chord grid dumper (stdlib + numpy only).

Samples the interior 60% of each slot (skipping first 20% and last 15%) to avoid
transient and reverb smear across note boundaries. Prints for every slot:
  - Best major/minor triad match (with a small bass-root bonus)
  - Strongest bass pitch (MIDI 33-55)
  - Highest prominent peaks in melody register (MIDI 60-88)
  - Harmonic-salience melody candidates (suppressing 2nd harmonics of lower octaves)
  - Top 4 raw pitch classes

Usage:
  py audio_grid.py part1_mono.wav --a4 441.53 --start 34.72 --bar 1.58 --bars 4 --subdiv 8
"""

import argparse
import wave
import numpy as np

NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def mname(m):
    return f"{NOTE_NAMES[m % 12]}{m // 12 - 1}"


def load_mono_wav(path):
    with wave.open(path, 'rb') as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        raw = wf.readframes(wf.getnframes())
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return sr, x


def pitch_matrix(x, sr, a4, t0, t1, n_fft=4096, hop_s=0.015):
    hop = max(1, int(sr * hop_s))
    win = np.hanning(n_fft)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    m_min, m_max = 31, 96
    bins = []
    for m in range(m_min, m_max + 1):
        f0 = a4 * (2.0 ** ((m - 69) / 12.0))
        fl = f0 * (2.0 ** (-0.35 / 12.0))
        fh = f0 * (2.0 ** (0.35 / 12.0))
        bins.append(np.where((freqs >= fl) & (freqs <= fh))[0])
    s0 = max(0, int(t0 * sr) - n_fft // 2)
    s1 = min(len(x), int(t1 * sr) + n_fft // 2)
    ts, mat = [], []
    for pos in range(s0, s1 - n_fft, hop):
        t = (pos + n_fft / 2) / sr
        mag = np.abs(np.fft.rfft(x[pos:pos + n_fft] * win))
        rows = [float(np.max(mag[b])) if len(b) else 0.0 for b in bins]
        ts.append(t)
        mat.append(rows)
    return np.array(ts), np.array(mat), m_min


def dump_grid(x, sr, a4, t_start, bar_dur, n_bars, subdiv=8, mel_lo=60, mel_hi=88, title="Section"):
    t_end = t_start + bar_dur * n_bars + 0.2
    ts, mat, m_min = pitch_matrix(x, sr, a4, t_start - 0.1, t_end)
    slot_dur = bar_dur / subdiv
    print(f"=== {title} (t0={t_start:.3f}s, bar={bar_dur:.3f}s, slot={slot_dur:.3f}s, A4={a4:.2f}Hz) ===")
    for b in range(n_bars):
        print(f"--- Bar {b + 1} (t={t_start + b * bar_dur:.2f}s) ---")
        for s in range(subdiv):
            ta = t_start + (b + s / subdiv) * bar_dur
            tb = ta + slot_dur
            tc0 = ta + 0.20 * slot_dur
            tc1 = tb - 0.15 * slot_dur
            mask = (ts >= tc0) & (ts <= tc1)
            if not np.any(mask):
                continue
            row = np.mean(mat[mask], axis=0)

            pc = np.zeros(12)
            for m in range(45, 89):
                pc[m % 12] += row[m - m_min]
            pc /= (pc.max() + 1e-9)

            bsl = row[33 - m_min:56 - m_min]
            bm = 33 + int(np.argmax(bsl))
            chords = []
            for r in range(12):
                bonus = 0.20 if r == (bm % 12) else 0.0
                maj = pc[r] + 0.85 * pc[(r + 4) % 12] + 0.85 * pc[(r + 7) % 12] + bonus
                min_ = pc[r] + 0.85 * pc[(r + 3) % 12] + 0.85 * pc[(r + 7) % 12] + bonus
                chords.append((maj, NOTE_NAMES[r]))
                chords.append((min_, NOTE_NAMES[r] + 'm'))
            chords.sort(reverse=True)

            sal = []
            for m in range(mel_lo, min(mel_hi, 87)):
                v0 = row[m - m_min]
                v1 = row[m + 12 - m_min] if m + 12 <= 96 else 0.0
                below = row[m - 12 - m_min] if m - 12 >= m_min else 0.0
                score = v0 + 0.45 * v1
                if below > 1.3 * v0:
                    score *= 0.55
                sal.append((score, m))
            sal.sort(reverse=True)
            sal_str = " ".join(mname(m) for _, m in sal[:4])

            sl = row[mel_lo - m_min:mel_hi - m_min + 1]
            mx = np.max(sl) + 1e-9
            prom = [
                m for m in range(mel_lo, mel_hi + 1)
                if row[m - m_min] > 0.40 * mx
                and row[m - m_min] >= row[m - 1 - m_min]
                and (m + 1 - m_min >= len(row) or row[m - m_min] >= row[m + 1 - m_min])
            ]
            prom_str = " ".join(mname(m) for m in prom[-3:])
            pc_top = " ".join(f"{NOTE_NAMES[k]}:{pc[k]:.1f}" for k in np.argsort(-pc)[:4])

            lbl = f"{s // 2 + 1}{'.' if s % 2 == 0 else '+'}" if subdiv == 8 else f"{s + 1:2d}"
            print(f"  {lbl:2s} ({ta:6.2f}s) | {chords[0][1]:3s}/{chords[1][1]:3s} | "
                  f"bass:{mname(bm):3s} | top:{prom_str:14s} | sal:{sal_str:16s} | {pc_top}")


def main():
    ap = argparse.ArgumentParser(description="Dump beat/sub-beat pitch and chord grid from a WAV file.")
    ap.add_argument("wav", help="Path to 16-bit PCM WAV file")
    ap.add_argument("--a4", type=float, default=440.0, help="Calibrated A4 frequency in Hz (default 440)")
    ap.add_argument("--start", type=float, required=True, help="Bar 1 start time in seconds")
    ap.add_argument("--bar", type=float, required=True, help="Bar duration in seconds")
    ap.add_argument("--bars", type=int, default=4, help="Number of bars to dump")
    ap.add_argument("--subdiv", type=int, default=8, help="Slots per bar (8 for 4/4 eighths, 6 for 6/8 or 3/4)")
    ap.add_argument("--mel-range", default="60:88", help="Melody MIDI range lo:hi (default 60:88 = C4-E6)")
    ap.add_argument("--title", default="Section", help="Heading label")
    args = ap.parse_args()

    lo, hi = (int(v) for v in args.mel_range.split(':'))
    sr, x = load_mono_wav(args.wav)
    dump_grid(x, sr, args.a4, args.start, args.bar, args.bars, args.subdiv, lo, hi, args.title)


if __name__ == "__main__":
    main()
