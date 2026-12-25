import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Points,
  Quaternion,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import europe from '~/assets/europe-dots.json';

/**
 * Home's hero: a dark map of Europe made of dots, and a basketball bouncing from one EuroLeague city to the next.
 * Everything is drawn here (no logos, photos or ball brand); the map is Natural Earth land (public domain).
 * Loaded on demand by HeroScene.vue, which owns the loop: this file must never be imported statically.
 */
export interface HeroRoom {
  /** Two columns: the map goes left of the team boxes. One column: above them. */
  wide: boolean;
  /** The team boxes' left and top edge inside the hero, in px. */
  boxesLeft: number;
  boxesTop: number;
}
export interface HeroScene {
  resize(width: number, height: number, pixelRatio: number, room: HeroRoom): void;
  /** Moves on by this many seconds and draws (0 only draws). */
  draw(seconds: number): void;
  /** One still picture, for reduced motion. */
  drawStill(): void;
  dispose(): void;
}

const ICE = '#4cc9f0';
const WARM = '#ff9a4d';
const BALL_RADIUS = 0.21;
const PULSES = 4;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number) => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

function canvas2d(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext('2d')! };
}

/** A plain basketball: the classic eight panels and pebbled leather, no brand and no text. */
function makeBall() {
  const width = 512;
  const height = 256;
  const color = canvas2d(width, height);
  const bump = canvas2d(width, height);
  const colorData = color.context.createImageData(width, height);
  const bumpData = bump.context.createImageData(width, height);
  const rows = 74;
  for (let j = 0; j < height; j++) {
    const v = (j / height) * Math.PI;
    const row = (v / Math.PI) * rows;
    const dotsInRow = Math.max(6, Math.round(rows * 2 * Math.sin(((Math.floor(row) + 0.5) / rows) * Math.PI)));
    for (let i = 0; i < width; i++) {
      const u = (i / width) * Math.PI * 2;
      const x = Math.cos(u) * Math.sin(v);
      const y = Math.cos(v);
      const z = Math.sin(u) * Math.sin(v);
      // Seams: two great circles, and one closed loop round each side.
      const loop = Math.abs(Math.abs(x) - (0.58 + 0.2 * y * y - 0.1 * z * z)) * 0.85;
      const seam = 1 - smooth(0.018, 0.034, Math.min(Math.abs(x), Math.abs(y), loop));
      const column = (u / (Math.PI * 2)) * dotsInRow + (Math.floor(row) % 2) * 0.5;
      const grain = 1 - smooth(0.2, 0.5, Math.hypot((row % 1) - 0.5, (column % 1) - 0.5));
      const shade = (0.86 + 0.14 * grain) * (1 - seam);
      const height8 = (110 + 90 * grain) * (1 - seam);
      const at = (j * width + i) * 4;
      colorData.data.set([214 * shade + 22 * seam, 104 * shade + 16 * seam, 40 * shade + 14 * seam, 255], at);
      bumpData.data.set([height8, height8, height8, 255], at);
    }
  }
  color.context.putImageData(colorData, 0, 0);
  bump.context.putImageData(bumpData, 0, 0);
  const map = new CanvasTexture(color.canvas);
  map.colorSpace = SRGBColorSpace;
  return new Mesh(
    new SphereGeometry(BALL_RADIUS, 48, 32),
    new MeshStandardMaterial({ map, bumpMap: new CanvasTexture(bump.canvas), bumpScale: 1.4, roughness: 0.62 }),
  );
}

function makeGlowTexture() {
  const { canvas, context } = canvas2d(128, 128);
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.25, 'rgba(255,255,255,.45)');
  gradient.addColorStop(0.6, 'rgba(255,255,255,.1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
}

function makeGlow(map: CanvasTexture, color: string, size: number, opacity: number) {
  const glow = new Sprite(new SpriteMaterial({ map, color, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity }));
  glow.scale.setScalar(size);
  return glow;
}

/** A line of light along the ball's path: drawn up to `head`, weaker behind it, gone when `fade` is 0. */
function makeTrail() {
  const uniforms = { color: { value: new Color(ICE) }, head: { value: 0 }, fade: { value: 0 } };
  const mesh = new Mesh(
    new BufferGeometry(),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms,
      vertexShader: 'varying float u; void main() { u = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 color; uniform float head, fade; varying float u;
        void main() { if (u > head) discard; gl_FragColor = vec4(color * 1.3, fade * mix(0.18, 1.0, smoothstep(head - 0.75, head, u))); }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { mesh, uniforms, start: -99, duration: 1 };
}

/** The land: one point per dot. A landing sends a ring over the map, and the ball lights the dots below it. */
function makeMap() {
  const count = europe.dots.length / 2;
  const position = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    position[i * 3] = europe.dots[i * 2]! / 1000;
    position[i * 3 + 2] = -europe.dots[i * 2 + 1]! / 1000;
    seed[i] = (i * 0.61803) % 1;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('seed', new BufferAttribute(seed, 1));
  const uniforms = {
    t: { value: 0 },
    size: { value: 1 },
    pulses: { value: Array.from({ length: PULSES }, () => new Vector3(0, 0, -99)) }, // x, z and the time of a landing
    ball: { value: new Vector3() },
    base: { value: new Color('#86a9b8') },
    ice: { value: new Color(ICE) },
    warm: { value: new Color(WARM) },
  };
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: `attribute float seed; uniform float t, size; uniform vec3 pulses[${PULSES}]; uniform vec3 ball;
      varying float glow, edge, lit, twinkle;
      void main() {
        vec3 p = position;
        glow = 0.0;
        for (int i = 0; i < ${PULSES}; i++) {
          float age = t - pulses[i].z;
          if (age > 0.0 && age < 4.0) {
            float d = distance(p.xz, pulses[i].xy);
            float ring = exp(-pow((d - age * 1.5) * 5.0, 2.0)) * exp(-age * 1.15);
            glow += ring + exp(-d * d * 14.0) * exp(-age * 0.9);
            p.y += ring * 0.13;
          }
        }
        lit = exp(-pow(distance(p.xz, ball.xz) * 2.6, 2.0)) * clamp(1.2 - ball.y * 0.75, 0.0, 1.0);
        p.y += 0.035 * sin(p.x * 1.1 + t * 0.55) * cos(p.z * 0.9 - t * 0.4);
        edge = 1.0 - smoothstep(3.4, 5.4, length(vec2(p.x * 0.95, p.z * 1.05)));
        twinkle = 0.82 + 0.18 * sin(t * 0.9 + seed * 40.0);
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = size * (1.0 + min(glow, 1.2) * 0.55) / -view.z;
      }`,
    fragmentShader: `uniform vec3 base, ice, warm; varying float glow, edge, lit, twinkle;
      void main() {
        float a = 1.0 - smoothstep(0.36, 0.5, length(gl_PointCoord - 0.5));
        if (a <= 0.0) discard;
        float g = clamp(glow, 0.0, 1.0);
        vec3 c = mix(mix(base * twinkle, ice * 1.25, g), warm, clamp(lit, 0.0, 0.85));
        gl_FragColor = vec4(c, a * edge * (0.8 + 0.2 * max(g, lit)));
      }`,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return { points, uniforms };
}

/** 3D drawn by the processor (no graphics card or driver): too slow for a background. Chrome's SwiftShader doesn't count as a "performance caveat", so ask for its name. */
function isSoftware(context: WebGL2RenderingContext) {
  const info = context.getExtension('WEBGL_debug_renderer_info');
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(String(context.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : context.RENDERER)));
}

/** Null where the browser has no (hardware) 3D: the page keeps its court. */
export function createHeroScene(canvas: HTMLCanvasElement): HeroScene | null {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!context || isSoftware(context)) return null;
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(27, 2, 0.1, 60);
  const world = new Group();
  const map = makeMap();
  const ball = makeBall();
  const glowTexture = makeGlowTexture();
  const halo = makeGlow(glowTexture, WARM, 1.15, 0.28);
  const trails = [makeTrail(), makeTrail(), makeTrail()];
  world.add(map.points, ball, halo, ...trails.map((trail) => trail.mesh));
  const key = new DirectionalLight('#fff3e2', 3.1);
  key.position.set(-3, 6, 4);
  const rim = new DirectionalLight(ICE, 2.4);
  rim.position.set(4, 2, -6);
  scene.add(world, key, rim, new HemisphereLight('#b9d7e4', '#1b2228', 1.1));

  const spot = new CircleGeometry(0.045, 20);
  const spotMaterial = new MeshBasicMaterial({ color: '#c9f1ff', transparent: true, opacity: 0.9 });
  const cities = europe.tour.map(({ x, y }) => {
    const at = new Vector3(x, 0, -y);
    const core = new Mesh(spot, spotMaterial);
    core.rotation.x = -Math.PI / 2;
    core.position.copy(at).setY(0.03);
    const glow = makeGlow(glowTexture, ICE, 0.6, 0.35);
    glow.position.copy(at).setY(0.05);
    world.add(core, glow);
    return { at, glow, landed: -99 };
  });

  // The tour as a timetable, so that any moment can be drawn.
  let total = 0;
  const hops = cities.map((city, i) => {
    const from = city.at;
    const to = cities[(i + 1) % cities.length]!.at;
    const distance = from.distanceTo(to);
    const hop = { city, from, to, start: total, duration: 1.25 + distance * 0.27, height: 0.65 + distance * 0.33 };
    total += hop.duration;
    return hop;
  });
  type Hop = (typeof hops)[number];
  const along = (hop: Hop, k: number, out: Vector3) => out.lerpVectors(hop.from, hop.to, k).setY(BALL_RADIUS + hop.height * 4 * k * (1 - k));

  let time = 0;
  let current = -1;
  const axis = new Vector3();
  const turn = new Quaternion();

  function land(hop: Hop, id: number, at: number) {
    current = id;
    hop.city.landed = at;
    map.uniforms.pulses.value[id % PULSES]!.set(hop.from.x, hop.from.z, at);
    const trail = trails[id % trails.length]!;
    trail.start = at;
    trail.duration = hop.duration;
    trail.mesh.geometry.dispose();
    trail.mesh.geometry = new TubeGeometry(new CatmullRomCurve3(Array.from({ length: 24 }, (_, i) => along(hop, i / 23, new Vector3()))), 72, 0.016, 6);
  }

  function move(seconds: number) {
    time += seconds;
    const lap = Math.floor(time / total);
    const inLap = time - lap * total;
    const index = Math.max(0, hops.findLastIndex((hop) => inLap >= hop.start));
    const hop = hops[index]!;
    const id = lap * hops.length + index;
    if (id !== current) land(hop, id, lap * total + hop.start);

    const k = clamp((inLap - hop.start) / hop.duration);
    along(hop, k, ball.position);
    // A short squash where the ball touches the map.
    const squash = 1 - 0.2 * (1 - smooth(0, 0.07, Math.min(k, 1 - k) * hop.duration));
    ball.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    ball.position.y -= BALL_RADIUS * (1 - squash);
    axis.set(hop.to.z - hop.from.z, 0, hop.from.x - hop.to.x).normalize();
    ball.quaternion.premultiply(turn.setFromAxisAngle(axis, seconds * 4.2));
    halo.position.copy(ball.position);
    map.uniforms.ball.value.copy(ball.position);
    map.uniforms.t.value = time;

    for (const city of cities) {
      const age = time - city.landed;
      city.glow.material.opacity = 0.3 + 0.7 * Math.exp(-age * 1.1);
      city.glow.scale.setScalar(0.6 + 0.9 * Math.exp(-age * 1.6));
    }
    for (const trail of trails) {
      const age = time - trail.start;
      trail.uniforms.head.value = clamp(age / trail.duration);
      trail.uniforms.fade.value = 0.85 * (1 - smooth(trail.duration, trail.duration + 2.6, age));
      trail.mesh.visible = age < trail.duration + 2.6;
    }
    world.rotation.set(Math.sin(time * 0.083) * 0.025, Math.sin(time * 0.11) * 0.09, 0);
  }

  return {
    resize(width, height, pixelRatio, { wide, boxesLeft, boxesTop }) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      const distance = wide ? 11.2 : 20;
      const tilt = wide ? 0.62 : 0.72;
      camera.aspect = width / height;
      camera.fov = wide ? 27 : 34;
      camera.position.set(0, Math.sin(tilt) * distance, Math.cos(tilt) * distance);
      camera.lookAt(0, 0, 0);
      // Shift the picture so that the middle of the map lands where the page has room.
      camera.clearViewOffset();
      camera.updateMatrixWorld();
      const middle = new Vector3(0.6, 0, 0).project(camera);
      const x = wide ? boxesLeft * 0.62 : width / 2;
      const y = wide ? height * 0.47 : boxesTop - 160;
      camera.setViewOffset(width, height, ((middle.x + 1) / 2) * width - x, ((1 - middle.y) / 2) * height - y, width, height);
      map.uniforms.size.value = (height * pixelRatio * 0.082) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    },
    draw(seconds) {
      move(seconds);
      renderer.render(scene, camera);
    },
    drawStill() {
      // Step up to a good moment, so that the trail and the lights are as they would be.
      const hop = hops[2]!;
      const moment = hop.start + hop.duration * 0.6;
      if (time < moment) {
        time = Math.max(0, moment - 6);
        while (time < moment) move(Math.min(0.05, moment - time + 1e-6));
      }
      renderer.render(scene, camera);
    },
    dispose() {
      scene.traverse((object) => {
        if (!(object instanceof Mesh || object instanceof Points || object instanceof Sprite)) return;
        object.geometry.dispose();
        for (const material of [object.material].flat()) {
          if (material instanceof MeshStandardMaterial) {
            material.map?.dispose();
            material.bumpMap?.dispose();
          }
          material.dispose();
        }
      });
      glowTexture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
