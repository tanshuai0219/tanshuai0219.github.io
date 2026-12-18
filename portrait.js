// Interactive rendering of "Infinite, 3D Head Scan" by Lee Perry-Smith.
// www.triplegangers.com · CC BY 3.0 · GLB from three.js r169 examples.
// The original mesh is resampled and shaded in the browser.
async function mountPortrait(stage) {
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
    uniform mediump int mode;
    varying vec4 color;
    vec3 rotate(vec3 v) {
      v.xz = mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw))*v.xz;
      v.yz = mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch))*v.yz;
      return v;
    }
    void main() {
      vec3 p = rotate(position - vec3(0.,.58,0.));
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
      gl_Position = vec4(p.x/aspect,p.y-.29,-p.z*.4,3.86);
    }
  `);
  shader(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec4 color;
    uniform mediump int mode;
    void main() {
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
  const buttons = stage.querySelectorAll('[data-mode]');
  const play = stage.querySelector('.play');
  let mode, t=0, yaw=-.99, pitch=-.04, drag, visible=false, frame, last;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;

  function draw() {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(uTime,t);
    gl.uniform1f(uYaw,yaw + .21*Math.sin(t*.46));
    gl.uniform1f(uPitch,pitch + .065*Math.sin(t*.86));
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
    else if (mode === 1) gl.drawElements(gl.LINES,edges.length,gl.UNSIGNED_SHORT,0);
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
  function tick(now) {
    if (now-last >= 1000/32) {
      t += Math.min((now-last)/1000,.08);
      last=now;
      draw();
    }
    frame=requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    play.setAttribute('aria-label',playing?'Pause rotation':'Play rotation');
    play.title = play.getAttribute('aria-label');
    stage.classList.toggle('paused',!playing);
    if (visible && playing && !drag && !document.hidden) {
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
