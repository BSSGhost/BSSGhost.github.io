import re
with open('index.html', 'r', encoding='utf8') as f:
    c = f.read()
# Find ALL occurrences including Semestre1/Semestre2
for m in re.finditer(r'[Ss]emestre[12]|[Ss]em[12]', c):
    start = max(0, m.start()-40)
    end = min(len(c), m.end()+40)
    print(f'Pos {m.start()}: type={m.group()!r} ...{c[start:end]}...')
