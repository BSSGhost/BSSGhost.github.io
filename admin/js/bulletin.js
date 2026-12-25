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
  doc.setFillColor(13, 31, 51);
  doc.rect(0, 0, 210, 48, 'F');
  doc.setFillColor(17, 111, 105);
  doc.rect(0, 45, 210, 3, 'F');
  doc.setFillColor(221, 177, 91);
  doc.circle(23, 22, 12, 'F');
  doc.addImage(logoData, 'PNG', 13.5, 12.5, 19, 19);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('LYNAQE DE SÉDHIOU', 40, 18);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(197, 213, 224);
  doc.setFontSize(7.5);
  doc.text('SUNU MOYENNE  |  ESPACE SCOLAIRE', 40, 25);
  doc.setDrawColor(255, 255, 255);
  doc.line(40, 31, 91, 31);
  doc.setTextColor(231, 193, 119);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('RELEVÉ DE RÉSULTATS', 40, 38);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(continuation ? 'BULLETIN · SUITE' : 'BULLETIN SCOLAIRE', 196, 19, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(205, 218, 228);
  doc.setFontSize(8);
  doc.text(String(data.term || '').toUpperCase(), 196, 27, { align: 'right' });
  doc.setFontSize(7);
  doc.text('DOCUMENT DE SUIVI PÉDAGOGIQUE', 196, 35, { align: 'right' });

  if (continuation) return 59;
  doc.setFillColor(246, 248, 250);
  doc.roundedRect(14, 57, 182, 30, 3, 3, 'F');
  doc.setFillColor(17, 111, 105);
  doc.roundedRect(14, 57, 2.5, 30, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(105, 119, 132);
  doc.text('NOM ET PRÉNOM', 22, 66);
  doc.text('MATRICULE', 22, 79);
  doc.text('CLASSE', 113, 66);
  doc.text('ANNÉE SCOLAIRE', 113, 79);
  doc.setTextColor(23, 43, 63);
  doc.setFontSize(10);
  doc.text(doc.splitTextToSize((student.first_name || '') + ' ' + (student.last_name || ''), 82)[0], 22, 73);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(String(student.matricule || 'Non renseigné'), 22, 83);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(doc.splitTextToSize(String(data.class || ''), 75)[0], 113, 73);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(String(schoolYear || '—'), 113, 83);
  return 98;
}

function drawTableHeading(doc, y) {
  doc.setFillColor(20, 57, 72);
  doc.roundedRect(14, y, 182, 10, 1.8, 1.8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.7);
  doc.text('DISCIPLINES', 19, y + 6.4);
  doc.text('COEF.', 119, y + 6.4, { align: 'center' });
  doc.text('DEV. 1', 139, y + 6.4, { align: 'center' });
  doc.text('DEV. 2', 157, y + 6.4, { align: 'center' });
  doc.text('COMPO.', 175, y + 6.4, { align: 'center' });
  doc.text('MOY. /20', 192, y + 6.4, { align: 'right' });
}

function drawStudentPdf(doc, data, student, rank, schoolYear, logoData) {
  let y = drawPdfHeader(doc, data, student, schoolYear, logoData);
  const average = student.general_average === null || student.general_average === undefined ? null : Number(student.general_average);
  const mention = mentionForAverage(average);

  doc.setFillColor(235, 245, 243);
  doc.roundedRect(14, y, 182, 34, 3, 3, 'F');
  doc.setFillColor(17, 111, 105);
  doc.roundedRect(14, y, 2.5, 34, 1, 1, 'F');
  doc.setDrawColor(205, 224, 220);
  doc.line(91, y + 6, 91, y + 28);
  doc.line(139, y + 6, 139, y + 28);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(76, 105, 104);
  doc.text('MOYENNE GÉNÉRALE', 21, y + 9);
  doc.setTextColor(15, 78, 76);
  doc.setFontSize(22);
  doc.text(average === null ? '—' : formatNumber(average), 21, y + 27);
  doc.setFontSize(7);
  doc.setTextColor(76, 105, 104);
  doc.text('/ 20', average === null ? 21 : 57, y + 27);
  doc.setFontSize(6.5);
  doc.setTextColor(76, 105, 104);
  doc.text('RANG', 101, y + 9);
  doc.setFontSize(16);
  doc.setTextColor(15, 78, 76);
  doc.text(rank ? String(rank) + (rank === 1 ? 'er' : 'e') : '—', 101, y + 26);
  doc.setFontSize(6.5);
  doc.setTextColor(76, 105, 104);
  doc.text('APPRÉCIATION', 148, y + 9);
  doc.setFillColor(218, 238, 231);
  doc.roundedRect(147, y + 14, 42, 12, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(19, 77, 72);
  doc.text(doc.splitTextToSize(mention.label, 37)[0], 168, y + 21.5, { align: 'center' });

  y += 43;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(23, 43, 63);
  doc.text('DÉTAIL DES RÉSULTATS', 14, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(116, 129, 141);
  doc.text('Notes et moyennes par discipline', 196, y, { align: 'right' });
  y += 4;
  drawTableHeading(doc, y);
  y += 10;

  const subjects = Array.isArray(student.subjects) ? student.subjects : [];
  for (let index = 0; index < subjects.length; index += 1) {
    if (y > 252) {
      doc.addPage();
      y = drawPdfHeader(doc, data, student, schoolYear, logoData, true);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(23, 43, 63);
      doc.text('DÉTAIL DES RÉSULTATS · SUITE', 14, y);
      y += 5;
      drawTableHeading(doc, y);
      y += 10;
    }
    const subject = subjects[index];
    const rowHeight = 9;
    if (index % 2 === 0) {
      doc.setFillColor(246, 249, 250);
      doc.roundedRect(14, y, 182, rowHeight, 1, 1, 'F');
    }
    doc.setDrawColor(228, 234, 238);
    doc.setLineWidth(.15);
    doc.line(14, y + rowHeight, 196, y + rowHeight);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(35, 52, 68);
    doc.text(doc.splitTextToSize(String(subject.name || ''), 91)[0], 19, y + 5.9);
    doc.setTextColor(89, 105, 118);
    doc.text(String(subject.coefficient ?? '—'), 119, y + 5.9, { align: 'center' });
    doc.text(formatNote(subject.devoir1), 139, y + 5.9, { align: 'center' });
    doc.text(formatNote(subject.devoir2), 157, y + 5.9, { align: 'center' });
    doc.text(formatNote(subject.composition), 175, y + 5.9, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    const weak = subject.average !== null && Number(subject.average) < 10;
    doc.setTextColor(weak ? 176 : 17, weak ? 65 : 82, weak ? 65 : 76);
    doc.text(subject.average === null ? '—' : formatNumber(subject.average), 192, y + 5.9, { align: 'right' });
    y += rowHeight;
  }
  if (subjects.length === 0) {
    doc.setTextColor(105, 116, 128);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.text('Aucune matière affectée à cette classe pour cette période.', 19, y + 8);
    y += 18;
  }

  const observationLines = doc.splitTextToSize(String(student.observation || 'Aucune observation renseignée par le conseil de classe.'), 166).slice(0, 5);
  const observationHeight = Math.max(31, 17 + observationLines.length * 4.2);
  if (y + observationHeight + 50 > 278) {
    doc.addPage();
    y = drawPdfHeader(doc, data, student, schoolYear, logoData, true) + 8;
  } else {
    y += 12;
  }
  doc.setFillColor(247, 248, 250);
  doc.roundedRect(14, y, 182, observationHeight, 2.5, 2.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(69, 84, 98);
  doc.text('OBSERVATION LORS DU CONSEIL DE CLASSE', 20, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(65, 79, 92);
  doc.text(observationLines, 20, y + 16);
  y += observationHeight + 11;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(68, 83, 97);
  doc.text('LE PROFESSEUR PRINCIPAL', 25, y);
  doc.text('LE CHEF D’ÉTABLISSEMENT', 126, y);
  doc.setDrawColor(160, 174, 188);
  doc.line(20, y + 22, 88, y + 22);
  doc.line(120, y + 22, 190, y + 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.setTextColor(126, 137, 147);
  doc.text('Signature et cachet', 20, y + 27);
  doc.text('Signature et cachet', 120, y + 27);
  doc.setDrawColor(17, 111, 105);
  doc.setLineWidth(.6);
  doc.line(14, 282, 196, 282);
  doc.setFontSize(6.5);
  doc.setTextColor(80, 100, 112);
  doc.text('LYNAQE DE SÉDHIOU  ·  SUNU MOYENNE', 14, 288);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(17, 111, 105);
  doc.text('BULLETIN SCOLAIRE', 196, 288, { align: 'right' });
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
        <section class="bltn-observation-preview"><strong>Observation lors du conseil de classe</strong><p>${escapeHtml(selected.observation || "Aucune observation renseignée pour le moment.")}</p></section><div class="bltn-table-wrap" tabindex="0" role="region" aria-label="Notes du bulletin">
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
