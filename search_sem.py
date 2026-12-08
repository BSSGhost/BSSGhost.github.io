import re
with open('index.html', 'r', encoding='utf8') as f:
    c = f.read()
# Find all occurrences of Sem1 or Sem2 (case insensitive, as standalone patterns)
for m in re.finditer(r'[Ss]em[12]', c):
    start = max(0, m.start()-40)
    end = min(len(c), m.end()+40)
    print(f'Pos {m.start()}: ...{c[start:end]}...')
