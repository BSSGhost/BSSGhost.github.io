function formatNumber(value) {
  return Number(value).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatNote(value) {
  return value === null || value === undefined ? '—' : formatNumber(Number(value));
}

function escapeHtml(value) {
  const span = document.createElement('span');
  span.textContent = value == null ? '' : String(value);
  return span.innerHTML;
}

function mentionForAverage(value) {
  if (value === null) return { label: 'À compléter', cls: 'neutral' };
  if (value < 10) return { label: 'Insuffisant', cls: 'low' };
  if (value < 14) return { label: 'Peut mieux faire', cls: 'mid' };
  if (value < 16) return { label: 'Bon travail', cls: 'good' };
  if (value < 18) return { label: 'Très bon travail', cls: 'good' };
  return { label: 'Travail excellent', cls: 'top' };
}

async function getLynaqeLogoDataUrl() {
  const response = await fetch('/LYNAQE.png', { cache: 'force-cache' });
  if (!response.ok) throw new Error('Impossible de charger le logo du LYNAQE.');
  const blob = await response.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Impossible de lire le logo du LYNAQE.'));
    reader.readAsDataURL(blob);
  });
}

function drawPdfHeader(doc, data, student, schoolYear, logoData, continuation = false) {
  const pageWidth = 210;
  doc.setFillColor(18, 35, 58);
  doc.rect(0, 0, pageWidth, 43, 'F');
  doc.setFillColor(25, 130, 119);
  doc.rect(0, 43, pageWidth, 3, 'F');
  doc.addImage(logoData, 'PNG', 13, 10, 20, 20);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text('LYNAQE DE SÉDHIOU', 39, 17);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('SUNU MOYENNE  |  GESTION SCOLAIRE', 39, 24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(continuation ? 'BULLETIN SCOLAIRE - SUITE' : 'BULLETIN SCOLAIRE', 192, 19, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(String(data.term || ''), 192, 27, { align: 'right' });

  if (continuation) return 58;
  doc.setFillColor(246, 248, 251);
  doc.setDrawColor(222, 230, 237);
  doc.roundedRect(14, 55, 182, 28, 3, 3, 'FD');
  doc.setTextColor(99, 113, 129);
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.text('ÉLÈVE', 20, 64);
  doc.text('MATRICULE', 20, 75);
  doc.text('CLASSE', 112, 64);
  doc.text('ANNÉE SCOLAIRE', 112, 75);
  doc.setTextColor(24, 42, 65);
  doc.setFontSize(10);
  doc.text(doc.splitTextToSize(`${student.first_name || ''} ${student.last_name || ''}`.trim(), 82)[0], 43, 64);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(String(student.matricule || '—'), 43, 75);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(String(data.class || ''), 145, 64);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(String(schoolYear || '—'), 145, 75);
  return 96;
}

function drawTableHeading(doc, y) {
  doc.setFillColor(29, 76, 91);
  doc.roundedRect(14, y, 182, 9, 1.5, 1.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('MATIÈRE', 18, y + 5.8);
  doc.text('COEF.', 119, y + 5.8, { align: 'center' });
  doc.text('DEV. 1', 139, y + 5.8, { align: 'center' });
  doc.text('DEV. 2', 157, y + 5.8, { align: 'center' });
  doc.text('COMPO.', 175, y + 5.8, { align: 'center' });
  doc.text('MOY.', 192, y + 5.8, { align: 'right' });
}

function drawStudentPdf(doc, data, student, rank, schoolYear, logoData) {
  let y = drawPdfHeader(doc, data, student, schoolYear, logoData);
  const average = student.general_average === null || student.general_average === undefined ? null : Number(student.general_average);
  const mention = mentionForAverage(average);

  doc.setFillColor(237, 246, 245);
  doc.setDrawColor(204, 226, 222);
  doc.roundedRect(14, y, 182, 31, 3, 3, 'FD');
  doc.setTextColor(76, 99, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('MOYENNE GÉNÉRALE', 21, y + 8);
  doc.setTextColor(19, 77, 79);
  doc.setFontSize(23);
  doc.text(average === null ? '—' : formatNumber(average), 21, y + 23);
  doc.setFontSize(8);
  doc.setTextColor(76, 99, 105);
  doc.text('/ 20', average === null ? 21 : 53, y + 23);
  doc.setFontSize(7);
  doc.text('RANG DANS LA CLASSE', 104, y + 8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(19, 77, 79);
  doc.setFontSize(16);
  doc.text(rank ? `${rank}${rank === 1 ? 'er' : 'e'}` : '—', 104, y + 22);
  doc.setFontSize(7);
  doc.setTextColor(76, 99, 105);
  doc.text('APPRÉCIATION', 148, y + 8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(19, 77, 79);
  doc.setFontSize(9);
  doc.text(doc.splitTextToSize(mention.label, 43)[0], 148, y + 21);

  y += 40;
  drawTableHeading(doc, y);
  y += 9;
  const subjects = Array.isArray(student.subjects) ? student.subjects : [];
  for (let index = 0; index < subjects.length; index += 1) {
    if (y > 255) {
      doc.addPage();
      y = drawPdfHeader(doc, data, student, schoolYear, logoData, true);
      drawTableHeading(doc, y);
      y += 9;
    }
    const subject = subjects[index];
    if (index % 2 === 0) {
      doc.setFillColor(246, 248, 251);
      doc.rect(14, y, 182, 8, 'F');
    }
    doc.setDrawColor(229, 234, 239);
    doc.line(14, y + 8, 196, y + 8);
    doc.setTextColor(35, 48, 65);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(doc.splitTextToSize(String(subject.name || ''), 94)[0], 18, y + 5.3);
    doc.text(String(subject.coefficient ?? '—'), 119, y + 5.3, { align: 'center' });
    doc.text(formatNote(subject.devoir1), 139, y + 5.3, { align: 'center' });
    doc.text(formatNote(subject.devoir2), 157, y + 5.3, { align: 'center' });
    doc.text(formatNote(subject.composition), 175, y + 5.3, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.text(subject.average === null ? '—' : formatNumber(subject.average), 192, y + 5.3, { align: 'right' });
    y += 8;
  }
  if (subjects.length === 0) {
    doc.setTextColor(105, 116, 128);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.text('Aucune matière affectée à cette classe pour cette période.', 18, y + 9);
    y += 18;
  }

  if (y > 250) { doc.addPage(); y = 28; }
  y += 9;
  doc.setDrawColor(211, 220, 228);
  doc.line(14, y, 196, y);
  y += 10;
  doc.setTextColor(76, 91, 108);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Le professeur principal', 28, y);
  doc.text('Le chef d’établissement', 142, y);
  doc.setDrawColor(160, 174, 188);
  doc.line(20, y + 22, 83, y + 22);
  doc.line(128, y + 22, 190, y + 22);
  doc.setTextColor(113, 125, 137);
  doc.setFontSize(7);
  doc.text('SUNU MOYENNE - LYNAQE de Sédhiou', 105, 284, { align: 'center' });
}

function rankFor(results, student) {
  if (student.general_average === null || student.general_average === undefined) return null;
  return results.filter((row) => row.general_average !== null && Number(row.general_average) > Number(student.general_average)).length + 1;
}

async function downloadPdf(data, student, schoolYear = '') {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) {
    window.print();
    return;
  }
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const name = `${student.first_name || ''} ${student.last_name || ''}`.trim();
  doc.setProperties({ title: `Bulletin scolaire - ${name}`, subject: `${data.class} - ${data.term}`, author: 'SUNU MOYENNE - LYNAQE de Sédhiou' });
  const logoData = await getLynaqeLogoDataUrl();
  drawStudentPdf(doc, data, student, rankFor(data.results, student), schoolYear, logoData);
  doc.save(`bulletin_${name.replace(/[^a-z0-9]+/gi, '_')}.pdf`);
}

export async function downloadClassBulletins(data, { schoolYear = '', className = '', termName = '' } = {}) {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) throw new Error('La génération PDF n’est pas disponible dans ce navigateur.');
  const results = Array.isArray(data?.results) ? data.results : [];
  if (!results.length) throw new Error('Aucun élève à inclure dans le bulletin de cette classe.');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const payload = { ...data, class: className || data.class, term: termName || data.term };
  doc.setProperties({ title: `Bulletins de ${payload.class} - ${payload.term}`, subject: `Année scolaire ${schoolYear}`, author: 'SUNU MOYENNE - LYNAQE de Sédhiou' });
  const logoData = await getLynaqeLogoDataUrl();
  results.forEach((student, index) => {
    if (index > 0) doc.addPage();
    drawStudentPdf(doc, payload, student, rankFor(results, student), schoolYear, logoData);
  });
  const safe = String(payload.class || 'classe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  doc.save(`bulletins-${safe}-${String(payload.term || 'periode').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.pdf`);
}

export async function showAdminBulletin({ student, classId, termId, api }) {
  if (document.querySelector('.bltn-modal')) return;
  const data = await api(`/api/admin/results?class_id=${encodeURIComponent(classId)}&term_id=${encodeURIComponent(termId)}`);
  const selected = data.results.find((row) => String(row.student_id) === String(student.id));
  if (!selected) throw new Error('Les résultats de cet élève sont introuvables.');

  const rank = rankFor(data.results, selected);
  const average = selected.general_average === null ? null : Number(selected.general_average);
  const mention = mentionForAverage(average);
  const studentName = `${student.first_name} ${student.last_name}`;
  const modal = document.createElement('div');
  modal.className = 'bltn-modal';
  modal.innerHTML = `
    <div class="bltn-overlay" data-close></div>
    <section class="bltn-card" role="dialog" aria-modal="true" aria-labelledby="admin-bltn-title" tabindex="-1">
      <header class="bltn-head">
        <img class="bltn-logo" src="/LYNAQE.png" alt="" height="44">
        <div class="bltn-head-text">
          <p class="bltn-eyebrow">Bulletin scolaire</p>
          <h3 id="admin-bltn-title">${escapeHtml(studentName)}</h3>
          <p class="bltn-meta">${escapeHtml(student.class_name || data.class)} · ${escapeHtml(data.term)} · ${escapeHtml(student.school_year || '')}</p>
        </div>
        <button type="button" class="bltn-x" data-close aria-label="Fermer">×</button>
      </header>
      <div class="bltn-body">
        <section class="bltn-summary bltn-tone-${mention.cls}" aria-label="Moyenne générale">
          <div class="bltn-summary-main">
            <p class="bltn-summary-label">Moyenne générale</p>
            <p class="bltn-summary-value"><strong>${average === null ? '—' : formatNumber(average)}</strong>${average === null ? '' : '<span>/20</span>'}</p>
          </div>
          <div class="bltn-appreciation">
            <span class="bltn-appreciation-label">Rang</span>
            <span class="bltn-appreciation-chip">${rank === null ? '—' : `${rank}${rank === 1 ? 'er' : 'e'}`}</span>
            <span class="bltn-appreciation-label">Appréciation</span>
            <span class="bltn-appreciation-chip">${escapeHtml(mention.label)}</span>
          </div>
        </section>
        <div class="bltn-table-wrap" tabindex="0" role="region" aria-label="Notes du bulletin">
          <table class="bltn-table">
            <thead><tr><th class="bltn-col-subject">Matière</th><th class="bltn-col-num">Coefficient</th><th class="bltn-col-num">Moyenne</th></tr></thead>
            <tbody>${selected.subjects.map((subject) => `<tr><th scope="row">${escapeHtml(subject.name)}</th><td class="bltn-col-num">${escapeHtml(subject.coefficient)}</td><td class="bltn-col-num">${subject.average === null ? '—' : formatNumber(subject.average)}</td></tr>`).join('')}</tbody>
          </table>
        </div>
      </div>
      <footer class="bltn-foot">
        <button type="button" class="bltn-btn bltn-btn-text" data-close>Fermer</button>
        <div class="bltn-foot-main">
          <button type="button" class="bltn-btn bltn-btn-secondary" data-pdf>Télécharger le PDF</button>
          <button type="button" class="bltn-btn bltn-btn-primary" data-print>Imprimer</button>
        </div>
      </footer>
    </section>`;
  document.body.appendChild(modal);
  const card = modal.querySelector('.bltn-card');
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  const close = () => { modal.remove(); document.body.style.overflow = previousOverflow; };
  modal.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', close));
  modal.querySelector('[data-pdf]').addEventListener('click', () => downloadPdf(data, selected, student.school_year || ''));
  modal.querySelector('[data-print]').addEventListener('click', () => {
    document.body.classList.add('bltn-printing');
    window.addEventListener('afterprint', () => document.body.classList.remove('bltn-printing'), { once: true });
    window.print();
  });
  modal.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  card.focus();
}
