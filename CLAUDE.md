# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a browser-based web application for displaying and playing ABC music notation for recorder music, including fingering diagrams.

**Related project:** See `/MelodyExtractor/CLAUDE.md` for the melody extraction tool that transcribes audio to ABC notation.

## Running the Application

- Development server: http://localhost:8000/Recorder
- Update ABC and docs file lists: `py scripts/update_data.py`
  (must be run after adding/renaming/retitling any file in `abc/` or `docs/` —
  it regenerates `js/data/abc-file-list.js` and `js/data/docs-file-list.js`)

## Key Files

- `index.html` - Main app entry point
- `js/core/abc-player.js` - Main controller
- `js/notation/` - ABC parsing and rendering
- `js/playback/` - ABCJS synth integration

## Code Style Guidelines

- Use ES6 class-based architecture with clear separation of concerns
- Follow camelCase naming for methods and properties
- Use JSDoc comments for method documentation
- Avoid external dependencies beyond the abcjs library
- Handle errors with try/catch blocks and provide meaningful error messages
- Maintain mobile-friendly responsive design
- Keep code modular with classes having single responsibilities
- Follow existing patterns for event handling and DOM manipulation
- Maintain compatibility with the abcjs library API
- Add new music files in the appropriate folders within the /abc directory

## ABC Notation Style

- **Beam short notes together — whitespace breaks beams.** Write consecutive
  eighths/sixteenths within a beat with no space between them, so abcjs beams
  them: `e2 ee d2 d2`, not `e2 e e d2 d2`. Space separates beats, not notes.
  Quarters and longer cannot beam, so they are always spaced: `A4 AA`, `d2 cd B2 AB`.
- Prefer `L:1/8` with quarters and eighths as the normal moving values. A tune
  crawling with sixteenths and fractional durations (`c3/2 d/`) was almost
  certainly transcribed at half the intended note values — see the `abc-rhythm`
  skill.
- **Always include chord symbols** on every tune added to `abc/` — use sourced
  chords where available, otherwise derive them following the `abc-chords` skill.
- **Always add a paired piano MIDI** in `midi/<same path>.mid` (and record it in
  `midi/sources.json`) whenever adding a new tune to `abc/` — craft a musical,
  style-appropriate accompaniment aligned to the ABC melody and tempo.

## Finishing Work

- **Always commit and push `master` when done** (unless asked otherwise). The
  pre-commit hook regenerates file lists and bumps `sw.js` / `main.js`, and
  GitHub Pages serves from `master`.

## MCP Server Usage

- Use the Context7 MCP server (mcp__context7__*) when working with external libraries or frameworks to get up-to-date documentation and examples

## Mobile Testing

- Test for landscape in Pixel 7a (915x412) and Pixel 4a (393x851)
