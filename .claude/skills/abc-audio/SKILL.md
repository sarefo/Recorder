---
name: abc-audio
description: Transcribe a tune (melody, meter/rhythm, and chords) into ABC notation directly from an audio recording (.mp3, .wav, .m4a, .flac) when no MIDI or sheet music exists — combining direct listening with pure-numpy spectral analysis, 5 ms Viterbi forced alignment, and closed-loop synthesis/MIDI-gap verification. Use whenever the user provides an audio file or recording to add to abc/.
---

# Transcribing an audio recording to ABC

`abc-new-tune` is the default when a MIDI, `**kern`, MusicXML, or readable score
exists. Use this skill when **only an audio recording is available** (for
example, a film cue or folk recording with no sheet music or MIDI). Still do a
quick search and check `abc/` for existing stubs first — *Flesh + Blood* already
had a rough pitch-only stub (`abc/film/flesh and blood.txt`) that gave a useful
starting hint.

Everything here runs on **zero ML dependencies** — just `ffmpeg`, Python
`numpy`, and `node` (with the cached `abcjs` bundle). You do not need `librosa`,
`scipy`, `demucs`, or `basic-pitch`.

## The core principle: listen for structure, measure for truth

Direct listening (`read_file` on audio) and DSP have opposite blind spots:

- **Direct listening is strong at:** song form, section boundaries, repeats and
  voltas, telling which voice is the melody vs. bass/countermelody, and judging
  whether a re-synthesized draft *feels* like the original.
- **Direct listening fails at:** exact pitches in chromatic/modal runs, exact
  concert pitch (recordings are often sharp or flat of A4=440 Hz), and meter
  traps (a `4/4` march with triplets can sound deceptively like `6/8` by ear).
- **DSP is strong at:** exact tuning offset, exact tempo and beat grid, objective
  note/chord duration ratios via Viterbi alignment, and catching silent `abcjs`
  MIDI playback bugs.

Always combine both. Never transcribe by ear alone, and never trust a raw
spectral grid without listening back to your re-synthesized ABC.

## 1. Slice and convert the source audio

Keep scratch audio inside your session scratch directory, not in the repo. Trim
the exact excerpt (with ~1–2 s margin) into **both** a compact MP3 (for
`read_file` listening) and a 16-bit mono 44.1 kHz WAV (for the Python scripts):

```bash
ffmpeg -y -i "source.mp3" -ss 00:00:00 -to 00:01:36 -c:a libmp3lame -b:a 192k part1.mp3
ffmpeg -y -i part1.mp3 -ac 1 -ar 44100 -sample_fmt s16 part1_mono.wav
```

Listen to the whole excerpt first with `read_file` (`AudioOptions`), then
re-listen to dense or tricky passages (bridges, ornaments, climaxes) in focused
**15–30 s windows** rather than relying on one full-length pass.

## 2. Calibrate tuning, key/mode, and tempo

Run `scripts/audio_analyze.py` on the mono WAV:

```bash
S=.claude/skills/abc-audio/scripts
py $S/audio_analyze.py part1_mono.wav \
  --window 6:33 --window 34:94 \
  --tempo-window 34:86 --bpm-range 140:165
```

What to read from it:

- **Global tuning (`A4` in Hz / cents):** Orchestral and vintage recordings are
  rarely tuned to exactly 440.0 Hz (*Flesh + Blood* sat at **A4 = 441.53 Hz**,
  +6 cents). Pass `--a4 <hz>` to all downstream scripts so pitch bins stay
  centered on the recording's true semitones instead of smearing across borders.
- **Full vs. bass pitch-class chroma:** Identifies the real tonal center and
  mode (e.g. D Dorian/modal with strong D/A bass pedal) and tells you immediately
  whether concert pitch fits the recorder's `C4–A5` range natively.
- **Tempo & beat grid:** Autocorrelation of log-compressed spectral flux finds
  the pulse and bar multiple; `--bpm-range` refines the exact BPM and beat-1
  phase via comb filtering.

## 3. Extract pitches and chords on a beat grid

Once you have the bar start time and bar duration for each section, dump a
sub-beat grid with `scripts/audio_grid.py`:

```bash
py $S/audio_grid.py part1_mono.wav --a4 441.53 \
  --start 34.72 --bar 1.56 --bars 4 --subdiv 8 --title "A1"
```

The script samples only the **interior 60%** of each slot (skipping the first
20% and last 15%) to avoid attack transients and reverb bleed across boundaries.
For every slot it prints:

- `triad1/triad2` — best major/minor triad matches (with a small bass-root bonus)
- `bass:` — strongest peak in `A1–G3` (MIDI 33–55)
- `top:` — highest prominent local peaks in melody register (`C4–E6`)
- `sal:` — harmonic-salience melody candidates (adds 0.45× the octave above and
  down-weights a pitch when the octave below is >1.3× stronger, keeping 2nd
  harmonics from masquerading as the tune)
- top 4 raw pitch classes

Cross-check ambiguous slots (woodwind turns, inner voices, brass stabs) by
listening to a tight 10–15 s window around that timestamp.

## 4. Prove the meter and rhythm with Viterbi alignment

**This is the single most important lesson from *Flesh + Blood*:** do **not**
guess `4/4` vs. `6/8` (or `3/4`) from vibe or a coarse grid, and do **not** trust
sub-beat onset-flux phase folding on thick orchestral recordings (reverb,
sustained brass, and snare rolls flatten the phase histogram to ~0.92–1.00 across
all bins).

Instead, once you know the **ordered sequence of chords or melody pitch classes**
in a phrase, run `scripts/viterbi_align.py` — 5 ms-resolution chroma Viterbi
forced alignment:

```bash
# Test 4/4 (16 eighths) vs 6/8 (24 eighths) on phrase A1 (chord sequence ending on held D):
py $S/viterbi_align.py part1_mono.wav --a4 441.53 \
  --start 34.70 --end 38.20 \
  --seq D,C,D,E,F,E,D,C,D --span-grids 16,24 --label "A1"

# Single-note melody alignment (prefix pitch classes with n:) on a known bar duration:
py $S/viterbi_align.py part1_mono.wav --a4 441.53 \
  --start 76.40 --end 79.20 \
  --seq n:G,n:F,n:E,n:D,n:E,n:C,n:D,n:G,n:A --bar 1.58 --subdiv 8 --label "Bridge"
```

Because Viterbi tracks harmonic/melodic state transitions rather than noisy
percussion attacks, it pins down every note's true duration to ~10–20 ms. Look at
the ratio between long and short notes:

- **Worked example (*Flesh + Blood*):** Pass 1 was written in `6/8`, which made
  the march feel like a bouncy jig (`oom-pah-pah`) and turned crisp `3:1` march
  figures into lazy `2:1` triplets. Viterbi alignment immediately settled it:
  - In **A1/A2**, the short notes (`C`, `E`, `C`) measured `0.15–0.20 s` against
    `0.50–0.60 s` long notes — **`~3:1`** (`d3 c d3 e` in `4/4`), **not** `2:1`
    (`d4 c2` in `6/8`).
  - In **B1/B2**, `A–G–F` measured `0.53 s, 0.53 s, 0.52 s` — three equal notes
    across one `1.58 s` `4/4` bar, proving they are genuine **half-note triplets
    `(3a4 g4 f4`** against a `4/4` march (the exact figure that had fooled the
    ear into `6/8`).

Run Viterbi alignment on at least one representative phrase per distinct section
**before** committing to a time signature.

## 5. Write the ABC, accompaniment feel, and avoid `abcjs` volta traps

Follow the normal repo conventions (`abc-new-tune` + `abc-chords`): `L:1/8`,
beaming by beat, repeat marks (`|: ... :|`) with voltas (`|1 ... :|2 ...`), and
an `N:` line citing the audio source and timestamp range.

### Match section feel with `%%MIDI gchord`

Default `abcjs` oom-pah accompaniment can fight the character of a piece. Set
`%%MIDI gchord` in the header and switch it mid-tune when the texture changes
(`abcjs 6.4.4` honors mid-tune `%%MIDI gchord` lines):

- Slow sustained prelude in `4/4`: `%%MIDI gchord bzzzbzzz` (broad half-note hits)
- Crisp `4/4` march allegro: `%%MIDI gchord bzczbzcz`

### Two silent `abcjs` barline/volta bugs that cause playback dropouts

Both of these **pass `check_abc.mjs` and `abc_loop_check.mjs` with zero
warnings**, yet make `abcjs` drop an entire bar or beat of chord accompaniment
(~0.8–1.05 s of dead air):

1. **Newline before `|1` with no trailing `|` on the line above:**
   ```abc
   % BAD — drops the chord accompaniment for the entire 1st/2nd ending bar!
   |: "F"F2 "Em"E2 "F"F2 "G"G2 | "Am"A2 "G"G2 "F"F2 "Em"E2 | "F"F4 "C"C4
   |1 "Em"E4 "D"D4 :|2 "Em"E8- | E8 |

   % GOOD — keep |1 on the barline, and only break lines after :| or |
   |: "F"F2 "Em"E2 "F"F2 "G"G2 | "Am"A2 "G"G2 "F"F2 "Em"E2 | "F"F4 "C"C4 |1 "Em"E4 "D"D4 :|
   |2 "Em"E8- | E8 |
   ```
2. **Trailing `|` followed by a leading `|:` on the next line:**
   ```abc
   % BAD — inserts a ~0.8s chord dropout at the repeat start!
   |2 (3:2:4"E"e4 "C"c4 e2 g2 |
   |: "Bb"f4 "Am"e4 | ...

   % GOOD — merge into a single |: barline
   |2 (3:2:4"E"e4 "C"c4 e2 g2 |: "Bb"f4 "Am"e4 | ...
   ```

## 6. Closed-loop verification (required)

Audio transcriptions have no symbolic MIDI diff target, so close the loop
through `abcjs` MIDI export, gap auditing, WAV re-synthesis, and chroma
comparison using `scripts/verify_audio.py`:

```bash
py $S/verify_audio.py "abc/film/poledouris/flesh and blood.abc" \
  --wav synth.wav \
  --max-mel-gap 0.05 --max-chord-gap 0.85 \
  --orig part1_mono.wav --a4 441.53 --bar 1.58 \
  --section "Prelude:7.0:0.0:25.0" \
  --section "Allegro A:34.72:26.84:12.5" \
  --section "Allegro B:47.20:39.47:12.6" \
  --section "Allegro C:59.78:52.11:12.6" \
  --section "Bridge+End:72.50:64.74:20.5"
```

What to verify before finishing:

1. **Zero unintended MIDI gaps:** Check both melody gaps (`> 0.05 s`) and chord
   onset gaps (for a tighter check on a faster section, re-run with
   `--chord-after <sec> --max-chord-gap 0.45`). Any unexpected chord gap almost
   certainly means one of the `abcjs` barline/volta traps above.
2. **Chroma cosine similarity:** Expect ~`0.68–0.78` mean cosine similarity per
   section with `|dt| <= 0.3 s` (thick percussion or solo timpani swells pull
   individual bars lower). Inspect any bar flagged `< 0.65` to confirm whether
   it is orchestration noise or a wrong chord/note.
3. **Listen back to `synth.wav` via `read_file`:** Compare against the original
   MP3 by ear — check melody contour, chord color, rhythmic drive, and smooth
   transitions across repeats/voltas.
4. **Standard repo validators:**
   ```bash
   node .claude/skills/abc-chords/scripts/check_abc.mjs "<file>.abc"
   node .claude/skills/abc-new-tune/scripts/abc_range.mjs "<file>.abc"
   node .claude/skills/abc-new-tune/scripts/abc_loop_check.mjs "<file>.abc"
   py scripts/update_data.py
   ```
   Expect zero warnings, range within `C4–A5`, clean loop, and commit + push
   `master`.

*(Implementation note for anyone editing MIDI-to-WAV scripts: never pre-seed a
dummy `(0, 500000)` tempo entry before parsing Track 0's `0xFF 0x51` tempo meta
event, or the synth silently renders at 120 BPM instead of the tune's `Q:`.)*
