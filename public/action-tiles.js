'use strict';
(function(){
  const icons={
    reiniciar_totem:'<path d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6"/>',
    apagar_totem:'<path d="M12 2v10M18.4 6.6a9 9 0 1 1-12.8 0"/>',
    reiniciar_chrome:'<circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"/>',
    ver_estado:'<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    ver_ip:'<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    remoto:'<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4M9 10l2 2 4-4"/>',
    ver_procesos:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    ver_disco:'<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/>',
    diagnostico:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    reiniciar_vnc:'<path d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6"/>'
  };
  const labels={reiniciar_chrome:'Reiniciar Chrome (kiosco)',apagar_totem:'Apagar tótem',reiniciar_vnc:'Reiniciar TightVNC',ver_estado:'Ver estado del equipo',ver_ip:'Ver IP y red',ver_procesos:'Ver procesos activos',remoto:'Control remoto'};
  const order=['remoto','reiniciar_totem','apagar_totem','reiniciar_chrome','ver_estado','ver_ip','ver_procesos','ver_disco','diagnostico','reiniciar_vnc'];
  const statusText={pending:'Ejecutando',ok:'Completado',fail:'Error'};
  function ordered(actions){return [...actions].sort((a,b)=>(order.indexOf(a.key)<0?99:order.indexOf(a.key))-(order.indexOf(b.key)<0?99:order.indexOf(b.key)));}
  function tile(a,onClick,status='',disabled=false){
    const button=document.createElement('button');button.type='button';button.className='action-tile'+(a.destructive?' destructive':'')+(a.key==='remoto'?' remote-tile':'');button.title=a.label||a.key;button.disabled=disabled;
    const icon=document.createElement('span');icon.className='tile-icon';icon.setAttribute('aria-hidden','true');icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(icons[a.key]||'<circle cx="12" cy="12" r="9"/>')+'</svg>';
    const label=document.createElement('span');label.className='tile-label';label.textContent=labels[a.key]||a.label||a.key;
    const led=document.createElement('span');led.className='action-led'+(statusText[status]?' '+status:'');led.title=statusText[status]||'Sin ejecutar';led.setAttribute('aria-label',led.title);
    button.append(icon,label,led);button.onclick=onClick;return button;
  }
  if(typeof module!=='undefined')module.exports={ordered,labels};
  if(typeof window!=='undefined')window.GTotemsActions={tile,ordered};
})();
