#!/usr/bin/env python3
import sys

with open('server.js', 'r') as f:
    lines = f.readlines()

# Find and fix line 626 - add braces to if statement
for i, line in enumerate(lines):
    if i == 625 and 'if (!teachers.length)' in line and 'return json' in line:
        # Replace this line with braced version
        lines[i] = '  if (!teachers.length) { return json(res, 404, { error: \\'professeur_introuvable\\', message: \\'Cet enseignant est introuvable ou inactif.\\' }); }\\n'
        print(f'Fixed line {i+1}')
        break

with open('server.js', 'w') as f:
    f.writelines(lines)

print('Done')