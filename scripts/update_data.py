#!/usr/bin/env python3
import os
import re
import json
import hashlib
import datetime
import subprocess
import zipfile

def is_valid_abc_file(abc_file_path):
    """Check if ABC file has a valid X: field with a number."""
    try:
        with open(abc_file_path, 'r', encoding='utf-8') as file:
            content = file.read()
            # Look for X: field - must contain a number
            x_match = re.search(r'^X:\s*(\d+)', content, re.MULTILINE)
            return x_match is not None
    except Exception as e:
        print(f"Error reading {abc_file_path}: {e}")
        return False

def extract_title(abc_file_path):
    """Extract the title from an ABC file."""
    try:
        with open(abc_file_path, 'r', encoding='utf-8') as file:
            content = file.read()
            # Look for T: field which contains the title
            title_match = re.search(r'^T:(.*?)$', content, re.MULTILINE)
            if title_match:
                return title_match.group(1).strip()
    except Exception as e:
        print(f"Error reading {abc_file_path}: {e}")
    
    # Return filename without extension if no title found
    return os.path.basename(abc_file_path).replace('.abc', '')

def content_hash(path):
    """Short hash of a file's content (line endings normalized), so the service
    worker can tell whether its cached copy of a tune is current."""
    with open(path, 'rb') as f:
        data = f.read().replace(b'\r\n', b'\n')
    return hashlib.sha1(data).hexdigest()[:10]

def git_added_dates(project_dir):
    """Date each tune under abc/ first entered git, as YYYY-MM-DD, from one
    log pass (--no-renames, so a moved file counts as added at its move).
    Files not in the log yet are left out; the caller dates those today,
    which is right when the pre-commit hook regenerates this list."""
    out = {}
    try:
        log = subprocess.run(
            # core.quotepath=false keeps non-ASCII paths unquoted, so they
            # still match the paths update_data.py walks on disk
            ["git", "-c", "core.quotepath=false", "log", "--diff-filter=A",
             "--no-renames", "--name-only", "--format=%as", "--", "abc"],
            capture_output=True, text=True, check=True, cwd=project_dir,
            encoding="utf-8", errors="replace").stdout
    except (OSError, subprocess.CalledProcessError) as e:
        print(f"Added dates unavailable ({e}); regenerating without them")
        return out
    date_re = re.compile(r"^\d{4}-\d{2}-\d{2}$")
    date = None
    for line in log.splitlines():
        if not line.strip():
            continue
        if line.startswith("abc/") and date:
            # Log is newest-first, so the first add seen is the latest one
            out.setdefault(line[4:].replace("\\", "/"), date)
        elif date_re.match(line.strip()):
            date = line.strip()
        # anything else is not a date and not a path we asked for: skip it
    return out

def generate_abc_file_list():
    """Scan the abc directory and generate a file list."""
    # Get the directory containing this script
    script_dir = os.path.dirname(os.path.abspath(__file__))
    project_dir = os.path.dirname(script_dir)
    abc_dir = os.path.join(project_dir, 'abc')
    midi_dir = os.path.join(project_dir, 'midi')
    audio_dir = os.path.join(project_dir, 'audio')
    audio_exts = ('.opus', '.mp3', '.m4a', '.ogg', '.wav')
    added_dates = git_added_dates(project_dir)
    today = datetime.date.today().isoformat()
    
    # Ensure the directory exists
    if not os.path.exists(abc_dir):
        os.makedirs(abc_dir)
        print(f"Created {abc_dir} directory")
    
    # Load optional MIDI provenance manifest: midi/sources.json
    midi_sources = {}
    midi_sources_path = os.path.join(midi_dir, 'sources.json')
    if os.path.isfile(midi_sources_path):
        try:
            with open(midi_sources_path, 'r', encoding='utf-8') as sf:
                midi_sources = json.load(sf)
        except Exception as e:
            print(f"Warning: could not read {midi_sources_path}: {e}")

    # Get all .abc files including in subfolders
    file_list = []
    midi_count = 0
    audio_count = 0
    for root, dirs, files in os.walk(abc_dir):
        for file in files:
            if file.endswith('.abc'):
                # Get the relative path from the abc directory
                rel_path = os.path.relpath(os.path.join(root, file), abc_dir)
                
                # Check if ABC file has valid X: field with number
                full_path = os.path.join(root, file)
                if not is_valid_abc_file(full_path):
                    # print(f"Skipping {rel_path} - no valid X: field with number")
                    continue
                
                # Extract title
                title = extract_title(full_path)
                
                # Get category from folder name (forward slashes for nested folders on Windows)
                category = os.path.dirname(rel_path).replace('\\', '/')
                if not category or category == '.':
                    category = 'General'  # Default category for files in root
                
                rel_url = rel_path.replace('\\', '/')
                stem = rel_url[:-4]  # strip .abc
                entry = {
                    "name": title,
                    "file": rel_url,  # Use forward slashes for URLs
                    "category": category,
                    "hash": content_hash(full_path),
                    # When the tune joined the repertoire; tunes not yet
                    # committed count as added today
                    "added": added_dates.get(rel_url, today)
                }

                # Optional full MIDI accompaniment sidecar: midi/<stem>.mid
                # plus optional named variants: midi/<stem>.<variant>.mid
                stem_parts = stem.split('/')
                midi_base_dir = os.path.join(midi_dir, *stem_parts[:-1]) if len(stem_parts) > 1 else midi_dir
                base_name = stem_parts[-1]
                midi_full = os.path.join(midi_base_dir, base_name + '.mid')
                if os.path.isfile(midi_full):
                    entry["midi"] = stem + '.mid'
                    entry["midiHash"] = content_hash(midi_full)
                    src_info = midi_sources.get(stem)
                    if isinstance(src_info, dict):
                        if src_info.get("origin"):
                            entry["midiOrigin"] = src_info["origin"]
                        if src_info.get("source"):
                            entry["midiSource"] = src_info["source"]
                    midi_count += 1

                # Scan for multi-version variants: <base_name>.<variant>.mid
                if os.path.isdir(midi_base_dir):
                    variant_prefix = base_name + '.'
                    variants = []
                    for fname in sorted(os.listdir(midi_base_dir)):
                        if not fname.endswith('.mid') or not fname.startswith(variant_prefix):
                            continue
                        var_id = fname[len(variant_prefix):-4]
                        # Only match clean single-segment variant IDs (e.g. band, orchestra, folk)
                        if not var_id or '.' in var_id or not re.match(r'^[a-z0-9_-]+$', var_id):
                            continue
                        var_full = os.path.join(midi_base_dir, fname)
                        if not os.path.isfile(var_full):
                            continue
                        var_rel = (stem[:len(stem) - len(base_name)] + fname).replace('\\', '/')
                        var_src_key = stem + '.' + var_id
                        var_src = midi_sources.get(var_src_key)
                        label = (var_src.get("label") if isinstance(var_src, dict) and var_src.get("label")
                                 else var_id.replace('_', ' ').replace('-', ' ').title())
                        v_entry = {
                            "id": var_id,
                            "label": label,
                            "file": var_rel,
                            "hash": content_hash(var_full)
                        }
                        if isinstance(var_src, dict):
                            if var_src.get("origin"):
                                v_entry["origin"] = var_src["origin"]
                            if var_src.get("source"):
                                v_entry["source"] = var_src["source"]
                        variants.append(v_entry)
                    if variants:
                        entry["midiVariants"] = variants

                # Optional baked audio backing sidecar: audio/<stem>.(opus|mp3|m4a|ogg|wav)
                for ext in audio_exts:
                    audio_full = os.path.join(audio_dir, *stem.split('/')) + ext
                    if os.path.isfile(audio_full):
                        entry["audio"] = stem + ext
                        entry["audioHash"] = content_hash(audio_full)
                        audio_count += 1
                        break

                file_list.append(entry)
    
    # Sort alphabetically by category then name
    file_list.sort(key=lambda x: (x["category"], x["name"]))
    
    # Generate the JavaScript file
    js_dir = os.path.join(project_dir, 'js', 'data')
    os.makedirs(js_dir, exist_ok=True)
    js_file_path = os.path.join(js_dir, 'abc-file-list.js')
    with open(js_file_path, 'w', encoding='utf-8', newline='\n') as js_file:
        js_file.write("// Auto-generated file list - do not edit manually\n")
        js_file.write("class AbcFileList {\n")
        js_file.write("    static getFiles() {\n")
        js_file.write(f"        return {json.dumps(file_list, ensure_ascii=False, separators=(',', ':'))};\n")
        js_file.write("    }\n")
        js_file.write("}\n")
    
    print(f"Generated file list with {len(file_list)} ABC files ({midi_count} MIDI, {audio_count} audio)")
    generate_abc_bundle(project_dir, abc_dir, file_list)


def generate_abc_bundle(project_dir, abc_dir, file_list):
    """Build a deterministic compressed ZIP of all valid ABC tunes sorted by path
    so e-reader bulk syncs can download the whole library in one HTTPS request."""
    js_dir = os.path.join(project_dir, 'js', 'data')
    os.makedirs(js_dir, exist_ok=True)
    bundle_path = os.path.join(js_dir, 'abc-bundle.zip')

    sorted_files = sorted(file_list, key=lambda x: x["file"])
    with zipfile.ZipFile(bundle_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for entry in sorted_files:
            rel = entry["file"]
            full_path = os.path.join(abc_dir, *rel.split('/'))
            with open(full_path, 'rb') as f:
                data = f.read().replace(b'\r\n', b'\n')
            zi = zipfile.ZipInfo(filename=rel, date_time=(2025, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o644 << 16
            zf.writestr(zi, data)

    size_kb = os.path.getsize(bundle_path) / 1024.0
    print(f"Generated ABC bundle ({len(sorted_files)} files, {size_kb:.1f} KB) -> {bundle_path}")

def extract_doc_title(md_file_path):
    """Extract the title from a markdown file."""
    try:
        with open(md_file_path, 'r', encoding='utf-8') as file:
            content = file.read()
            # Look for the first # heading
            title_match = re.search(r'^#\s+(.*?)$', content, re.MULTILINE)
            if title_match:
                return title_match.group(1).strip()
    except Exception as e:
        print(f"Error reading {md_file_path}: {e}")
    
    # Return filename without extension if no title found
    return os.path.basename(md_file_path).replace('.md', '').replace('_', ' ').title()

def generate_docs_file_list():
    """Scan the docs directory and generate a file list."""
    # Get the directory containing this script
    script_dir = os.path.dirname(os.path.abspath(__file__))
    project_dir = os.path.dirname(script_dir)
    docs_dir = os.path.join(project_dir, 'docs')
    
    # Ensure the directory exists
    if not os.path.exists(docs_dir):
        os.makedirs(docs_dir)
        print(f"Created {docs_dir} directory")
    
    # Get all .md files
    file_list = []
    for root, dirs, files in os.walk(docs_dir):
        for file in files:
            if file.endswith('.md'):
                # Get the relative path from the docs directory
                rel_path = os.path.relpath(os.path.join(root, file), docs_dir)
                
                # Extract title
                full_path = os.path.join(root, file)
                title = extract_doc_title(full_path)
                
                file_list.append({
                    "name": title,
                    "file": rel_path.replace('\\', '/'),  # Use forward slashes for URLs
                })
    
    # Sort alphabetically by title
    file_list.sort(key=lambda x: x["name"])
    
    # Generate the JavaScript file
    js_dir = os.path.join(project_dir, 'js', 'data')
    os.makedirs(js_dir, exist_ok=True)
    js_file_path = os.path.join(js_dir, 'docs-file-list.js')
    with open(js_file_path, 'w', encoding='utf-8', newline='\n') as js_file:
        js_file.write("// Auto-generated docs file list - do not edit manually\n")
        js_file.write("class DocsFileList {\n")
        js_file.write("    static getFiles() {\n")
        js_file.write(f"        return {json.dumps(file_list, indent=8)};\n")
        js_file.write("    }\n")
        js_file.write("}\n")
    
    print(f"Generated docs file list with {len(file_list)} markdown files")

def generate_note_index():
    """Index the pitches each tune uses (needs Node; the files dialog filters on it)."""
    script_dir = os.path.dirname(os.path.abspath(__file__))
    subprocess.run(["node", os.path.join(script_dir, "build_note_index.mjs")],
                   check=True, cwd=os.path.dirname(script_dir))

if __name__ == "__main__":
    generate_abc_file_list()
    generate_docs_file_list()
    generate_note_index()
