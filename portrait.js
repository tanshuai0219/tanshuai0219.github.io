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

// Interactive rendering of "Infinite, 3D Head Scan" by Lee Perry-Smith.
// www.triplegangers.com · CC BY 3.0 · GLB from three.js r169 examples.
// Proportions fitted to seven views of Shuai Tan. The base topology and rig stay intact.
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

  // On this scan the closed upper and lower lids overlap in space.
  // Use their separate vertex loops to lift the upper lid over the globe.
  const lids = new Float32Array(positions.length/3);
  for (let i=0; i<lids.length; i++) {
    const x=positions[3*i], y=positions[3*i+1], z=positions[3*i+2];
    if (z<1.63 || y<1.4 || y>1.96) continue;
    const u = (x>0 ? x-.51 : -x-.69)/.278;
    if (Math.abs(u)>=1) continue;
    const upper = (i>=406 && i<=625) || (i>=5099 && i<=5320) ||
                  (y>1.71 && normals[3*i+2]>0);
    const dy = y-(x>0 ? 1.616 : 1.635);
    const falloff = Math.max(0,1-Math.abs(dy)/(upper ? .35 : .20));
    const weight = (1-u*u)*Math.min(1,(z-1.63)*8)*falloff;
    lids[i] = weight*(upper ? .144 : -.031);
  }

  // Smooth, mirrored displacements from the fitted facial landmarks.
  // The lid and speech controls operate in the original scan coordinates.
  const centers = [
    [-0.073, 2.61, 2.1, -0.0, -0.028516, -0.027021],
    [1.317, 1.61, 0.78, 0.015694, -0.018194, -0.002019],
    [-1.463, 1.61, 0.78, -0.015694, -0.018194, -0.002019],
    [1.307, 1.31, 0.71, -0.056038, 0.026942, 0.00464],
    [-1.453, 1.31, 0.71, 0.056038, 0.026942, 0.00464],
    [0.972, 1.96, 1.73, 0.139205, -0.057923, -0.021566],
    [-1.118, 1.96, 1.73, -0.139205, -0.057923, -0.021566],
    [0.857, 1.15, 1.86, 0.2343, -0.076576, -0.022254],
    [-1.003, 1.15, 1.86, -0.2343, -0.076576, -0.022254],
    [0.567, 1.27, 1.97, -0.058552, 0.056443, 0.030767],
    [-0.713, 1.27, 1.97, 0.058552, 0.056443, 0.030767],
    [0.707, 0.98, 1.94, -0.171732, 0.000213, -0.029956],
    [-0.853, 0.98, 1.94, 0.171732, 0.000213, -0.029956],
    [1.227, 0.78, 0.77, 0.011476, -0.014513, -0.007237],
    [-1.373, 0.78, 0.77, -0.011476, -0.014513, -0.007237],
    [1.057, 0.17, 1.04, -0.047301, -0.088953, 0.017282],
    [-1.203, 0.17, 1.04, 0.047301, -0.088953, 0.017282],
    [0.927, -0.07, 1.27, 0.011577, 0.131843, -0.04023],
    [-1.073, -0.07, 1.27, -0.011577, 0.131843, -0.04023],
    [0.777, -0.24, 1.49, -0.060188, -0.032288, 0.025603],
    [-0.923, -0.24, 1.49, 0.060188, -0.032288, 0.025603],
    [0.487, -0.47, 1.89, -0.054871, 0.101906, -0.054496],
    [-0.633, -0.47, 1.89, 0.054871, 0.101906, -0.054496],
    [-0.073, -0.54, 2.02, -0.0, 0.001302, 0.054869],
    [-0.073, -0.18, 2.27, 0.0, 0.075119, -0.08784],
    [0.407, -0.15, 2.11, -0.023132, -0.121727, 0.031233],
    [-0.553, -0.15, 2.11, 0.023132, -0.121727, 0.031233],
    [-0.073, -1.35, 1.35, -0.0, -0.006603, -2.2e-05],
    [0.927, -0.84, 0.5, 0.0048, -0.004747, 0.000853],
    [-1.073, -0.84, 0.5, -0.0048, -0.004747, 0.000853],
    [0.897, 0.28, 0.51, -0.020366, 0.034374, 0.000185],
    [-1.043, 0.28, 0.51, 0.020366, 0.034374, 0.000185],
    [-0.073, 1.76, 2.2, 0.0, -0.121517, 0.013397],
    [-0.073, 1.58, 2.3, -0.0, 0.122094, 0.030553],
    [-0.073, 1.08, 2.59, 0.0, -0.019618, 0.064322],
    [0.242, 0.94, 2.19, 0.076423, -0.105, 0.005893],
    [-0.388, 0.94, 2.19, -0.076423, -0.105, 0.005893],
    [-0.073, 0.855, 2.34, -0.0, 0.156105, -0.119578],
    [0.794, 1.65, 1.74, -0.268364, 0.100424, 0.02539],
    [-0.94, 1.65, 1.74, 0.268364, 0.100424, 0.02539],
    [0.233, 1.676, 1.886, 0.086318, -0.032959, -0.036855],
    [-0.379, 1.676, 1.886, -0.086318, -0.032959, -0.036855],
    [0.521, 1.68, 1.9, 0.116719, -0.035459, 0.060721],
    [-0.667, 1.68, 1.9, -0.116719, -0.035459, 0.060721],
    [0.507, 2.025, 2.12, -0.074284, 0.03474, -0.072459],
    [-0.653, 2.025, 2.12, 0.074284, 0.03474, -0.072459],
    [-0.073, 2.11, 2.19, 0.0, 0.054523, 0.02073],
    [0.404, 0.385, 2.13, 0.140485, 0.290851, -0.179822],
    [-0.55, 0.385, 2.13, -0.140485, 0.290851, -0.179822],
    [-0.073, 0.445, 2.26, -0.0, -0.225365, 0.099419],
    [0.227, 0.445, 2.21, -0.090445, -0.016246, 0.032718],
    [-0.373, 0.445, 2.21, 0.090445, -0.016246, 0.032718],
    [0.567, 0.48, 1.97, -0.004493, -0.070035, 0.156646],
    [-0.713, 0.48, 1.97, 0.004493, -0.070035, 0.156646],
    [1.467, 1.16, 0.25, -0.002051, -0.005049, 0.000231],
    [-1.613, 1.16, 0.25, 0.002051, -0.005049, 0.000231],
    [1.177, 2.67, 0.68, -0.002035, 0.001574, 0.000409],
    [-1.323, 2.67, 0.68, 0.002035, 0.001574, 0.000409],
    [-0.073, 3.43, 1.58, 0.0, 0.002555, 0.002935]
  ];
  function fit(coords, normals) {
    const shifts = new Float32Array(coords.length);
    const variance = .46*.46;
    for (let i=0; i<coords.length; i+=3) {
      if (coords[i+1]<-2 || coords[i+2]<-1.6) continue;
      let a=1,b=0,c=0,d=0,e=1,f=0,g=0,h=0,k=1;
      for (const [cx,cy,cz,u,v,w] of centers) {
        const x=coords[i]-cx, y=coords[i+1]-cy, z=coords[i+2]-cz;
        const r=x*x+y*y+z*z;
        if (r>6) continue;
        const t=Math.exp(-.5*r/variance);
        shifts[i]+=t*u; shifts[i+1]+=t*v; shifts[i+2]+=t*w;
        if (!normals) continue;
        const dt=-t/variance;
        a+=dt*u*x; b+=dt*u*y; c+=dt*u*z;
        d+=dt*v*x; e+=dt*v*y; f+=dt*v*z;
        g+=dt*w*x; h+=dt*w*y; k+=dt*w*z;
      }
      if (!normals) continue;
      // Inverse-transpose of the local deformation keeps highlights smooth.
      const x=normals[i],y=normals[i+1],z=normals[i+2];
      const nx=(e*k-f*h)*x+(f*g-d*k)*y+(d*h-e*g)*z;
      const ny=(c*h-b*k)*x+(a*k-c*g)*y+(b*g-a*h)*z;
      const nz=(b*f-c*e)*x+(c*d-a*f)*y+(a*e-b*d)*z;
      const length=Math.hypot(nx,ny,nz)||1;
      normals[i]=nx/length; normals[i+1]=ny/length; normals[i+2]=nz/length;
    }
    return shifts;
  }
  const offsets=fit(positions,normals);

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
  const points = new Float32Array(count * 11);
  let triangle = 0;
  for (let i = 0; i < count; i++) {
    while (areas[triangle] < i / count * total) triangle++;
    const a = indices[3*triangle]*3, b = indices[3*triangle+1]*3, c = indices[3*triangle+2]*3;
    const r = Math.sqrt(Math.random()), s = Math.random();
    for (let k = 0; k < 3; k++) {
      points[i*11+8+k] = (1-r)*offsets[a+k] + r*((1-s)*offsets[b+k] + s*offsets[c+k]);
      points[i*11+k] = (1-r)*positions[a+k] + r*((1-s)*positions[b+k] + s*positions[c+k]);
      points[i*11+k+3] = (1-r)*normals[a+k] + r*((1-s)*normals[b+k] + s*normals[c+k]);
    }
    points[i*11+6] = Math.random();
    points[i*11+7] = (1-r)*lids[a/3] + r*((1-s)*lids[b/3] + s*lids[c/3]);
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
    attribute vec3 position, normal, offset;
    attribute float seed, lid;
    uniform float openness;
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
      if (mode == 5) {
        vec3 eye = rotate(position + offset - vec3(0.,.58,0.));
        gl_Position = vec4(eye.x/aspect,eye.y-.29,-eye.z*.4,3.86);
        mouth = position.xy - (position.x>0. ? vec2(.505,1.684) : vec2(-.68,1.695));
        color = vec4(.50,.47,.74,1.);
        return;
      }
      // Render the curved inner mouth behind the lips, with depth testing.
      if (mode == 4) {
        vec3 inner = rotate(position + offset - vec3(0.,.58,0.));
        gl_Position = vec4(inner.x/aspect,inner.y-.29,-inner.z*.4,3.86);
        mouth = vec2(position.x+.055,position.y);
        color = vec4(.033,.021,.076,1.);
        return;
      }
      mouth = vec2(0.);
      vec3 v = position;
      v.y += lid*openness;
      v.z -= max(lid,0.)*.21*openness*openness;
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
      vec3 p = rotate(v + offset - vec3(0.,.58,0.));
      vec3 n = normalize(rotate(normal));
      float edge = pow(1.0-abs(n.z), 2.);
      float light = max(dot(n,normalize(vec3(-.65,.8,.56))),0.);
      float fill = max(dot(n,normalize(vec3(.95,.3,-.12))),0.);
      float height = smoothstep(-3.45,-1.15,p.y);
      float front = smoothstep(-.08,.24,n.z);
      vec3 violet = vec3(.50,.34,1.);
      vec3 pearl = vec3(.84,.86,1.);
      vec3 lit = pearl*pow(light,2.) + violet*(.78*fill+.14) + vec3(.44,.39,.9)*edge;
      // Soften the specular strip on the inside edge of the lower lids.
      lit *= 1.-.60*smoothstep(.25,.95,normal.y)*smoothstep(.005,.025,-lid)*openness;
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
        // Keep only the drifting trail free of the surface depth test.
        p.z += .022 + 5.*scatter;
        gl_PointSize = scale*(1.05+id*1.06+scatter*id);
      } else if (mode == 1) {
        p.z += .012;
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
    uniform mediump int style;
    void main() {
      if (mode == 5) {
        vec2 uv = mouth;
        float d = length(uv);
        float rim = smoothstep(.09,.114,d);
        float iris = 1.-smoothstep(.105,.116,d);
        float pupil = 1.-smoothstep(.042,.049,d);
        float shadow = (1.-.54*smoothstep(-.025,.09,uv.y))*
                       (1.-.68*smoothstep(.11,.27,d));
        vec3 tint = mix(vec3(.20,.16,.46),vec3(.055,.034,.16),rim);
        float rays = cos(atan(uv.y,uv.x)*36.+d*41.);
        tint *= .8+.2*rays+.45*smoothstep(.04,.084,d);
        vec3 eye = mix(color.rgb,tint,iris);
        eye = mix(eye,vec3(.018,.012,.056),pupil);
        if (style == 1) {
          vec2 grid = abs(fract(uv*18.)-.5);
          float line = smoothstep(.42,.49,max(grid.x,grid.y));
          eye = mix(vec3(.06,.045,.13),eye,.25+.7*line);
          eye += vec3(.38,.30,.62)*(1.-smoothstep(.002,.008,abs(d-.101)));
        }
        float glint = 1.-smoothstep(.009,.019,length(uv-vec2(-.029,.032)));
        gl_FragColor = vec4(eye*shadow+glint*.88,1.);
        return;
      }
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
  // Two curved eye surfaces inside the sockets, behind the moving lids.
  const eyes = [];
  for (const side of [1,-1]) {
    for (let i=0; i<28; i++) {
      const x = (i-14)*.02;
      for (let j=0; j<16; j++) {
        const y = (j-8)*.02;
        for (const [dx,dy] of [[0,0],[1,0],[0,1],[1,0],[1,1],[0,1]]) {
          const u=x+dx*.02, v=y+dy*.02;
          const z=1.874-1.75*(u*u+v*v)-(side>0 ? .32:-.08)*u;
          eyes.push((side>0 ? .51:-.69)+u, (side>0 ? 1.68:1.69)+v,z);
        }
      }
    }
  }
  const headFit=buffer(offsets), eyeFit=buffer(fit(eyes));
  const eyeSurface = buffer(new Float32Array(eyes)), eyelids = buffer(lids);
  const inner = [];
  for (let k=0; k<=24; k++) {
    const x = (k/24-.5)*1.04, z = 2.025-.62*x*x-.16*x;
    inner.push(x-.055,.56-.22*x*x,z, x-.055,.01-.22*x*x,z-.09);
  }
  const mouthFit=buffer(fit(inner));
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
  const uSpeech = uniform('speech'), uOpen = uniform('openness'), uStyle = uniform('style');
  const buttons = stage.querySelectorAll('[data-mode]');
  const play = stage.querySelector('.play');
  let mode, t=0, yaw=.043, pitch=-.028, drag, visible=false, frame, last;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let playing = !reduced;
  let turn = 0;

  // The blink clock follows the same pause and reduced-motion rules as rotation.
  let nextBlink = 2.1;
  function eyeOpen() {
    const dt = t-nextBlink;
    if (dt<0) return 1;
    if (dt>.30) {
      nextBlink = t + 2.25 + Math.random()*3.1;
      return 1;
    }
    const k = dt<.095 ? 1-dt/.095 : Math.max(0,(dt-.125)/.175);
    return k*k*(3-2*k);
  }

  function draw() {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(uTime,t);
    const speaking = voice && voice.active();
    const pose = speaking ? voice.pose() : [0,0,0];
    gl.uniform3f(uSpeech,...pose);
    gl.uniform1f(uYaw,yaw - .043*turn + (.155-.105*turn)*Math.sin(t*.46));
    gl.uniform1f(uPitch,pitch + .065*Math.sin(t*.86));
    gl.uniform1f(uOpen, playing ? eyeOpen() : 1);
    gl.uniform1i(uStyle,mode);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    bind('normal',directions,3);
    bind('lid',eyelids,1);
    // Write the skin depth in every view so the far cheek, eye sockets
    // and oral cavity never show through the face, even in profile.
    bind('position',vertices,3);
    bind('offset',headFit,3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,faces);
    gl.uniform1i(uMode,mode===2 ? 2 : 3);
    if (mode===1) gl.colorMask(false,false,false,false);
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
    if (mode===1) gl.colorMask(true,true,true,true);
    gl.uniform1i(uMode,5);
    bind('position',eyeSurface,3);
    bind('offset',eyeFit,3);
    gl.drawArrays(gl.TRIANGLES,0,eyes.length/3);
    if (pose[0] > .01) {
      gl.uniform1i(uMode,4);
      bind('position',mouthSurface,3);
      bind('offset',mouthFit,3);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,inner.length/3);
    }
    if (mode===2) return;
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,mode===0 ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(uMode,mode);
    if (mode===0) {
      bind('position',samples,3,44);
      bind('offset',samples,3,44,32);
      bind('normal',samples,3,44,12);
      bind('lid',samples,1,44,28);
      gl.drawArrays(gl.POINTS,0,count);
    } else {
      bind('position',vertices,3);
      bind('offset',headFit,3);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,lines);
      gl.drawElements(gl.LINES,edges.length,gl.UNSIGNED_SHORT,0);
    }
    gl.depthMask(true);
  }
  function select(i) {
    mode = i;
    buttons.forEach((btn,j)=>btn.setAttribute('aria-pressed',j===i));
    bind('seed',samples,1,44,24);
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
  const facingOffset = () => voice && voice.active() ? 1 : 0;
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
    if (e.key==='Home') {yaw=.043;pitch=-.028}
    else yaw+=e.key==='ArrowRight'?.14:-.14;
    draw();
  };
  sync();
}
