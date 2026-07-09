/**
 * Viewport3D — Three.js WebGL surfboard visualization
 *
 * Camera modes:
 *   Perspective (3D/Side/Tail/Nose): PerspectiveCamera + free OrbitControls
 *   Orthographic (Top/Bottom):       OrthographicCamera fitted to board size,
 *                                    pan+zoom only — true 1:1 plan proportions.
 *
 * Board coordinate system (Y-up, lying flat, centered at origin):
 *   X = length   (nose = -L/2, tail = +L/2)
 *   Y = height   (bottom at rocker, deck upward)
 *   Z = width    (centerline = 0, rails = ±W/2)
 */

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { generateSurfboardGeometry, inchesToMeters } from '../geometry/surfboardGeometry';
import ConcaveZoneBar from './ConcaveZoneBar';
import { DEFAULT_ZONES } from '../data/concavePresets';
import { MasterScale } from './MasterScale';
import { sampleBoard, stationList, fmtIn } from '../measure';
import { T } from '../theme';

// Guidelines only render in these locked, near-orthographic views
const GUIDELINE_VIEWS = new Set(['top', 'bottom', 'side']);

// Tail types that need CSG notch cutting
const NOTCHED_TAILS = ['swallow', 'fish', 'wingedSwallow'];

// ── Board finish defaults (glassed clearcoat + wood stringer) ──────────────
const STRINGER_DEFAULTS = { widthIn: 0.25, color: 0x5c4327 };

/**
 * Glassed-board material: foam-white core under a physical clearcoat (the wet
 * fiberglass sheen shapers read curves by), with a procedural wood stringer
 * injected in-shader. The stringer paints wherever the surface is near the
 * centerline (|z|≈0) AND faces up/down (deck or bottom, not the rails), so it
 * traces both centerlines, follows the rocker, and fades out at the tips — no
 * extra geometry needed.
 */
function makeBoardMaterial(params) {
  const showStringer = params.showStringer !== false;
  const stringerHalfM = inchesToMeters((params.stringerWidthIn ?? STRINGER_DEFAULTS.widthIn) / 2);
  const woodColor = new THREE.Color(params.stringerColor ?? STRINGER_DEFAULTS.color);

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xf6f4ef),   // warm white — reads as physical foam/glass
    roughness: 0.42,                    // sanded foam beneath the gloss
    metalness: 0.0,
    clearcoat: 1.0,                     // the glassed resin shell
    clearcoatRoughness: params.satinFinish ? 0.32 : 0.06, // gloss vs satin
    envMapIntensity: 0.8,               // soft studio reflections without washing out the diffuse
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStringerHalf  = { value: showStringer ? stringerHalfM : -1 };
    shader.uniforms.uStringerColor = { value: woodColor };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocalPos;\nvarying vec3 vLocalNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocalPos = position;\nvLocalNrm = normal;');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>',
        '#include <common>\nvarying vec3 vLocalPos;\nvarying vec3 vLocalNrm;\nuniform float uStringerHalf;\nuniform vec3 uStringerColor;')
      .replace('#include <color_fragment>',
        `#include <color_fragment>
        if (uStringerHalf > 0.0) {
          float deckMask = smoothstep(0.30, 0.65, abs(vLocalNrm.y));      // deck/bottom only, skip rails
          float feather  = uStringerHalf * 0.4;
          float stripe   = 1.0 - smoothstep(uStringerHalf - feather, uStringerHalf + feather, abs(vLocalPos.z));
          float grain    = 0.82 + 0.18 * sin(vLocalPos.x * 240.0);        // lengthwise wood grain
          diffuseColor.rgb = mix(diffuseColor.rgb, uStringerColor * grain, deckMask * stripe);
        }`);
  };
  mat.customProgramCacheKey = () => 'board_stringer';
  return mat;
}

// Views that use the orthographic camera (true plan views)
const ORTHO_VIEWS = new Set(['top', 'bottom']);

// Perspective camera presets - each optimized for viewing specific features
const VIEW_PRESETS = {
  perspective: { pos: [1.2, 0.9, 0.9],    tgt: [0, 0.04, 0] },  // general 3D
  side:        { pos: [0, 0.08, 1.8],     tgt: [0, 0.05, 0] },  // rocker profile
  tail:        { pos: [1.4, 0.12, 0.35],  tgt: [0, 0.05, 0] },  // tail shape
  nose:        { pos: [-1.4, 0.12, 0.35], tgt: [0, 0.05, 0] },  // nose shape
  rails:       { pos: [0.3, 0.35, 1.0],   tgt: [0, 0.02, 0] },  // rail profile (angled down)
  concave:     { pos: [0.15, -0.8, 0.6],  tgt: [0, 0, 0] },     // bottom contour (underneath)
};

const VIEW_LABELS = {
  perspective: '3D',
  top:     'Top',
  bottom:  'Bottom',
  side:    'Side',
  rails:   'Rails',
  concave: 'Concave',
  tail:    'Tail',
  nose:    'Nose',
};

/**
 * Fit an OrthographicCamera to the board's plan dimensions with padding.
 *
 * Board is in the XZ plane (Y=height axis). Camera looks straight down (or up)
 * the Y axis. With camera.up = (-1,0,0), the nose (at -X) appears at the top
 * of the screen and the board's Z-width fills screen-X — true plan view.
 *
 * @param {THREE.OrthographicCamera} cam
 * @param {object} params  - current board params
 * @param {number} W,H     - viewport pixel dimensions
 */
function sizeOrthoCam(cam, params, W, H) {
  // Always fit board length (nose-to-tail) vertically with 30% padding.
  // Horizontal extent follows the viewport aspect ratio — the board is always
  // centred and fully visible regardless of how wide or narrow the panel is.
  const L  = params.lengthIn || (params.lengthFt * 12 + (params.lengthIn_extra || 0));
  const Lm = inchesToMeters(L);
  const halfH = (Lm * 1.3) / 2;
  const halfW = halfH * (W / H);

  cam.left   = -halfW;
  cam.right  =  halfW;
  cam.top    =  halfH;
  cam.bottom = -halfH;
  cam.zoom   = 1;
  cam.updateProjectionMatrix();
}

function animateCameraTo(camera, controls, targetPos, targetLook, onDone) {
  const startPos = camera.position.clone();
  const endPos   = new THREE.Vector3(...targetPos);
  const startTgt = controls.target.clone();
  const endTgt   = new THREE.Vector3(...targetLook);
  const duration = 480;
  const t0 = performance.now();

  function frame(now) {
    const raw = Math.min((now - t0) / duration, 1);
    const t = raw * raw * (3 - 2 * raw); // smoothstep
    camera.position.lerpVectors(startPos, endPos, t);
    controls.target.lerpVectors(startTgt, endTgt, t);
    controls.update();
    if (raw < 1) requestAnimationFrame(frame);
    else if (onDone) onDone();
  }
  requestAnimationFrame(frame);
}

export default function Viewport3D({ params, activeView, onViewChange, onParamsChange }) {
  const mountRef      = useRef(null);
  const sceneRef      = useRef(null);
  const rendererRef   = useRef(null);
  const cameraRef     = useRef(null);    // currently active camera (persp or ortho)
  const perspCamRef   = useRef(null);   // PerspectiveCamera instance
  const orthoCamRef   = useRef(null);   // OrthographicCamera instance
  const controlsRef   = useRef(null);
  const meshRef       = useRef(null);
  const guidesRef     = useRef(null);       // guide lines group
  const frameRef      = useRef(null);
  const paramsRef     = useRef(params);     // always-current params (avoids stale closures)
  const activeViewRef = useRef(activeView); // always-current view (for resize handler)
  const scaleRef      = useRef(1);          // camera scale factor (board length / baseline)
  const composerRef   = useRef(null);       // EffectComposer (post-processing)
  const renderPassRef = useRef(null);       // RenderPass — camera swapped on view change
  const gtaoPassRef   = useRef(null);       // GTAO pass — camera swapped, disabled in plan views

  const labelRendererRef  = useRef(null);   // CSS2DRenderer — world-anchored station labels
  const guidelineGroupRef = useRef(null);   // THREE.Group of station lines + labels (in scene)
  const samplerRef        = useRef(null);   // geometry sampler for current params (hover)
  const raycasterRef      = useRef(new THREE.Raycaster());
  const pointerRef        = useRef(new THREE.Vector2());
  const animatingRef      = useRef(false);  // mirror of camAnimating for event listeners
  const lockedAnglesRef   = useRef(null);   // { az, pol } of the current preset — detect orbit vs pan/zoom

  // Measurement UI state
  const [guidelinesOn, setGuidelinesOn] = useState(true);   // toggle (button + M), persists
  const [camLocked,    setCamLocked]    = useState(true);   // false once user orbits
  const [camAnimating, setCamAnimating] = useState(false);  // true during a view-switch tween
  const [relockNonce,  setRelockNonce]  = useState(0);      // re-lock same view on button re-click
  const [hover,        setHover]        = useState(null);   // hover readout near cursor

  // ── Scene initialisation (runs once) ──────────────────────────────────────
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const W = el.clientWidth, H = el.clientHeight;

    // Scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d1520);
    scene.fog = new THREE.Fog(0x0d1520, 4, 12);
    sceneRef.current = scene;

    // Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(W, H);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // CSS2D label renderer — HTML labels anchored to 3D points (station labels).
    // Constant screen size, tracks the board through pan/zoom automatically.
    const labelRenderer = new CSS2DRenderer();
    labelRenderer.setSize(W, H);
    labelRenderer.domElement.style.position = 'absolute';
    labelRenderer.domElement.style.top = '0';
    labelRenderer.domElement.style.left = '0';
    labelRenderer.domElement.style.pointerEvents = 'none';
    el.appendChild(labelRenderer.domElement);
    labelRendererRef.current = labelRenderer;

    // Environment map (async — no blocking)
    import('three/addons/environments/RoomEnvironment.js')
      .then(({ RoomEnvironment }) => {
        if (!sceneRef.current) return;
        const pmrem = new THREE.PMREMGenerator(renderer);
        const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
        sceneRef.current.environment = env.texture;
        pmrem.dispose();
      })
      .catch(() => {});

    // ── Perspective camera (default 3D view) ──
    const perspCam = new THREE.PerspectiveCamera(50, W / H, 0.005, 50);
    const p = VIEW_PRESETS.perspective;
    perspCam.position.set(...p.pos);
    perspCam.lookAt(...p.tgt);
    perspCamRef.current = perspCam;
    cameraRef.current   = perspCam; // start with perspective

    // ── Orthographic camera (top/bottom plan views) ──
    // up = (-1,0,0) → nose (−X axis) appears at top of screen
    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 50);
    orthoCam.up.set(-1, 0, 0);
    sizeOrthoCam(orthoCam, paramsRef.current, W, H);
    orthoCamRef.current = orthoCam;

    // ── Orbit controls (shared, camera swapped on view change) ──
    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance   = 0.2;
    controls.maxDistance   = 6;
    controls.target.set(...p.tgt);
    controls.update();
    controlsRef.current = controls;

    // Unlock (hide guidelines) only when the user ROTATES — pan/zoom keep the
    // world-anchored guidelines correct, so they stay. Compare the orbit angle
    // against the locked preset; pan/zoom leave the angle unchanged.
    controls.addEventListener('change', () => {
      const la = lockedAnglesRef.current;
      if (!la || animatingRef.current) return;
      const daz = Math.abs(controls.getAzimuthalAngle() - la.az);
      const dpol = Math.abs(controls.getPolarAngle() - la.pol);
      if (daz > 0.02 || dpol > 0.02) setCamLocked(false);
    });

    // ── 3-point studio rig ──
    // Tuned so a near-white (#f6f4ef) surface renders with readable form
    // gradients rather than clipping to pure white. Key does the shaping; fill
    // and ambient are kept low so the rocker/rail curvature stays visible.
    const keyLight = new THREE.DirectionalLight(0xfff4e8, 1.2);
    keyLight.position.set(0.6, 2.2, 1.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near   = 0.1;
    keyLight.shadow.camera.far    = 8;
    keyLight.shadow.camera.left   = -2;
    keyLight.shadow.camera.right  = 2;
    keyLight.shadow.camera.top    = 2;
    keyLight.shadow.camera.bottom = -2;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8d8ff, 0.3);
    fillLight.position.set(-1.5, 0.8, -0.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x5599dd, 0.3);
    rimLight.position.set(0.3, -1.0, -1.8);
    scene.add(rimLight);

    scene.add(new THREE.AmbientLight(0x2a3548, 0.48));

    // Ground plane — shadow receiver, NO grid
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: 0x0a1018, roughness: 0.9, metalness: 0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    scene.add(ground);

    // Guide lines group (centerlines + wide point indicator)
    const guides = new THREE.Group();
    guides.name = 'guides';

    // Stringer line (length axis through center) - faint blue
    const stringerMat = new THREE.LineBasicMaterial({ color: 0x4488cc, opacity: 0.3, transparent: true });
    const stringerGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-2, 0.001, 0),
      new THREE.Vector3(2, 0.001, 0),
    ]);
    const stringerLine = new THREE.Line(stringerGeo, stringerMat);
    stringerLine.name = 'stringer';
    guides.add(stringerLine);

    // Center width line (at 50% of board) - faint white
    const centerMat = new THREE.LineBasicMaterial({ color: 0xffffff, opacity: 0.2, transparent: true });
    const centerGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.001, -0.4),
      new THREE.Vector3(0, 0.001, 0.4),
    ]);
    const centerLine = new THREE.Line(centerGeo, centerMat);
    centerLine.name = 'centerLine';
    guides.add(centerLine);

    // Wide point line (moves with widePointIn) - brighter cyan
    const wpMat = new THREE.LineBasicMaterial({ color: 0x44ddff, opacity: 0.5, transparent: true });
    const wpGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.002, -0.4),
      new THREE.Vector3(0, 0.002, 0.4),
    ]);
    const wpLine = new THREE.Line(wpGeo, wpMat);
    wpLine.name = 'widePointLine';
    guides.add(wpLine);

    scene.add(guides);
    guidesRef.current = guides;

    // Station guideline group — populated by the guideline effect
    const guidelineGroup = new THREE.Group();
    guidelineGroup.name = 'guidelines';
    scene.add(guidelineGroup);
    guidelineGroupRef.current = guidelineGroup;

    // ── Post-processing pipeline ──────────────────────────────────────────
    // RenderPass → GTAO (soft contact shading that reveals concaves + rail
    // curvature) → OutputPass (ACES tone map + sRGB) → SMAA (edge AA). No bloom:
    // the board is a diffuse product surface, not a light source. Tone mapping
    // is applied by OutputPass, since intermediate passes render to linear targets.
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    composer.setSize(W, H);

    const renderPass = new RenderPass(scene, cameraRef.current);
    composer.addPass(renderPass);
    renderPassRef.current = renderPass;

    const gtaoPass = new GTAOPass(scene, cameraRef.current, W, H);
    gtaoPass.updateGtaoMaterial({
      radius: 0.05,          // world units (~5cm) — tuned to board scale
      distanceExponent: 1.0,
      thickness: 0.05,
      scale: 1.0,
      samples: 16,
      screenSpaceRadius: false,
    });
    gtaoPass.blendIntensity = 1.2; // make the contact shading clearly readable
    composer.addPass(gtaoPass);
    gtaoPassRef.current = gtaoPass;

    composer.addPass(new OutputPass());
    composer.addPass(new SMAAPass());

    composerRef.current = composer;

    // Render loop — composer reads renderPass.camera (swapped on view change)
    let running = true;
    function animate() {
      if (!running) return;
      frameRef.current = requestAnimationFrame(animate);
      controls.update();
      composer.render();
      labelRenderer.render(scene, cameraRef.current); // world-anchored station labels
    }
    animate();

    // Resize — update both cameras
    const onResize = () => {
      const W = el.clientWidth, H = el.clientHeight;
      perspCamRef.current.aspect = W / H;
      perspCamRef.current.updateProjectionMatrix();
      if (ORTHO_VIEWS.has(activeViewRef.current)) {
        sizeOrthoCam(orthoCamRef.current, paramsRef.current, W, H);
      }
      renderer.setSize(W, H);
      composerRef.current?.setSize(W, H); // propagates to all passes
      labelRenderer.setSize(W, H);
    };
    window.addEventListener('resize', onResize);

    // Keyboard: M toggles guidelines
    const onKey = (e) => {
      if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey) {
        const tag = e.target?.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        setGuidelinesOn(o => !o);
      }
    };
    window.addEventListener('keydown', onKey);

    // Hover readout — raycast the board, report station values near the cursor
    const onPointerMove = (e) => {
      const mesh = meshRef.current, sampler = samplerRef.current, cam = cameraRef.current;
      if (!mesh || !sampler || !cam) return;
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left, py = e.clientY - rect.top;
      pointerRef.current.set((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
      raycasterRef.current.setFromCamera(pointerRef.current, cam);
      const hit = raycasterRef.current.intersectObject(mesh, false)[0];
      if (!hit) { setHover(null); return; }
      const { L, Lm } = sampler;
      const xIn = Math.max(0, Math.min(L, (hit.point.x + Lm / 2) / 0.0254));
      setHover({
        x: px, y: py,
        width: sampler.widthAt(xIn),
        distNose: xIn,
        distTail: L - xIn,
        rocker: sampler.rockerAt(xIn),
        side: activeViewRef.current === 'side',
      });
    };
    const onPointerLeave = () => setHover(null);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    return () => {
      running = false;
      cancelAnimationFrame(frameRef.current);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      composerRef.current?.dispose?.();
      renderer.dispose();
      if (el.contains(renderer.domElement)) el.removeChild(renderer.domElement);
      if (el.contains(labelRenderer.domElement)) el.removeChild(labelRenderer.domElement);
    };
  }, []);

  // ── Board mesh rebuild (+ keep paramsRef current) ──────────────────────────
  useEffect(() => {
    paramsRef.current = params;

    // Keep ortho camera fitted when board dimensions change
    if (ORTHO_VIEWS.has(activeViewRef.current) && orthoCamRef.current && rendererRef.current) {
      const size = new THREE.Vector2();
      rendererRef.current.getSize(size);
      sizeOrthoCam(orthoCamRef.current, params, size.x, size.y);
    }

    const scene = sceneRef.current;
    if (!scene) return;

    // Dispose old mesh
    if (meshRef.current) {
      scene.remove(meshRef.current);
      meshRef.current.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material)  obj.material.dispose();
      });
      meshRef.current = null;
    }

    // Update camera scale and reposition — only when length (scale) actually
    // changed, so width/thickness edits don't nudge the camera (keeps the
    // measurement overlay aligned while dragging those sliders).
    const prevScale = scaleRef.current;
    const scale = Math.max(1.0, inchesToMeters(params.lengthIn) / 1.7);
    scaleRef.current = scale;
    if (Math.abs(scale - prevScale) > 1e-4 &&
        !ORTHO_VIEWS.has(activeViewRef.current) && perspCamRef.current && controlsRef.current) {
      const preset = VIEW_PRESETS[activeViewRef.current];
      if (preset) {
        animateCameraTo(
          perspCamRef.current, controlsRef.current,
          preset.pos.map(v => v * scale), preset.tgt,
        );
      }
    }

    try {
      let geometry = generateSurfboardGeometry(params);

      // ── CSG: Cut V-notch for swallow/fish tails ──────────────────────────
      const tailShape = params.tailShape || 'squash';
      if (NOTCHED_TAILS.includes(tailShape)) {
        const L = params.lengthIn;
        const Lm = inchesToMeters(L);
        const halfL = Lm / 2;
        const swallowDepth = inchesToMeters(params.swallowDepthIn || 3.5);
        const tailWidth = inchesToMeters(params.tailWidthIn || 15);
        const thickness = inchesToMeters(params.thicknessIn || 2.5);

        // V-notch dimensions
        // Notch opens to ~30% of tail width on each side (60% total spread at tail end)
        const notchHalfWidth = tailWidth * 0.30;
        const wedgeLength = swallowDepth + 0.015; // extend slightly past tail
        const wedgeHeight = thickness + 0.04; // extend through full thickness

        // Create CURVED V-notch shape
        // Real swallow tails have concave inner walls (like cutting with a round gouge)
        // Shapers use the nose outline curve flipped to draw the swallow shape
        const wedgeShape = new THREE.Shape();

        // Draw the notch outline with curved walls
        // Start at the apex (tip of the V, at x=0)
        wedgeShape.moveTo(0, 0);

        // Right wall: curved path from apex to right wing opening
        // Use quadratic curve - control point creates the concave (inward) curve
        // Control point is pulled INWARD (toward centerline) to create concave wall
        wedgeShape.quadraticCurveTo(
          wedgeLength * 0.6, notchHalfWidth * 0.3,  // control point (inward bow)
          wedgeLength, notchHalfWidth               // end at right wing opening
        );

        // Across the tail end (outside the board - will be cut off)
        wedgeShape.lineTo(wedgeLength, -notchHalfWidth);

        // Left wall: curved path back to apex (mirror of right wall)
        wedgeShape.quadraticCurveTo(
          wedgeLength * 0.6, -notchHalfWidth * 0.3, // control point (inward bow)
          0, 0                                       // back to apex
        );

        wedgeShape.closePath();

        const extrudeSettings = {
          depth: wedgeHeight,
          bevelEnabled: false,
        };
        const wedgeGeom = new THREE.ExtrudeGeometry(wedgeShape, extrudeSettings);

        // ExtrudeGeometry extrudes along +Z by default.
        // Rotate so shape is in XZ plane (top view), extruded through Y (height)
        wedgeGeom.rotateX(-Math.PI / 2);

        // Position: apex at (halfL - swallowDepth), centered on Z, below board on Y
        wedgeGeom.translate(
          halfL - swallowDepth,  // X: notch apex position
          -0.02,                 // Y: start below board bottom
          0                      // Z: centered on stringer
        );

        // Create brushes for CSG
        const boardBrush = new Brush(geometry);
        boardBrush.updateMatrixWorld();

        const wedgeBrush = new Brush(wedgeGeom);
        wedgeBrush.updateMatrixWorld();

        // Perform subtraction
        const evaluator = new Evaluator();
        const resultBrush = evaluator.evaluate(boardBrush, wedgeBrush, SUBTRACTION);
        geometry = resultBrush.geometry;
        geometry.computeVertexNormals();
      }

      // Add vertex colors for concave visualization
      const positions = geometry.attributes.position;
      const colors = new Float32Array(positions.count * 3);
      const L = params.lengthIn;
      const Lm = inchesToMeters(L);
      const halfL = Lm / 2;
      const halfW = inchesToMeters(params.widePointWidthIn) / 2;

      // Default zones if none defined
      const defaultZones = [
        { id: 1, type: 'flat', start: 0, end: 12, depth: 0, width: 0.7 },
        { id: 2, type: 'singleConcave', start: 12, end: 55, depth: 0.15, width: 0.75 },
        { id: 3, type: 'doubleConcave', start: 55, end: 82, depth: 0.12, width: 0.8 },
        { id: 4, type: 'vee', start: 82, end: 100, depth: 0.06, width: 0.5 },
      ];
      const zones = params.concaveZones || defaultZones;

      // Calculate depth for a single zone
      const getZoneDepth = (zone, pct, absZ, normalized) => {
        switch (zone.type) {
          case 'flat':
            return 0;
          case 'singleConcave':
            return zone.depth * (1 - normalized * normalized);
          case 'doubleConcave': {
            const spineWidth = 0.15;
            if (absZ < spineWidth) {
              return -zone.depth * 0.3 * (1 - absZ / spineWidth);
            }
            const channelPos = (absZ - spineWidth) / (zone.width - spineWidth);
            return zone.depth * Math.sin(channelPos * Math.PI);
          }
          case 'vee':
            return -zone.depth * (1 - normalized);
          case 'spiral': {
            const zoneProgress = (pct - zone.start) / (zone.end - zone.start);
            if (zoneProgress < 0.4) {
              return zone.depth * (1 - normalized * normalized);
            } else if (zoneProgress < 0.7) {
              const spineWidth = 0.12;
              if (absZ < spineWidth) return -zone.depth * 0.2;
              const channelPos = (absZ - spineWidth) / (zone.width - spineWidth);
              return zone.depth * 0.8 * Math.sin(channelPos * Math.PI);
            } else {
              return -zone.depth * 0.5 * (1 - normalized);
            }
          }
          case 'channels': {
            const channelCount = 3;
            const channelWidth = zone.width / channelCount;
            const channelIdx = Math.floor(absZ / channelWidth);
            if (channelIdx >= channelCount) return 0;
            const inChannel = (absZ % channelWidth) / channelWidth;
            return zone.depth * Math.sin(inChannel * Math.PI);
          }
          case 'hull':
            return -zone.depth * (1 - normalized * normalized);
          case 'triPlane': {
            // Three flat panels meeting at angles
            const panelBreak = 0.35;
            if (absZ < panelBreak) {
              // Center panel - slight concave
              return zone.depth * 0.3;
            }
            // Side panels - angled up toward rails
            const sideProgress = (absZ - panelBreak) / (zone.width - panelBreak);
            return zone.depth * 0.3 - zone.depth * sideProgress * 0.8;
          }
          default:
            return 0;
        }
      };

      // Zone-based concave depth calculation with blending
      const getConcaveDepth = (xFrac, zFrac) => {
        const pct = xFrac * 100;
        const absZ = Math.abs(zFrac);

        // Find the zone at this position
        let zoneIdx = zones.findIndex(z => pct >= z.start && pct < z.end);
        if (zoneIdx === -1) zoneIdx = zones.length - 1;
        const zone = zones[zoneIdx];

        // Check if outside concave width (use max of adjacent zones for blending)
        const maxWidth = Math.max(zone.width, zones[zoneIdx - 1]?.width || 0, zones[zoneIdx + 1]?.width || 0);
        if (absZ > maxWidth) return 0;

        const normalized = zone.width > 0 ? Math.min(1, absZ / zone.width) : 0;

        // Get base depth for this zone
        let depth = getZoneDepth(zone, pct, absZ, normalized);

        // Blend with previous zone
        if (zoneIdx > 0) {
          const prevZone = zones[zoneIdx - 1];
          const blendWidth = (zone.blend || 5) / 100 * (zone.end - zone.start);
          const distFromStart = pct - zone.start;

          if (distFromStart < blendWidth && blendWidth > 0) {
            const blendT = distFromStart / blendWidth;
            const smoothT = blendT * blendT * (3 - 2 * blendT); // smoothstep
            const prevNorm = prevZone.width > 0 ? Math.min(1, absZ / prevZone.width) : 0;
            const prevDepth = getZoneDepth(prevZone, pct, absZ, prevNorm);
            depth = prevDepth + (depth - prevDepth) * smoothT;
          }
        }

        return depth;
      };

      // Vibrant color gradient for depth visualization
      // Deep blue/purple (deep concave) → Cyan → Green → Yellow → Orange → Red (vee/convex)
      const depthToColor = (depth) => {
        // Normalize: -0.15 (vee) = 0, 0 (flat) = 0.4, +0.25 (deep concave) = 1
        const t = Math.max(0, Math.min(1, (depth + 0.15) / 0.40));

        let r, g, b;
        if (t < 0.15) {
          // Deep red/magenta (strong vee)
          r = 1.0;
          g = 0.1;
          b = 0.3;
        } else if (t < 0.35) {
          // Red to orange (vee/flat)
          const s = (t - 0.15) / 0.2;
          r = 1.0;
          g = 0.1 + s * 0.5;
          b = 0.3 - s * 0.2;
        } else if (t < 0.45) {
          // Orange to yellow (near flat)
          const s = (t - 0.35) / 0.1;
          r = 1.0;
          g = 0.6 + s * 0.4;
          b = 0.1;
        } else if (t < 0.55) {
          // Yellow to green (light concave)
          const s = (t - 0.45) / 0.1;
          r = 1.0 - s * 0.8;
          g = 1.0;
          b = 0.1 + s * 0.2;
        } else if (t < 0.7) {
          // Green to cyan (medium concave)
          const s = (t - 0.55) / 0.15;
          r = 0.2 - s * 0.15;
          g = 1.0 - s * 0.1;
          b = 0.3 + s * 0.6;
        } else if (t < 0.85) {
          // Cyan to blue (deeper concave)
          const s = (t - 0.7) / 0.15;
          r = 0.05;
          g = 0.9 - s * 0.5;
          b = 0.9;
        } else {
          // Blue to purple (deepest concave)
          const s = (t - 0.85) / 0.15;
          r = 0.05 + s * 0.4;
          g = 0.4 - s * 0.3;
          b = 0.9 + s * 0.1;
        }
        return [r, g, b];
      };

      // Color each vertex based on concave depth
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);

        const xFrac = (x + halfL) / Lm; // 0 = nose, 1 = tail
        const zFrac = halfW > 0 ? z / halfW : 0; // -1 to 1

        // Bottom vertices get depth-based colors, deck gets neutral
        const isBottom = y < 0.02;
        const depth = isBottom ? getConcaveDepth(xFrac, zFrac) : 0;
        const [r, g, b] = isBottom ? depthToColor(depth) : [0.92, 0.92, 0.90];

        colors[i * 3] = r;
        colors[i * 3 + 1] = g;
        colors[i * 3 + 2] = b;
      }

      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

      // Glassed clearcoat material + procedural wood stringer (normal view)
      const mat = makeBoardMaterial(params);

      // Vertex-color material for the concave view. The colors ARE the depth
      // data, so we add an emissive floor equal to the vertex color — the
      // heatmap reads vividly regardless of the (deliberately dim) studio rig,
      // while the lit component still gives a hint of 3D form.
      const concaveMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.55,
        metalness: 0.0,
        envMapIntensity: 0.4,
      });
      concaveMat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vColor.rgb * 0.6;',
        );
      };

      // Use concave material if already in concave view
      const useConcave = activeViewRef.current === 'concave';
      const mesh = new THREE.Mesh(geometry, useConcave ? concaveMat : mat);
      mesh.castShadow    = true;
      mesh.receiveShadow = false;
      mesh.userData.concaveMaterial = concaveMat;
      mesh.userData.normalMaterial = mat;

      scene.add(mesh);
      meshRef.current = mesh;

      // Update guide lines to match board dimensions
      if (guidesRef.current) {
        const Lm = inchesToMeters(params.lengthIn);
        const Wm = inchesToMeters(params.widePointWidthIn || 21);
        const halfL = Lm / 2;
        const halfW = Wm / 2 + 0.05; // slight padding

        // Update stringer line (full length)
        const stringer = guidesRef.current.getObjectByName('stringer');
        if (stringer) {
          stringer.geometry.setFromPoints([
            new THREE.Vector3(-halfL, 0.001, 0),
            new THREE.Vector3(halfL, 0.001, 0),
          ]);
        }

        // Update center line (at x=0, board midpoint)
        const centerLine = guidesRef.current.getObjectByName('centerLine');
        if (centerLine) {
          centerLine.geometry.setFromPoints([
            new THREE.Vector3(0, 0.001, -halfW),
            new THREE.Vector3(0, 0.001, halfW),
          ]);
        }

        // Update wide point line (at widePointIn from nose)
        const wpLine = guidesRef.current.getObjectByName('widePointLine');
        if (wpLine) {
          const wpX = inchesToMeters(params.widePointIn || params.lengthIn / 2) - halfL;
          wpLine.geometry.setFromPoints([
            new THREE.Vector3(wpX, 0.002, -halfW),
            new THREE.Vector3(wpX, 0.002, halfW),
          ]);
        }
      }
    } catch (err) {
      console.error('Geometry error:', err);
    }
  }, [params]);

  // ── Camera view switching ──────────────────────────────────────────────────
  useEffect(() => {
    activeViewRef.current = activeView;
    const controls = controlsRef.current;
    if (!controls) return;

    setCamLocked(true);    // re-lock guidelines to this preset view
    setCamAnimating(true); // hide guidelines until the camera settles
    animatingRef.current = true;

    // Show guides only in top/bottom views
    if (guidesRef.current) {
      guidesRef.current.visible = ORTHO_VIEWS.has(activeView);
    }

    // Swap material for concave view (show vertex colors)
    if (meshRef.current) {
      const mesh = meshRef.current;
      if (activeView === 'concave' && mesh.userData.concaveMaterial) {
        mesh.material = mesh.userData.concaveMaterial;
      } else if (mesh.userData.normalMaterial) {
        mesh.material = mesh.userData.normalMaterial;
      }
    }

    if (ORTHO_VIEWS.has(activeView)) {
      // ── Orthographic plan view (top/bottom only) ────────────────────────
      const orthoCam = orthoCamRef.current;
      const renderer = rendererRef.current;
      if (!orthoCam || !renderer) return;

      // Fit to current board dimensions
      const size = new THREE.Vector2();
      renderer.getSize(size);
      sizeOrthoCam(orthoCam, paramsRef.current, size.x, size.y);

      // Position straight above (top) or below (bottom)
      const isBottomView = activeView === 'bottom';
      orthoCam.position.set(0, isBottomView ? -3 : 3, 0);
      orthoCam.up.set(-1, 0, 0); // nose (−X) at top of screen
      orthoCam.lookAt(0, 0, 0);
      orthoCam.updateProjectionMatrix();

      // Hand controls to ortho cam; disable rotation (plan view is fixed angle)
      cameraRef.current     = orthoCam;
      controls.object       = orthoCam;
      controls.target.set(0, 0, 0);
      controls.enableRotate = false;
      controls.enableZoom   = true;
      controls.enablePan    = true;
      controls.update();

      // Ortho snaps instantly — settle immediately
      setCamAnimating(false);
      animatingRef.current = false;
      lockedAnglesRef.current = { az: controls.getAzimuthalAngle(), pol: controls.getPolarAngle() };

    } else {
      // ── Perspective view ────────────────────────────────────────────────
      const perspCam = perspCamRef.current;
      if (!perspCam) return;

      cameraRef.current     = perspCam;
      controls.object       = perspCam;
      controls.enableRotate = true;
      controls.enableZoom   = true;
      controls.enablePan    = true;

      const preset = VIEW_PRESETS[activeView];
      if (preset) {
        animateCameraTo(
          perspCam, controls, preset.pos.map(v => v * scaleRef.current), preset.tgt,
          () => { // settle → record preset angle + let the guideline effect show lines
            setCamAnimating(false);
            animatingRef.current = false;
            lockedAnglesRef.current = { az: controls.getAzimuthalAngle(), pol: controls.getPolarAngle() };
          },
        );
      } else {
        setCamAnimating(false);
        animatingRef.current = false;
      }
    }

    // Keep post-processing passes pointed at the active camera.
    // GTAO's projection math is set up for perspective — disable it in the
    // orthographic plan views (top/bottom), where contact shading matters least.
    if (renderPassRef.current) renderPassRef.current.camera = cameraRef.current;
    if (gtaoPassRef.current) {
      gtaoPassRef.current.camera = cameraRef.current;
      gtaoPassRef.current.enabled = !ORTHO_VIEWS.has(activeView);
    }
  }, [activeView, relockNonce]);

  // Keep a geometry sampler current for the hover readout
  useEffect(() => { samplerRef.current = sampleBoard(params); }, [params]);

  // ── Station guidelines (world-space THREE.Line + CSS2D labels) ──────────────
  // Rebuilt whenever params/view/lock state change. Lines live in the scene, so
  // they move with the board through pan/zoom automatically.
  useEffect(() => {
    const grp = guidelineGroupRef.current;
    if (!grp) return;

    // clear old lines + label DOM
    for (let i = grp.children.length - 1; i >= 0; i--) {
      const c = grp.children[i];
      if (c.userData.isLabel && c.element) c.element.remove();
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
      grp.remove(c);
    }

    const show = guidelinesOn && camLocked && !camAnimating && GUIDELINE_VIEWS.has(activeView);
    grp.visible = show;
    if (!show) return;

    const s = samplerRef.current || sampleBoard(params);
    const { L, Lm } = s;
    const wx = (xIn) => inchesToMeters(xIn) - Lm / 2;
    const isSide = activeView === 'side';

    let maxHalf = 0, maxDeck = 0;
    for (const st of stationList(L)) {
      maxHalf = Math.max(maxHalf, s.halfWidthAt(st));
      maxDeck = Math.max(maxDeck, s.rockerRawAt(st) + s.thickAt(st));
    }
    const spanZ = inchesToMeters(maxHalf) + 0.03;
    const yTop = inchesToMeters(maxDeck) + 0.03;

    for (const st of stationList(L)) {
      const x = wx(st);
      let a, b, labelPos, text;
      if (isSide) {
        a = new THREE.Vector3(x, -0.01, 0);
        b = new THREE.Vector3(x, inchesToMeters(maxDeck) + 0.02, 0);
        labelPos = new THREE.Vector3(x, -0.03, 0);           // below the board
        text = fmtIn(s.rockerAt(st));                        // rocker height at station
      } else {
        a = new THREE.Vector3(x, yTop, -spanZ);
        b = new THREE.Vector3(x, yTop, spanZ);
        labelPos = new THREE.Vector3(x, yTop, spanZ + 0.02); // outside the outline
        text = fmtIn(s.widthAt(st));                         // width at station
      }

      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([a, b]),
        new THREE.LineBasicMaterial({ color: 0x6b7280, transparent: true, opacity: 0.4, depthTest: false }),
      );
      line.renderOrder = 999;
      grp.add(line);

      const div = document.createElement('div');
      div.textContent = text;
      div.style.cssText = 'font:10px ui-monospace,Menlo,monospace;color:#c9ced6;background:rgba(10,12,16,0.82);border:1px solid rgba(255,255,255,0.08);border-radius:4px;padding:1px 5px;white-space:nowrap;';
      const label = new CSS2DObject(div);
      label.position.copy(labelPos);
      label.userData.isLabel = true;
      grp.add(label);
    }
  }, [guidelinesOn, camLocked, camAnimating, activeView, params]);

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      {/* 3D Canvas */}
      <div ref={mountRef} style={{ width: '100%', height: '100%' }} />

      {/* Persistent overall dimensions — always visible, never moves with camera */}
      <MasterScale params={params} />

      {/* Hover readout — live station values near the cursor */}
      {hover && (
        <div style={{
          position: 'absolute', left: hover.x + 14, top: hover.y + 14, zIndex: 7,
          pointerEvents: 'none',
          background: 'rgba(12,15,20,0.92)', border: `1px solid ${T.border}`,
          borderRadius: T.rSm, padding: '6px 9px',
          fontFamily: T.mono, fontSize: 11, color: T.text, lineHeight: 1.5,
          whiteSpace: 'nowrap', backdropFilter: 'blur(6px)',
        }}>
          <div>Width <span style={{ color: T.accentText }}>{fmtIn(hover.width)}</span></div>
          {hover.side && <div>Rocker <span style={{ color: T.accentText }}>{fmtIn(hover.rocker)}</span></div>}
          <div style={{ color: T.textDim, fontSize: 10, marginTop: 2 }}>
            nose {fmtIn(hover.distNose)} · tail {fmtIn(hover.distTail)}
          </div>
        </div>
      )}

      {/* View switcher */}
      <div style={{
        position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)',
        display: 'flex', gap: 2, alignItems: 'center',
        background: 'rgba(12,15,20,0.72)', padding: 4,
        borderRadius: T.rMd, border: `1px solid ${T.border}`,
        backdropFilter: 'blur(12px)',
      }}>
        {Object.entries(VIEW_LABELS).map(([view, label]) => (
          <button
            key={view}
            onClick={() => { setRelockNonce(n => n + 1); onViewChange(view); }}
            style={{
              padding: '5px 11px', borderRadius: T.rSm, border: 'none',
              cursor: 'pointer', fontSize: 11, fontWeight: 550, letterSpacing: '0.02em',
              background: activeView === view ? T.accentSurface : 'transparent',
              color: activeView === view ? T.accentText : T.textDim,
              transition: 'all 0.15s',
            }}
          >
            {label}
          </button>
        ))}

        {/* divider */}
        <div style={{ width: 1, height: 18, background: T.border, margin: '0 3px' }} />

        {/* Guidelines toggle (M) — active only in top/bottom/side views */}
        <button
          onClick={() => setGuidelinesOn(o => !o)}
          title="Toggle guidelines (M)"
          style={{
            padding: '5px 11px', borderRadius: T.rSm, border: 'none',
            cursor: 'pointer', fontSize: 11, fontWeight: 550, letterSpacing: '0.02em',
            background: guidelinesOn ? T.accentSurface : 'transparent',
            color: guidelinesOn ? T.accentText : T.textDim,
            opacity: GUIDELINE_VIEWS.has(activeView) ? 1 : 0.4,
            transition: 'all 0.15s',
          }}
        >
          Guides
        </button>
      </div>

      {/* Context hint or Depth legend */}
      {activeView === 'concave' ? (
        <div style={{
          position: 'absolute', top: 12, left: 14,
          background: 'rgba(10,15,25,0.85)',
          borderRadius: 8,
          padding: '8px 12px',
          border: '1px solid rgba(255,255,255,0.1)',
          backdropFilter: 'blur(8px)',
        }}>
          <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.5)', marginBottom: 6, fontWeight: 600 }}>
            DEPTH
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {[
              { color: '#6633cc', label: 'Deep concave', value: '+0.20"' },
              { color: '#0099ff', label: 'Medium', value: '+0.12"' },
              { color: '#00cc88', label: 'Light', value: '+0.06"' },
              { color: '#ffcc00', label: 'Flat', value: '0"' },
              { color: '#ff6622', label: 'Light vee', value: '-0.04"' },
              { color: '#ff2266', label: 'Deep vee', value: '-0.10"' },
            ].map(({ color, label, value }) => (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{
                  width: 14, height: 10, borderRadius: 2,
                  background: color,
                }} />
                <span style={{ fontSize: 9, color: 'rgba(255,255,255,0.7)', flex: 1 }}>{label}</span>
                <span style={{ fontSize: 9, color: 'rgba(255,255,255,0.4)', fontFamily: 'monospace' }}>{value}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{
          position: 'absolute', bottom: 16, left: 16,
          fontSize: 10.5, color: 'rgba(255,255,255,0.22)',
          lineHeight: 1.7, textAlign: 'left',
        }}>
          {ORTHO_VIEWS.has(activeView)
            ? 'Scroll to zoom · Right-drag to pan'
            : 'Drag · Scroll · Right-drag to pan'}
        </div>
      )}

      {/* Concave zone bar - shown in concave view */}
      <ConcaveZoneBar
        zones={params.concaveZones || DEFAULT_ZONES.performance}
        onChange={(newZones) => {
          if (onParamsChange) {
            onParamsChange({ ...params, concaveZones: newZones });
          }
        }}
        visible={activeView === 'concave'}
      />
    </div>
  );
}
