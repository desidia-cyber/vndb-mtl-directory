#!/usr/bin/env python3
"""
Import a Japanese / English script workbook (.xlsx) into the website's
side-by-side script reader (site/scripts/).

Usage:
  python scripts/import-script-xlsx.py WORKBOOK.xlsx --vid v44202 --id murder-mystery-paradox \
      [--title "Murder Mystery Paradox"] [--release r123456] [--note "Machine translation, unedited"]

Requires openpyxl (`pip install openpyxl`). This is a local, one-off import tool:
the generated JSON is committed and served statically, so the GitHub Actions
build stays dependency-free.

The importer auto-detects columns by header name on each sheet:
  Japanese text   : "Japanese"
  English text    : "English" / "English — edit here" / ...
  JP speaker      : "Speaker (JP)" / "Speaker tag" / "Speaker"
  EN speaker      : "Speaker (EN)"
  Section/file    : "File" / "Script"
  Sub-label       : "Section" (shown as a divider when it changes)
  Line kind       : "Kind"
  Notes           : "Notes"
Sheets without both a Japanese and an English column (Index, ReadMe, ...) are skipped.
Each sheet becomes a chapter, and each file/script inside it becomes a selectable section.
Sections are written in ~96 KB chunk files so the reader only downloads the scene being read.

Re-chunk an existing import (e.g. after changing the chunk size) without the workbook:
  python scripts/import-script-xlsx.py --id murder-mystery-paradox --from-json
"""

import argparse
import datetime
import json
import os
import re
import sys

try:
    import openpyxl
except ImportError:  # pragma: no cover
    sys.exit('openpyxl is required: pip install openpyxl')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_ROOT = os.path.join(ROOT, 'site', 'scripts')

# Engine control codes seen in exported scripts (e.g. ^g017 speaker, ^s4 size, ^d0 delay,
# ^cy colour, ^fm font, ^i italic). Removed from displayed text.
CONTROL_CODE_RE = re.compile(r'\^(?:g\d+|s\d|d\d|c[a-z]|f[a-z]|i)')
SPEAKER_CODE_RE = re.compile(r'^\^g(\d+)')
SPEAKER_ID_SUFFIX_RE = re.compile(r'\s*\([a-z0-9_]+\)\s*$', re.I)

# 'literal' = engine/UI string constants (Erewhon-style workbooks), not story text
SKIP_KINDS = {'resource', 'literal'}
KIND_MAP = {
    'narration': 'n',
    'dialogue': 'd',
    'choice': 'c',
    'date': 's',
    'button': 'u',
    'font/ui': 'u',
    'ui': 'u',
    'append': 'u',
    'system': 'u',
    'cmd_set': 'c',
    'map_set': 'c',
}

# "Voice: x", "Voice i1561.wav", "2 display fragments joined"
TECH_NOTE_RE = re.compile(r'^(?:Voice: |Voice \S+\.wav$|\d+ display fragments joined$|'
                          r'Next scenes: |Target: \*|Localized script literal$)')

# Ruby markup ≪base／reading≫ -> base
RUBY_RE = re.compile(r'≪([^／≫]*)／[^≫]*≫')
# Other ruby styles: \{base|reading}, {base:reading}, <12reading>base and [reading]base
RUBY_PIPE_RE = re.compile(r'(?:\\)?\{([^|{}]*)\|[^{}]*\}')
RUBY_COLON_RE = re.compile(r'\{([^:{}\n]+):[^:{}\x00-\x7f]+\}')
# English {base:gloss} carries a double meaning, so both halves are kept
RUBY_GLOSS_RE = re.compile(r'\{([^:{}]+):([^:{}]+)\}(?: (?=[.,;!?]))?')
RUBY_PREFIX_RE = re.compile(r'<\d+[぀-ヿ　 ]+>|\[\d*[぀-ヿ　 ]+\]')
# Inline layout codes: <size=92%>, %p-1; %fuser; %95; and @t20 @d1 @w1 @i00 ...
MARKUP_RE = re.compile(r'</?size(?:=[^>]*)?>|%(?:p-?\d*|f[^;%\n]{0,20}|\d+);'
                       r'|@(?:cmd|muf|se|bt|by|hy|[tdbwfiog])\d*(?![a-z])'
                       r'|\[,\*\d+,*\]|\[(?:L(?::(?:\d+|-))?|#|q|a:[A-Za-z0-9_]+|v:\d+|c:(?:[0-9a-fA-F]{6}|-+)|0\d{1,3}|1\d00)\]|_w\d+(?:_p)?')
# Save-slot number placeholder: \z[_iw202]
SLOT_RE = re.compile(r'\\z\[_iw\d+\]')
# Forced line break written as _n
BREAK_RE = re.compile(r'_n')
# Per-line engine ids in a "Label" column are not section headings
LABEL_ID_RE = re.compile(r'^label\d+$', re.I)
# "See English on row 23; this JP fragment is combined in the patch."
COMBINED_RE = re.compile(r'see english on row (\d+)', re.I)
# English line carrying its speaker as a prefix: Yukihito「...」
EN_PREFIX_RE = re.compile(r'^([^「」"\n]{1,40})「(.*)」$', re.S)


def norm_header(v):
    return re.sub(r'\s+', ' ', str(v or '')).strip().lower()


def find_columns(header):
    cols = {}
    for i, raw in enumerate(header):
        h = norm_header(raw)
        if not h:
            continue
        if h == 'japanese' or ('jp' not in cols and h.startswith('japanese ') and 'source' not in h):
            cols['jp'] = i
        elif h == 'english' or ('en' not in cols and h.startswith('english') and 'source' not in h):
            cols['en'] = i
        elif h in ('speaker (jp)', 'speaker tag', 'speaker', 'speaker (ja)', 'speaker jp', 'speaker ja', 'jp speaker'):
            cols.setdefault('spk_jp', i)
        elif h in ('speaker (en)', 'speaker en', 'en speaker', 'speaker en (patch)'):
            cols.setdefault('spk_en', i)
        elif h in ('file', 'script', 'scene', 'script file', 'source script', 'scene label', 'chapter / scene', 'script / file', 'tx2'):
            cols.setdefault('section', i)
        elif h in ('section', 'label'):
            cols.setdefault('label', i)
        elif h in ('kind', 'type', 'command', 'kind / alignment', 'block / type', 'line / type', 'script / type', 'box / type'):
            cols.setdefault('kind', i)
        elif h in ('notes', 'note'):
            cols.setdefault('notes', i)
    return cols


def clean_text(s):
    if s is None:
        return ''
    s = str(s).replace('\r\n', '\n').replace('\r', '\n').replace('\xa0', ' ')
    # A leading "^g017" line is a speaker tag, not text
    s = re.sub(r'^\^g\d+[^\S\n]*\n?', '', s)
    s = CONTROL_CODE_RE.sub('', s)
    s = RUBY_RE.sub(r'\1', s)
    s = RUBY_PIPE_RE.sub(r'\1', s)
    s = RUBY_COLON_RE.sub(r'\1', s)
    s = RUBY_GLOSS_RE.sub(r'\1 (\2)', s)
    s = RUBY_PREFIX_RE.sub('', s)
    s = SLOT_RE.sub('#', s)
    s = MARKUP_RE.sub('', s)
    s = BREAK_RE.sub('\n', s)
    lines = [ln.strip(' \t　') for ln in s.split('\n')]
    return '\n'.join(ln for ln in lines if ln).strip()


def speaker_from_tag(raw_tag, jp_text):
    """Returns (speaker or '', is_narration)."""
    # "true name@name shown on screen" -> the shown name (supports fullwidth ＠ too)
    tag = str(raw_tag or '').strip().replace('＠', '@').rsplit('@', 1)[-1]
    m = SPEAKER_CODE_RE.match(tag) or SPEAKER_CODE_RE.match(str(jp_text or ''))
    if m:
        code = m.group(1)
        if code == '999' or 'narration' in tag.lower():
            return '', True
        return '#' + code.lstrip('0').rjust(2, '0'), False
    if 'narration' in tag.lower():
        return '', True
    return SPEAKER_ID_SUFFIX_RE.sub('', tag), False


def pretty_chapter(name):
    m = re.match(r'^(.*?)[_ ](\d)xxx$', name)
    if m:
        base = m.group(1).replace('_', ' ').strip()
        return base if m.group(2) == '0' else f'{base} {m.group(2)}'
    if name.lower().endswith('.txt'):
        name = name[:-4]
    return name.replace('_', ' ').strip()


def section_name(raw, fallback):
    name = str(raw or fallback).strip()
    if '/' in name and ' / ' not in name:  # data/script/userscript/01_OP/101_scene.txt -> 101_scene
        name = name.rsplit('/', 1)[1]
        if name.lower().endswith('.txt'):
            name = name[:-4]
    return name


def cell(row, cols, key):
    i = cols.get(key)
    if i is None or i >= len(row):
        return None
    return row[i]


def convert(path, script_id, skip_sheets=()):
    skip = {norm_header(s) for s in skip_sheets}
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    chapters = []
    for ws in wb.worksheets:
        if norm_header(ws.title) in skip:
            continue
        rows = ws.iter_rows(values_only=True)
        header, cols = None, {}
        # Header can be in any of the first few rows
        buffered = []
        for _ in range(6):
            try:
                r = next(rows)
            except StopIteration:
                break
            c = find_columns(r)
            if 'jp' in c and 'en' in c:
                header, cols = r, c
                break
            buffered.append(r)
        if header is None:
            continue

        # Pass 1: collect rows with their sheet row numbers
        header_rownum = len(buffered) + 1
        entries, by_row = [], {}
        for rownum, row in enumerate(rows, start=header_rownum + 1):
            if not row:
                continue
            kind_raw = norm_header(cell(row, cols, 'kind'))
            if kind_raw in SKIP_KINDS:
                continue
            jp_raw = cell(row, cols, 'jp')
            en_raw = cell(row, cols, 'en')
            # "Chapter title (T_CALL)", "Choice; branches to 0004" -> the bare kind
            kind_raw = kind_raw.split(';')[0]
            note = str(cell(row, cols, 'notes') or '').strip()
            # Drop voice ids and extraction details, which are not notes for readers
            note = '; '.join(p for p in note.split('; ') if not TECH_NOTE_RE.match(p))
            e = {'row': rownum, 'raw': row, 'kind': kind_raw, 'jp_raw': jp_raw,
                 'jp': clean_text(jp_raw), 'en': clean_text(en_raw), 'note': note, 'extra': []}
            m = COMBINED_RE.search(note) if not e['en'] else None
            if m:
                e['target'] = int(m.group(1))
            entries.append(e)
            by_row[rownum] = e

        # Pass 2: a JP fragment whose English was combined into another row joins that row
        for e in entries:
            t = by_row.get(e.get('target'))
            if t is not None and t is not e and t['en']:
                t['extra'].append((e['row'], e['jp']))
                e['merged'] = True
        for e in entries:
            if e['extra']:
                parts = sorted(e['extra'] + [(e['row'], e['jp'])])
                e['jp'] = '\n'.join(p for _, p in parts if p)
                # The fragment's speaker prefix (if any) belongs to the first part
                e['jp_raw'] = parts[0][1]

        # Workbooks that keep the speaker inside the line (幸仁「…」 / Yukihito「…」)
        spk_rows = [e for e in entries if str(cell(e['raw'], cols, 'spk_jp') or '').strip()]
        prefix_mode = bool(spk_rows) and sum(
            1 for e in spk_rows if e['jp'].startswith(str(cell(e['raw'], cols, 'spk_jp')).strip() + '「')
        ) > len(spk_rows) / 2

        sections = []
        cur = None
        last_label = None
        for e in entries:
            if e.get('merged'):
                continue
            row, kind_raw, jp, en = e['raw'], e['kind'], e['jp'], e['en']
            if not jp and not en:
                continue

            sec_name = section_name(cell(row, cols, 'section'), ws.title)
            if cur is None or cur['name'] != sec_name:
                cur = {'name': sec_name, 'lines': []}
                sections.append(cur)
                last_label = None

            label = str(cell(row, cols, 'label') or '').strip()
            if LABEL_ID_RE.match(label):
                label = ''
            if label and label != last_label:
                cur['lines'].append(['h', '', label, '', ''])
            last_label = label or last_label

            spk_jp, narr = speaker_from_tag(cell(row, cols, 'spk_jp'), e['jp_raw'])
            spk_en_raw = cell(row, cols, 'spk_en')
            if spk_en_raw:
                spk_en_tag = str(spk_en_raw).strip().replace('＠', '@').rsplit('@', 1)[-1]
                spk_en = SPEAKER_ID_SUFFIX_RE.sub('', spk_en_tag)
            else:
                spk_en = spk_jp

            if prefix_mode and spk_jp:
                if jp.startswith(spk_jp + '「'):
                    jp = jp[len(spk_jp):]
                    m = EN_PREFIX_RE.match(en)
                    if m:
                        spk_en, en = m.group(1).strip(), '"' + m.group(2).strip() + '"'
                else:  # the "speaker" is just the text before a 『』 quote: narration
                    spk_jp = spk_en = ''

            kind = KIND_MAP.get(kind_raw, 'd' if (spk_jp or spk_en) else 'n')
            if kind == 'd' and narr:
                kind = 'n'
            if kind == 'd' and not (spk_jp or spk_en) and kind_raw != 'dialogue':
                kind = 'n'

            line = [kind, spk_jp, jp, spk_en, en]
            note = '' if e['extra'] else e['note']
            if note:
                line.append(note)
            cur['lines'].append(line)

        sections = [s for s in sections if any(l[0] != 'h' for l in s['lines'])]
        if not sections:
            continue
        chapters.append({'name': pretty_chapter(ws.title), 'sheet': ws.title, 'sections': sections})

    # A note repeated on most lines is boilerplate (e.g. which build the English came from):
    # it adds megabytes and tells the reader nothing line by line, so drop it.
    counts, total = {}, 0
    for ch in chapters:
        for sec in ch['sections']:
            for l in sec['lines']:
                if l[0] == 'h':
                    continue
                total += 1
                if len(l) > 5:
                    counts[l[5]] = counts.get(l[5], 0) + 1
    boiler = {n for n, c in counts.items() if c > total / 2}
    for n in boiler:
        print(f'Dropping note repeated on {counts[n]} of {total} lines: {n[:80]}')
    if boiler:
        for ch in chapters:
            for sec in ch['sections']:
                for l in sec['lines']:
                    if len(l) > 5 and l[5] in boiler:
                        del l[5:]
    return chapters


# Sections are grouped into chunk files of roughly this many bytes, so opening a scene
# downloads tens of kilobytes instead of a whole chapter (some chapters are several MB).
CHUNK_TARGET_BYTES = 96 * 1024


def dump_compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def load_from_json(script_dir):
    """Rebuild the chapter list from a previously generated site/scripts/<id>/ folder."""
    with open(os.path.join(script_dir, 'meta.json'), encoding='utf-8') as fh:
        meta = json.load(fh)
    files = {}

    def load(rel):
        if rel not in files:
            with open(os.path.join(OUT_ROOT, rel), encoding='utf-8') as fh:
                files[rel] = json.load(fh)
        return files[rel]

    chapters = []
    for ch in meta['chapters']:
        sections = []
        for si, sec in enumerate(ch['sections']):
            if sec.get('f'):
                sections.append(load(sec['f'])['sections'][sec['o']])
            else:
                sections.append(load(ch['file'])['sections'][si])
        chapters.append({'name': ch['name'], 'sections': sections})
    return chapters


def write_script(script_id, chapters):
    out_dir = os.path.join(OUT_ROOT, script_id)
    os.makedirs(out_dir, exist_ok=True)
    for f in os.listdir(out_dir):
        if f.endswith('.json'):
            os.remove(os.path.join(out_dir, f))

    chapter_meta = []
    total = 0
    files_written = 0
    for ci, ch in enumerate(chapters):
        chunks, cur, cur_size = [], [], 0
        for sec in ch['sections']:
            size = len(dump_compact(sec).encode('utf-8'))
            if cur and cur_size + size > CHUNK_TARGET_BYTES:
                chunks.append(cur)
                cur, cur_size = [], 0
            cur.append(sec)
            cur_size += size
        if cur:
            chunks.append(cur)

        sec_meta = []
        for ki, chunk in enumerate(chunks):
            rel = f'{script_id}/c{ci + 1:02d}-{ki + 1:02d}.json'
            with open(os.path.join(OUT_ROOT, rel), 'w', encoding='utf-8') as fh:
                fh.write(dump_compact({'sections': chunk}))
            files_written += 1
            for oi, sec in enumerate(chunk):
                sec_meta.append({'name': sec['name'], 'lines': sum(1 for l in sec['lines'] if l[0] != 'h'), 'f': rel, 'o': oi})

        count = sum(s['lines'] for s in sec_meta)
        total += count
        chapter_meta.append({'name': ch['name'], 'lines': count, 'sections': sec_meta})

    # Per-script chapter/section outline (loaded only when the reader opens)
    with open(os.path.join(out_dir, 'meta.json'), 'w', encoding='utf-8') as fh:
        fh.write(dump_compact({'chapters': chapter_meta}))
    return total, len(chapter_meta), files_written, out_dir


def update_index(entry):
    """Small global index (loaded with the directory so cards can show a "Script" button)."""
    index_path = os.path.join(OUT_ROOT, 'index.json')
    index = {'scripts': []}
    if os.path.exists(index_path):
        with open(index_path, encoding='utf-8') as fh:
            index = json.load(fh)
    old = next((s for s in index.get('scripts', []) if s.get('id') == entry['id']), {})
    merged = {**old, **{k: v for k, v in entry.items() if v is not None}}
    # 'added' = when the script text first entered the site; 'updated' = last re-import (YYYY-MM-DD, UTC)
    today = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d')
    merged['added'] = old.get('added') or today
    merged['updated'] = today
    index['scripts'] = [s for s in index.get('scripts', []) if s.get('id') != entry['id']] + [merged]
    index['scripts'].sort(key=lambda s: (s.get('title') or s['id']).lower())
    with open(index_path, 'w', encoding='utf-8') as fh:
        json.dump(index, fh, ensure_ascii=False, indent=1)
        fh.write('\n')


def main():
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('workbook', nargs='?', help='Workbook to import (omit with --from-json)')
    ap.add_argument('--vid', help='VNDB VN id, e.g. v44202')
    ap.add_argument('--id', required=True, help='URL slug for this script, e.g. murder-mystery-paradox')
    ap.add_argument('--title', help='Display title (defaults to the VN title from the catalog)')
    ap.add_argument('--release', action='append', default=None, help='VNDB release id(s) the English text comes from')
    ap.add_argument('--note', default=None, help='Short note shown in the reader header')
    ap.add_argument('--skip-sheet', action='append', default=[], help='Sheet name(s) to skip (case-insensitive)')
    ap.add_argument('--from-json', action='store_true',
                    help='Re-chunk an already imported script from site/scripts/<id>/ (no workbook needed)')
    args = ap.parse_args()

    if not re.match(r'^[a-z0-9][a-z0-9-]*$', args.id):
        sys.exit('--id must be a lowercase slug (a-z, 0-9, -)')

    if args.from_json:
        chapters = load_from_json(os.path.join(OUT_ROOT, args.id))
    else:
        if not args.workbook:
            sys.exit('A workbook path is required (or use --from-json).')
        if not args.vid or not re.match(r'^v\d+$', args.vid):
            sys.exit('--vid must look like v12345')
        chapters = convert(args.workbook, args.id, skip_sheets=args.skip_sheet)
    if not chapters:
        sys.exit('No sheet with both a Japanese and an English column was found.')

    total, n_chapters, n_files, out_dir = write_script(args.id, chapters)
    update_index({
        'id': args.id,
        'vid': args.vid,
        'title': args.title if args.title is not None else (None if args.from_json else ''),
        'releases': args.release if args.release is not None else (None if args.from_json else []),
        'note': args.note if args.note is not None else (None if args.from_json else ''),
        'lines': total,
        'chapters': n_chapters,
    })
    print(f'{args.id}: {n_chapters} chapters, '
          f'{sum(len(c["sections"]) for c in chapters)} sections, {total} lines, {n_files} files -> {out_dir}')


if __name__ == '__main__':
    main()
