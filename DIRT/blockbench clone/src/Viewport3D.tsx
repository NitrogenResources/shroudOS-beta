import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Code2,
  Crosshair,
  Eye,
  Flashlight,
  Globe,
  Hand,
  Layers,
  MousePointer,
  Move,
  RotateCw,
  Scaling,
  SlidersHorizontal,
  Activity,
  Box,
} from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
  buildClassicCarHeldMeshes,
  buildCubeGeometryBuckets,
  buildExtrudedSpriteGeometry,
  buildFlatSpriteGeometry,
  buildHeldItem3DModelGeometry,
  buildHeldItemBlockBuckets,
  evaluateBoneTransform,
  getBedrockGeoBody,
  getTextureSize,
  ParsedAnimationClip,
} from './gameEngine';
import { createInGameMaterial, createMissingCheckerTexture } from './InGameMaterial';
import type {
  AmbientPreset,
  BedrockGeometryFile,
  EditorMode,
  GameBlockDef,
  GameCatalog,
  GameEntityDef,
  GameItemDef,
  GeoBone,
  GeoCube,
  GizmoMode,
  MolangContext,
  RenderPipelineMode,
  SimSettings,
} from './types';

export interface CameraPresetCommand {
  id: number;
  preset: 'perspective' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
}

interface Viewport3DProps {
  geo: BedrockGeometryFile;
  animationsMap: Map<string, ParsedAnimationClip>;
  activeAnimName: string | null;
  blendFromAnimName: string | null;
  blendAlpha: number;
  isPlaying: boolean;
  animTime: number;
  playbackSpeed: number;
  onAnimTimeTick: (nextTime: number) => void;
  molangCtx: MolangContext;
  sim: SimSettings;
  blockDef: GameBlockDef | null;
  entityDef?: GameEntityDef | null;
  heldItemDef?: GameItemDef | null;
  heldBlockDef?: GameBlockDef | null;
  heldItemModelJson?: BedrockGeometryFile | null;
  catalog: GameCatalog | null;
  modelFileName: string;
  textureUrls: Record<string, string>;
  editorMode: EditorMode;
  gizmoMode: GizmoMode;
  transformSpace: 'local' | 'world';
  selectedBoneUid: string | null;
  selectedCubeUid: string | null;
  hiddenBoneUids: Set<string>;
  onSelect: (boneUid: string | null, cubeUid: string | null) => void;
  onUpdateCubeFromGizmo: (
    boneUid: string,
    cubeUid: string,
    patch: Partial<Pick<GeoCube, 'origin' | 'size' | 'rotation' | 'pivot'>>
  ) => void;
  onUpdateBonePivotFromGizmo: (boneUid: string, pivot: [number, number, number]) => void;
  onCommitBonePoseFromGizmo: (
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    values: [number, number, number]
  ) => void;
  onChangeGizmoMode: (mode: GizmoMode) => void;
  onChangeTransformSpace: (space: 'local' | 'world') => void;
  onUpdateSim: (patch: Partial<SimSettings>) => void;
  onCameraPreset: (preset: CameraPresetCommand['preset']) => void;
  onOpenJson: () => void;
  cameraPresetCmd: CameraPresetCommand | null;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getAmbientRgb(sim: SimSettings): [number, number, number] {
  if (sim.lightsOut || sim.ambientPreset === 'lights_out') {
    return [0.05, 0.055, 0.07];
  }
  switch (sim.ambientPreset) {
    case 'backrooms':
      return [0.24, 0.23, 0.19];
    case 'dream':
      return [0.18, 0.16, 0.26];
    case 'studio':
    default: {
      const b = sim.ambientBrightness;
      return [b, b, Math.min(1.2, b * 1.03)];
    }
  }
}

function getWorldLightRgb(sim: SimSettings): [number, number, number] {
  if (sim.lightsOut || sim.ambientPreset === 'lights_out') {
    return [0.03, 0.03, 0.04];
  }
  switch (sim.ambientPreset) {
    case 'backrooms':
      return [0.68, 0.65, 0.52];
    case 'dream':
      return [0.46, 0.38, 0.66];
    case 'studio':
    default:
      return [0.42, 0.42, 0.44];
  }
}

function rotatePointFacing(px: number, py: number, pz: number, facing: number): [number, number, number] {
  switch (facing & 3) {
    case 1:
      return [-pz, py, px];
    case 2:
      return [-px, py, -pz];
    case 3:
      return [pz, py, -px];
    default:
      return [px, py, pz];
  }
}

interface CubeSceneNode {
  cubeUid: string;
  cube: GeoCube;
  boneUid: string;
  /** Positioned at anchorLocal; receives live translate delta & rotate delta */
  cubeGroup: THREE.Group;
  /** Oriented to cube local quat; receives live scale factor */
  cubeFrameGroup: THREE.Group;
  /** Inverse-oriented to restore baked mesh orientation */
  cubeUnframeGroup: THREE.Group;
  /** Anchor position in pivotOffsetGroup local space */
  anchorLocal: THREE.Vector3;
  /** Cube center in pivotOffsetGroup local space */
  centerLocal: THREE.Vector3;
  /** Cube pivot (or center fallback) in pivotOffsetGroup local space */
  pivotLocal: THREE.Vector3;
  /** Cube local quaternion (including Bedrock sign) */
  localQuat: THREE.Quaternion;
}

interface BoneSceneNode {
  bone: GeoBone;
  boneGroup: THREE.Group;
  pivotOffsetGroup: THREE.Group;
  pivotMarker: THREE.AxesHelper;
  cubeNodes: Map<string, CubeSceneNode>;
}

interface AxisVec2D {
  id: 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
  label: string;
  color: string;
  x: number;
  y: number;
  z: number;
  preset: CameraPresetCommand['preset'];
  positive: boolean;
}

export const Viewport3D: React.FC<Viewport3DProps> = (props) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const dragHudRef = useRef<HTMLDivElement | null>(null);
  const gizmoSvgRef = useRef<SVGSVGElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [camMenuOpen, setCamMenuOpen] = useState(false);
  const [showStateDrawer, setShowStateDrawer] = useState(false);
  const [fpsText, setFpsText] = useState<string>('60');
  const propsRef = useRef(props);
  propsRef.current = props;

  const sceneRefs = useRef<{
    renderer?: THREE.WebGLRenderer;
    scene?: THREE.Scene;
    camera?: THREE.PerspectiveCamera;
    orbit?: OrbitControls;
    transform?: TransformControls;
    modelRoot?: THREE.Group;
    gridGroup?: THREE.Group;
    blockBoundsHelper?: THREE.LineSegments;
    pivotPreviewMarker?: THREE.Group;
    boneNodes: Map<string, BoneSceneNode>;
    boneNodesByName: Map<string, BoneSceneNode>;
    cubeNodes: Map<string, CubeSceneNode>;
    clickableMeshes: THREE.Mesh[];
    texturesCache: Map<string, THREE.Texture>;
    spritePixelsCache: Map<string, { pixels: Uint8ClampedArray; w: number; h: number }>;
    fallbackTex?: THREE.DataTexture;
    materialsPool: THREE.ShaderMaterial[];
    heldItemBase?: THREE.Group;
    heldItemLocal?: THREE.Group;
    heldItemGeometries: THREE.BufferGeometry[];
    heldItemMaterials: THREE.ShaderMaterial[];
    walkBobTime: number;
    wasFirstPersonCam: boolean;
    savedOrbitPos: THREE.Vector3;
    savedOrbitTarget: THREE.Vector3;
    gizmoProxy?: THREE.Object3D;
    isDraggingGizmo: boolean;
    gizmoDragMeta?: {
      mode: EditorMode;
      gizmoMode: GizmoMode;
      boneUid: string;
      boneName: string;
      cubeUid: string | null;
      startOrigin: [number, number, number];
      startSize: [number, number, number];
      startRot: [number, number, number];
      startPivot?: [number, number, number];
      startBonePivot: [number, number, number];
      startProxyPos: THREE.Vector3;
      startProxyQuat: THREE.Quaternion;
      startProxyScale: THREE.Vector3;
      startCubeGroupPos?: THREE.Vector3;
      startCubeGroupQuat?: THREE.Quaternion;
      startCubeFrameScale?: THREE.Vector3;
    };
    fpsFrames: number;
    fpsLastSample: number;
    requestRender: () => void;
    rebuildGeometry: () => void;
    rebuildHeldItem: () => void;
    syncPoseAndUniforms: (timeOverride?: number, bobTimeOverride?: number) => void;
    updateOrientationGizmo: () => void;
  }>({
    boneNodes: new Map(),
    boneNodesByName: new Map(),
    cubeNodes: new Map(),
    clickableMeshes: [],
    texturesCache: new Map(),
    spritePixelsCache: new Map(),
    materialsPool: [],
    heldItemGeometries: [],
    heldItemMaterials: [],
    walkBobTime: 0,
    wasFirstPersonCam: false,
    savedOrbitPos: new THREE.Vector3(2.2, 1.85, 2.75),
    savedOrbitTarget: new THREE.Vector3(0, 0.75, 0),
    isDraggingGizmo: false,
    fpsFrames: 0,
    fpsLastSample: performance.now(),
    requestRender: () => {},
    rebuildGeometry: () => {},
    rebuildHeldItem: () => {},
    syncPoseAndUniforms: () => {},
    updateOrientationGizmo: () => {},
  });

  // Close popovers on outside click
  const popoverAreaRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!displayOpen && !camMenuOpen) return;
    const onDocDown = (e: PointerEvent) => {
      if (popoverAreaRef.current && !popoverAreaRef.current.contains(e.target as Node)) {
        setDisplayOpen(false);
        setCamMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDocDown);
    return () => window.removeEventListener('pointerdown', onDocDown);
  }, [displayOpen, camMenuOpen]);

  // Initialize Three.js once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL context could not be initialized.');
      return;
    }
    setWebglError(null);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = null;

    const camera = new THREE.PerspectiveCamera(
      45,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600),
      0.05,
      120
    );
    camera.position.set(2.2, 1.85, 2.75);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.set(0, 0.75, 0);
    orbit.enableDamping = !isSoftwareGl;
    orbit.dampingFactor = 0.08;
    orbit.minDistance = 0.35;
    orbit.maxDistance = 30;
    orbit.update();

    const transform = new TransformControls(camera, renderer.domElement);
    transform.setSize(0.78);
    const transformHelper = transform.getHelper();
    scene.add(transformHelper);

    const gizmoProxy = new THREE.Object3D();
    scene.add(gizmoProxy);

    const modelRoot = new THREE.Group();
    scene.add(modelRoot);

    // Blockbench-style grid: 3x3 block floor outline + 1-block 16px center grid
    const gridGroup = new THREE.Group();
    const outerGrid = new THREE.GridHelper(3, 3, 0x3b404c, 0x2a2e38);
    outerGrid.position.y = -0.001;
    gridGroup.add(outerGrid);

    const centerSubGrid = new THREE.GridHelper(1, 16, 0x4b5563, 0x2d323e);
    centerSubGrid.position.y = 0.0005;
    gridGroup.add(centerSubGrid);

    const axesOrigin = new THREE.AxesHelper(0.65);
    axesOrigin.position.y = 0.002;
    gridGroup.add(axesOrigin);
    scene.add(gridGroup);

    // 1x1x1 block bounding box wireframe [-0.5..0.5, 0..1, -0.5..0.5]
    const boxGeom = new THREE.BoxGeometry(1, 1, 1);
    const boxEdges = new THREE.EdgesGeometry(boxGeom);
    boxGeom.dispose();
    const blockBoundsHelper = new THREE.LineSegments(
      boxEdges,
      new THREE.LineBasicMaterial({ color: 0x3e90ff, transparent: true, opacity: 0.42 })
    );
    blockBoundsHelper.position.set(0, 0.5, 0);
    scene.add(blockBoundsHelper);

    // Dedicated crisp pivot crosshair marker shown in Pivot tool mode (or when moving pivot)
    const pivotPreviewMarker = new THREE.Group();
    const pivotSphereGeom = new THREE.SphereGeometry(0.032, 12, 10);
    const pivotSphereMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    const pivotSphere = new THREE.Mesh(pivotSphereGeom, pivotSphereMat);
    pivotSphere.renderOrder = 999;
    pivotPreviewMarker.add(pivotSphere);
    const pivotRingGeom = new THREE.RingGeometry(0.045, 0.062, 20);
    const pivotRingMat = new THREE.MeshBasicMaterial({
      color: 0x3e90ff,
      side: THREE.DoubleSide,
      depthTest: false,
      transparent: true,
      opacity: 0.9,
    });
    const pivotRing = new THREE.Mesh(pivotRingGeom, pivotRingMat);
    pivotRing.renderOrder = 998;
    pivotPreviewMarker.add(pivotRing);
    pivotPreviewMarker.visible = false;
    scene.add(pivotPreviewMarker);

    const fallbackTex = createMissingCheckerTexture();
    const heldItemBase = new THREE.Group();
    heldItemBase.rotation.set(Math.PI / 2, 0, 0);
    const heldItemLocal = new THREE.Group();
    heldItemLocal.rotation.order = 'YXZ';
    heldItemBase.add(heldItemLocal);

    const refs = sceneRefs.current;
    refs.renderer = renderer;
    refs.scene = scene;
    refs.camera = camera;
    refs.orbit = orbit;
    refs.transform = transform;
    refs.modelRoot = modelRoot;
    refs.gridGroup = gridGroup;
    refs.blockBoundsHelper = blockBoundsHelper;
    refs.pivotPreviewMarker = pivotPreviewMarker;
    refs.fallbackTex = fallbackTex;
    refs.heldItemBase = heldItemBase;
    refs.heldItemLocal = heldItemLocal;
    refs.gizmoProxy = gizmoProxy;

    const invCamQuatScratch = new THREE.Quaternion();
    const axisScratch = new THREE.Vector3();

    const updateOrientationGizmo = () => {
      const svg = gizmoSvgRef.current;
      if (!svg) return;
      invCamQuatScratch.copy(camera.quaternion).invert();
      const axes: AxisVec2D[] = [
        { id: 'px', label: 'X', color: '#e05252', x: 1, y: 0, z: 0, preset: 'right', positive: true },
        { id: 'nx', label: '-X', color: '#8f3636', x: -1, y: 0, z: 0, preset: 'left', positive: false },
        { id: 'py', label: 'Y', color: '#4cc462', x: 0, y: 1, z: 0, preset: 'top', positive: true },
        { id: 'ny', label: '-Y', color: '#2f7a3c', x: 0, y: -1, z: 0, preset: 'bottom', positive: false },
        { id: 'pz', label: 'Z', color: '#4f8ef7', x: 0, y: 0, z: 1, preset: 'back', positive: true },
        { id: 'nz', label: '-Z', color: '#2d5596', x: 0, y: 0, z: -1, preset: 'front', positive: false },
      ];
      const projected = axes.map((a) => {
        axisScratch.set(a.x, a.y, a.z).applyQuaternion(invCamQuatScratch);
        return { ...a, sx: axisScratch.x, sy: -axisScratch.y, sz: axisScratch.z };
      });
      projected.sort((a, b) => a.sz - b.sz);

      const cx = 36;
      const cy = 36;
      const r = 24;
      for (const a of projected) {
        const g = svg.querySelector(`[data-axis="${a.id}"]`) as SVGGElement | null;
        if (!g) continue;
        const ex = cx + a.sx * r;
        const ey = cy + a.sy * r;
        const line = g.querySelector('line');
        const circle = g.querySelector('circle');
        const text = g.querySelector('text');
        if (line) {
          line.setAttribute('x1', String(cx));
          line.setAttribute('y1', String(cy));
          line.setAttribute('x2', ex.toFixed(1));
          line.setAttribute('y2', ey.toFixed(1));
        }
        if (circle) {
          circle.setAttribute('cx', ex.toFixed(1));
          circle.setAttribute('cy', ey.toFixed(1));
          circle.setAttribute('opacity', a.sz >= -0.05 ? '1' : '0.62');
        }
        if (text) {
          text.setAttribute('x', ex.toFixed(1));
          text.setAttribute('y', (ey + 3.2).toFixed(1));
        }
        svg.appendChild(g);
      }
    };
    refs.updateOrientationGizmo = updateOrientationGizmo;

    const setDragHud = (text: string | null) => {
      const el = dragHudRef.current;
      if (!el) return;
      if (!text) {
        el.style.opacity = '0';
        el.textContent = '';
      } else {
        el.textContent = text;
        el.style.opacity = '1';
      }
    };

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (gl && typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) return;
            const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
            if (state === gl.UNSIGNALED) {
              frameId = window.setTimeout(poll, 5);
            } else {
              if (sync) gl.deleteSync(sync);
              frameId = window.setTimeout(cb, 80);
            }
          };
          frameId = window.setTimeout(poll, 5);
          return;
        }
      } catch {
        // Fallback below
      }
      frameId = window.setTimeout(cb, 80);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        if (!propsRef.current.sim.firstPersonCamera) {
          orbit.update();
        }
        if (pivotPreviewMarker.visible) {
          pivotRing.quaternion.copy(camera.quaternion);
        }
        renderer.render(scene, camera);
        updateOrientationGizmo();
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };
    refs.requestRender = requestRender;

    const loadTextureSyncOrAsync = (url: string): THREE.Texture => {
      if (refs.texturesCache.has(url)) return refs.texturesCache.get(url)!;
      const tex = new THREE.Texture();
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.flipY = false;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        tex.image = img;
        tex.needsUpdate = true;
        requestRender();
      };
      img.src = url;
      refs.texturesCache.set(url, tex);
      return tex;
    };

    const disposeHeldItem = () => {
      heldItemBase.removeFromParent();
      while (heldItemLocal.children.length > 0) {
        heldItemLocal.remove(heldItemLocal.children[0]);
      }
      for (const g of refs.heldItemGeometries) g.dispose();
      for (const m of refs.heldItemMaterials) m.dispose();
      refs.heldItemGeometries = [];
      refs.heldItemMaterials = [];
    };

    const getSolidColorTex = (rgb: [number, number, number]): THREE.Texture => {
      const r = Math.max(0, Math.min(255, Math.round((rgb[0] ?? 0.78) * 255)));
      const g = Math.max(0, Math.min(255, Math.round((rgb[1] ?? 0.80) * 255)));
      const b = Math.max(0, Math.min(255, Math.round((rgb[2] ?? 0.84) * 255)));
      const key = `__solid__:${r},${g},${b}`;
      if (refs.texturesCache.has(key)) return refs.texturesCache.get(key)!;
      const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      refs.texturesCache.set(key, tex);
      return tex;
    };

    const disposeModelTree = () => {
      transform.detach();
      pivotPreviewMarker.visible = false;
      disposeHeldItem();
      for (const m of refs.clickableMeshes) {
        m.geometry.dispose();
        m.traverse((c: THREE.Object3D) => {
          if (c instanceof THREE.LineSegments) {
            c.geometry.dispose();
            if (Array.isArray(c.material)) c.material.forEach((mt: THREE.Material) => mt.dispose());
            else c.material.dispose();
          }
        });
      }
      for (const mat of refs.materialsPool) {
        mat.dispose();
      }
      refs.materialsPool = [];
      refs.clickableMeshes = [];
      refs.cubeNodes.clear();
      refs.boneNodes.clear();
      refs.boneNodesByName.clear();
      while (modelRoot.children.length > 0) {
        modelRoot.remove(modelRoot.children[0]);
      }
    };

    const getOrCreateMat = (texKey: string, isSelected: boolean, isDimmed: boolean) => {
      const p = propsRef.current;
      let url = p.textureUrls[texKey] || p.textureUrls.__primary__ || '';
      if (!url && texKey !== '__primary__') {
        url = `/assets/textures/blocks/${texKey}`;
      }
      const tex = url ? loadTextureSyncOrAsync(url) : fallbackTex;
      const mat = createInGameMaterial(tex);
      mat.uniforms.uHasTex.value = url ? 1.0 : 0.0;
      mat.uniforms.uSelectionStrength.value = isSelected ? 0.16 : 0.0;
      mat.uniforms.uDimmed.value = isDimmed ? 1.0 : 0.0;
      refs.materialsPool.push(mat);
      return mat;
    };

    const rebuildGeometry = () => {
      const p = propsRef.current;
      disposeModelTree();

      const body = getBedrockGeoBody(p.geo);
      if (!body || !Array.isArray(body.bones)) {
        requestRender();
        return;
      }

      const [texW, texH] = getTextureSize(p.geo);
      const bedrock = p.sim.renderMode === 'entity_bedrock';
      const isBlockModel = p.sim.renderMode === 'block_model';
      const facing = isBlockModel ? p.sim.facing : 0;
      const sign = bedrock ? -1 : 1;

      let modelMaxZ = -Infinity;
      for (const bone of body.bones) {
        for (const cube of bone.cubes || []) {
          const inf = cube.inflate || 0;
          const oz = (cube.origin?.[2] || 0) - inf;
          const sz = (cube.size?.[2] || 1) + inf * 2;
          if (oz + sz > modelMaxZ) modelMaxZ = oz + sz;
        }
      }

      for (const bone of body.bones) {
        const boneUid = bone._uid || bone.name;
        const boneGroup = new THREE.Group();
        boneGroup.name = bone.name;

        const pivotOffsetGroup = new THREE.Group();
        const piv = bone.pivot || [0, 0, 0];
        const px = bedrock ? -(Number(piv[0]) || 0) : Number(piv[0]) || 0;
        const py = Number(piv[1]) || 0;
        const pz = Number(piv[2]) || 0;
        pivotOffsetGroup.position.set(-px / 16, -py / 16, -pz / 16);
        boneGroup.add(pivotOffsetGroup);

        const pivotMarker = new THREE.AxesHelper(boneUid === p.selectedBoneUid ? 0.24 : 0.12);
        pivotMarker.visible = p.sim.showPivots;
        boneGroup.add(pivotMarker);

        const isHidden = p.hiddenBoneUids.has(boneUid);
        boneGroup.visible = !isHidden;

        const boneCubeNodes = new Map<string, CubeSceneNode>();

        for (const cube of bone.cubes || []) {
          const cubeUid = cube._uid || '';
          const isCubeSelected = cubeUid !== '' && cubeUid === p.selectedCubeUid;
          const buckets = buildCubeGeometryBuckets(
            cube,
            bone,
            texW,
            texH,
            p.sim.renderMode,
            p.blockDef,
            p.sim,
            modelMaxZ
          );

          // Compute cube center, pivot, and local quaternion in pivotOffsetGroup space
          // so live translate / rotate / scale drags update meshes directly at 60 FPS
          const [ox, oy, oz] = cube.origin || [0, 0, 0];
          const [sx, sy, sz] = cube.size || [1, 1, 1];
          let cX = (bedrock ? -(ox + sx / 2) : ox + sx / 2) / 16;
          let cY = (oy + sy / 2) / 16;
          let cZ = (oz + sz / 2) / 16;

          let pX = cube.pivot ? (bedrock ? -cube.pivot[0] : cube.pivot[0]) / 16 : cX;
          let pY = cube.pivot ? cube.pivot[1] / 16 : cY;
          let pZ = cube.pivot ? cube.pivot[2] / 16 : cZ;

          if (facing) {
            [cX, cY, cZ] = rotatePointFacing(cX, cY, cZ, facing);
            [pX, pY, pZ] = rotatePointFacing(pX, pY, pZ, facing);
          }

          const centerLocal = new THREE.Vector3(cX, cY, cZ);
          const pivotLocal = new THREE.Vector3(pX, pY, pZ);
          const rot = cube.rotation || [0, 0, 0];
          const localQuat = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(
              sign * (rot[0] || 0) * DEG_TO_RAD,
              sign * (rot[1] || 0) * DEG_TO_RAD,
              sign * (rot[2] || 0) * DEG_TO_RAD,
              'ZYX'
            )
          );
          if (facing) {
            const faceQuat = new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(0, 1, 0),
              -(facing & 3) * Math.PI * 0.5
            );
            localQuat.premultiply(faceQuat);
          }

          // Use pivot as rotation anchor when rotating around explicit cube pivot;
          // otherwise use cube center so scale/translate feel natural like Blockbench.
          const anchorLocal = (p.gizmoMode === 'rotate' && cube.pivot ? pivotLocal : centerLocal).clone();

          const cubeGroup = new THREE.Group();
          cubeGroup.position.copy(anchorLocal);
          const cubeFrameGroup = new THREE.Group();
          cubeFrameGroup.quaternion.copy(localQuat);
          const cubeUnframeGroup = new THREE.Group();
          cubeUnframeGroup.quaternion.copy(localQuat).invert();
          cubeUnframeGroup.position.copy(anchorLocal).negate();

          cubeFrameGroup.add(cubeUnframeGroup);
          cubeGroup.add(cubeFrameGroup);
          pivotOffsetGroup.add(cubeGroup);

          for (const [texKey, geom] of buckets.entries()) {
            const mat = getOrCreateMat(texKey, isCubeSelected, false);
            const mesh = new THREE.Mesh(geom, mat);
            mesh.userData = { boneUid, boneName: bone.name, cubeUid };
            if (p.sim.showWireframe || isCubeSelected) {
              const edges = new THREE.EdgesGeometry(geom);
              const line = new THREE.LineSegments(
                edges,
                new THREE.LineBasicMaterial({
                  color: isCubeSelected ? 0x3e90ff : 0x64748b,
                  transparent: true,
                  opacity: isCubeSelected ? 0.95 : 0.32,
                })
              );
              mesh.add(line);
            }
            cubeUnframeGroup.add(mesh);
            refs.clickableMeshes.push(mesh);
          }

          if (cubeUid) {
            const cNode: CubeSceneNode = {
              cubeUid,
              cube,
              boneUid,
              cubeGroup,
              cubeFrameGroup,
              cubeUnframeGroup,
              anchorLocal,
              centerLocal,
              pivotLocal,
              localQuat,
            };
            boneCubeNodes.set(cubeUid, cNode);
            refs.cubeNodes.set(cubeUid, cNode);
          }
        }

        const node: BoneSceneNode = {
          bone,
          boneGroup,
          pivotOffsetGroup,
          pivotMarker,
          cubeNodes: boneCubeNodes,
        };
        refs.boneNodes.set(boneUid, node);
        refs.boneNodesByName.set(bone.name, node);
      }

      // Wire parent-child hierarchy (visiting parents first)
      for (const node of refs.boneNodes.values()) {
        const parentName = node.bone.parent;
        if (parentName && refs.boneNodesByName.has(parentName)) {
          refs.boneNodesByName.get(parentName)!.pivotOffsetGroup.add(node.boneGroup);
        } else {
          modelRoot.add(node.boneGroup);
        }
      }

      rebuildHeldItem();
      syncPoseAndUniforms();
      attachGizmo();
      requestRender();
    };

    const applyHeldItemTransform = (
      itemDef: GameItemDef | null | undefined,
      flags: { isModel3D: boolean; isBlock: boolean; isTool: boolean; entityTexture: string | null }
    ) => {
      heldItemLocal.position.set(0, 0, 0);
      heldItemLocal.rotation.set(0, 0, 0, 'YXZ');
      heldItemLocal.scale.set(1, 1, 1);
      const vm = itemDef?.viewmodelTransform;
      if (vm && typeof vm === 'object') {
        if (Array.isArray(vm.offset) && vm.offset.length === 3) {
          heldItemLocal.position.set(vm.offset[0] || 0, vm.offset[1] || 0, vm.offset[2] || 0);
        }
        if (Array.isArray(vm.rotation) && vm.rotation.length === 3) {
          heldItemLocal.rotation.set(
            (vm.rotation[0] || 0) * DEG_TO_RAD,
            (vm.rotation[1] || 0) * DEG_TO_RAD,
            (vm.rotation[2] || 0) * DEG_TO_RAD,
            'YXZ'
          );
        }
        if (Array.isArray(vm.scale) && vm.scale.length === 3) {
          heldItemLocal.scale.set(vm.scale[0] || 1, vm.scale[1] || 1, vm.scale[2] || 1);
        }
      } else if (flags.entityTexture) {
        heldItemLocal.position.set(0, 0.14, -0.08);
        heldItemLocal.rotation.set(0, 35 * DEG_TO_RAD, 0, 'YXZ');
      } else if (flags.isModel3D) {
        heldItemLocal.position.set(-0.06, 0.08, -0.18);
        heldItemLocal.rotation.set(-6 * DEG_TO_RAD, -1 * DEG_TO_RAD, 0, 'YXZ');
      } else if (flags.isBlock) {
        heldItemLocal.position.set(0, 0.14, -0.06);
        heldItemLocal.rotation.set(0, 45 * DEG_TO_RAD, 0, 'YXZ');
      } else if (flags.isTool) {
        heldItemLocal.position.set(0, 0.24, -0.06);
        heldItemLocal.rotation.set(0, -72 * DEG_TO_RAD, 45 * DEG_TO_RAD, 'YXZ');
      } else {
        heldItemLocal.position.set(0, 0.18, -0.06);
        heldItemLocal.rotation.set(0, -40 * DEG_TO_RAD, 0, 'YXZ');
      }
    };

    const rebuildHeldItem = () => {
      disposeHeldItem();
      const p = propsRef.current;
      if (!p.sim.viewmodelPreview || !p.sim.heldItemId) return;

      const attachNode =
        refs.boneNodesByName.get('held_item') || refs.boneNodes.values().next().value || null;
      const attachParent: THREE.Object3D = attachNode ? attachNode.pivotOffsetGroup : modelRoot;
      attachParent.add(heldItemBase);

      const itemDef = p.heldItemDef || null;
      const blockDef = p.heldBlockDef || null;

      if (blockDef) {
        if (blockDef.customMesh === 'classic_car') {
          const entTex = blockDef.entityTexture || 'classic_car.png';
          const tex = loadTextureSyncOrAsync(`/assets/textures/entities/${entTex}`);
          const car = buildClassicCarHeldMeshes(tex, 0.34);
          refs.heldItemGeometries.push(car.opaqueGeo, car.glassGeo);
          refs.heldItemMaterials.push(car.opaqueMat, car.glassMat);
          const opMesh = new THREE.Mesh(car.opaqueGeo, car.opaqueMat);
          const glMesh = new THREE.Mesh(car.glassGeo, car.glassMat);
          glMesh.renderOrder = 2;
          heldItemLocal.add(opMesh, glMesh);
          applyHeldItemTransform(itemDef, {
            isModel3D: true,
            isBlock: true,
            isTool: false,
            entityTexture: entTex,
          });
          syncPoseAndUniforms();
          requestRender();
          return;
        }
        const built = buildHeldItemBlockBuckets(blockDef, p.heldItemModelJson || null, 0.34);
        for (const [texKey, geom] of built.buckets.entries()) {
          const isEntity = texKey.startsWith('__entity__:');
          const texFile = isEntity ? texKey.slice('__entity__:'.length) : texKey;
          const url =
            texFile === '__missing__'
              ? ''
              : isEntity
                ? `/assets/textures/entities/${texFile}`
                : `/assets/textures/blocks/${texFile}`;
          const tex = url ? loadTextureSyncOrAsync(url) : fallbackTex;
          const mat = createInGameMaterial(tex);
          mat.uniforms.uHasTex.value = url ? 1.0 : 0.0;
          refs.heldItemGeometries.push(geom);
          refs.heldItemMaterials.push(mat);
          heldItemLocal.add(new THREE.Mesh(geom, mat));
        }
        applyHeldItemTransform(itemDef, {
          isModel3D: built.isModel3D,
          isBlock: true,
          isTool: false,
          entityTexture: built.entityTexture,
        });
        syncPoseAndUniforms();
        requestRender();
        return;
      }

      if (!itemDef) return;
      const isTool = itemDef.category === 'tool';
      const spriteScale = isTool ? 0.58 : 0.42;

      if (itemDef.model && p.heldItemModelJson) {
        const geom = buildHeldItem3DModelGeometry(p.heldItemModelJson, spriteScale, p.sim.flashlightOn);
        if (geom) {
          const texName = itemDef.modelTexture || itemDef.texture || '';
          const url = texName ? `/assets/textures/items/${texName}` : '';
          const tex = url
            ? loadTextureSyncOrAsync(url)
            : itemDef.color
              ? getSolidColorTex(itemDef.color)
              : fallbackTex;
          const mat = createInGameMaterial(tex);
          mat.uniforms.uHasTex.value = url || itemDef.color ? 1.0 : 0.0;
          refs.heldItemGeometries.push(geom);
          refs.heldItemMaterials.push(mat);
          heldItemLocal.add(new THREE.Mesh(geom, mat));
          applyHeldItemTransform(itemDef, {
            isModel3D: true,
            isBlock: false,
            isTool,
            entityTexture: null,
          });
          syncPoseAndUniforms();
          requestRender();
          return;
        }
      }

      const texFile = itemDef.texture || '';
      const url = texFile ? `/assets/textures/items/${texFile}` : '';
      const cachedPix = url ? refs.spritePixelsCache.get(url) : undefined;
      const geom = cachedPix
        ? buildExtrudedSpriteGeometry(cachedPix.pixels, cachedPix.w, cachedPix.h, spriteScale)
        : buildFlatSpriteGeometry(spriteScale);
      const tex = url
        ? loadTextureSyncOrAsync(url)
        : itemDef.color
          ? getSolidColorTex(itemDef.color)
          : fallbackTex;
      const mat = createInGameMaterial(tex);
      mat.uniforms.uHasTex.value = url || itemDef.color ? 1.0 : 0.0;
      refs.heldItemGeometries.push(geom);
      refs.heldItemMaterials.push(mat);
      const spriteMesh = new THREE.Mesh(geom, mat);
      heldItemLocal.add(spriteMesh);

      applyHeldItemTransform(itemDef, {
        isModel3D: false,
        isBlock: false,
        isTool,
        entityTexture: null,
      });

      if (url && !cachedPix) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (disposed) return;
          const w = Math.max(1, img.naturalWidth || img.width || 16);
          const h = Math.max(1, img.naturalHeight || img.height || 16);
          const off = document.createElement('canvas');
          off.width = w;
          off.height = h;
          const ctx = off.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, w, h);
          const pixels = ctx.getImageData(0, 0, w, h).data;
          refs.spritePixelsCache.set(url, { pixels, w, h });
          if (propsRef.current.sim.heldItemId === itemDef.id && propsRef.current.sim.viewmodelPreview) {
            rebuildHeldItem();
          }
        };
        img.src = url;
      }

      syncPoseAndUniforms();
      requestRender();
    };
    refs.rebuildHeldItem = rebuildHeldItem;

    const attachGizmo = () => {
      const p = propsRef.current;
      transform.detach();
      pivotPreviewMarker.visible = false;
      if (p.gizmoMode === 'select') return;

      const effectiveTransformMode: 'translate' | 'rotate' | 'scale' =
        p.gizmoMode === 'pivot' ? 'translate' : p.gizmoMode;
      transform.setMode(effectiveTransformMode);

      // Animate mode: pose selected bone (or edit bone pivot when Pivot tool is active)
      if (p.editorMode === 'animation' && p.selectedBoneUid) {
        const node = refs.boneNodes.get(p.selectedBoneUid);
        if (!node) return;
        if (p.gizmoMode === 'pivot') {
          node.boneGroup.updateWorldMatrix(true, false);
          const worldPos = new THREE.Vector3();
          node.boneGroup.getWorldPosition(worldPos);
          gizmoProxy.position.copy(worldPos);
          gizmoProxy.quaternion.identity();
          gizmoProxy.scale.set(1, 1, 1);
          gizmoProxy.updateMatrixWorld();
          pivotPreviewMarker.position.copy(worldPos);
          pivotPreviewMarker.visible = true;
          transform.setSpace(p.transformSpace);
          transform.attach(gizmoProxy);
          return;
        }
        transform.setSpace(p.transformSpace);
        transform.attach(node.boneGroup);
        return;
      }

      // Edit (Geometry) mode: manipulate selected cube (or selected bone pivot)
      if (p.editorMode === 'geometry' && p.selectedBoneUid && p.selectedCubeUid) {
        const node = refs.boneNodes.get(p.selectedBoneUid);
        const cNode = refs.cubeNodes.get(p.selectedCubeUid);
        if (node && cNode) {
          node.pivotOffsetGroup.updateWorldMatrix(true, false);
          const targetLocal =
            p.gizmoMode === 'pivot' || (p.gizmoMode === 'rotate' && cNode.cube.pivot)
              ? cNode.pivotLocal
              : cNode.centerLocal;
          const worldPos = targetLocal.clone().applyMatrix4(node.pivotOffsetGroup.matrixWorld);
          const parentQuat = new THREE.Quaternion();
          node.pivotOffsetGroup.getWorldQuaternion(parentQuat);

          gizmoProxy.position.copy(worldPos);
          gizmoProxy.quaternion.copy(parentQuat).multiply(cNode.localQuat);
          gizmoProxy.scale.set(1, 1, 1);
          gizmoProxy.updateMatrixWorld();

          if (p.gizmoMode === 'pivot') {
            pivotPreviewMarker.position.copy(worldPos);
            pivotPreviewMarker.visible = true;
          }

          const space =
            p.gizmoMode === 'scale'
              ? 'local'
              : p.gizmoMode === 'pivot'
                ? p.transformSpace
                : p.transformSpace;
          transform.setSpace(space);
          transform.attach(gizmoProxy);
        }
        return;
      }

      // Edit mode with only a bone selected: Pivot tool moves bone pivot
      if (p.editorMode === 'geometry' && p.selectedBoneUid && !p.selectedCubeUid && p.gizmoMode === 'pivot') {
        const node = refs.boneNodes.get(p.selectedBoneUid);
        if (node) {
          node.boneGroup.updateWorldMatrix(true, false);
          const worldPos = new THREE.Vector3();
          node.boneGroup.getWorldPosition(worldPos);
          gizmoProxy.position.copy(worldPos);
          gizmoProxy.quaternion.identity();
          gizmoProxy.scale.set(1, 1, 1);
          gizmoProxy.updateMatrixWorld();
          pivotPreviewMarker.position.copy(worldPos);
          pivotPreviewMarker.visible = true;
          transform.setSpace(p.transformSpace);
          transform.attach(gizmoProxy);
        }
      }
    };

    const camDirScratch = new THREE.Vector3();

    const syncPoseAndUniforms = (timeOverride?: number, bobTimeOverride?: number) => {
      const p = propsRef.current;
      const bedrock = p.sim.renderMode === 'entity_bedrock';
      const t = timeOverride ?? p.animTime;
      const bobT = bobTimeOverride ?? refs.walkBobTime;
      const isViewmodel = p.sim.viewmodelPreview;

      const idleClip = p.animationsMap.get('animation.hand.idle') || null;
      const layerIdle = isViewmodel && p.sim.viewmodelLayerIdle && Boolean(idleClip);

      const layers = [];
      if (p.editorMode === 'animation' && p.activeAnimName) {
        const primary = p.animationsMap.get(p.activeAnimName) || null;
        const secondary = p.blendFromAnimName ? p.animationsMap.get(p.blendFromAnimName) || null : null;

        if (layerIdle && idleClip && p.activeAnimName !== 'animation.hand.idle') {
          layers.push({
            anim: idleClip,
            time: idleClip.length > 0 ? t % idleClip.length : 0,
            weight: 1.0,
            ctx: p.molangCtx,
          });
        }
        if (
          secondary &&
          p.blendAlpha < 0.999 &&
          !(layerIdle && p.blendFromAnimName === 'animation.hand.idle')
        ) {
          layers.push({ anim: secondary, time: t, weight: 1 - p.blendAlpha, ctx: p.molangCtx });
        }
        if (primary) {
          const hasBlend = Boolean(
            secondary && !(layerIdle && p.blendFromAnimName === 'animation.hand.idle')
          );
          layers.push({
            anim: primary,
            time: t,
            weight: hasBlend ? p.blendAlpha : 1.0,
            ctx: p.molangCtx,
          });
        }
      } else if (p.editorMode === 'geometry' && layerIdle && idleClip) {
        layers.push({ anim: idleClip, time: 0, weight: 1.0, ctx: p.molangCtx });
      }

      if (isViewmodel) {
        const bobStrength = p.sim.viewmodelWalkBob ? 1.0 : 0.0;
        const bobX = Math.cos(bobT) * 0.018 * bobStrength;
        const bobY =
          -Math.abs(Math.sin(bobT)) * 0.02 * bobStrength +
          Math.sin(bobT * 2.0) * 0.004 * bobStrength;
        const bobRoll = Math.sin(bobT) * 1.45 * bobStrength;
        modelRoot.position.set(0.42 + bobX, -0.02 + bobY, -0.58);
        modelRoot.rotation.set(0, -8 * DEG_TO_RAD, bobRoll * DEG_TO_RAD, 'YXZ');
      } else {
        modelRoot.position.set(0, 0, 0);
        if (p.sim.renderMode === 'block_entity' && p.sim.facing) {
          modelRoot.rotation.set(0, -(p.sim.facing & 3) * (Math.PI * 0.5), 0, 'XYZ');
        } else {
          modelRoot.rotation.set(0, 0, 0, 'XYZ');
        }
      }

      for (const node of refs.boneNodes.values()) {
        if (
          refs.isDraggingGizmo &&
          p.editorMode === 'animation' &&
          (node.bone._uid || node.bone.name) === p.selectedBoneUid
        ) {
          continue;
        }
        const pose = evaluateBoneTransform(node.bone, layers, p.molangCtx, bedrock);
        node.boneGroup.position.set(pose.position[0], pose.position[1], pose.position[2]);
        node.boneGroup.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2], 'ZYX');
        node.boneGroup.scale.set(pose.scale[0], pose.scale[1], pose.scale[2]);
        node.pivotMarker.visible = p.sim.showPivots && !p.sim.firstPersonCamera;
      }

      // First-person camera lock / restore
      if (p.sim.firstPersonCamera !== refs.wasFirstPersonCam) {
        refs.wasFirstPersonCam = p.sim.firstPersonCamera;
        if (p.sim.firstPersonCamera) {
          refs.savedOrbitPos.copy(camera.position);
          refs.savedOrbitTarget.copy(orbit.target);
          orbit.enabled = false;
          camera.fov = 65;
          camera.near = 0.05;
          camera.far = 20;
          camera.position.set(0, 0, 0);
          camera.lookAt(0, 0, -1);
          camera.updateProjectionMatrix();
        } else {
          orbit.enabled = true;
          camera.fov = 45;
          camera.near = 0.05;
          camera.far = 120;
          camera.position.copy(refs.savedOrbitPos);
          orbit.target.copy(refs.savedOrbitTarget);
          camera.updateProjectionMatrix();
          orbit.update();
        }
      }

      if (p.sim.firstPersonCamera) {
        gridGroup.visible = false;
        blockBoundsHelper.visible = false;
        renderer.setClearColor(
          p.sim.lightsOut || p.sim.ambientPreset === 'lights_out'
            ? 0x040508
            : p.sim.ambientPreset === 'backrooms'
              ? 0x1f1b12
              : p.sim.ambientPreset === 'dream'
                ? 0x120f20
                : 0x181a20,
          1
        );
      } else {
        gridGroup.visible = p.sim.showGrid;
        blockBoundsHelper.visible = p.sim.showBlockBounds;
        if (p.sim.ambientPreset === 'studio' && !p.sim.lightsOut) {
          // Transparent clear so Blockbench dark checkered CSS backdrop shows through
          renderer.setClearColor(0x000000, 0);
        } else if (p.sim.lightsOut || p.sim.ambientPreset === 'lights_out') {
          renderer.setClearColor(0x040508, 1);
        } else if (p.sim.ambientPreset === 'backrooms') {
          renderer.setClearColor(0x1f1b12, 1);
        } else if (p.sim.ambientPreset === 'dream') {
          renderer.setClearColor(0x120f20, 1);
        }
      }

      const amb = getAmbientRgb(p.sim);
      const wl = getWorldLightRgb(p.sim);
      camera.getWorldDirection(camDirScratch);
      const isLightsOutOff = Boolean(p.blockDef?.lightsOutOff || p.blockDef?.flashing);
      const emissiveGlow = p.blockDef?.lightLevel
        ? Math.max(0.95, Math.min(1.25, 0.85 + p.blockDef.lightLevel * 0.28))
        : 1.08;
      const emissiveAlphaMode =
        p.entityDef?.emissiveAlpha === 'cutout' || p.entityDef?.emissiveAlpha === 'alpha_test'
          ? 2.0
          : p.entityDef?.emissiveAlpha
            ? 1.0
            : 0.0;
      const emissiveBoost =
        typeof p.entityDef?.emissiveIntensity === 'number' && Number.isFinite(p.entityDef.emissiveIntensity)
          ? Math.max(0.5, Math.min(2.0, p.entityDef.emissiveIntensity))
          : 1.15;

      const ea = p.entityDef?.emissiveAnim;
      const eaObj = ea && typeof ea === 'object' ? ea : null;
      const eaEnabled = ea ? 1.0 : 0.0;
      const eaSpeed = eaObj && typeof eaObj.speed === 'number' && Number.isFinite(eaObj.speed) ? eaObj.speed : 1.0;
      const eaChance = eaObj && typeof eaObj.activeChance === 'number' && Number.isFinite(eaObj.activeChance) ? eaObj.activeChance : 0.55;
      const eaMin = eaObj && typeof eaObj.minBrightness === 'number' && Number.isFinite(eaObj.minBrightness) ? eaObj.minBrightness : 0.08;
      const geoEntry = p.geo['velum:geometry']?.[0];
      const texW = Math.max(1, Number(geoEntry?.description?.texture_width ?? p.geo.texturewidth) || 64);
      const texH = Math.max(1, Number(geoEntry?.description?.texture_height ?? p.geo.textureheight) || 64);
      const nowSec = performance.now() * 0.001;

      const applyUniforms = (
        mat: THREE.ShaderMaterial,
        matEmissiveGlow: number,
        matEmissiveAlpha: number,
        matEmissiveBoost: number,
        useEmissiveAnim: boolean
      ) => {
        mat.uniforms.uAmbientColor.value.set(amb[0], amb[1], amb[2]);
        mat.uniforms.uWorldLightColor.value.set(wl[0], wl[1], wl[2]);
        mat.uniforms.uLightsOut.value = p.sim.lightsOut ? 1.0 : 0.0;
        mat.uniforms.uLightsOutOff.value = isLightsOutOff ? 1.0 : 0.0;
        mat.uniforms.uPosterize.value = p.sim.retroPosterize ? 1.0 : 0.0;
        mat.uniforms.uEmissiveGlow.value = matEmissiveGlow;
        mat.uniforms.uEmissiveAlpha.value = matEmissiveAlpha;
        mat.uniforms.uEmissiveBoost.value = matEmissiveBoost;
        mat.uniforms.uTime.value = nowSec;
        mat.uniforms.uTexSize.value.set(texW, texH);
        if (useEmissiveAnim && eaEnabled > 0.5) {
          mat.uniforms.uEmissiveAnim.value.set(1.0, eaSpeed, eaChance, eaMin);
        } else {
          mat.uniforms.uEmissiveAnim.value.set(0.0, 0.0, 0.0, 0.0);
        }
        mat.uniforms.uFlashlightOn.value = p.sim.flashlightOn ? 1.0 : 0.0;
        mat.uniforms.uFlashlightPos.value.copy(camera.position);
        mat.uniforms.uFlashlightDir.value.copy(camDirScratch);
      };

      for (const mat of refs.materialsPool) {
        applyUniforms(mat, emissiveGlow, emissiveAlphaMode, emissiveBoost, true);
      }
      for (const mat of refs.heldItemMaterials) {
        if (mat.userData?.__isClassicCarMat) continue;
        applyUniforms(mat, 1.35, 0.0, 1.15, false);
      }
    };

    refs.rebuildGeometry = rebuildGeometry;
    refs.syncPoseAndUniforms = syncPoseAndUniforms;

    // Orbit change -> render on demand
    const onOrbitChange = () => {
      const p = propsRef.current;
      if (p.sim.flashlightOn) {
        syncPoseAndUniforms();
      }
      requestRender();
    };
    orbit.addEventListener('change', onOrbitChange);

    // Scratch objects for live 60 FPS gizmo drag preview
    const parentQuatScratch = new THREE.Quaternion();
    const parentInvQuatScratch = new THREE.Quaternion();
    const deltaWorldScratch = new THREE.Vector3();
    const deltaLocalScratch = new THREE.Vector3();
    const deltaWorldQuatScratch = new THREE.Quaternion();
    const deltaLocalQuatScratch = new THREE.Quaternion();
    const startQuatInvScratch = new THREE.Quaternion();
    const eulerScratch = new THREE.Euler();

    const onDraggingChanged = (event: { value: unknown }) => {
      const dragging = Boolean(event.value);
      orbit.enabled = !dragging && !propsRef.current.sim.firstPersonCamera;
      refs.isDraggingGizmo = dragging;
      const p = propsRef.current;

      if (dragging) {
        if (p.editorMode === 'geometry' && p.selectedBoneUid && p.selectedCubeUid) {
          const node = refs.boneNodes.get(p.selectedBoneUid);
          const cNode = refs.cubeNodes.get(p.selectedCubeUid);
          if (node && cNode) {
            const cube = cNode.cube;
            refs.gizmoDragMeta = {
              mode: 'geometry',
              gizmoMode: p.gizmoMode,
              boneUid: p.selectedBoneUid,
              boneName: node.bone.name,
              cubeUid: p.selectedCubeUid,
              startOrigin: [...(cube.origin || [0, 0, 0])] as [number, number, number],
              startSize: [...(cube.size || [1, 1, 1])] as [number, number, number],
              startRot: [...(cube.rotation || [0, 0, 0])] as [number, number, number],
              startPivot: cube.pivot ? ([...cube.pivot] as [number, number, number]) : undefined,
              startBonePivot: [...(node.bone.pivot || [0, 0, 0])] as [number, number, number],
              startProxyPos: gizmoProxy.position.clone(),
              startProxyQuat: gizmoProxy.quaternion.clone(),
              startProxyScale: gizmoProxy.scale.clone(),
              startCubeGroupPos: cNode.cubeGroup.position.clone(),
              startCubeGroupQuat: cNode.cubeGroup.quaternion.clone(),
              startCubeFrameScale: cNode.cubeFrameGroup.scale.clone(),
            };
          }
        } else if (
          p.selectedBoneUid &&
          ((p.editorMode === 'geometry' && !p.selectedCubeUid && p.gizmoMode === 'pivot') ||
            p.editorMode === 'animation')
        ) {
          const node = refs.boneNodes.get(p.selectedBoneUid);
          if (node) {
            refs.gizmoDragMeta = {
              mode: p.editorMode,
              gizmoMode: p.gizmoMode,
              boneUid: p.selectedBoneUid,
              boneName: node.bone.name,
              cubeUid: null,
              startOrigin: [0, 0, 0],
              startSize: [1, 1, 1],
              startRot: [0, 0, 0],
              startBonePivot: [...(node.bone.pivot || [0, 0, 0])] as [number, number, number],
              startProxyPos: p.gizmoMode === 'pivot' ? gizmoProxy.position.clone() : node.boneGroup.position.clone(),
              startProxyQuat: p.gizmoMode === 'pivot' ? gizmoProxy.quaternion.clone() : node.boneGroup.quaternion.clone(),
              startProxyScale: p.gizmoMode === 'pivot' ? gizmoProxy.scale.clone() : node.boneGroup.scale.clone(),
            };
          }
        }
      } else {
        setDragHud(null);
        const meta = refs.gizmoDragMeta;
        refs.gizmoDragMeta = undefined;
        if (!meta) return;

        const bedrock = p.sim.renderMode === 'entity_bedrock';
        const sign = bedrock ? -1 : 1;
        const roundPx = (v: number) => Math.round(v * 4) / 4;

        // Bone pivot commit (in either Edit or Animate mode when Pivot tool is active)
        if (meta.gizmoMode === 'pivot' && !meta.cubeUid) {
          const node = refs.boneNodes.get(meta.boneUid);
          const deltaWorld = gizmoProxy.position.clone().sub(meta.startProxyPos);
          if (node?.boneGroup.parent) {
            node.boneGroup.parent.getWorldQuaternion(parentQuatScratch);
            deltaWorld.applyQuaternion(parentQuatScratch.invert());
          }
          const dx = (bedrock ? -deltaWorld.x : deltaWorld.x) * 16;
          const dy = deltaWorld.y * 16;
          const dz = deltaWorld.z * 16;
          p.onUpdateBonePivotFromGizmo(meta.boneUid, [
            roundPx(meta.startBonePivot[0] + dx),
            roundPx(meta.startBonePivot[1] + dy),
            roundPx(meta.startBonePivot[2] + dz),
          ]);
          requestRender();
          return;
        }

        if (meta.mode === 'geometry' && meta.cubeUid) {
          const node = refs.boneNodes.get(meta.boneUid);
          if (meta.gizmoMode === 'translate') {
            const deltaWorld = gizmoProxy.position.clone().sub(meta.startProxyPos);
            if (node) {
              node.pivotOffsetGroup.getWorldQuaternion(parentQuatScratch);
              deltaWorld.applyQuaternion(parentQuatScratch.invert());
            }
            const dx = (bedrock ? -deltaWorld.x : deltaWorld.x) * 16;
            const dy = deltaWorld.y * 16;
            const dz = deltaWorld.z * 16;
            const nextOrigin: [number, number, number] = [
              roundPx(meta.startOrigin[0] + dx),
              roundPx(meta.startOrigin[1] + dy),
              roundPx(meta.startOrigin[2] + dz),
            ];
            const patch: Partial<GeoCube> = { origin: nextOrigin };
            if (meta.startPivot) {
              patch.pivot = [
                roundPx(meta.startPivot[0] + dx),
                roundPx(meta.startPivot[1] + dy),
                roundPx(meta.startPivot[2] + dz),
              ];
            }
            p.onUpdateCubeFromGizmo(meta.boneUid, meta.cubeUid, patch);
          } else if (meta.gizmoMode === 'pivot') {
            const deltaWorld = gizmoProxy.position.clone().sub(meta.startProxyPos);
            if (node) {
              node.pivotOffsetGroup.getWorldQuaternion(parentQuatScratch);
              deltaWorld.applyQuaternion(parentQuatScratch.invert());
            }
            const basePivot: [number, number, number] = meta.startPivot || [
              meta.startOrigin[0] + meta.startSize[0] * 0.5,
              meta.startOrigin[1] + meta.startSize[1] * 0.5,
              meta.startOrigin[2] + meta.startSize[2] * 0.5,
            ];
            const dx = (bedrock ? -deltaWorld.x : deltaWorld.x) * 16;
            const dy = deltaWorld.y * 16;
            const dz = deltaWorld.z * 16;
            p.onUpdateCubeFromGizmo(meta.boneUid, meta.cubeUid, {
              pivot: [
                roundPx(basePivot[0] + dx),
                roundPx(basePivot[1] + dy),
                roundPx(basePivot[2] + dz),
              ],
            });
          } else if (meta.gizmoMode === 'scale') {
            const sx = Math.max(0.2, Math.round(meta.startSize[0] * gizmoProxy.scale.x * 4) / 4);
            const sy = Math.max(0.2, Math.round(meta.startSize[1] * gizmoProxy.scale.y * 4) / 4);
            const sz = Math.max(0.2, Math.round(meta.startSize[2] * gizmoProxy.scale.z * 4) / 4);
            const nextOrigin: [number, number, number] = [
              roundPx(meta.startOrigin[0] + (meta.startSize[0] - sx) * 0.5),
              roundPx(meta.startOrigin[1] + (meta.startSize[1] - sy) * 0.5),
              roundPx(meta.startOrigin[2] + (meta.startSize[2] - sz) * 0.5),
            ];
            p.onUpdateCubeFromGizmo(meta.boneUid, meta.cubeUid, {
              size: [sx, sy, sz],
              origin: nextOrigin,
            });
          } else if (meta.gizmoMode === 'rotate') {
            const localQuat = gizmoProxy.quaternion.clone();
            if (node) {
              node.pivotOffsetGroup.getWorldQuaternion(parentQuatScratch);
              localQuat.premultiply(parentQuatScratch.invert());
            }
            const euler = new THREE.Euler().setFromQuaternion(localQuat, 'ZYX');
            const roundDeg = (r: number) => Math.round(sign * r * RAD_TO_DEG * 2) / 2;
            p.onUpdateCubeFromGizmo(meta.boneUid, meta.cubeUid, {
              rotation: [roundDeg(euler.x), roundDeg(euler.y), roundDeg(euler.z)],
            });
          }
        } else if (meta.mode === 'animation') {
          const node = refs.boneNodes.get(meta.boneUid);
          if (node) {
            const baseRot = node.bone.rotation || node.bone.bind_pose_rotation || [0, 0, 0];

            // Subtract layered idle base offset when editing additive hand animations
            const idleClip = p.animationsMap.get('animation.hand.idle') || null;
            const subtractIdle =
              p.sim.viewmodelPreview &&
              p.sim.viewmodelLayerIdle &&
              Boolean(idleClip) &&
              p.activeAnimName !== 'animation.hand.idle';
            let idlePosOffset: [number, number, number] = [0, 0, 0];
            let idleRotOffset: [number, number, number] = [0, 0, 0];
            let idleScaleOffset: [number, number, number] = [1, 1, 1];
            if (subtractIdle && idleClip) {
              const idlePose = evaluateBoneTransform(
                node.bone,
                [{ anim: idleClip, time: idleClip.length > 0 ? p.animTime % idleClip.length : 0, weight: 1.0, ctx: p.molangCtx }],
                p.molangCtx,
                bedrock
              );
              const piv = node.bone.pivot || [0, 0, 0];
              const px = bedrock ? -(Number(piv[0]) || 0) : Number(piv[0]) || 0;
              const py = Number(piv[1]) || 0;
              const pz = Number(piv[2]) || 0;
              idlePosOffset = [
                idlePose.position[0] * 16 - px,
                idlePose.position[1] * 16 - py,
                idlePose.position[2] * 16 - pz,
              ];
              idleRotOffset = [
                sign * idlePose.rotation[0] * RAD_TO_DEG - (baseRot[0] || 0),
                sign * idlePose.rotation[1] * RAD_TO_DEG - (baseRot[1] || 0),
                sign * idlePose.rotation[2] * RAD_TO_DEG - (baseRot[2] || 0),
              ];
              idleScaleOffset = idlePose.scale;
            }

            if (meta.gizmoMode === 'rotate') {
              const e = new THREE.Euler().setFromQuaternion(node.boneGroup.quaternion, 'ZYX');
              const roundDeg = (v: number) => Math.round(v * 2) / 2;
              p.onCommitBonePoseFromGizmo(meta.boneName, 'rotation', [
                roundDeg(sign * e.x * RAD_TO_DEG - (baseRot[0] || 0) - idleRotOffset[0]),
                roundDeg(sign * e.y * RAD_TO_DEG - (baseRot[1] || 0) - idleRotOffset[1]),
                roundDeg(sign * e.z * RAD_TO_DEG - (baseRot[2] || 0) - idleRotOffset[2]),
              ]);
            } else if (meta.gizmoMode === 'translate') {
              const piv = node.bone.pivot || [0, 0, 0];
              const px = bedrock ? -(Number(piv[0]) || 0) : Number(piv[0]) || 0;
              const py = Number(piv[1]) || 0;
              const pz = Number(piv[2]) || 0;
              const dx = node.boneGroup.position.x * 16 - px;
              const dy = node.boneGroup.position.y * 16 - py;
              const dz = node.boneGroup.position.z * 16 - pz;
              p.onCommitBonePoseFromGizmo(meta.boneName, 'position', [
                roundPx((bedrock ? -dx : dx) - idlePosOffset[0]),
                roundPx(dy - idlePosOffset[1]),
                roundPx(dz - idlePosOffset[2]),
              ]);
            } else if (meta.gizmoMode === 'scale') {
              const roundS = (v: number) => Math.round(v * 100) / 100;
              p.onCommitBonePoseFromGizmo(meta.boneName, 'scale', [
                roundS(node.boneGroup.scale.x / (idleScaleOffset[0] || 1)),
                roundS(node.boneGroup.scale.y / (idleScaleOffset[1] || 1)),
                roundS(node.boneGroup.scale.z / (idleScaleOffset[2] || 1)),
              ]);
            }
          }
        }
      }
      requestRender();
    };
    transform.addEventListener('dragging-changed', onDraggingChanged);

    // LIVE 60 FPS cube/pivot preview while dragging (zero React re-renders!)
    const onTransformChange = () => {
      const meta = refs.gizmoDragMeta;
      if (refs.isDraggingGizmo && meta) {
        const p = propsRef.current;
        const bedrock = p.sim.renderMode === 'entity_bedrock';
        const sign = bedrock ? -1 : 1;

        if (meta.gizmoMode === 'pivot') {
          pivotPreviewMarker.position.copy(gizmoProxy.position);
          deltaWorldScratch.copy(gizmoProxy.position).sub(meta.startProxyPos);
          const node = refs.boneNodes.get(meta.boneUid);
          if (node) {
            node.pivotOffsetGroup.getWorldQuaternion(parentQuatScratch);
            deltaLocalScratch.copy(deltaWorldScratch).applyQuaternion(parentQuatScratch.invert());
          } else {
            deltaLocalScratch.copy(deltaWorldScratch);
          }
          const dx = (bedrock ? -deltaLocalScratch.x : deltaLocalScratch.x) * 16;
          const dy = deltaLocalScratch.y * 16;
          const dz = deltaLocalScratch.z * 16;
          const base = meta.cubeUid
            ? meta.startPivot || [
                meta.startOrigin[0] + meta.startSize[0] * 0.5,
                meta.startOrigin[1] + meta.startSize[1] * 0.5,
                meta.startOrigin[2] + meta.startSize[2] * 0.5,
              ]
            : meta.startBonePivot;
          setDragHud(
            `Pivot  ${(base[0] + dx).toFixed(2)},  ${(base[1] + dy).toFixed(2)},  ${(base[2] + dz).toFixed(2)} px`
          );
        } else if (meta.mode === 'geometry' && meta.cubeUid) {
          const node = refs.boneNodes.get(meta.boneUid);
          const cNode = refs.cubeNodes.get(meta.cubeUid);
          if (node && cNode) {
            node.pivotOffsetGroup.getWorldQuaternion(parentQuatScratch);
            parentInvQuatScratch.copy(parentQuatScratch).invert();

            if (meta.gizmoMode === 'translate' && meta.startCubeGroupPos) {
              deltaWorldScratch.copy(gizmoProxy.position).sub(meta.startProxyPos);
              deltaLocalScratch.copy(deltaWorldScratch).applyQuaternion(parentInvQuatScratch);
              cNode.cubeGroup.position.copy(meta.startCubeGroupPos).add(deltaLocalScratch);

              const dx = (bedrock ? -deltaLocalScratch.x : deltaLocalScratch.x) * 16;
              const dy = deltaLocalScratch.y * 16;
              const dz = deltaLocalScratch.z * 16;
              setDragHud(
                `Δ Pos  ${dx >= 0 ? '+' : ''}${dx.toFixed(2)},  ${dy >= 0 ? '+' : ''}${dy.toFixed(2)},  ${dz >= 0 ? '+' : ''}${dz.toFixed(2)} px`
              );
            } else if (meta.gizmoMode === 'rotate' && meta.startCubeGroupQuat) {
              startQuatInvScratch.copy(meta.startProxyQuat).invert();
              deltaWorldQuatScratch.copy(gizmoProxy.quaternion).multiply(startQuatInvScratch);
              deltaLocalQuatScratch
                .copy(parentInvQuatScratch)
                .multiply(deltaWorldQuatScratch)
                .multiply(parentQuatScratch);
              cNode.cubeGroup.quaternion.copy(deltaLocalQuatScratch).multiply(meta.startCubeGroupQuat);

              const localQuat = gizmoProxy.quaternion.clone().premultiply(parentInvQuatScratch);
              eulerScratch.setFromQuaternion(localQuat, 'ZYX');
              setDragHud(
                `Rot  ${(sign * eulerScratch.x * RAD_TO_DEG).toFixed(1)}°,  ${(sign * eulerScratch.y * RAD_TO_DEG).toFixed(1)}°,  ${(sign * eulerScratch.z * RAD_TO_DEG).toFixed(1)}°`
              );
            } else if (meta.gizmoMode === 'scale' && meta.startCubeFrameScale) {
              const safeX = Math.max(0.05, gizmoProxy.scale.x);
              const safeY = Math.max(0.05, gizmoProxy.scale.y);
              const safeZ = Math.max(0.05, gizmoProxy.scale.z);
              cNode.cubeFrameGroup.scale.set(
                meta.startCubeFrameScale.x * safeX,
                meta.startCubeFrameScale.y * safeY,
                meta.startCubeFrameScale.z * safeZ
              );
              const nx = Math.max(0.2, meta.startSize[0] * safeX);
              const ny = Math.max(0.2, meta.startSize[1] * safeY);
              const nz = Math.max(0.2, meta.startSize[2] * safeZ);
              setDragHud(`Size  ${nx.toFixed(2)} × ${ny.toFixed(2)} × ${nz.toFixed(2)} px`);
            }
          }
        } else if (meta.mode === 'animation') {
          const node = refs.boneNodes.get(meta.boneUid);
          if (node) {
            if (meta.gizmoMode === 'rotate') {
              eulerScratch.setFromQuaternion(node.boneGroup.quaternion, 'ZYX');
              setDragHud(
                `Bone Rot  ${(sign * eulerScratch.x * RAD_TO_DEG).toFixed(1)}°,  ${(sign * eulerScratch.y * RAD_TO_DEG).toFixed(1)}°,  ${(sign * eulerScratch.z * RAD_TO_DEG).toFixed(1)}°`
              );
            } else if (meta.gizmoMode === 'translate') {
              const piv = node.bone.pivot || [0, 0, 0];
              const px = bedrock ? -(Number(piv[0]) || 0) : Number(piv[0]) || 0;
              const dx = (bedrock ? -1 : 1) * (node.boneGroup.position.x * 16 - px);
              const dy = node.boneGroup.position.y * 16 - (Number(piv[1]) || 0);
              const dz = node.boneGroup.position.z * 16 - (Number(piv[2]) || 0);
              setDragHud(`Bone Pos  ${dx.toFixed(2)},  ${dy.toFixed(2)},  ${dz.toFixed(2)} px`);
            } else if (meta.gizmoMode === 'scale') {
              setDragHud(
                `Bone Scale  ${node.boneGroup.scale.x.toFixed(2)},  ${node.boneGroup.scale.y.toFixed(2)},  ${node.boneGroup.scale.z.toFixed(2)}`
              );
            }
          }
        }
      }
      requestRender();
    };
    transform.addEventListener('change', onTransformChange);

    // Pointer click raycasting (distinguish click from orbit drag)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (refs.isDraggingGizmo) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      if (e.button !== 0) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(refs.clickableMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0].object;
        const { boneUid, cubeUid } = hit.userData as { boneUid?: string; cubeUid?: string };
        if (boneUid) {
          propsRef.current.onSelect(boneUid, cubeUid || null);
        }
      } else {
        propsRef.current.onSelect(propsRef.current.selectedBoneUid, null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    const onContextRestored = () => {
      rebuildGeometry();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    rebuildGeometry();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      orbit.removeEventListener('change', onOrbitChange);
      transform.removeEventListener('dragging-changed', onDraggingChanged);
      transform.removeEventListener('change', onTransformChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposeModelTree();
      pivotSphereGeom.dispose();
      pivotSphereMat.dispose();
      pivotRingGeom.dispose();
      pivotRingMat.dispose();
      for (const tex of refs.texturesCache.values()) tex.dispose();
      refs.texturesCache.clear();
      fallbackTex.dispose();
      boxEdges.dispose();
      orbit.dispose();
      transform.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild meshes whenever geometry, textures, selection, visibility, gizmo mode/space, or block state flags change
  useEffect(() => {
    sceneRefs.current.rebuildGeometry();
  }, [
    props.geo,
    props.textureUrls,
    props.selectedBoneUid,
    props.selectedCubeUid,
    props.hiddenBoneUids,
    props.editorMode,
    props.gizmoMode,
    props.transformSpace,
    props.sim.renderMode,
    props.sim.facing,
    props.sim.isOpen,
    props.sim.isTopPart,
    props.sim.isPoweredOn,
    props.sim.hasBlade,
    props.sim.variantIndex,
    props.sim.lightsOut,
    props.sim.showWireframe,
    props.sim.showPivots,
    props.blockDef,
  ]);

  // Rebuild held item whenever held item selection or model changes
  useEffect(() => {
    sceneRefs.current.rebuildHeldItem();
  }, [
    props.sim.viewmodelPreview,
    props.sim.heldItemId,
    props.sim.flashlightOn,
    props.heldItemDef,
    props.heldBlockDef,
    props.heldItemModelJson,
  ]);

  // Sync pose and lighting uniforms when non-structural props change
  useEffect(() => {
    sceneRefs.current.syncPoseAndUniforms();
    sceneRefs.current.requestRender();
  }, [
    props.animTime,
    props.activeAnimName,
    props.blendFromAnimName,
    props.blendAlpha,
    props.animationsMap,
    props.molangCtx,
    props.sim.ambientPreset,
    props.sim.ambientBrightness,
    props.sim.lightsOut,
    props.sim.retroPosterize,
    props.sim.flashlightOn,
    props.sim.showGrid,
    props.sim.showBlockBounds,
    props.sim.showPivots,
    props.sim.viewmodelPreview,
    props.sim.firstPersonCamera,
    props.sim.viewmodelLayerIdle,
    props.sim.viewmodelWalkBob,
  ]);

  // Playback, walk-bob & emissive-strobe loop
  useEffect(() => {
    const activePlay = props.isPlaying && props.editorMode === 'animation';
    const activeBob = props.sim.viewmodelPreview && props.sim.viewmodelWalkBob;
    const activeEmissiveStrobe = Boolean(props.entityDef?.emissiveAnim);
    if (!activePlay && !activeBob && !activeEmissiveStrobe) return;

    const isSoftwareGl = detectSoftwareGl();
    let rafId = 0;
    let alive = true;
    let lastNow = performance.now();
    let localTime = propsRef.current.animTime;

    const stepFrame = () => {
      if (!alive) return;
      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      const refs = sceneRefs.current;
      refs.fpsFrames++;
      if (now - refs.fpsLastSample >= 500) {
        const fps = Math.round((refs.fpsFrames * 1000) / Math.max(1, now - refs.fpsLastSample));
        setFpsText(String(Math.min(240, fps)));
        refs.fpsFrames = 0;
        refs.fpsLastSample = now;
      }

      const p = propsRef.current;
      if (p.isPlaying && p.editorMode === 'animation') {
        const clip = p.activeAnimName ? p.animationsMap.get(p.activeAnimName) : null;
        const len = Math.max(0.05, clip?.length || 1.0);
        localTime += dt * p.playbackSpeed;
        if (clip?.loop) {
          localTime = localTime % len;
        } else if (localTime >= len) {
          localTime = len;
        }
        p.onAnimTimeTick(localTime);
      }

      if (p.sim.viewmodelPreview && p.sim.viewmodelWalkBob) {
        refs.walkBobTime += dt * 9.2;
      }

      refs.syncPoseAndUniforms(
        p.isPlaying && p.editorMode === 'animation' ? localTime : undefined,
        refs.walkBobTime
      );

      const { renderer, scene, camera, orbit, updateOrientationGizmo } = refs;
      if (renderer && scene && camera && orbit) {
        if (!p.sim.firstPersonCamera) {
          orbit.update();
        }
        renderer.render(scene, camera);
        updateOrientationGizmo();
        if (isSoftwareGl) {
          rafId = window.setTimeout(stepFrame, 65);
          return;
        }
      }
      rafId = requestAnimationFrame(stepFrame);
    };

    rafId = requestAnimationFrame(stepFrame);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      clearTimeout(rafId);
    };
  }, [props.isPlaying, props.editorMode, props.sim.viewmodelPreview, props.sim.viewmodelWalkBob, props.entityDef]);

  // Camera preset commands
  useEffect(() => {
    if (!props.cameraPresetCmd) return;
    const { camera, orbit, requestRender } = sceneRefs.current;
    if (!camera || !orbit) return;

    const isVm = propsRef.current.sim.viewmodelPreview;
    const target = isVm ? new THREE.Vector3(0.32, -0.05, -0.58) : new THREE.Vector3(0, 0.7, 0);
    const dist = isVm ? 1.45 : 2.8;
    switch (props.cameraPresetCmd.preset) {
      case 'front':
        camera.position.set(target.x, target.y, target.z - dist);
        break;
      case 'back':
        camera.position.set(target.x, target.y, target.z + dist);
        break;
      case 'left':
        camera.position.set(target.x - dist, target.y, target.z);
        break;
      case 'right':
        camera.position.set(target.x + dist, target.y, target.z);
        break;
      case 'top':
        camera.position.set(target.x, target.y + dist, target.z + 0.01);
        break;
      case 'bottom':
        camera.position.set(target.x, target.y - dist, target.z + 0.01);
        break;
      case 'perspective':
      default:
        if (isVm) {
          camera.position.set(1.25, 0.75, 0.95);
        } else {
          camera.position.set(2.2, 1.85, 2.75);
        }
        break;
    }
    orbit.target.copy(target);
    orbit.update();
    requestRender();
  }, [props.cameraPresetCmd]);

  const {
    sim,
    blockDef,
    catalog,
    gizmoMode,
    transformSpace,
    editorMode,
    onChangeGizmoMode,
    onChangeTransformSpace,
    onUpdateSim,
    onCameraPreset,
    onOpenJson,
    modelFileName,
    selectedBoneUid,
    selectedCubeUid,
    geo,
  } = props;

  const toolItems = (catalog?.items || []).filter((it) => it.category === 'tool');
  const otherItems = (catalog?.items || []).filter((it) => it.category !== 'tool');
  const heldBlocks = catalog?.blocks || [];

  const body = getBedrockGeoBody(geo);
  const selBone = body?.bones.find((b) => (b._uid || b.name) === selectedBoneUid) || null;
  const selCubeIdx = selBone?.cubes?.findIndex((c) => c._uid === selectedCubeUid) ?? -1;
  const selCube = selCubeIdx >= 0 ? selBone?.cubes?.[selCubeIdx] || null : null;
  const showChecker = sim.ambientPreset === 'studio' && !sim.lightsOut && !sim.firstPersonCamera;

  const axisDefs: { id: 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz'; label: string; color: string; preset: CameraPresetCommand['preset']; pos: boolean }[] = [
    { id: 'px', label: 'X', color: '#e05252', preset: 'right', pos: true },
    { id: 'nx', label: '', color: '#7a2f32', preset: 'left', pos: false },
    { id: 'py', label: 'Y', color: '#4cc462', preset: 'top', pos: true },
    { id: 'ny', label: '', color: '#2b6b38', preset: 'bottom', pos: false },
    { id: 'pz', label: 'Z', color: '#4f8ef7', preset: 'back', pos: true },
    { id: 'nz', label: '', color: '#2c4f87', preset: 'front', pos: false },
  ];

  return (
    <div className="w-full h-full flex flex-col min-w-0 min-h-0 bg-[#17191f] select-none">
      {/* Main Canvas Region */}
      <div
        className="flex-1 relative min-h-0 overflow-hidden"
        style={
          showChecker
            ? {
                backgroundColor: '#1b1d23',
                backgroundImage:
                  'linear-gradient(45deg, #21242c 25%, transparent 25%), linear-gradient(-45deg, #21242c 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #21242c 75%), linear-gradient(-45deg, transparent 75%, #21242c 75%)',
                backgroundSize: '28px 28px',
                backgroundPosition: '0 0, 0 14px, 14px -14px, -14px 0',
              }
            : { backgroundColor: '#0e1015' }
        }
      >
        <div
          ref={mountRef}
          className={`w-full h-full ${
            sim.firstPersonCamera ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
          }`}
        />

        {/* Top-Left Blockbench Transform Tool Strip */}
        <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1 bg-[#1e2128]/95 border border-white/10 rounded-md px-1 py-1 shadow-xl backdrop-blur-sm">
          {(
            [
              ['select', MousePointer, 'Select (V)'],
              ['translate', Move, 'Move (G / M)'],
              ['scale', Scaling, 'Scale (S)'],
              ['rotate', RotateCw, 'Rotate (R)'],
              ['pivot', Crosshair, 'Pivot Point (P)'],
            ] as const
          ).map(([mode, Icon, title]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeGizmoMode(mode)}
              title={title}
              className={`p-1.5 rounded transition-colors ${
                gizmoMode === mode
                  ? 'bg-[#3e90ff] text-white shadow-sm'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}

          <span className="h-4 w-px bg-white/10 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onChangeTransformSpace(transformSpace === 'local' ? 'world' : 'local')}
            title={`Transform Space: ${transformSpace === 'local' ? 'Parent / Local' : 'Global / World'} (Click to toggle)`}
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-[#15171c] hover:bg-white/10 text-slate-200 border border-white/10 transition-colors whitespace-nowrap"
          >
            <Globe className="w-3 h-3 text-slate-400" />
            {transformSpace === 'local' ? 'Local' : 'Global'}
          </button>

          {sim.viewmodelPreview && (
            <>
              <span className="h-4 w-px bg-white/10 mx-0.5" aria-hidden="true" />
              <button
                type="button"
                onClick={() => onUpdateSim({ firstPersonCamera: !sim.firstPersonCamera })}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  sim.firstPersonCamera
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/40'
                    : 'bg-[#15171c] text-slate-300 hover:text-white border border-white/10'
                }`}
              >
                <Eye className="w-3 h-3" />
                {sim.firstPersonCamera ? '1st-Person' : 'Orbit'}
              </button>
            </>
          )}
        </div>

        {/* Top-Right Viewport Icons & Display / Game Sim Popover */}
        <div ref={popoverAreaRef} className="absolute top-2.5 right-2.5 z-20 flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1 bg-[#1e2128]/95 border border-white/10 rounded-md px-1 py-1 shadow-xl backdrop-blur-sm">
            <button
              type="button"
              onClick={() => {
                setCamMenuOpen((v) => !v);
                setDisplayOpen(false);
              }}
              title="Camera Views"
              className={`p-1.5 rounded transition-colors ${
                camMenuOpen ? 'bg-[#3e90ff] text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setDisplayOpen((v) => !v);
                setCamMenuOpen(false);
              }}
              title="Display, Shaders & Game Simulation"
              className={`p-1.5 rounded transition-colors ${
                displayOpen || sim.lightsOut || sim.retroPosterize || sim.flashlightOn || sim.viewmodelPreview
                  ? 'bg-[#3e90ff]/25 text-sky-200 ring-1 ring-[#3e90ff]/50'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenJson}
              title="Inspect Raw JSON"
              className="p-1.5 rounded text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            >
              <Code2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {camMenuOpen && (
            <div className="w-44 bg-[#1c1f26]/98 border border-white/12 rounded-md shadow-2xl p-1.5 grid grid-cols-2 gap-1 text-[11px]">
              {(['perspective', 'front', 'back', 'left', 'right', 'top', 'bottom'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    onUpdateSim({ firstPersonCamera: false });
                    onCameraPreset(preset);
                    setCamMenuOpen(false);
                  }}
                  className={`px-2 py-1 rounded text-left capitalize transition-colors ${
                    preset === 'perspective'
                      ? 'col-span-2 bg-[#14161b] hover:bg-[#3e90ff] text-slate-200 hover:text-white'
                      : 'bg-[#14161b] hover:bg-white/10 text-slate-300 hover:text-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
              {sim.viewmodelPreview && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSim({ firstPersonCamera: true });
                    setCamMenuOpen(false);
                  }}
                  className="col-span-2 px-2 py-1 rounded text-left bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200"
                >
                  1st-Person (65° FOV)
                </button>
              )}
            </div>
          )}

          {displayOpen && (
            <div className="w-72 max-h-[75vh] overflow-y-auto bg-[#1c1f26]/98 border border-white/12 rounded-md shadow-2xl p-3 space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                <span className="font-semibold text-slate-100">Display & Game Sim</span>
                <span className="text-[10px] font-mono text-slate-500">Reality Forge</span>
              </div>

              <div className="space-y-1.5">
                <label className="block space-y-1">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">Render Pipeline</span>
                  <select
                    value={sim.renderMode}
                    onChange={(e) => onUpdateSim({ renderMode: e.target.value as RenderPipelineMode })}
                    className="w-full bg-[#121419] border border-white/10 rounded px-2 py-1 text-[11px] text-slate-200"
                  >
                    <option value="entity_bedrock">Entity (Bedrock UV/Flip)</option>
                    <option value="block_entity">Block Entity (Unified)</option>
                    <option value="block_model">Block Model (Quads/Faces)</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">Environment Lighting</span>
                  <select
                    value={sim.ambientPreset}
                    onChange={(e) => {
                      const preset = e.target.value as AmbientPreset;
                      onUpdateSim({
                        ambientPreset: preset,
                        lightsOut: preset === 'lights_out',
                      });
                    }}
                    className="w-full bg-[#121419] border border-white/10 rounded px-2 py-1 text-[11px] text-slate-200"
                  >
                    <option value="studio">Studio (Checkered)</option>
                    <option value="backrooms">Backrooms</option>
                    <option value="dream">Dream</option>
                    <option value="lights_out">Lights Out</option>
                  </select>
                </label>
              </div>

              <div className="space-y-1.5 pt-1 border-t border-white/10">
                <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Shaders</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ lightsOut: !sim.lightsOut })}
                    className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                      sim.lightsOut
                        ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                        : 'bg-[#121419] border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    Lights Out
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ retroPosterize: !sim.retroPosterize })}
                    className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                      sim.retroPosterize
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                        : 'bg-[#121419] border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    Retro 32-Step
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ flashlightOn: !sim.flashlightOn })}
                    className={`col-span-2 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                      sim.flashlightOn
                        ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                        : 'bg-[#121419] border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Flashlight className="w-3 h-3" />
                    Flashlight Beam
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 pt-1 border-t border-white/10">
                <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Viewport Overlays</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ showGrid: !sim.showGrid })}
                    className={`px-2 py-1 rounded text-[11px] border ${
                      sim.showGrid
                        ? 'bg-[#3e90ff]/20 border-[#3e90ff]/50 text-sky-200'
                        : 'bg-[#121419] border-white/10 text-slate-400'
                    }`}
                  >
                    Floor Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ showWireframe: !sim.showWireframe })}
                    className={`px-2 py-1 rounded text-[11px] border ${
                      sim.showWireframe
                        ? 'bg-[#3e90ff]/20 border-[#3e90ff]/50 text-sky-200'
                        : 'bg-[#121419] border-white/10 text-slate-400'
                    }`}
                  >
                    Wireframe
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ showPivots: !sim.showPivots })}
                    className={`px-2 py-1 rounded text-[11px] border ${
                      sim.showPivots
                        ? 'bg-[#3e90ff]/20 border-[#3e90ff]/50 text-sky-200'
                        : 'bg-[#121419] border-white/10 text-slate-400'
                    }`}
                  >
                    Bone Pivots
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSim({ showBlockBounds: !sim.showBlockBounds })}
                    className={`px-2 py-1 rounded text-[11px] border ${
                      sim.showBlockBounds
                        ? 'bg-[#3e90ff]/20 border-[#3e90ff]/50 text-sky-200'
                        : 'bg-[#121419] border-white/10 text-slate-400'
                    }`}
                  >
                    1×1 Cage
                  </button>
                </div>
              </div>

              {/* 1st-Person Hand Viewmodel Preview */}
              <div className="space-y-2 pt-1 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    const next = !sim.viewmodelPreview;
                    onUpdateSim(
                      next
                        ? {
                            viewmodelPreview: true,
                            firstPersonCamera: true,
                            renderMode: 'block_entity',
                            showBlockBounds: false,
                          }
                        : {
                            viewmodelPreview: false,
                            firstPersonCamera: false,
                          }
                    );
                  }}
                  className={`w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-[11px] font-medium border transition-colors ${
                    sim.viewmodelPreview
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#121419] border-white/10 text-slate-300 hover:text-white'
                  }`}
                >
                  <Hand className="w-3.5 h-3.5" />
                  1st-Person Hand Preview
                </button>

                {sim.viewmodelPreview && (
                  <div className="space-y-2 pl-1">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSim({ viewmodelLayerIdle: !sim.viewmodelLayerIdle })}
                        className={`flex items-center justify-center gap-1 px-1.5 py-1 rounded text-[10px] border ${
                          sim.viewmodelLayerIdle
                            ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                            : 'bg-[#121419] border-white/10 text-slate-400'
                        }`}
                      >
                        <Layers className="w-3 h-3" />
                        Layer Idle
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSim({ viewmodelWalkBob: !sim.viewmodelWalkBob })}
                        className={`flex items-center justify-center gap-1 px-1.5 py-1 rounded text-[10px] border ${
                          sim.viewmodelWalkBob
                            ? 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                            : 'bg-[#121419] border-white/10 text-slate-400'
                        }`}
                      >
                        <Activity className="w-3 h-3" />
                        Walk Bob
                      </button>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[10px] text-slate-400">Held Item</span>
                      <select
                        value={sim.heldItemId}
                        onChange={(e) => onUpdateSim({ heldItemId: e.target.value })}
                        className="w-full bg-[#121419] border border-white/10 rounded px-2 py-1 text-[11px] text-slate-200"
                      >
                        <option value="">Empty Hand</option>
                        {toolItems.length > 0 && (
                          <optgroup label="Weapons & Tools">
                            {toolItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name || it.id}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherItems.length > 0 && (
                          <optgroup label="Other Items">
                            {otherItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name || it.id}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {heldBlocks.length > 0 && (
                          <optgroup label="Blocks">
                            {heldBlocks.map((b) => (
                              <option key={`block:${b.id}`} value={`block:${b.id}`}>
                                {b.name || b.id}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </label>
                  </div>
                )}
              </div>

              {/* Block State / Meta Preview */}
              <div className="space-y-2 pt-1 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowStateDrawer((s) => !s)}
                  className="w-full flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400 hover:text-slate-200"
                >
                  <span>Block State / Meta Preview</span>
                  <span>{showStateDrawer ? '−' : '+'}</span>
                </button>
                {showStateDrawer && (
                  <div className="space-y-2 text-[11px]">
                    <label className="flex items-center justify-between gap-2 text-slate-300">
                      <span className="text-slate-400">Facing</span>
                      <select
                        value={sim.facing}
                        onChange={(e) => onUpdateSim({ facing: Number(e.target.value) })}
                        className="bg-[#121419] border border-white/10 rounded px-1.5 py-0.5 font-mono text-slate-200"
                      >
                        <option value={0}>0 (South)</option>
                        <option value={1}>1 (West)</option>
                        <option value={2}>2 (North)</option>
                        <option value={3}>3 (East)</option>
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sim.isOpen}
                          onChange={(e) => onUpdateSim({ isOpen: e.target.checked })}
                          className="accent-[#3e90ff]"
                        />
                        open
                      </label>
                      <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sim.isTopPart}
                          onChange={(e) => onUpdateSim({ isTopPart: e.target.checked })}
                          className="accent-[#3e90ff]"
                        />
                        top / head
                      </label>
                      <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sim.isPoweredOn}
                          onChange={(e) => onUpdateSim({ isPoweredOn: e.target.checked })}
                          className="accent-[#3e90ff]"
                        />
                        powered (on)
                      </label>
                      <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sim.hasBlade}
                          onChange={(e) => onUpdateSim({ hasBlade: e.target.checked })}
                          className="accent-[#3e90ff]"
                        />
                        has_blade
                      </label>
                    </div>
                    {blockDef?.shape === 'painting' && (
                      <label className="flex items-center justify-between gap-2 text-slate-300">
                        <span className="text-slate-400">Variant</span>
                        <select
                          value={sim.variantIndex}
                          onChange={(e) => onUpdateSim({ variantIndex: Number(e.target.value) })}
                          className="bg-[#121419] border border-white/10 rounded px-1.5 py-0.5 font-mono text-slate-200"
                        >
                          <option value={0}>0</option>
                          <option value={1}>1</option>
                          <option value={2}>2</option>
                          <option value={3}>3</option>
                        </select>
                      </label>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Live Drag Delta Readout HUD (updated directly via DOM ref for 60 FPS smoothness) */}
        <div
          ref={dragHudRef}
          style={{ opacity: 0 }}
          className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded bg-[#14171d]/95 border border-[#3e90ff]/60 text-[11px] font-mono tabular-nums text-sky-200 shadow-xl transition-opacity duration-75"
        />

        {/* Bottom-Right Interactive XYZ Orientation Gizmo */}
        {!sim.firstPersonCamera && (
          <svg
            ref={gizmoSvgRef}
            width={72}
            height={72}
            viewBox="0 0 72 72"
            className="absolute bottom-2 right-2 z-10 opacity-90 hover:opacity-100 transition-opacity"
          >
            {axisDefs.map((a) => (
              <g
                key={a.id}
                data-axis={a.id}
                className="cursor-pointer"
                onClick={() => {
                  onUpdateSim({ firstPersonCamera: false });
                  onCameraPreset(a.preset);
                }}
              >
                <line stroke={a.color} strokeWidth={a.pos ? 2 : 1.2} strokeOpacity={a.pos ? 0.95 : 0.45} />
                <circle r={a.pos ? 7.5 : 5} fill={a.color} stroke="#14161b" strokeWidth={1} />
                {a.label && (
                  <text
                    fill="#ffffff"
                    fontSize="8.5"
                    fontWeight="700"
                    textAnchor="middle"
                    className="pointer-events-none font-mono"
                  >
                    {a.label}
                  </text>
                )}
              </g>
            ))}
          </svg>
        )}

        {/* 1st-Person Crosshair */}
        {sim.firstPersonCamera && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
          >
            <div className="relative w-4 h-4">
              <span className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-0.5 bg-white/80 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
              <span className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-white/80 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
            </div>
          </div>
        )}

        {webglError && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-[#17191f] text-center">
            <div className="max-w-md rounded-lg bg-[#1c1f26] border border-amber-500/30 p-4 space-y-2">
              <div className="text-xs font-semibold text-amber-300">WebGL Viewport Unavailable</div>
              <div className="text-xs text-slate-300 font-mono">{webglError}</div>
              <div className="text-[11px] text-slate-400">
                Enable hardware acceleration or WebGL in your browser settings to view the 3D canvas.
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Blockbench-style Compact Viewport Status Bar */}
      <div className="h-6 px-2.5 bg-[#181a20] border-t border-white/10 flex items-center justify-between gap-3 text-[10px] font-mono text-slate-400 shrink-0">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <Box className="w-3 h-3 text-slate-500 shrink-0" />
          <span className="text-slate-300 truncate">{modelFileName}</span>
          {selCube && selBone && (
            <span className="text-sky-300/90 truncate">
              · {selBone.name} / cube_{selCubeIdx + 1}
            </span>
          )}
          {!selCube && selBone && (
            <span className="text-amber-300/90 truncate">· {selBone.name}</span>
          )}
        </div>
        <div className="hidden md:flex items-center gap-2 text-slate-500 shrink-0">
          <span>{editorMode === 'geometry' ? 'Edit Mode' : 'Animate Mode'}</span>
          <span>·</span>
          <span>V Select · G Move · S Scale · R Rotate · P Pivot</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 tabular-nums">
          <span className="text-slate-300">{fpsText} FPS</span>
        </div>
      </div>
    </div>
  );
};
