'use strict';

// Canvas panes share Leaflet's stacking context with the route SVG renderers.
// Anchor their origin to the viewport even while the map pane is being dragged.
function createLightBeamOverlay(map, container) {
  function layer(id, z) {
    const pane = map.createPane(id + '-pane');
    pane.style.zIndex = z;
    pane.style.pointerEvents = 'none';
    const canvas = document.createElement('canvas');
    canvas.id = id;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;pointer-events:none';
    pane.append(canvas);
    return canvas;
  }
  const sheen=container.querySelector('.map-glass-sheen')||document.createElement('div');
  sheen.className='map-glass-sheen';
  sheen.setAttribute('aria-hidden','true');
  const sheenPane=map.createPane('glassSheen');
  sheenPane.style.zIndex='402';
  sheenPane.style.pointerEvents='none';
  sheenPane.append(sheen);
  const pool = layer('light-beam-canvas', 406);
  const shaft = layer('light-shaft-canvas', 432);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const dayTones = {out:'250,195,125', loop:'165,221,242', back:'211,190,236'};
  const nightTones = {out:'255,180,96', loop:'112,216,255', back:'206,168,255'};
  let target = {coordsList:[], phase:'out', mode:'ambient'};
  let level = 65;
  let theme = 'day';
  let frame = 0, from, shown, targetAt = 0, geometry;
  const lerp = (a,b,t) => a+(b-a)*t;

  function project() {
    const size = map.getSize();
    if (target.mode !== 'spotlight' || !target.coordsList.length) {
      return {x:size.x*.55,y:size.y*.50,left:size.x*.2,right:size.x*.9,angle:0,focus:0,spine:[]};
    }
    let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
    let sx=0, sy=0, xx=0, yy=0, xy=0, count=0;
    const spine = [];
    for (const path of target.coordsList) {
      const samples = [];
      let previous;
      for (const coord of path) {
        const p = map.latLngToContainerPoint(coord);
        left=Math.min(left,p.x); right=Math.max(right,p.x); top=Math.min(top,p.y); bottom=Math.max(bottom,p.y);
        if (previous && previous.distanceTo(p)<7 && coord!==path.at(-1)) continue;
        samples.push(p); previous=p;
        sx+=p.x; sy+=p.y; xx+=p.x*p.x; yy+=p.y*p.y; xy+=p.x*p.y; count++;
      }
      spine.push(samples);
    }
    if (!count) return {x:size.x/2,y:size.y/2,left:0,right:size.x,angle:0,focus:0,spine:[]};
    const x=sx/count, y=sy/count;
    const angle = .5*Math.atan2(2*(xy/count-x*y), xx/count-x*x-yy/count+y*y);
    return {x,y,left,right,top,bottom,angle,focus:1,spine};
  }
  function draw(now) {
    frame=0;
    const {x:w,y:h}=map.getSize(), dpr=Math.min(devicePixelRatio||1,2);
    const origin=map.containerPointToLayerPoint([0,0]);
    L.DomUtil.setPosition(sheen,origin);
    sheen.style.width=w+'px';sheen.style.height=h+'px';
    const [ground,sky]=[pool,shaft].map(canvas=>{
      if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
        canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
        canvas.style.width=w+'px'; canvas.style.height=h+'px';
      }
      L.DomUtil.setPosition(canvas,origin);
      const ctx=canvas.getContext('2d');
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      return ctx;
    });
    if (!w || !h || level<=0) return;
    geometry ||= project();
    const dest=geometry;
    const t=!from||reduced.matches?1:Math.min(1,Math.max(0,(now-targetAt)/450));
    const ease=1-(1-t)**3;
    shown={...dest};
    if (from) for(const k of ['x','y','left','right','angle','focus']) shown[k]=lerp(from[k],dest[k],ease);
    const {x,y,left,right,angle,focus}=shown;
    const norm=Math.max(0,Math.min(1,level/100));
    const intensity=norm*1.65;
    const isNight=theme==='night';
    const tones=isNight?nightTones:dayTones;
    const tone=tones[target.phase]||tones.out;
    if (focus>.001) {
      const radius=Math.max(65,Math.min(w*1.15,(right-left)*.66+70));
      ground.save();ground.translate(x,y);ground.rotate(angle);ground.scale(radius,Math.max(42,radius*.34));
      const shade=ground.createRadialGradient(0,0,.13,0,0,1.8);
      const shadeColor=isNight?'4,10,18':'34,43,45';
      const shadeAlpha=focus*(isNight?(.12+.24*norm):(.05+.19*norm));
      shade.addColorStop(0,'transparent');shade.addColorStop(1,`rgba(${shadeColor},${shadeAlpha})`);
      ground.fillStyle=shade;
      const extent=(Math.hypot(w,h)+Math.abs(x)+Math.abs(y))*2;
      ground.fillRect(-extent/Math.min(radius,42),-extent/Math.min(radius,42),2*extent/Math.min(radius,42),2*extent/Math.min(radius,42));ground.restore();
      ground.save();ground.lineCap='round';ground.lineJoin='round';
      const poolBoost=isNight?1.35:1;
      for(const [width,alpha] of [[44,.07],[24,.12],[13,.19]]){
        ground.strokeStyle=`rgba(${tone},${Math.min(.65,alpha*intensity*poolBoost*focus*ease)})`;ground.lineWidth=width;ground.filter='blur(6px)';
        ground.beginPath();
        for(const path of dest.spine) path.forEach((p,i)=>i?ground.lineTo(p.x,p.y):ground.moveTo(p.x,p.y));
        ground.stroke();
      }
      ground.filter='none';
      const halo=ground.createRadialGradient(0,0,0,0,0,1);
      halo.addColorStop(0,`rgba(${tone},${Math.min(.6,.28*focus*ease*intensity*poolBoost)})`);halo.addColorStop(1,'transparent');
      for(const path of dest.spine){
        let last;
        for(const point of path){
          if(last&&last.distanceTo(point)<32) continue;
          last=point;
          if(point.x<-45||point.y<-45||point.x>w+45||point.y>h+45) continue;
          ground.save();ground.translate(point.x,point.y);ground.scale(40,28);
          ground.fillStyle=halo;ground.fillRect(-1,-1,2,2);ground.restore();
        }
      }
      ground.restore();
    }
    // Tapered translucent ribbons fade across their width and into the ground.
    const half=Math.max(48,Math.min(w*.85,(right-left)/2+45));
    const originX=x-half*.30, endY=Math.max(30,y+Math.min(150,h*.2));
    sky.save();sky.globalCompositeOperation='screen';
    const rayEdge=isNight?'158,205,255':'255,243,209';
    const rayCore=isNight?'226,242,255':'255,249,227';
    function ribbon(offset,spread,alpha) {
      const tip=originX+offset*half, base=x+offset*half*1.25;
      const depth=endY+20;
      const across=sky.createLinearGradient(-1,0,1,0);
      across.addColorStop(0,'transparent');across.addColorStop(.24,`rgba(${rayEdge},${alpha*.42})`);
      across.addColorStop(.47,`rgba(${rayCore},${alpha})`);
      across.addColorStop(.74,`rgba(${rayCore},${alpha*.56})`);across.addColorStop(1,'transparent');
      // A widening cross-section gives the air a feathered edge all the way
      // from its source to the pool, including at shallow incidence angles.
      for(let row=0;row<Math.min(h,endY);row+=4){
        const t=(row+20)/depth;
        sky.save();sky.translate(lerp(tip,base,t),row);sky.scale(spread*(.34+.66*t),1);
        sky.fillStyle=across;sky.fillRect(-1,0,2,4);sky.restore();
      }
    }
    if(focus<1){
      sky.save();sky.translate(w*.54,-h*.05);sky.scale(w*.62,h*.70);
      const air=sky.createRadialGradient(0,0,0,0,0,1);
      air.addColorStop(0,`rgba(${rayCore},${(isNight?.18:.20)*norm*(1-focus)})`);air.addColorStop(1,'transparent');
      sky.fillStyle=air;sky.fillRect(-1,-1,2,2);sky.restore();
    }
    if(focus>.001){
      const skyBoost=isNight?1.12:1;
      ribbon(0,half,.37*intensity*skyBoost*focus);
      for(const offset of [-.48,-.18,.44]) ribbon(offset,half*.16,.19*intensity*skyBoost*focus);
    }
    sky.globalCompositeOperation='destination-in';
    const fade=sky.createLinearGradient(0,0,0,endY);fade.addColorStop(0,'white');fade.addColorStop(.64,'#ffffffd9');fade.addColorStop(1,'transparent');
    sky.fillStyle=fade;sky.fillRect(0,0,w,h);sky.restore();
    if(t<1) request();
  }
  function request(){if(!frame) frame=requestAnimationFrame(draw);}
  function track(){geometry=null;request();}
  map.on('move zoom zoomend resize',track);
  const observer=new ResizeObserver(track);observer.observe(container);
  reduced.addEventListener('change',track);
  request();
  return {
    setTarget(next){target=next;geometry=null;from=shown;targetAt=performance.now();request();},
    setLevel(next){level=Math.max(0,Math.min(100,Number(next)||0));request();},
    setMode(mode){level=mode==='off'?0:mode==='vivid'?100:65;request();},
    setTheme(next){theme=next==='night'?'night':'day';request();},
    destroy(){observer.disconnect();map.off('move zoom zoomend resize',track);reduced.removeEventListener('change',track);cancelAnimationFrame(frame);container.append(sheen);sheenPane.remove();pool.parentElement.remove();shaft.parentElement.remove();}
  };
}

// Some engines parse URL backdrop filters without painting the referenced SVG.
// Leave those engines on the CSS-only optical material.
function initializeGlassSurfaces(mobile) {
  const brands = navigator.userAgentData?.brands;
  const chromium = brands ? brands.some(({brand}) => brand === 'Chromium')
    : /(?:Chrome|Chromium)\//.test(navigator.userAgent) && !/Firefox|iPhone|iPad/.test(navigator.userAgent);
  if (chromium && CSS.supports('backdrop-filter', 'url(#liquid-glass-refract)')) {
    const template = document.getElementById('liquid-glass-refract');
    const images = new Map();
    // A percentage feImage viewport can resolve to zero in a CSS backdrop.
    // Each capsule needs its own concrete border-box dimensions, including
    // when the beam drawer opens or an immersive route title changes width.
    const sizes = new ResizeObserver(entries => {
      for (const entry of entries) {
        const element = entry.target;
        const {width, height} = element.getBoundingClientRect();
        if (!width || !height) continue;
        const image = images.get(element);
        image.setAttribute('width', width);
        image.setAttribute('height', height);
        element.classList.add('lens-ready');
      }
    });
    for (const element of document.querySelectorAll('.map-top,#immersive-pill,.leaflet-control-zoom,#locate-toggle,#weather-trigger')) {
      const filter = element.matches('.map-top') ? template : template.cloneNode(true);
      if (filter !== template) {
        filter.id = template.id + '-' + (element.id || 'zoom');
        template.parentElement.append(filter);
        element.style.setProperty('--refraction', 'url(#' + filter.id + ')');
      }
      images.set(element, filter.querySelector('feImage'));
      sizes.observe(element, {box:'border-box'});
    }
  }

  const surfaces = document.querySelectorAll('.liquid-surface');
  const pointer = matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)');
  let frame = 0;
  let surface;
  let clientX, clientY;

  function paint() {
    frame = 0;
    const box = surface.getBoundingClientRect();
    surface.style.setProperty('--gx', (clientX - box.left) + 'px');
    surface.style.setProperty('--gy', (clientY - box.top) + 'px');
    surface.classList.add('has-glint');
  }
  function move(event) {
    if (event.pointerType === 'touch') return;
    surface = event.currentTarget;
    clientX = event.clientX;
    clientY = event.clientY;
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function leave(event) {
    cancelAnimationFrame(frame);
    frame = 0;
    event.currentTarget.classList.remove('has-glint');
  }
  function sync() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const element of surfaces) {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', leave);
      element.classList.remove('has-glint');
      if (!mobile.matches && pointer.matches) {
        element.addEventListener('pointermove', move, {passive:true});
        element.addEventListener('pointerleave', leave);
      }
    }
  }
  pointer.addEventListener('change', sync);
  mobile.addEventListener('change', sync);
  sync();
}
