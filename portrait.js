// The MP3, captions, waveform and lip poses share a single audio timeline.
// Poses are sampled from Kokoro phoneme durations and the speech envelope.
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
      <span><b>Play intro</b><small>AI voice</small></span>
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

// Interactive rendering of "Infinite, 3D Head Scan" by Lee Perry-Smith.
// www.triplegangers.com · CC BY 3.0 · GLB from three.js r169 examples.
// The original mesh is resampled and shaded in the browser.
async function mountPortrait(stage) {
  // Audio and captions also work when WebGL falls back to the photo.
  let voice;
  const introReady = attachVoice(document.querySelector('.intro')).catch(console.warn);
  const canvas = stage.querySelector('canvas');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) throw new Error('WebGL unavailable');
  const response = await fetch('head.b64');
  if (!response.ok) throw new Error('Model unavailable');
  const encoded = await response.text();
  const file = Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer;
  const jsonLength = new DataView(file).getUint32(12, true);
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength)));
  function accessor(i, Type) {
    const view = model.bufferViews[model.accessors[i].bufferView];
    return new Type(file, 28 + jsonLength + view.byteOffset, view.byteLength / Type.BYTES_PER_ELEMENT);
  }
  const indices = accessor(0, Uint16Array);
  const positions = accessor(1, Float32Array);
  const normals = accessor(2, Float32Array);

  // Weight triangles by area to distribute points evenly across the scan.
  const areas = new Float32Array(indices.length / 3);
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]*3, b = indices[i+1]*3, c = indices[i+2]*3;
    const x = positions[b]-positions[a], y = positions[b+1]-positions[a+1], z = positions[b+2]-positions[a+2];
    const u = positions[c]-positions[a], v = positions[c+1]-positions[a+1], w = positions[c+2]-positions[a+2];
    total += Math.hypot(y*w-z*v, z*u-x*w, x*v-y*u);
    areas[i/3] = total;
  }
  const count = matchMedia('(max-width: 700px)').matches ? 95000 : 180000;
  const points = new Float32Array(count * 7);
  let triangle = 0;
  for (let i = 0; i < count; i++) {
    while (areas[triangle] < i / count * total) triangle++;
    const a = indices[3*triangle]*3, b = indices[3*triangle+1]*3, c = indices[3*triangle+2]*3;
    const r = Math.sqrt(Math.random()), s = Math.random();
    for (let k = 0; k < 3; k++) {
      points[i*7+k] = (1-r)*positions[a+k] + r*((1-s)*positions[b+k] + s*positions[c+k]);
      points[i*7+k+3] = (1-r)*normals[a+k] + r*((1-s)*normals[b+k] + s*normals[c+k]);
    }
    points[i*7+6] = Math.random();
  }

  const program = gl.createProgram();
  function shader(type, source) {
    const part = gl.createShader(type);
    gl.shaderSource(part, source);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part));
    gl.attachShader(program, part);
  }
  shader(gl.VERTEX_SHADER, `
    attribute vec3 position, normal;
    attribute float seed;
    uniform float yaw, pitch, time, aspect, scale;
    uniform vec3 speech; // jaw opening, lip rounding, lip spreading
    uniform mediump int mode;
    varying vec4 color;
    varying mediump vec2 mouth;
    vec3 rotate(vec3 v) {
      v.xz = mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw))*v.xz;
      v.yz = mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch))*v.yz;
      return v;
    }
    void main() {
      // Render the curved inner mouth behind the lips, with depth testing.
      if (mode == 4) {
        vec3 inner = rotate(position - vec3(0.,.58,0.));
        gl_Position = vec4(inner.x/aspect,inner.y-.29,-inner.z*.4,3.86);
        mouth = vec2(position.x+.055,position.y);
        color = vec4(.033,.021,.076,1.);
        return;
      }
      mouth = vec2(0.);
      vec3 v = position;
      float cavity = 0.;
      if (v.z > .1 && v.y < 1.05 && dot(speech,speech) > 0.) {
        // The lips meet along a curved seam on this scan. Their normals
        // point in opposite directions, even where the surfaces touch.
        float x = v.x+.055;
        float seam = .446-.22*x*x;
        float dy = v.y-seam;
        float center = 1.-smoothstep(.08,.57,abs(x));
        float face = smoothstep(.1,1.93,v.z);
        float lips = face*(1.-smoothstep(.08,.43,abs(dy)))*(1.-smoothstep(.36,.77,abs(x)));
        float lower = 1.-smoothstep(-.018,.018,dy-.061*normal.y);
        float jaw = mix(1.-smoothstep(-.5,.34,dy),lower,center);
        float angle = .113*speech.x*jaw*face*(1.-smoothstep(1.,1.75,abs(x)));
        // Pivot under the ears and blend into the cheeks and neck.
        v.yz = mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*(v.yz-vec2(.8,.22))+vec2(.8,.22);
        v.y += speech.x*center*lips*(.045-.075*lower);
        v.x += x*lips*(.20*speech.z-.31*speech.y);
        v.z += lips*(.15*speech.y-.035*speech.z);
        v.y += lips*abs(x)*.11*speech.z;
        cavity = smoothstep(.0,.18,speech.x)*center*
          (1.-smoothstep(.02,.095,abs(dy)))*(1.-smoothstep(2.12,2.235,v.z+.24*x));
      }
      vec3 p = rotate(v - vec3(0.,.58,0.));
      vec3 n = normalize(rotate(normal));
      float edge = pow(1.0-abs(n.z), 2.);
      float light = max(dot(n,normalize(vec3(-.65,.8,.56))),0.);
      float fill = max(dot(n,normalize(vec3(.95,.3,-.12))),0.);
      float height = smoothstep(-3.45,-1.15,p.y);
      float front = smoothstep(-.08,.24,n.z);
      vec3 violet = vec3(.50,.34,1.);
      vec3 pearl = vec3(.84,.86,1.);
      vec3 lit = pearl*pow(light,2.) + violet*(.78*fill+.14) + vec3(.44,.39,.9)*edge;
      if (mode == 0) {
        // Loose particles stream away from the shadow side of the face.
        float tail = smoothstep(-.25,2.1,p.x+.28*sin(3.*p.y+time*.54));
        float dust = pow(seed, 14.-tail*11.) * (.35+tail*5.9);
        float id = fract(seed*7919.);
        p.x += dust*(.86+.25*sin(time*.45+id*6.28));
        p.y += dust*(.18*sin(p.x*1.6+time*.45+p.y*1.2)+.28*(id-.5));
        p.xy += vec2(sin(seed*1034.),cos(seed*713.))*pow(id,26.)*.48;
        float scatter = smoothstep(.01,.7,dust);
        color.rgb = mix(lit,vec3(.51,.38,1.),scatter);
        color.a = height * mix(front,.8,scatter) * (.27+id*.55) * (1.-.21*scatter);
        gl_PointSize = scale*(1.05+id*1.06+scatter*id);
      } else if (mode == 1) {
        color = vec4(lit*.94+.11, height*front*.95);
      } else {
        color = vec4(lit*.85+vec3(.03,.02,.07),height);
        if (mode == 3) {
          color.a *= .72 * (1.-smoothstep(.35,2.18,p.x));
        }
      }
      color.rgb *= 1.-.97*cavity;
      gl_Position = vec4(p.x/aspect,p.y-.29,-p.z*.4,3.86);
    }
  `);
  shader(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec4 color;
    varying mediump vec2 mouth;
    uniform mediump int mode;
    void main() {
      if (mode == 4) {
        float x = mouth.x, y = mouth.y + .22*x*x;
        float shade = 1.-smoothstep(.12,.48,abs(x));
        float enamel = smoothstep(.355,.383,y)*(1.-smoothstep(.405,.47,y));
        float ridge = .88-.16*cos(52.*x);
        float tongue = smoothstep(.09,.18,y)*(1.-smoothstep(.18,.242,y));
        vec3 interior = color.rgb + shade*(enamel*ridge*vec3(.52,.48,.68)+tongue*vec3(.17,.09,.23));
        gl_FragColor = vec4(interior,1.);
        return;
      }
      float alpha = color.a;
      if (mode == 0) alpha *= 1.-smoothstep(.2,.5,distance(gl_PointCoord,vec2(.5)));
      gl_FragColor = vec4(color.rgb * alpha, alpha);
    }
  `);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  function buffer(data, target = gl.ARRAY_BUFFER) {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  }
  const vertices = buffer(positions), directions = buffer(normals), samples = buffer(points);
  const faces = buffer(indices, gl.ELEMENT_ARRAY_BUFFER);
  const inner = [];
  for (let k=0; k<=24; k++) {
    const x = (k/24-.5)*1.04, z = 2.025-.62*x*x-.16*x;
    inner.push(x-.055,.56-.22*x*x,z, x-.055,.01-.22*x*x,z-.09);
  }
  const mouthSurface = buffer(new Float32Array(inner));
  const edges = new Uint16Array(indices.length*2);
  for (let i=0; i<indices.length; i+=3) {
    const [a,b,c] = indices.subarray(i,i+3);
    edges.set([a,b,b,c,c,a], i*2);
  }
  const lines = buffer(edges, gl.ELEMENT_ARRAY_BUFFER);
  function bind(name, b, size, stride=0, offset=0) {
    const loc = gl.getAttribLocation(program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,size,gl.FLOAT,false,stride,offset);
  }
  const uniform = name => gl.getUniformLocation(program, name);
  const uMode = uniform('mode'), uTime = uniform('time'), uYaw = uniform('yaw'), uPitch = uniform('pitch');
  const uSpeech = uniform('speech');
  const buttons = stage.querySelectorAll('[data-mode]');
  const play = stage.querySelector('.play');
  let mode, t=0, yaw=-.99, pitch=-.04, drag, visible=false, frame, last;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let playing = !reduced;
  let turn = 0;

  function draw() {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(uTime,t);
    const speaking = voice && voice.active();
    const pose = speaking ? voice.pose() : [0,0,0];
    gl.uniform3f(uSpeech,...pose);
    gl.uniform1f(uYaw,yaw + turn + (.21-.14*turn)*Math.sin(t*.46));
    gl.uniform1f(uPitch,pitch + .065*Math.sin(t*.86));
    if (pose[0] > .01) {
      gl.uniform1i(uMode,4);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      bind('position',mouthSurface,3);
      // Wireframe mode only uses the depth to hide lines behind the lips.
      if (mode === 1) gl.colorMask(false,false,false,false);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,inner.length/3);
      if (mode === 1) {
        gl.colorMask(true,true,true,true);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
      }
      bind('position',vertices,3);
      gl.uniform1i(uMode,mode);
    }
    if (mode === 0) {
      // A shaded underlay keeps facial features readable between samples.
      gl.uniform1i(uMode,3);
      bind('position',vertices,3);
      bind('normal',directions,3);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,faces);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      bind('position',samples,3,28);
      bind('normal',samples,3,28,12);
      gl.uniform1i(uMode,0);
      gl.drawArrays(gl.POINTS,0,count);
    }
    else if (mode === 1) {
      gl.drawElements(gl.LINES,edges.length,gl.UNSIGNED_SHORT,0);
      gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST);
    }
    else gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
  }
  function select(i) {
    mode = i;
    buttons.forEach((btn,j)=>btn.setAttribute('aria-pressed',j===i));
    gl.uniform1i(uMode, mode);
    bind('seed',samples,1,28,24);
    if (!mode) {
      bind('position',samples,3,28);
      bind('normal',samples,3,28,12);
    } else {
      bind('position',vertices,3);
      bind('normal',directions,3);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mode===1 ? lines : faces);
    }
    if (mode===2) {
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
    } else {
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE,mode===0 ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    }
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
  const facingOffset = () => voice && voice.active() ? .69 : 0;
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
  select(0);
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
    if (e.key==='Home') {yaw=-.99;pitch=-.04}
    else yaw+=e.key==='ArrowRight'?.14:-.14;
    draw();
  };
  sync();
}
