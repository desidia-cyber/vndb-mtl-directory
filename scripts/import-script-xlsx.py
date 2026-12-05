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
"""

import argparse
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

SKIP_KINDS = {'resource'}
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
}


def norm_header(v):
    return re.sub(r'\s+', ' ', str(v or '')).strip().lower()


def find_columns(header):
    cols = {}
    for i, raw in enumerate(header):
        h = norm_header(raw)
        if not h:
            continue
        if 'jp' not in cols and (h == 'japanese' or h.startswith('japanese ')):
            cols['jp'] = i
        elif 'en' not in cols and h.startswith('english'):
            cols['en'] = i
        elif h in ('speaker (jp)', 'speaker tag', 'speaker', 'speaker (ja)'):
            cols.setdefault('spk_jp', i)
        elif h == 'speaker (en)':
            cols.setdefault('spk_en', i)
        elif h in ('file', 'script', 'scene', 'script file'):
            cols.setdefault('section', i)
        elif h in ('section', 'label'):
            cols.setdefault('label', i)
        elif h in ('kind', 'type'):
            cols.setdefault('kind', i)
        elif h in ('notes', 'note'):
            cols.setdefault('notes', i)
    return cols


def clean_text(s):
    if s is None:
        return ''
    s = str(s).replace('\r\n', '\n').replace('\r', '\n')
    # A leading "^g017" line is a speaker tag, not text
    s = re.sub(r'^\^g\d+[^\S\n]*\n?', '', s)
    s = CONTROL_CODE_RE.sub('', s)
    lines = [ln.strip(' \t　') for ln in s.split('\n')]
    return '\n'.join(ln for ln in lines if ln).strip()


def speaker_from_tag(raw_tag, jp_text):
    """Returns (speaker or '', is_narration)."""
    tag = str(raw_tag or '').strip()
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
    return name.replace('_', ' ').strip()


def cell(row, cols, key):
    i = cols.get(key)
    if i is None or i >= len(row):
        return None
    return row[i]


def convert(path, script_id):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    chapters = []
    for ws in wb.worksheets:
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

        sections = []
        cur = None
        last_label = None
        for row in rows:
            if not row:
                continue
            kind_raw = norm_header(cell(row, cols, 'kind'))
            if kind_raw in SKIP_KINDS:
                continue
            jp_raw = cell(row, cols, 'jp')
            en_raw = cell(row, cols, 'en')
            jp = clean_text(jp_raw)
            en = clean_text(en_raw)
            if not jp and not en:
                continue

            sec_name = str(cell(row, cols, 'section') or ws.title).strip()
            if cur is None or cur['name'] != sec_name:
                cur = {'name': sec_name, 'lines': []}
                sections.append(cur)
                last_label = None

            label = str(cell(row, cols, 'label') or '').strip()
            if label and label != last_label:
                cur['lines'].append(['h', '', label, '', ''])
            last_label = label or last_label

            spk_jp, narr = speaker_from_tag(cell(row, cols, 'spk_jp'), jp_raw)
            spk_en_raw = cell(row, cols, 'spk_en')
            spk_en = SPEAKER_ID_SUFFIX_RE.sub('', str(spk_en_raw).strip()) if spk_en_raw else spk_jp

            kind = KIND_MAP.get(kind_raw, 'd' if (spk_jp or spk_en) else 'n')
            if kind == 'd' and narr:
                kind = 'n'
            if kind == 'd' and not (spk_jp or spk_en) and kind_raw != 'dialogue':
                kind = 'n'

            line = [kind, spk_jp, jp, spk_en, en]
            note = str(cell(row, cols, 'notes') or '').strip()
            if note:
                line.append(note)
            cur['lines'].append(line)

        sections = [s for s in sections if any(l[0] != 'h' for l in s['lines'])]
        if not sections:
            continue
        chapters.append({'name': pretty_chapter(ws.title), 'sheet': ws.title, 'sections': sections})
    return chapters


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('workbook')
    ap.add_argument('--vid', required=True, help='VNDB VN id, e.g. v44202')
    ap.add_argument('--id', required=True, help='URL slug for this script, e.g. murder-mystery-paradox')
    ap.add_argument('--title', help='Display title (defaults to the VN title from the catalog)')
    ap.add_argument('--release', action='append', default=[], help='VNDB release id(s) the English text comes from')
    ap.add_argument('--note', default='', help='Short note shown in the reader header')
    args = ap.parse_args()

    if not re.match(r'^v\d+$', args.vid):
        sys.exit('--vid must look like v12345')
    if not re.match(r'^[a-z0-9][a-z0-9-]*$', args.id):
        sys.exit('--id must be a lowercase slug (a-z, 0-9, -)')

    chapters = convert(args.workbook, args.id)
    if not chapters:
        sys.exit('No sheet with both a Japanese and an English column was found.')

    out_dir = os.path.join(OUT_ROOT, args.id)
    os.makedirs(out_dir, exist_ok=True)
    for f in os.listdir(out_dir):
        if f.endswith('.json'):
            os.remove(os.path.join(out_dir, f))

    chapter_meta = []
    total = 0
    for i, ch in enumerate(chapters):
        fname = f'c{i + 1:02d}.json'
        with open(os.path.join(out_dir, fname), 'w', encoding='utf-8') as fh:
            json.dump({'sections': ch['sections']}, fh, ensure_ascii=False, separators=(',', ':'))
        count = sum(1 for s in ch['sections'] for l in s['lines'] if l[0] != 'h')
        total += count
        chapter_meta.append({
            'name': ch['name'],
            'file': f'{args.id}/{fname}',
            'lines': count,
            'sections': [
                {'name': s['name'], 'lines': sum(1 for l in s['lines'] if l[0] != 'h')} for s in ch['sections']
            ],
        })

    # Per-script chapter/section outline (loaded only when the reader opens)
    with open(os.path.join(out_dir, 'meta.json'), 'w', encoding='utf-8') as fh:
        json.dump({'chapters': chapter_meta}, fh, ensure_ascii=False, separators=(',', ':'))

    # Small global index (loaded with the directory so cards can show a "Script" button)
    index_path = os.path.join(OUT_ROOT, 'index.json')
    index = {'scripts': []}
    if os.path.exists(index_path):
        with open(index_path, encoding='utf-8') as fh:
            index = json.load(fh)
    entry = {
        'id': args.id,
        'vid': args.vid,
        'title': args.title or '',
        'releases': args.release,
        'note': args.note,
        'lines': total,
        'chapters': len(chapter_meta),
    }
    index['scripts'] = [s for s in index.get('scripts', []) if s.get('id') != args.id] + [entry]
    index['scripts'].sort(key=lambda s: (s.get('title') or s['id']).lower())
    with open(index_path, 'w', encoding='utf-8') as fh:
        json.dump(index, fh, ensure_ascii=False, indent=1)
        fh.write('\n')

    print(f'{args.id}: {len(chapters)} chapters, '
          f'{sum(len(c["sections"]) for c in chapters)} sections, {total} lines -> {out_dir}')


if __name__ == '__main__':
    main()
