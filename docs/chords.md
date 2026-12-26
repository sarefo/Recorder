# Tunes without chords

Living record of every tune under `abc/` whose first (`X:1`) setting has no
chord symbols, so we don't repeatedly research tunes that were already
researched. When chords are added, move the tune to the log at the bottom.

Sources that were tried and failed are noted per tune — do not retry them
without a new reason.

Re-check this list with the scanner:
`node %TEMP%\opencode\scan_chords.mjs` (script of 2026-11-12; any re-write
should parse X:1 with abcjs and count `el.chord`).

## No chords, by design

Do not look for chords for these.

| Tune | Why no chords |
|---|---|
| `practice/chromatic_scale.abc` | Scale exercise, no harmony to accompany. |
| `unsorted/test.abc` | Empty test stub. |
| `unsorted/spin the wheel.abc` | Duolingo Music practice tune (exercise, not a song). |
| `classical/bach/inventions/invention 01.abc` | Two-voice counterpoint; the piece is its own harmony, accompaniment chords under it would be noise. |
| `classical/scriabin/prelude 11.02.abc` | Freely chromatic harmony; any triad-plus-seventh reading is arguable and oom-pah chords sound wrong. |

## Deferred (possible, but a project of its own)

Chords exist in principle, but the obvious route failed or the work is bigger
than a pass. Only revisit with a concrete new source.

| Tune | Situation |
|---|---|
| `classical/schubert/impromptus/impromptus 1.abc` | Solo piano original; chords need the left hand off a MIDI of Op. 90 No. 1 (not found yet). |
| `bartok/romanian folk dances/1 joc cu bata.abc` | Bartók's own piano setting is polytonal, not chord symbols; a faithful reduction needs the two-hand original. |
| `bartok/romanian folk dances/2 braul.abc` | Same. |
| `bartok/romanian folk dances/3 pe loc.abc` | Same (mostly drone harmony under a modal line). |
| `tv/mash.abc` — chorded 2026-11-12 from the melody after all; the fitted-from-MIDI route stays dead (see log). |
| `georgian/gandagana.abc` | 60+ bars, modal, three transposed settings in one file; needs its own session with the musescore source. |
| `latino/tango/chamberguito.abc` | File is broken: the first `X:1` is empty, the playable setting has (12:7:2 tuplets abcjs ignores, and the transcriber noted the bars don't add up. The guitar chord track exists only as a commented-out voice. Fix the transcription first (re-read Villoldo's score), then chord off that voice. |
| `film/cannibal holocaust.abc` | Stub with no transcription (header + TODO only). Transcribe first. |
| `unsorted/dota/alles dur.abc` | Dota is a living band; only tabs sites (linked in the file), no ABC/lead sheet. Deriving from the melody alone would be guessing at a copyrighted arrangement. |

## To do — TV themes

All 42 remaining themes chorded 2026-11-12 (see log). Nothing left here.

## To do — film, pop, tango

All chorded 2026-11-12 except the deferred ones above (chamberguito,
cannibal holocaust stub, alles dur).

## To do — traditional songs

All chorded 2026-11-12 except `georgian/gandagana.abc` (deferred). The Chinese
pentatonic tunes (`670_songs` X:1, geming, huang hua cao) are harmonized
simply on purpose: pentatonic melodies admit many readings; the chosen one
follows the cadence notes.

## Log

- 2026-11-12: list created (94 tunes without chords: 5 by design, 5 deferred, 84 to do).
- 2026-11-12: chorded all 42 remaining TV themes and the 6 klezmer + 3 Yiddish
  tunes (51 files). TV chords came from re-downloading each hamienet MIDI,
  aligning our melody to the melody channel by interval sequence and reading
  the accompaniment in our bar grid (`fit_chords3.py` in the session temp dir;
  melody channel validated against the tune's own pitch-class profile, because
  some MIDIs double the tune a tritone away and several files' K: lines lie).
  Tunes whose MIDIs have no accompaniment (Cheers, Flintstones, Muppets, Pippi,
  GoT, Coronation Street, Doctor Who) and the klezmer set (source settings in
  allklez have no chords) were derived from the melody, cross-checked against
  sibling tunes in the same collections for the harmonic vocabulary. Chord
  qualities are plain triads/sevenths; expect the odd wrong bar, not the odd
  wrong key. `tv/rawhide.abc` already had fitted chords — it had been listed
  here by mistake.
- 2026-11-12 (second pass): chorded the film/pop set (Pink Panther, Colonel
  Bogey, Chariots of Fire, Concerning Hobbits, Itsumo Nando Demo, Galop
  Infernal, pop Yakety Sax — opening bars carried over from the fitted
  `tv/yakety sax.abc`, trio derived) and the traditional set (Which Side Are
  You On, El Cant dels Ocells, Seikilos, Dwa Serduszka, Nanita Nana,
  Muiñeira de Chantada, Reel du répertoire des frères Pigeon, She Moved
  Through the Fair, The Coolin, The South Wind, Aye Waukin O, Hector the
  Hero, Loch Lomond, Ar Hyd y Nos, Suo Gân, Tros y Garreg, Mylecharaine,
  Ny Kirree fo Niaghtey, Helston Furry Dance, geming, huang hua cao,
  670_songs X:1) — all derived from the melody per the abc-chords skill.
  Remaining without chords: 5 by design, 9 deferred (table above).
- 2026-11-12 (third pass): the Little Shop of Horrors score transcribed and
  chorded from hamienet MIDIs (whole score: prologue, Somewhere That's Green,
  Grow for Me, Suppertime, Suddenly Seymour, Dentist!, Da-Doo, Feed Me, Skid
  Row, Ya Never Know, Mushnik and Son, Gas, Call Back, The Meek Shall Inherit,
  Sominex, Dentist Chair Intro — ids 7926-7955). Every tune verified bar for
  bar against its MIDI (session-temp verify scripts; the few remaining diffs
  are tie continuations of unrepresentable 5-eighth notes). Chords fitted from
  each MIDI's accompaniment; Dentist's hook chords partly from the melody's
  own harmony, its source being melody plus drums there.
- 2026-11-13: reworked `film/pink panther.abc` — the game-music transcription
  was badly wrong (F naturals for F#'s, no C-B bar, the two riff endings
  swapped, bars of 12 and 16 eighths under a 4/4 header, Cm/Bb chords).
  Rewritten from three bitmidi arrangements (103005 + 85208 in Em, 103006 in
  Dm; two independent keys agreeing on every figure). Harmony read off the
  same accompaniments: a B7 vamp that never resolves, C7 under both A# bars
  (the melody's A# is C7's 7th), Em only at the final answer bars - much
  more like the record than the old Cm guess.
- 2026-11-15: re-chorded `tv/star trek.abc` from the same MIDI (id
  352766951797352) instead of the fitted guess: bass/trombone/harp walk a
  root-fifth beguine stride, so the melody's Eb5 over bar 1-2 is a suspension
  over Bb (not an Eb chord), the held-Ab bars are Gb add9 (the fitted Ab's
  C natural clashed), and the back half runs Bb-Eb | Eb-D | D-Eb | Eb |
  Ab-Dm | Dm-G | G7-Cm | F7sus4 (harp Cm over bass F stride) | Eb-Bb.
  Melody re-verified first: the soprano channel plus the trumpet doubling
  match our pitches note for note; the 16 bars are the soprano's complete
  statement (the source's final Bb5 is an octave double, out of recorder
  range). Fixed the N: MIDI id typo (was 3527669517973527).
- 2026-11-16: second pass on `tv/star trek.abc` - the triad spellings were
  the problem, not the roots. The source voices its beguine stride without
  thirds in the Gb, Eb, D, G and C zones, so plain Gb/Eb/D/G triads added
  a Bb under the held Ab (bars 3-4), a G under the held A (bar 7) and an F
  under the Ab lean (bar 12) - all rubbing at strum strength. Bars 3-4 are
  now Gbsus2 (Gb-Ab-Db, the melody note is a chord tone), bar 7 Eb5, bar 13
  G5, bar 14 Cm/F (the harp's Cm over the bass's F stride). Bar 6 is Bb all
  bar (the Eb chord starts bar 7 in the source), bar 10 Ab all bar with Dm
  from bar 11, and bar 12 changes at beat 3. Searched for independent
  harmony sources first: four more hamienet MIDIs turned out to be an empty
  stub pair, the Motion Picture theme, a game battle cue and a melody-less
  beguine reharm; pad/clarinet channels of the source MIDI only play the
  intro. Accompaniment switched from default oom-pah to a beguine stride
  (`%%MIDI gchord fcfcfcfc`, bass/chord on every eighth), matching the
  source's bass and harp, which alternate root-fifth voicings per eighth.
- 2026-12-22: re-chorded and cleaned up `film/imperial march.abc` from two
  independent orchestral MIDIs (hamienet `34503` and `62597`, transposed -3
  semitones from Gm to Em). The bitmidi chord-fitter had misread bare E-B
  pedals as E major (`"E"`) and flattened the iconic `i - bvi` chromatic
  mediant into C major (`"C"`), even ending the march on `"E"` major. Replaced
  with the orchestral harmony (`Em` / `Cm` / `Bbm`, plus the genuine `C` major
  turn in bars 8–9), switched accompaniment to a march pattern (`%%MIDI gchord
  bzczbzcz`), restored MIDI-clipped note durations (`E2`, `E4`, `B4`, `_d/c/d z =F`),
  and respelled flats to match `Cm`/`Bbm` with zero pitch or onset changes.
- 2026-12-22 (second pass): improved `jazz/moon river.abc` — replaced default
  3/4 oom-pah-pah with a rolling 8th-note arpeggio (`%%MIDI gchord fGHIJI`,
  preserving jazz 7th tones and slash-chord roots) and fixed four harmony spots
  against both cited MIDIs (`49241` and `16090`): bars 4 and 6 simplified to
  plain `C` (avoiding `B` rubbing against the `C` pickup), bar 14 split to
  `F#m7b5` -> `B7`, bar 15 moved `A7` from beat 3& to beat 2, and the second
  ending's misplaced `F#m7b5` moved to bar 27 with `Am7/G` on bar 26 to
  restore the `A-G-F#-F` descending bass line.
- 2026-12-26: library-wide accompaniment & film music expansion/overhaul:
  - Added idiomatic `%%MIDI gchord` patterns across 82 existing tunes
    (Chopin Nocturnes/Valses/Funeral March, all 26+2 Bach Chorales using
    beat-level block chords `bzbzbzbz`/`bzbzbz`, 21 Jazz standards with bossa
    nova `fzzcfzcb`, ballad arpeggios `fGHIfGHI`, and swing comping `bzzczbzc`,
    Brahms/Bach Air/Schubert/Dvorak, French chansons, and lyrical film themes).
  - Chorded `classical/tchaikovsky/swan lake theme.abc` (with harp arpeggio)
    and fixed the 16th-note loop overflow in `film/pink panther.abc`.
  - Overhauled all 16 older auto-generated bitmidi film tunes (`jurassic park`,
    `the godfather`, `the good the bad and the ugly`, `my heart will go on`,
    `love story`, `over the rainbow`, `edelweiss`, `a whole new world`,
    `circle of life`, `hes a pirate`, `colonel bogey`, `cantina band`,
    `nobody does it better`, `the third man`, `itsumo nando demo`, and
    `hisaishi/tonari no totoro`) — removed trailing rest bars, restored full
    melodies, sourced rich chords from independent MIDIs, and added fitting
    `%%MIDI gchord` accompaniments.
  - Added 31 new verified film tunes and upgraded `poledouris/robocop.abc` and
    `poledouris/anvil of crom.abc` (fixing the 11/8 barline artifact), adding
    more Basil Poledouris (`theology civilization`, `the orgy`, `the hunt for
    red october`), Bernard Herrmann (`herrmann/twisted nerve`, `herrmann/psycho`),
    Golden Age / B&W classics (`taras theme`, `a summer place`, `laura`,
    `high noon`, `unchained melody`, `20th century fox fanfare`,
    `when you wish upon a star`, `the shadow of your smile`), and 18 other
    cinema classics — all with sourced chords and idiomatic `%%MIDI gchord`.
- 2026-12-26 (second pass):
  - Added 13 John Williams film classics (`et flying theme`, `princess leias
    theme`, `the force theme`, `yodas theme`, `across the stars`, `duel of the
    fates`, `superman march`, `somewhere in my memory`, `jaws theme`, `close
    encounters`, `hymn to the fallen`, `hook`, `the olympic spirit`) — all with
    sourced chords and idiomatic `%%MIDI gchord`.
  - Upgraded 281 more tunes across Pop (Police reggae/arpeggio, Jamiroquai
    funk, Eurythmics synth, ballads), TV themes (incl. Mission: Impossible 5/4
    `bzzbzzczcz`), Little Shop of Horrors, Japanese/Chinese folk songs,
    Celtic/European/World slow airs & lullabies, Bach Brandenburg/Minuets, and
    Caribbean/Middle-Eastern/Balkan grooves from default oom-pah to idiomatic
    `%%MIDI gchord` patterns; fixed `pop/queen/who wants to live forever.abc`
    loop length.
  - Fixed all 70 `abc/klezmer/` loop, repeat-join, and over-full bar errors
    (172/172 klezmer tunes now pass `abc_loop_check.mjs --bad --bars`, leaving
    only the deferred `chamberguito.abc` across the entire 785-tune repo).
- 2026-12-26 (third pass):
  - Organized multi-tune film composers into subdirectories under `abc/film/`:
    `williams/` (20), `zimmer/` (18), `hisaishi/` (7), `morricone/` (5),
    `poledouris/` (5), `herrmann/` (2), `horner/` (2), `steiner/` (2),
    `rodgers/` (2).
  - Added 17 Hans Zimmer film classics into `abc/film/zimmer/` (`time`,
    `cornfield chase`, `now we are free`, `this land`, `davy jones`,
    `jack sparrow`, `chevaliers de sangreal`, `oogway ascends`,
    `discombobulate`, `crimson tide`, `the rock`, `tennessee`,
    `driving miss daisy`, `rain man`, `the dark knight`, `man of steel`,
    `spirit reunion`) — all with sourced chords and idiomatic `%%MIDI gchord`.
