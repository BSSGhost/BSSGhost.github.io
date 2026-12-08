import re
with open('index.html', 'r', encoding='utf8') as f:
    c = f.read()

# Replace "Comparer Sem1 / Sem2" with "Comparer S1 / S2"
c = c.replace('Comparer Sem1 / Sem2', 'Comparer S1 / S2')

# Also check for any other Sem1/Sem2 patterns that might need updating
# in the evolution/stats section - replace standalone Sem1/Sem2 with S1/S2
# but keep Semestre1/Semestre2 intact

with open('index.html', 'w', encoding='utf8') as f:
    f.write(c)

print('Done - replaced Comparer Sem1 / Sem2 with Comparer S1 / S2')
