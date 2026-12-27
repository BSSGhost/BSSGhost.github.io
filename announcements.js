(() => {
  const style = document.createElement('style');
  style.textContent = `
    .sm-ann-btn{position:fixed;right:22px;bottom:22px;z-index:9998;border:0;border-radius:999px;background:#14243b;color:#fff;padding:13px 17px;box-shadow:0 10px 30px #14243b35;font:700 13px system-ui;cursor:pointer}
    .sm-ann-count{display:inline-grid;place-items:center;min-width:19px;height:19px;margin-left:7px;padding:0 5px;border-radius:99px;background:#e9a23b;color:#14243b;font-size:11px}
    .sm-ann-panel{position:fixed;right:22px;bottom:78px;z-index:9999;width:min(390px,calc(100vw - 28px));max-height:min(70vh,580px);overflow:auto;background:#fff;border:1px solid #e4e9f1;border-radius:18px;box-shadow:0 20px 60px #14243b2b;color:#18263b;font:14px/1.5 system-ui}
    .sm-ann-head{display:flex;align-items:center;justify-content:space-between;padding:16px 18px;background:#14243b;color:#fff;position:sticky;top:0}
    .sm-ann-head strong{font-size:15px}.sm-ann-close{border:0;background:#ffffff20;color:#fff;border-radius:8px;padding:5px 9px;cursor:pointer}
    .sm-ann-item{padding:15px 18px;border-bottom:1px solid #edf0f5}.sm-ann-item:last-child{border-bottom:0}
    .sm-ann-item h4{margin:0 0 5px;font-size:14px}.sm-ann-item p{margin:0;color:#64748b;white-space:pre-wrap}
    .sm-ann-tag{display:inline-block;margin-bottom:7px;border-radius:99px;padding:3px 8px;background:#e8effa;color:#2456a6;font-size:10px;font-weight:800;text-transform:uppercase}
    .sm-ann-tag.urgent{background:#fde9e9;color:#b83d3d}.sm-ann-tag.important{background:#fff3dc;color:#986117}
    .sm-ann-empty{padding:25px;text-align:center;color:#778399}
    @media(max-width:480px){.sm-ann-btn{right:14px;bottom:14px}.sm-ann-panel{right:14px;bottom:68px}}
  `;
  document.head.appendChild(style);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  Promise.all([fetch('/api/public/announcements',{credentials:'same-origin'}),fetch('/api/public/exams',{credentials:'same-origin'})]).then(async responses=>{
    if(responses.some(r=>!r.ok))throw new Error('feed_unavailable');
    const [annData,examData]=await Promise.all(responses.map(r=>r.json()));
    const rows=Array.isArray(annData.announcements)?annData.announcements:[];
    const exams=Array.isArray(examData.exams)?examData.exams:[];
    if(!rows.length&&!exams.length)return;
    const button=document.createElement('button');button.className='sm-ann-btn';button.type='button';button.innerHTML='Infos scolaires <span class="sm-ann-count">'+(rows.length+exams.length)+'</span>';
    const panel=document.createElement('section');panel.className='sm-ann-panel';panel.hidden=true;panel.setAttribute('aria-label','Annonces de l’établissement');
    panel.innerHTML='<div class="sm-ann-head"><strong>Informations de l’établissement</strong><button type="button" class="sm-ann-close" aria-label="Fermer">✕</button></div>'+(exams.length?'<article class="sm-ann-item"><span class="sm-ann-tag important">Examens à venir</span>'+exams.map(x=>'<div style="padding:7px 0;border-bottom:1px solid #edf0f5"><h4>'+esc(x.title)+'</h4><p>'+esc(new Date(String(x.exam_date).slice(0,10)+"T12:00:00").toLocaleDateString("fr-FR"))+' · '+esc([x.class_name,x.subject_name,x.term_name].filter(Boolean).join(' · ')||'Toutes les classes')+' · '+esc(String(x.start_time||'').slice(0,5)||'Horaire à préciser')+'</p></div>').join('')+'</article>':'')+rows.map(x=>{
      const level=x.priority==='URGENT'?'urgent':x.priority==='IMPORTANT'?'important':'';
      const label=x.priority==='URGENT'?'Urgent':x.priority==='IMPORTANT'?'Important':'Information';
      return '<article class="sm-ann-item"><span class="sm-ann-tag '+level+'">'+label+'</span><h4>'+esc(x.title)+'</h4><p>'+esc(x.body)+'</p></article>';
    }).join('');
    button.addEventListener('click',()=>{panel.hidden=!panel.hidden;});
    panel.querySelector('.sm-ann-close').addEventListener('click',()=>{panel.hidden=true;});
    document.body.append(button,panel);
  }).catch(()=>{});
})();
