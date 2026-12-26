#!/usr/bin/env python3
"""5ms-resolution chroma Viterbi forced alignment for exact rhythm & meter proof.

Given a known ordered sequence of chords (e.g. D,C,D,E,F,E,D,C,D or Dm,G,E,F)
and/or single pitch classes prefixed with 'n:' (e.g. n:G,n:F,n:E,n:D,n:E),
aligns the sequence against the audio at 5ms hop and prints exact start, end,
and duration of every event in seconds — plus its length in candidate rhythmic
grids so you can distinguish 4/4 (3:1 dotted) from 6/8 (2:1 triplet) or spot
tuplets objectively.

Usage:
  # Compare 4/4 (16 eighths) vs 6/8 (24 eighths) across a phrase ending on held D:
  py viterbi_align.py part1_mono.wav --a4 441.53 --start 34.70 --end 38.20 ^
      --seq D,C,D,E,F,E,D,C,D --span-grids 16,24

  # Express every event in eighths of a known bar duration (1.58s bar / 8):
  py viterbi_align.py part1_mono.wav --a4 441.53 --start 76.40 --end 79.20 ^
      --seq n:G,n:F,n:E,n:D,n:E,n:C,n:D,n:G,n:A --bar 1.58 --subdiv 8
"""

import argparse
import wave
import numpy as np

NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
ENHARMONIC = {'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#'}


def norm_pc(name):
    if name in ENHARMONIC:
        name = ENHARMONIC[name]
    return NOTE_NAMES.index(name)


def build_template(token):
    if token.startswith('n:'):
        v = np.zeros(12)
        v[norm_pc(token[2:])] = 1.0
        return v
    minor = token.endswith('m')
    root = norm_pc(token[:-1] if minor else token)
    v = np.zeros(12)
    v[root] = 1.0
    v[(root + (3 if minor else 4)) % 12] = 0.85
    v[(root + 7) % 12] = 0.85
    return v / np.linalg.norm(v)


def load_mono_wav(path):
    with wave.open(path, 'rb') as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        raw = wf.readframes(wf.getnframes())
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return sr, x


def viterbi_align(x, sr, a4, t0, t1, tokens, n_fft=2048, hop_ms=5.0):
    hop = max(1, int(sr * hop_ms / 1000.0))
    win = np.hanning(n_fft)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    bins_pc = [[] for _ in range(12)]
    for m in range(52, 88):
        f0 = a4 * (2.0 ** ((m - 69) / 12.0))
        fl = f0 * (2.0 ** (-0.4 / 12.0))
        fh = f0 * (2.0 ** (0.4 / 12.0))
        bins_pc[m % 12].extend(np.where((freqs >= fl) & (freqs <= fh))[0].tolist())
    bins_pc = [np.array(sorted(set(b)), dtype=int) for b in bins_pc]

    s0 = max(0, int(t0 * sr))
    s1 = min(len(x), int(t1 * sr))
    ts, C = [], []
    for pos in range(s0, s1 - n_fft, hop):
        mag = np.abs(np.fft.rfft(x[pos:pos + n_fft] * win))
        c = np.array([np.sqrt(np.sum(mag[b] ** 2)) if len(b) else 0.0 for b in bins_pc])
        n = np.linalg.norm(c)
        if n > 1e-9:
            c /= n
        ts.append((pos + n_fft / 2) / sr)
        C.append(c)
    ts, C = np.array(ts), np.array(C)

    tmpls = [build_template(tok) for tok in tokens]
    K, T = len(tokens), len(ts)
    scores = np.array([[float(np.dot(C[t], tmpls[k])) for k in range(K)] for t in range(T)])

    dp = np.full((T, K), -1e9)
    back = np.zeros((T, K), dtype=int)
    dp[0, 0] = scores[0, 0]
    for t in range(1, T):
        for k in range(K):
            stay = dp[t - 1, k]
            adv = dp[t - 1, k - 1] if k > 0 else -1e9
            if adv > stay:
                dp[t, k] = adv + scores[t, k]
                back[t, k] = 1
            else:
                dp[t, k] = stay + scores[t, k]
                back[t, k] = 0

    path = np.zeros(T, dtype=int)
    path[T - 1] = K - 1
    for t in range(T - 2, -1, -1):
        path[t] = path[t + 1] - back[t + 1, path[t + 1]]

    events = []
    for k in range(K):
        idx = np.where(path == k)[0]
        if idx.size == 0:
            events.append((tokens[k], float('nan'), float('nan'), 0.0))
        else:
            ta, tb = float(ts[idx[0]]), float(ts[idx[-1]])
            events.append((tokens[k], ta, tb, tb - ta))
    return events


def main():
    ap = argparse.ArgumentParser(description="5ms chroma Viterbi forced alignment for note/chord durations.")
    ap.add_argument("wav", help="Path to 16-bit PCM WAV file")
    ap.add_argument("--a4", type=float, default=440.0, help="Calibrated A4 frequency in Hz")
    ap.add_argument("--start", type=float, required=True, help="Start time in seconds")
    ap.add_argument("--end", type=float, required=True, help="End time in seconds")
    ap.add_argument("--seq", required=True,
                    help="Comma-separated chords (D,Am,Bb) or single notes (n:G,n:F#)")
    ap.add_argument("--span-grids", default=None,
                    help="Comma-separated total slot counts from first event to start of last event (e.g. 16,24)")
    ap.add_argument("--bar", type=float, default=None, help="Known bar duration in seconds")
    ap.add_argument("--subdiv", type=int, default=8, help="Slots per bar when --bar is given (default 8)")
    ap.add_argument("--label", default="Phrase", help="Section label")
    args = ap.parse_args()

    tokens = [t.strip() for t in args.seq.split(',') if t.strip()]
    sr, x = load_mono_wav(args.wav)
    events = viterbi_align(x, sr, args.a4, args.start, args.end, tokens)

    span = events[-1][1] - events[0][1] if len(events) >= 2 else events[0][3]
    print(f"=== {args.label} ({args.start:.2f}s - {args.end:.2f}s, span to final event = {span:.3f}s) ===")
    grids = [int(g) for g in args.span_grids.split(',')] if args.span_grids else []
    slot_sec = (args.bar / args.subdiv) if args.bar else None

    for i, (tok, ta, tb, dur) in enumerate(events):
        cols = []
        if i < len(events) - 1 and grids and span > 0:
            for g in grids:
                cols.append(f"in {g}: {dur / (span / g):4.2f}")
        if slot_sec:
            cols.append(f"slots({args.subdiv}/bar): {dur / slot_sec:4.2f}")
        extra = " | " + " | ".join(cols) if cols else ""
        if i == len(events) - 1 and grids:
            print(f"  {tok:5s} | starts at {ta:6.3f}s (tail dur={dur:.3f}s)")
        else:
            print(f"  {tok:5s} | {ta:6.3f}s .. {tb:6.3f}s | dur={dur:.3f}s{extra}")


if __name__ == "__main__":
    main()
