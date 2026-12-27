const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toast = (message) => { const el=$('#toast');el.textContent=message;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',3200); };
async function api(path,options={}) {
  const response=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});
  let data={};try{data=await response.json()}catch{}
  if(response.status===401){location.href='/admin/';throw new Error('Session expirée.');}
  if(!response.ok)throw new Error(data.message||data.error||('Erreur '+response.status));
  return data;
}
let exams=[],announcements=[],years=[],classes=[],subjects=[],terms=[];
function tab(name){document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.tab===name));document.querySelectorAll('.panel').forEach(x=>x.classList.toggle('active',x.id==='panel-'+name));}
document.querySelectorAll('.tab').forEach(x=>x.addEventListener('click',()=>tab(x.dataset.tab)));
const fmtDate=(v)=>v?new Date(String(v).slice(0,10)+'T12:00:00').toLocaleDateString('fr-FR'):'—';
async function loadReferences(){
  const results=await Promise.allSettled([api('/api/admin/classes'),api('/api/admin/subjects'),api('/api/admin/terms'),api('/api/admin/teachers')]);
  const [c,s,t,p]=results.map(x=>x.status==='fulfilled'?x.value:{});
  classes=c.classes||[];subjects=s.subjects||[];terms=t.terms||[];
  $('#exam-class').innerHTML='<option value="">Toutes les classes</option>'+classes.map(x=>'<option value="'+x.id+'">'+esc(x.name)+'</option>').join('');
  $('#exam-subject').innerHTML='<option value="">Toutes les matières</option>'+subjects.map(x=>'<option value="'+x.id+'">'+esc(x.name)+'</option>').join('');
  $('#exam-term').innerHTML='<option value="">Non précisé</option>'+terms.map(x=>'<option value="'+x.id+'">'+esc(x.name)+'</option>').join('');
  $('#exam-proctor').innerHTML='<option value="">Non attribué</option>'+(p.teachers||[]).filter(x=>x.is_active).map(x=>'<option value="'+x.id+'">'+esc(x.full_name)+'</option>').join('');
}
async function loadDashboard(){
  const host=$('#dashboard-content');host.innerHTML='<div class="empty">Analyse des résultats en cours…</div>';
  try{
    const data=await api('/api/admin/academic-dashboard');
    if(data.empty){host.innerHTML='<div class="notice">Aucun résultat exploitable pour le moment. Vérifiez que les notes ont été saisies et que les semestres sont configurés.</div>';return;}
    const s=data.stats||{};
    const cards=[
      ['Moyenne générale',s.establishment_average==null?'—':Number(s.establishment_average).toFixed(2)+'/20','Établissement'],
      ['Taux de réussite',s.success_rate==null?'—':Number(s.success_rate).toFixed(1)+' %','Élèves avec une moyenne ≥ 12/20'],
      ['Élèves à accompagner',(data.at_risk||[]).length,'Moyenne générale inférieure à 12/20'],
      ['Élèves évalués',s.evaluated??0,(s.unevaluated||0)+' sans moyenne complète']
    ];
    const stats='<div class="grid">'+cards.map(x=>'<article class="stat"><span>'+esc(x[0])+'</span><strong>'+esc(x[1])+'</strong><small>'+esc(x[2])+'</small></article>').join('')+'</div>';
    const risk=data.at_risk||[];
    const riskHtml='<section class="card"><h4>Élèves nécessitant un accompagnement</h4><p class="sub">Liste classée de la moyenne la plus faible à la plus élevée.</p>'+(risk.length?'<div class="table-wrap"><table><thead><tr><th>Élève</th><th>Classe</th><th>Moyenne</th><th>Niveau de suivi</th><th>Matières à renforcer</th></tr></thead><tbody>'+risk.slice(0,50).map(x=>'<tr><td><strong>'+esc(x.first_name+' '+x.last_name)+'</strong></td><td>'+esc(x.class_name)+'</td><td><span class="pill red">'+Number(x.average).toFixed(2)+'/20</span></td><td><span class="pill '+(x.average<8?'red':'orange')+'">'+esc(x.level)+'</span></td><td>'+esc((x.difficulties||[]).map(d=>d.name+' ('+Number(d.average).toFixed(1)+')').join(', ')||'À analyser')+'</td></tr>').join('')+'</tbody></table></div>':'<div class="empty">Aucun élève sous le seuil de 12/20 dans les résultats disponibles.</div>')+'</section>';
    const subs=data.subjects||[];
    const subHtml='<section class="card"><h4>Matières nécessitant une attention</h4><p class="sub">Moyenne observée et nombre d’élèves sous le seuil de 12/20.</p>'+(subs.length?'<div class="list">'+subs.slice(0,8).map(x=>'<div class="item"><div><strong>'+esc(x.name)+'</strong><p>Moyenne : '+(x.average==null?'—':Number(x.average).toFixed(2)+'/20')+' · '+Number(x.below_threshold||0)+' élève(s) sous 12/20</p><small>'+Number(x.evaluated||0)+' moyenne(s) calculée(s)</small></div><span class="pill '+(x.average!=null&&x.average<12?'orange':'green')+'">'+(x.average==null?'—':Number(x.average).toFixed(1)+'/20')+'</span></div>').join('')+'</div>':'<div class="empty">Aucune statistique par matière disponible.</div>')+'</section>';
    host.innerHTML='<div class="notice">Année scolaire : <strong>'+esc(data.year?.label||'—')+'</strong> · Période : '+(data.period==='annual'?'Année complète':data.period==='semester1'?'Semestre 1':'Semestre 2')+'</div>'+stats+'<div class="columns">'+riskHtml+subHtml+'</div>';
  }catch(e){host.innerHTML='<div class="notice">'+esc(e.message)+'</div>';}
}
function renderExams(){
  const host=$('#exam-list');
  if(!exams.length){host.innerHTML='<div class="empty">Aucune évaluation programmée.</div>';return;}
  host.innerHTML=exams.map(x=>'<article class="item"><div><strong>'+esc(x.title)+'</strong><p>'+esc([x.class_name,x.subject_name,x.term_name].filter(Boolean).join(' · ')||'Toutes les classes')+'</p><small>'+fmtDate(x.exam_date)+' · '+esc(String(x.start_time||'').slice(0,5)||'Horaire à préciser')+(x.room?' · '+esc(x.room):'')+(x.proctor_name?' · Surveillant : '+esc(x.proctor_name):'')+'</small><p>'+esc(x.description||'')+'</p><span class="pill '+(x.status==='PUBLISHED'?'green':x.status==='CANCELLED'?'red':'blue')+'">'+(x.status==='PUBLISHED'?'Publié':x.status==='CANCELLED'?'Annulé':'Planifié')+'</span></div><div class="actions"><button class="btn ghost" data-exam-status="'+x.id+'" data-status="'+(x.status==='PUBLISHED'?'PLANNED':'PUBLISHED')+'">'+(x.status==='PUBLISHED'?'Dépublier':'Publier')+'</button><button class="btn danger" data-exam-delete="'+x.id+'">Supprimer</button></div></article>').join('');
}
async function loadExams(){const d=await api('/api/admin/exams');exams=d.exams||[];renderExams();}
function renderAnnouncements(){
  const host=$('#announcement-list');
  if(!announcements.length){host.innerHTML='<div class="empty">Aucune annonce enregistrée.</div>';return;}
  host.innerHTML=announcements.map(x=>'<article class="item"><div><strong>'+esc(x.title)+'</strong><p>'+esc(x.body)+'</p><small>'+esc(x.audience)+' · '+esc(x.priority)+' · '+fmtDate(x.created_at)+'</small><p><span class="pill '+(x.is_published?'green':'orange')+'">'+(x.is_published?'Publiée':'Brouillon')+'</span></p></div><div class="actions"><button class="btn ghost" data-announcement-toggle="'+x.id+'" data-published="'+(!x.is_published)+'">'+(x.is_published?'Dépublier':'Publier')+'</button><button class="btn danger" data-announcement-delete="'+x.id+'">Supprimer</button></div></article>').join('');
}
async function loadAnnouncements(){try{const d=await api('/api/admin/announcements');announcements=d.announcements||[];renderAnnouncements();}catch(e){$('#announcement-list').innerHTML='<div class="notice">'+esc(e.message)+'</div>';}}
$('#exam-form').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);const body=Object.fromEntries(f.entries());
  try{await api('/api/admin/exams',{method:'POST',body:JSON.stringify(body)});e.currentTarget.reset();await loadExams();toast('Évaluation enregistrée.');}catch(err){toast(err.message);}
});
$('#announcement-form').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);const body=Object.fromEntries(f.entries());body.is_published=f.get('is_published')==='true';
  try{await api('/api/admin/announcements',{method:'POST',body:JSON.stringify(body)});e.currentTarget.reset();await loadAnnouncements();toast('Annonce enregistrée.');}catch(err){toast(err.message);}
});
document.addEventListener('click',async e=>{
  const examStatus=e.target.closest('[data-exam-status]');const examDelete=e.target.closest('[data-exam-delete]');
  const annToggle=e.target.closest('[data-announcement-toggle]');const annDelete=e.target.closest('[data-announcement-delete]');
  try{
    if(examStatus){await api('/api/admin/exams/'+examStatus.dataset.examStatus,{method:'PATCH',body:JSON.stringify({status:examStatus.dataset.status})});await loadExams();toast('Statut de l’évaluation mis à jour.');}
    if(examDelete&&confirm('Supprimer définitivement cette évaluation ?')){await api('/api/admin/exams/'+examDelete.dataset.examDelete,{method:'DELETE'});await loadExams();toast('Évaluation supprimée.');}
    if(annToggle){await api('/api/admin/announcements/'+annToggle.dataset.announcementToggle,{method:'PATCH',body:JSON.stringify({is_published:annToggle.dataset.published==='true'})});await loadAnnouncements();toast('Publication mise à jour.');}
    if(annDelete&&confirm('Supprimer définitivement cette annonce ?')){await api('/api/admin/announcements/'+annDelete.dataset.announcementDelete,{method:'DELETE'});await loadAnnouncements();toast('Annonce supprimée.');}
  }catch(err){toast(err.message);}
});
$('#refresh-dashboard').addEventListener('click',loadDashboard);
async function boot(){
  try{const me=await api('/api/admin/me');if(!me.user){location.href='/admin/';return;}
    if(me.user.role_name!=='principal'&&!me.user.permissions?.includes('grades.view')&&!me.user.permissions?.includes('classes.view'))throw new Error('Droits insuffisants.');
    await Promise.all([loadReferences(),loadDashboard(),loadExams(),loadAnnouncements()]);
  }catch(e){$('#dashboard-content').innerHTML='<div class="notice">'+esc(e.message)+'</div>';}
}
boot();
