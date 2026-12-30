// A globe that shows ports and the routes between them. The Earth is drawn with WebGL on one canvas, and
// the routes and names on a second canvas above it. Positions are [latitude, longitude] in degrees.
// The picture is NASA's Blue Marble, which is in the public domain.

const RAD = Math.PI / 180;
const MIN_ZOOM = 1, MAX_ZOOM = 5;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

const toVector = ([lat, lon]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
const angleBetween = (a, b) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));

// The point a share `t` of the way along the shortest line from a to b.
function between(a, b, t) {
  const w = angleBetween(a, b);
  if (w < 1e-4) return a;
  return a.map((v, i) => (Math.sin((1 - t) * w) * v + Math.sin(t * w) * b[i]) / Math.sin(w));
}

export const distanceKm = (from, to) => Math.round(6371 * angleBetween(toVector(from), toVector(to)));

let picture = null; // loaded once, for every globe on the page
function loadPicture() {
  picture ??= new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = '/earth.jpg';
  });
  return picture;
}

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
const FRAGMENT = `
precision highp float;
uniform sampler2D map; uniform vec2 size; uniform float radius; uniform vec2 centre; uniform float ready;
const float PI = 3.14159265;
void main() {
  vec2 q = (gl_FragCoord.xy - size * 0.5) / radius;
  float d = length(q);
  float edge = 1.5 / radius;
  float glow = pow(max(0.0, 1.0 - (d - 1.0) * 7.0), 3.0) * 0.55;
  vec4 sky = vec4(vec3(0.24, 0.52, 0.92) * glow, glow);
  if (d >= 1.0) { gl_FragColor = sky; return; }
  float z = sqrt(1.0 - d * d);
  float sp = sin(centre.y), cp = cos(centre.y);
  float north = q.y * cp + z * sp, front = z * cp - q.y * sp;
  float lon = centre.x + atan(q.x, front), lat = asin(clamp(north, -1.0, 1.0));
  vec3 land = texture2D(map, vec2(fract(lon / (2.0 * PI) + 0.5), 0.5 - lat / PI)).rgb;
  land = mix(vec3(0.05, 0.13, 0.25), land, ready);
  float light = 0.55 + 0.75 * max(0.0, dot(vec3(q, z), vec3(-0.35, 0.35, 0.87)));
  vec3 rim = vec3(0.2, 0.42, 0.72) * pow(1.0 - z, 3.0);
  gl_FragColor = mix(vec4(land * light + rim, 1.0), sky, smoothstep(1.0 - edge, 1.0, d));
}`;

// Returns a function that draws the Earth, or null if the browser has no WebGL.
function createEarth(canvas, onReady) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const at = (name) => gl.getUniformLocation(program, name);
  const uniforms = { size: at('size'), radius: at('radius'), centre: at('centre'), ready: at('ready') };

  let ready = 0;
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([13, 33, 64]));
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
    gl.texParameteri(gl.TEXTURE_2D, key, value);
  }
  loadPicture().then((image) => {
    let source = image;
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (image.width > max) {
      source = document.createElement('canvas');
      source.width = max;
      source.height = max / 2;
      source.getContext('2d').drawImage(image, 0, 0, max, max / 2);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
    ready = 1;
    onReady();
  }).catch(() => {}); // the globe still works as a plain blue ball

  return (radius, lon, lat) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.size, canvas.width, canvas.height);
    gl.uniform1f(uniforms.radius, radius);
    gl.uniform2f(uniforms.centre, lon, lat);
    gl.uniform1f(uniforms.ready, ready);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function iconButton(label, path, onclick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  button.onclick = onclick;
  return button;
}

// Fills `host` with a globe. show() takes:
//   routes: [{ from, to, color, width, ship }]  ship: how far along it is, 0 to 1, or null for none
//   points: [{ key, at, label, color, size }]   the most important first, as their names are placed first
//   focus:  a position to centre on; without it, the globe centres on all the points
// onPick(key) runs when someone clicks a port.
export function createGlobe(host, onPick) {
  const earthCanvas = document.createElement('canvas');
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  const tools = document.createElement('div');
  tools.className = 'globe-tools';
  tools.append(
    iconButton('Zoom in', 'M8 3v10M3 8h10', () => zoomBy(1.35)),
    iconButton('Zoom out', 'M3 8h10', () => zoomBy(1 / 1.35)),
    iconButton('Reset view', 'M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3', () => moveTo(home)),
  );
  host.replaceChildren(earthCanvas, canvas, tools);

  const context = canvas.getContext('2d');
  const drawEarth = createEarth(earthCanvas, () => paint());
  let scene = { routes: [], points: [] };
  let view = { lon: 1.5, lat: 0.3, zoom: 1 };
  let home = view;
  let width = 0, height = 0, ratio = 1;
  let animation = 0;
  let placed = []; // where each port was last drawn, for clicks

  const radius = () => Math.min(width, height) * 0.43 * view.zoom;

  // `lift` raises a point off the ground, so long routes curve over the Earth.
  function project([x, y, z], lift = 1) {
    const east = -x * Math.sin(view.lon) + y * Math.cos(view.lon);
    const front = x * Math.cos(view.lon) + y * Math.sin(view.lon);
    const up = z * Math.cos(view.lat) - front * Math.sin(view.lat);
    const depth = z * Math.sin(view.lat) + front * Math.cos(view.lat);
    const r = radius();
    return {
      x: width / 2 + east * lift * r,
      y: height / 2 - up * lift * r,
      visible: depth > 0 || (east * east + up * up) * lift * lift > 1,
    };
  }

  function drawRoute({ from, to, color, width: lineWidth = 2, ship = null }) {
    const a = toVector(from), b = toVector(to), angle = angleBetween(a, b);
    const at = (t) => project(between(a, b, t), 1 + Math.sin(t * Math.PI) * angle * 0.05);
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.lineCap = 'round';
    context.beginPath();
    let drawing = false;
    for (let i = 0; i <= 64; i++) {
      const p = at(i / 64);
      if (p.visible) drawing ? context.lineTo(p.x, p.y) : context.moveTo(p.x, p.y);
      drawing = p.visible;
    }
    context.stroke();
    if (ship == null) return;
    const p = at(ship);
    if (!p.visible) return;
    context.fillStyle = '#ffffff';
    context.strokeStyle = color;
    context.lineWidth = 3;
    context.beginPath();
    context.arc(p.x, p.y, 6, 0, 7);
    context.fill();
    context.stroke();
  }

  function drawPoints() {
    placed = [];
    const dots = [];
    for (const point of scene.points) {
      const p = project(toVector(point.at));
      if (!p.visible) continue;
      const size = point.size || 4;
      context.fillStyle = point.color || '#ffffff';
      context.strokeStyle = 'rgb(5 16 32 / .75)';
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(p.x, p.y, size, 0, 7);
      context.fill();
      context.stroke();
      placed.push({ key: point.key, x: p.x, y: p.y });
      dots.push({ ...point, ...p, size });
    }
    // Names go beside their dot, on whichever side is free. A name with no room is left out.
    const taken = [];
    context.font = '600 13px "Segoe UI", system-ui, sans-serif';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    for (const dot of dots) {
      const w = context.measureText(dot.label).width, gap = dot.size + 6;
      const spots = [[dot.x + gap, dot.y], [dot.x - gap - w, dot.y], [dot.x - w / 2, dot.y - gap - 6], [dot.x - w / 2, dot.y + gap + 6]];
      const spot = spots.find(([x, y]) => x > 6 && x + w < width - 6 && y > 10 && y < height - 10
        && !taken.some((t) => x < t.x + t.w + 4 && x + w + 4 > t.x && Math.abs(y - t.y) < 17));
      if (!spot) continue;
      taken.push({ x: spot[0], y: spot[1], w });
      context.strokeStyle = 'rgb(5 16 32 / .8)';
      context.lineWidth = 4;
      context.strokeText(dot.label, ...spot);
      context.fillStyle = '#ffffff';
      context.fillText(dot.label, ...spot);
    }
  }

  function paint() {
    if (!width || !height) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (drawEarth) drawEarth(radius() * ratio, view.lon, view.lat);
    else {
      context.fillStyle = '#16395f';
      context.beginPath();
      context.arc(width / 2, height / 2, radius(), 0, 7);
      context.fill();
    }
    scene.routes.forEach(drawRoute);
    drawPoints();
  }

  function setView(next) {
    view = { lon: next.lon, lat: clamp(next.lat, -1.45, 1.45), zoom: clamp(next.zoom, MIN_ZOOM, MAX_ZOOM) };
    paint();
  }

  function moveTo(target) {
    cancelAnimationFrame(animation);
    if (!width || matchMedia('(prefers-reduced-motion: reduce)').matches) return setView(target);
    const start = view, began = performance.now();
    const turn = ((target.lon - start.lon + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; // the short way round
    const step = (now) => {
      const t = clamp((now - began) / 600, 0, 1), eased = 1 - (1 - t) ** 3;
      setView({ lon: start.lon + turn * eased, lat: start.lat + (target.lat - start.lat) * eased, zoom: start.zoom + (target.zoom - start.zoom) * eased });
      if (t < 1) animation = requestAnimationFrame(step);
    };
    animation = requestAnimationFrame(step);
  }

  function zoomBy(factor) {
    cancelAnimationFrame(animation);
    setView({ ...view, zoom: view.zoom * factor });
  }

  function homeView({ points, focus }) {
    if (!points.length) return { lon: 1.5, lat: 0.3, zoom: 1 };
    const vectors = points.map((p) => toVector(p.at));
    let middle = [0, 1, 2].map((i) => vectors.reduce((sum, v) => sum + v[i], 0) / vectors.length);
    if (focus) middle = middle.map((v, i) => v * 0.5 + toVector(focus)[i]); // lean towards where its routes go
    const length = Math.hypot(...middle);
    if (length < 0.05) middle = vectors[0]; // spread evenly round the world, so there is no middle
    else middle = middle.map((v) => v / length);
    const spread = Math.max(...vectors.map((v) => angleBetween(v, middle)));
    const zoom = spread > 1.2 ? 1 : clamp(0.8 / Math.sin(Math.max(spread, 0.05)), 1, 3);
    return { lon: Math.atan2(middle[1], middle[0]), lat: Math.asin(middle[2]) * 0.9, zoom };
  }

  new ResizeObserver(() => {
    width = host.clientWidth;
    height = host.clientHeight;
    ratio = Math.min(devicePixelRatio || 1, 2);
    for (const c of [earthCanvas, canvas]) {
      c.width = Math.round(width * ratio);
      c.height = Math.round(height * ratio);
    }
    paint();
  }).observe(host);

  const nearest = (event) => {
    const box = canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
    return placed.map((p) => ({ ...p, away: Math.hypot(p.x - x, p.y - y) })).filter((p) => p.away < 14).sort((a, b) => a.away - b.away)[0];
  };
  let drag = null;
  canvas.onpointerdown = (e) => {
    cancelAnimationFrame(animation);
    drag = { x: e.clientX, y: e.clientY, moved: 0 };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) {
      canvas.style.cursor = onPick && nearest(e) ? 'pointer' : '';
      return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY, moved: drag.moved + Math.abs(dx) + Math.abs(dy) };
    setView({ ...view, lon: view.lon - dx / radius(), lat: view.lat + dy / radius() });
  };
  canvas.onpointerup = (e) => {
    const port = drag && drag.moved < 5 && nearest(e);
    drag = null;
    if (port && onPick) onPick(port.key);
  };
  canvas.onpointercancel = () => { drag = null; };
  canvas.addEventListener('wheel', (e) => { // a plain scroll still scrolls the page
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }, { passive: false });
  canvas.onkeydown = (e) => {
    const step = 0.15 / view.zoom;
    const turn = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (turn) setView({ ...view, lon: view.lon + turn[0], lat: view.lat + turn[1] });
    else if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else return;
    e.preventDefault();
  };

  return {
    show(next, label) {
      const before = JSON.stringify([scene.points.map((p) => p.key), scene.focus]);
      scene = next;
      canvas.setAttribute('aria-label', label);
      home = homeView(scene);
      // Only turn the globe when the ports changed, so it doesn't undo what someone dragged.
      if (before !== JSON.stringify([scene.points.map((p) => p.key), scene.focus])) moveTo(home);
      else paint();
    },
  };
}
