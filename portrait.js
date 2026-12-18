// The MP3, captions, waveform and lip poses share a single audio timeline.
// Poses follow word-aligned phonemes and the amplitude of the cloned speech.
async function attachVoice(intro) {
  const response = await fetch('intro.json');
  if (!response.ok) throw new Error('Introduction unavailable');
  const {mp3, captions, peaks, fps, poses} = await response.json();
  const audio = new Audio('data:audio/mpeg;base64,' + mp3.join(''));
  const player = document.createElement('div');
  player.className = 'voice';
  player.innerHTML = `
    <button type="button">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 5v14l11-7z"/><path d="M6 5h4v14H6zM14 5h4v14h-4z"/>
      </svg>
      <span><b>Play intro</b><small>AI voice clone</small></span>
    </button>
    <div class="wave">
      <div aria-hidden="true"></div>
      <input type="range" min="0" step="0.01" value="0" aria-label="Introduction playback position">
    </div>
    <time></time>`;
  const button = player.querySelector('button');
  const label = button.querySelector('b');
  const clock = player.querySelector('time');
  const slider = player.querySelector('input');
  const bars = player.querySelector('.wave div');
  for (const peak of peaks) {
    const bar = document.createElement('i');
    bar.style.height = peak+'px';
    bars.append(bar);
  }
  const transcript = document.createElement('span');
  transcript.hidden = true;
  transcript.id = 'intro-transcript';
  transcript.textContent = captions.map(([,text]) => text).join(' ');
  player.append(transcript);
  button.setAttribute('aria-describedby',transcript.id);
  const focus = intro.querySelector('.focus');
  const caption = document.createElement('p');
  caption.className = 'focus subtitle';
  caption.hidden = true;
  focus.after(caption);
  const duration = () => Number.isFinite(audio.duration) ? audio.duration : poses.length/fps;
  let updatePortrait = () => {};
  const active = () => !audio.ended && (!audio.paused || audio.currentTime > 0);
  function updatePlayer() {
    const time = audio.ended ? 0 : audio.currentTime;
    const length = duration();
    slider.max = length;
    slider.value = time;
    slider.setAttribute('aria-valuetext', Math.round(time)+' of '+Math.round(length)+' seconds');
    const progress = time/length * peaks.length;
    Array.from(bars.children).forEach((bar,i) => {
      bar.style.backgroundColor = i < progress ? '#cebaff' : '';
    });
    const remaining = Math.ceil(Math.max(0,length-time));
    clock.textContent = '0:'+String(remaining).padStart(2,'0');
    focus.hidden = active();
    caption.hidden = !active();
    if (active()) {
      const cue = captions.filter(([start]) => start <= time).pop();
      if (caption.textContent !== cue[1]) caption.textContent = cue[1];
    }
  }
  function syncVoice() {
    player.classList.toggle('speaking', !audio.paused);
    label.textContent = !audio.paused ? 'Pause' : audio.ended ? 'Replay' : active() ? 'Resume' : 'Play intro';
    updatePlayer();
    updatePortrait();
  }
  button.onclick = async () => {
    if (!audio.paused) return audio.pause();
    try {
      if (audio.ended) audio.currentTime = 0;
      await audio.play();
    } catch (err) {
      if (err.name !== 'AbortError') label.textContent = 'Retry intro';
    }
  };
  slider.oninput = () => {
    audio.currentTime = Number(slider.value);
    updatePlayer();
    updatePortrait();
  };
  for (const event of ['play','pause','ended','seeked']) audio.addEventListener(event,syncVoice);
  audio.ontimeupdate = updatePlayer;
  audio.onloadedmetadata = updatePlayer;
  window.addEventListener('pagehide', () => audio.pause());
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); });
  updatePlayer();
  intro.append(player);
  return {
    audio, active,
    connect(callback) { updatePortrait = callback; callback(); },
    pose() {
      const frame = audio.currentTime * fps;
      const i = Math.floor(frame), fraction = frame-i;
      const a = poses[i] || [0,0,0], b = poses[i+1] || a;
      return a.map((v,k) => (v+(b[k]-v)*fraction)/100);
    }
  };
}

// Multi-view reconstruction of Shuai Tan. The gzipped GLB contains a fitted
// face, skin atlas, glasses, hair and four expression targets in metres.
async function mountPortrait(stage) {
  let voice;
  const introReady = attachVoice(document.querySelector('.intro')).catch(console.warn);
  const canvas = stage.querySelector('canvas');
  const gl = canvas.getContext('webgl2', {alpha:true, antialias:true});
  if (!gl) throw new Error('WebGL 2 unavailable');
  const response = await fetch('shuai.b64');
  if (!response.ok) throw new Error('Portrait unavailable');
  const raw = Uint8Array.from(atob(await response.text()),c=>c.charCodeAt(0));
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  const file = await new Response(stream).arrayBuffer();
  const size = new DataView(file).getUint32(12,true);
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(file,20,size)));
  function read(i,Type=Float32Array) {
    const item=model.bufferViews[i];
    return new Type(file,28+size+item.byteOffset,item.byteLength/Type.BYTES_PER_ELEMENT);
  }
  const data=(i,Type)=>read(model.accessors[i].bufferView,Type);
  const {primitives:[part],extras}=model.meshes[0];
  const at=part.attributes;
  const indices=data(part.indices,Uint16Array);
  const pos=data(at.POSITION),normal=data(at.NORMAL),uv=data(at.TEXCOORD_0),tint=data(at.COLOR_0,Uint8Array);
  const changes=part.targets.map(target=>data(target.POSITION));
  const tex=await createImageBitmap(new Blob([read(model.images[0].bufferView,Uint8Array)],{type:'image/jpeg'}));
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  tex.close();

  // The same per-vertex expression deltas are interpolated for the point cloud.
  const stride=24;
  const verts=new Float32Array(pos.length/3*stride);
  for(let i=0;i<pos.length/3;i++){
    const a=i*stride;
    for(let j=0;j<3;j++){
      verts[a+j]=pos[i*3+j];
      verts[a+3+j]=normal[i*3+j];
      verts[a+6+j]=Math.pow(tint[i*4+j]/255,1/2.2);
      changes.forEach((d,k)=>verts[a+12+k*3+j]=d[i*3+j]);
    }
    verts[a+9]=uv[2*i]; verts[a+10]=uv[2*i+1];
    verts[a+11]=i>=extras.frames ? 2 : i>=extras.hair ? 1 : 0;
  }
  const edges=[];
  const areas=new Float32Array(indices.length/3);
  let total=0;
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    if(a<extras.locks || a>=extras.locksEnd) edges.push(a,b,b,c,c,a);
    const x=pos[b*3]-pos[a*3],y=pos[b*3+1]-pos[a*3+1],z=pos[b*3+2]-pos[a*3+2];
    const u=pos[c*3]-pos[a*3],v=pos[c*3+1]-pos[a*3+1],w=pos[c*3+2]-pos[a*3+2];
    const weight=a>=extras.frames?4:pos[3*a+1]<-.12?.32:1;
    areas[i/3]=total+=weight*Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u);
  }
  const count=matchMedia('(max-width:700px)').matches?78000:154000;
  let points;
  function cloud(){
    const samples=new Float32Array(count*stride);
    let k=0;
    for(let i=0;i<count;i++){
      while(areas[k]<total*i/count) k++;
      const a=indices[3*k]*stride,b=indices[3*k+1]*stride,c=indices[3*k+2]*stride;
      const r=Math.sqrt(Math.random()),s=Math.random();
      for(let j=0;j<stride;j++) samples[i*stride+j]=(1-r)*verts[a+j]+r*((1-s)*verts[b+j]+s*verts[c+j]);
      samples[i*stride+11]+=Math.random()*.85;
    }
    return buffer(samples);
  }
  const program=gl.createProgram();
  function shader(type,source) {
    const sh=gl.createShader(type);
    gl.shaderSource(sh,source);
    gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program,sh);
  }
  shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec3 tint;
    layout(location=3) in vec3 uvKind;
    layout(location=4) in vec3 jaw;
    layout(location=5) in vec3 pucker;
    layout(location=6) in vec3 smile;
    layout(location=7) in vec3 blink;
    uniform vec4 expression;
    uniform float yaw,pitch,time,aspect,scale;
    uniform mediump int mode;
    out vec3 N,albedo;
    out vec2 uv;
    out float kind,opacity,scatter;
    vec3 rotate(vec3 p){
      p.xz=mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw))*p.xz;
      p.yz=mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch))*p.yz;
      return p;
    }
    void main(){
      vec3 v=position+jaw*expression.x+pucker*expression.y+smile*expression.z+blink*expression.w;
      vec3 p=rotate(v*100.+vec3(0.,1.,0.));
      N=rotate(normal);
      uv=uvKind.xy; kind=floor(uvKind.z+.001);
      albedo=tint;
      opacity=1.-smoothstep(12.,19.,-p.y);
      scatter=0.;
      if(mode==0){
        float seed=fract(uvKind.z)/.85;
        float id=fract(seed*9817.);
        float tail=smoothstep(-1.,10.,p.x+sin(.6*p.y+.55*time));
        float dust=pow(seed,16.-tail*12.)*(1.+tail*24.);
        p.x+=dust*(.85+.28*sin(time*.5+id*6.28));
        p.y+=dust*(.15*sin(p.x*.45+time*.48)+.34*(id-.5));
        scatter=smoothstep(.05,3.,dust);
        p.z+=.11+scatter*21.;
        opacity*=.47+.53*id;
        gl_PointSize=scale*(1.05+id*1.15+scatter);
      }
      if(mode==1)p.z+=.07;
      gl_Position=vec4(p.x/aspect,p.y+1.55,-p.z*.4,15.65);
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform sampler2D atlas;
    uniform mediump int mode;
    in vec3 N,albedo;
    in vec2 uv;
    in float kind,opacity,scatter;
    out vec4 pixel;
    void main(){
      vec3 n=normalize(N);
      vec3 c=texture(atlas,uv).rgb*albedo;
      float light=max(0.,dot(n,normalize(vec3(-.48,.72,.72))));
      float rim=pow(1.-abs(n.z),2.6);
      float fill=max(dot(n,normalize(vec3(.95,.34,-.25))),0.);
      vec3 violet=vec3(.49,.33,.98), pearl=vec3(.9,.88,1.);
      float a=opacity;
      if(mode==2){
        vec3 lit=c*(.75+.33*light)+violet*(.26*rim+.15*fill);
        if(kind>1.5)lit=c*(.7+.42*light)+pearl*(.56*rim+.5*pow(light,9.));
        if(kind>.5&&kind<1.5)lit+=pearl*(.065*light*light);
        c=lit;
      }else{
        float tone=dot(c,vec3(.25,.6,.15));
        vec3 lit=pearl*(.10+.87*light*light)+violet*(.26+.84*fill+rim);
        if(mode==1)c=lit*.78+.19;
        if(mode==3)c=lit*(.132+.69*tone);
        if(mode==0){
          c=mix(lit*(.32+tone),violet,scatter);
          a*=1.-smoothstep(.2,.5,distance(gl_PointCoord,vec2(.5)));
        }
        if(kind>1.5)c=pearl*(.52+.45*light);
      }
      pixel=vec4(c*a,a);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  function buffer(data,target=gl.ARRAY_BUFFER){
    const obj=gl.createBuffer();
    gl.bindBuffer(target,obj);gl.bufferData(target,data,gl.STATIC_DRAW);return obj;
  }
  const surface=buffer(verts),faces=buffer(indices,gl.ELEMENT_ARRAY_BUFFER);
  const lines=buffer(new Uint16Array(edges),gl.ELEMENT_ARRAY_BUFFER);
  function bind(b){
    gl.bindBuffer(gl.ARRAY_BUFFER,b);
    for(let i=0;i<8;i++){
      gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,stride*4,i*12);
    }
  }
  const uniform=name=>gl.getUniformLocation(program,name);
  const uMode=uniform('mode'),uYaw=uniform('yaw'),uPitch=uniform('pitch'),uTime=uniform('time'),uPose=uniform('expression');
  const buttons=stage.querySelectorAll('[data-mode]'),play=stage.querySelector('.play');
  let mode,t=0,yaw=-.34,pitch=-.02,drag,visible=false,frame,last,turn=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let playing=!reduced,nextBlink=2.1;
  function blink(){
    const dt=t-nextBlink;
    if(!playing||dt<0) return 0;
    if(dt>.30){nextBlink=t+2.25+Math.random()*3.1;return 0}
    const k=dt<.095?1-dt/.095:Math.max(0,(dt-.125)/.175);
    return 1-k*k*(3-2*k);
  }
  function draw(){
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const pose=voice&&voice.active()?voice.pose():[.36,0,.50];
    gl.uniform4f(uPose,...pose,blink());
    gl.uniform1f(uTime,t);
    gl.uniform1f(uYaw,yaw+turn+(.155-.26*turn)*Math.sin(t*.46));
    gl.uniform1f(uPitch,pitch+.043*Math.sin(t*.86));
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    bind(surface);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,faces);
    gl.uniform1i(uMode,mode===2?2:3);
    if(mode===1)gl.colorMask(false,false,false,false);
    if(mode===1){
      const next=extras.lockOffset+extras.lockCount;
      gl.drawElements(gl.TRIANGLES,extras.lockOffset,gl.UNSIGNED_SHORT,0);
      gl.drawElements(gl.TRIANGLES,indices.length-next,gl.UNSIGNED_SHORT,next*2);
    }else gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
    if(mode===2)return;
    gl.colorMask(true,true,true,true);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,mode===0?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(uMode,mode);
    if(mode===0){
      if(!points)points=cloud();
      bind(points);
      gl.drawArrays(gl.POINTS,0,count);
    }else{
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,lines);
      gl.drawElements(gl.LINES,edges.length,gl.UNSIGNED_SHORT,0);
    }
    gl.depthMask(true);
  }
  function select(i){
    mode=i;
    buttons.forEach((btn,j)=>btn.setAttribute('aria-pressed',j===i));
    draw();
  }
  function resize() {
    const dpr = Math.min(devicePixelRatio,2);
    canvas.width = Math.round(canvas.clientWidth*dpr);
    canvas.height = Math.round(canvas.clientHeight*dpr);
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.uniform1f(uniform('aspect'),canvas.width/canvas.height);
    gl.uniform1f(uniform('scale'),Math.max(.8,canvas.height/550));
    draw();
  }
  const facingOffset = () => voice && voice.active() ? .30 : 0;
  function tick(now) {
    if (now-last >= 1000/32) {
      const dt = Math.min((now-last)/1000,.08);
      if (playing && !drag) t += dt;
      // Face the visitor while speaking. Keep manual rotation independent.
      const target = facingOffset();
      if (!drag && !reduced) turn += (target-turn)*(1-Math.exp(-7*dt));
      last=now;
      draw();
    }
    if (animate()) frame=requestAnimationFrame(tick);
  }
  function animate() {
    if (voice && !voice.audio.paused) return true;
    const target = facingOffset();
    return !drag && (playing || (!reduced && Math.abs(target-turn)>.001));
  }
  function sync() {
    cancelAnimationFrame(frame);
    play.setAttribute('aria-label',playing?'Pause rotation':'Play rotation');
    play.title = play.getAttribute('aria-label');
    stage.classList.toggle('paused',!playing);
    if (visible && animate() && !document.hidden) {
      last=performance.now();
      frame=requestAnimationFrame(tick);
    }
  }
  select(2);
  resize();
  stage.classList.add('ready');
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(stage);
  document.addEventListener('visibilitychange',sync);
  introReady.then(player => {
    voice = player;
    if (voice) voice.connect(() => {draw();sync()});
  });
  play.onclick=()=>{playing=!playing;sync()};
  buttons.forEach((btn,i)=>btn.onclick=()=>select(i));
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,yaw,pitch};
    sync();
  };
  canvas.onpointermove=e=>{
    if (!drag) return;
    yaw=drag.yaw+(e.clientX-drag.x)*.012;
    pitch=Math.max(-.62,Math.min(.62,drag.pitch+(e.clientY-drag.y)*.009));
    draw();
  };
  canvas.onlostpointercapture=()=>{drag=null;sync()};
  canvas.onkeydown=e=>{
    if (!['ArrowRight','ArrowLeft','Home'].includes(e.key)) return;
    e.preventDefault();
    if (e.key==='Home') {yaw=-.34;pitch=-.02}
    else yaw+=e.key==='ArrowRight'?.14:-.14;
    draw();
  };
  sync();
}
