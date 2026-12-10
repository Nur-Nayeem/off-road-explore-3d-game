import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { VEHICLE_CONFIG } from "../config/vehicle.config";

type V3 = [number, number, number];

/** Rake of the windshield: bottom edge (z, y) to top edge (z, y). */
const WINDSHIELD = { bottom: [-0.85, 1.64], top: [-0.45, 2.42] } as const;
const DOOR_SEAMS = [-0.8, 0.62, 1.42];

function createMaterials() {
  return {
    paint: new THREE.MeshPhysicalMaterial({ color: VEHICLE_CONFIG.paint, metalness: 0.1, roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.25 }),
    plastic: new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.72, side: THREE.DoubleSide }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 0.95 }),
    rim: new THREE.MeshStandardMaterial({ color: 0x5c4426, metalness: 0.8, roughness: 0.42 }),
    rimDark: new THREE.MeshStandardMaterial({ color: 0x2a231b, metalness: 0.6, roughness: 0.55 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xdedede, metalness: 1, roughness: 0.16 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x1a2a35, metalness: 0.1, roughness: 0.06, transparent: true, opacity: 0.55, clearcoat: 1 }),
    headlight: new THREE.MeshStandardMaterial({ color: 0xfffbea, emissive: 0xfff2c8, emissiveIntensity: 0.7, roughness: 0.2 }),
    taillight: new THREE.MeshStandardMaterial({ color: 0xb3140d, emissive: 0x700000, emissiveIntensity: 0.6, roughness: 0.3 }),
    amber: new THREE.MeshStandardMaterial({ color: 0xff9a1f, emissive: 0x803d00, emissiveIntensity: 0.5, roughness: 0.3 }),
    interior: new THREE.MeshStandardMaterial({ color: 0x2b2b2d, roughness: 0.9 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xe9b98f, roughness: 0.8 }),
    shirt: new THREE.MeshStandardMaterial({ color: 0xf2c21b, roughness: 0.85 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x3a2a1d, roughness: 0.9 }),
  };
}

/** Shared wheel geometry, built once and reused by all wheels and the spare. */
let wheelGeometry: { tire: THREE.BufferGeometry; tread: THREE.BufferGeometry } | null = null;

function getWheelGeometry() {
  if (wheelGeometry) return wheelGeometry;
  const r = VEHICLE_CONFIG.wheel.radius;

  // Tire carcass: a lathed cross-section with rounded shoulders (axis along X).
  const profile = [
    [0.34, -0.24], [0.48, -0.255], [0.54, -0.245], [0.575, -0.21], [0.585, -0.12],
    [0.588, 0], [0.585, 0.12], [0.575, 0.21], [0.54, 0.245], [0.48, 0.255], [0.34, 0.24],
  ].map(([x, y]) => new THREE.Vector2(x * (r / 0.62), y));
  const tire = new THREE.LatheGeometry(profile, 40).rotateZ(Math.PI / 2);

  // Knobby tread: two staggered rows of blocks around the circumference.
  const blocks: THREE.BufferGeometry[] = [];
  const count = 22;
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    for (const row of [-1, 1]) {
      const angle = ((i + (row > 0 ? 0.5 : 0)) / count) * Math.PI * 2;
      const block = new THREE.BoxGeometry(0.21, 0.075, 0.13);
      matrix.makeRotationX(angle).setPosition(row * 0.115, Math.cos(angle) * (r - 0.035), Math.sin(angle) * (r - 0.035));
      blocks.push(block.applyMatrix4(matrix));
    }
  }
  const tread = mergeGeometries(blocks)!;
  blocks.forEach((b) => b.dispose());

  wheelGeometry = { tire, tread };
  return wheelGeometry;
}

/**
 * Visual-only jeep, built from primitives in model space (see vehicle.config.ts).
 * It knows nothing about physics, so it can later be swapped for a GLB model.
 */
export class VehicleModel {
  readonly body = new THREE.Group();
  /** One group per physics wheel, in the same order as VEHICLE_CONFIG.wheelMounts. */
  readonly wheels: THREE.Group[] = [];
  /** Hidden in the first-person view so the camera isn't inside the driver's head. */
  readonly driver = new THREE.Group();
  private readonly steeringWheel = new THREE.Group();
  private readonly m = createMaterials();

  constructor() {
    this.buildBody();
    this.buildFront();
    this.buildRear();
    this.buildSides();
    this.buildCabin();
    this.buildInterior();
    this.buildDriver();
    VEHICLE_CONFIG.wheelMounts.forEach((mount) => this.wheels.push(this.createWheel(Math.sign(mount.x))));

    // ~100 small parts would cost ~200 draw calls a frame (colour + shadow pass).
    // Bake them into one mesh per material; moving parts stay separate.
    mergeByMaterial(this.body, new Set([this.driver, this.steeringWheel]));
    mergeByMaterial(this.driver, new Set());
    mergeByMaterial(this.steeringWheel, new Set());
    for (const wheel of this.wheels) mergeByMaterial(wheel, new Set());
  }

  /** @param input smoothed steering in [-1, 1], positive = left */
  setSteering(input: number) {
    this.steeringWheel.rotation.z = input * 2.2;
  }

  // ---------------------------------------------------------------- body

  private buildBody() {
    const { paint, plastic } = this.m;
    this.rbox([1.74, 0.55, 4.3], [0, 1.05, -0.05], paint, 0.06); // lower tub, narrow to clear the tires
    this.rbox([2.12, 0.38, 4.7], [0, 1.46, -0.05], paint, 0.09); // upper body / hood / belt line
    this.rbox([1.4, 0.07, 1.45], [0, 1.67, -1.6], paint, 0.03); // hood bulge
    for (const side of [-1, 1]) {
      this.rbox([0.28, 0.03, 0.55], [side * 0.5, 1.665, -1.72], plastic, 0.012); // hood vent
      for (let i = 0; i < 4; i++) this.box([0.22, 0.012, 0.035], [side * 0.5, 1.682, -1.92 + i * 0.13], paint);
    }
    // Fender flares: chunky solid arches over each wheel.
    const arch = new THREE.Shape();
    const a0 = THREE.MathUtils.degToRad(12), a1 = THREE.MathUtils.degToRad(168);
    arch.absarc(0, 0, 0.84, a0, a1, false);
    arch.absarc(0, 0, 0.71, a1, a0, true);
    const flare = new THREE.ExtrudeGeometry(arch, { depth: 0.44, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 2, curveSegments: 24 })
      .rotateY(Math.PI / 2)
      .translate(-0.22, 0, 0);
    for (const mount of VEHICLE_CONFIG.wheelMounts) {
      this.mesh(flare, plastic, [Math.sign(mount.x) * 1.2, VEHICLE_CONFIG.wheel.radius, mount.z]);
    }
  }

  private buildFront() {
    const { paint, plastic, chrome, headlight, amber } = this.m;
    this.rbox([1.56, 0.5, 0.1], [0, 1.32, -2.42], paint, 0.035); // grille panel
    for (let i = 0; i < 6; i++) this.rbox([0.075, 0.34, 0.04], [(i - 2.5) * 0.13, 1.34, -2.475], plastic, 0.02);

    const ring = new THREE.TorusGeometry(0.15, 0.035, 10, 28);
    const lens = new THREE.CylinderGeometry(0.14, 0.14, 0.05, 28).rotateX(Math.PI / 2);
    const fog = new THREE.CylinderGeometry(0.07, 0.07, 0.05, 20).rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      this.mesh(ring, chrome, [side * 0.58, 1.33, -2.48]);
      this.mesh(lens, headlight, [side * 0.58, 1.33, -2.465]);
      this.rbox([0.14, 0.07, 0.04], [side * 0.86, 1.4, -2.43], amber, 0.015); // indicator
      this.rbox([0.1, 0.15, 0.13], [side * 0.62, 0.9, -2.66], paint, 0.03); // tow hook
      this.mesh(fog, headlight, [side * 0.92, 0.9, -2.62]);
    }
    this.rbox([2.36, 0.26, 0.32], [0, 0.9, -2.45], plastic, 0.05); // bumper
    this.rbox([1.3, 0.1, 0.5], [0, 0.72, -2.2], plastic, 0.02); // skid plate
  }

  private buildRear() {
    const { paint, plastic, taillight, chrome } = this.m;
    this.rbox([2.3, 0.24, 0.3], [0, 0.9, 2.35], plastic, 0.05); // bumper
    for (const side of [-1, 1]) this.rbox([0.13, 0.32, 0.05], [side * 0.93, 1.42, 2.33], taillight, 0.02);
    this.rbox([0.5, 0.06, 0.06], [0, 1.25, 2.32], chrome, 0.02); // tailgate handle

    // Spare wheel on the tailgate
    const spare = this.createWheel(1);
    spare.rotation.y = -Math.PI / 2; // axle along Z, rim facing backwards
    spare.position.set(0, 1.5, 2.6);
    spare.scale.setScalar(0.9);
    this.body.add(spare);
    this.rbox([0.3, 0.3, 0.12], [0, 1.5, 2.36], plastic, 0.03); // carrier bracket
    this.rbox([0.5, 0.05, 0.05], [0, 1.62, 2.31], paint, 0.02);
  }

  private buildSides() {
    const { plastic } = this.m;
    for (const side of [-1, 1]) {
      this.rbox([0.18, 0.12, 1.5], [side * 0.93, 0.75, 0], plastic, 0.03); // rock slider
      for (const z of DOOR_SEAMS) {
        this.box([0.01, 0.34, 0.016], [side * 1.061, 1.46, z], plastic);
        this.box([0.01, 0.5, 0.016], [side * 0.871, 1.05, z], plastic);
      }
      for (const z of [0.38, 1.18]) this.rbox([0.03, 0.05, 0.18], [side * 1.07, 1.56, z], plastic, 0.012); // door handles
      this.box([0.2, 0.04, 0.06], [side * 1.12, 1.76, -0.6], plastic); // mirror arm
      this.rbox([0.07, 0.19, 0.26], [side * 1.24, 1.84, -0.6], plastic, 0.03); // mirror
    }
  }

  private buildCabin() {
    const { paint, plastic, glass } = this.m;
    const [bz, by] = WINDSHIELD.bottom;
    const [tz, ty] = WINDSHIELD.top;

    // Glass "core" with a raked windshield, then red pillars and roof on top.
    this.prism([[bz, by], [tz, ty], [2.18, ty], [2.18, by]], 1.94, glass).castShadow = false;
    this.rbox([2.04, 0.14, 2.72], [0, 2.48, 0.86], paint, 0.05); // hardtop roof

    const rake = Math.atan2(tz - bz, ty - by);
    const pillarLength = Math.hypot(tz - bz, ty - by);
    for (const side of [-1, 1]) {
      const pillar = this.rbox([0.09, pillarLength, 0.11], [side * 0.975, (by + ty) / 2, (bz + tz) / 2], paint, 0.03);
      pillar.rotation.x = rake;
      for (const z of [0.62, 1.42]) this.rbox([0.09, 0.8, 0.14], [side * 0.975, 2.03, z], paint, 0.03);
      this.rbox([0.09, 0.8, 0.22], [side * 0.975, 2.03, 2.1], paint, 0.03); // rear corner
    }
    this.rbox([1.98, 0.08, 0.1], [0, 2.39, -0.47], paint, 0.03); // windshield header
    this.box([1.96, 0.06, 0.16], [0, 1.67, -0.84], plastic); // cowl
    this.rbox([1.98, 0.1, 0.06], [0, 1.69, 2.18], paint, 0.02); // rear window sill
  }

  private buildInterior() {
    const { interior, plastic } = this.m;
    this.box([1.9, 0.02, 2.62], [0, 2.4, 0.86], interior); // headliner under the roof
    this.rbox([1.84, 0.22, 0.32], [0, 1.78, -0.56], interior, 0.06); // dashboard
    for (const side of [-1, 1]) {
      this.rbox([0.55, 0.14, 0.55], [side * 0.45, 1.74, 0.32], interior, 0.05); // seat
      this.rbox([0.55, 0.62, 0.12], [side * 0.45, 2.0, 0.62], interior, 0.05); // backrest
    }
    this.rbox([1.6, 0.14, 0.5], [0, 1.74, 1.5], interior, 0.05); // rear bench
    this.rbox([1.6, 0.55, 0.12], [0, 1.98, 1.78], interior, 0.05);

    // Steering wheel: an outer group for the column tilt, the inner one spins.
    const column = new THREE.Group();
    column.position.set(-0.45, 1.98, -0.3);
    column.rotation.x = -0.45;
    this.body.add(column);
    column.add(this.steeringWheel);
    this.mesh(new THREE.TorusGeometry(0.17, 0.024, 8, 28), plastic, [0, 0, 0], this.steeringWheel);
    this.mesh(new THREE.BoxGeometry(0.32, 0.035, 0.02), plastic, [0, 0, 0], this.steeringWheel);
    this.mesh(new THREE.BoxGeometry(0.035, 0.17, 0.02), plastic, [0, -0.085, 0], this.steeringWheel);
    this.mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 8).rotateX(Math.PI / 2), plastic, [0, 0, -0.16], column);
  }

  private buildDriver() {
    const { shirt, skin, hair } = this.m;
    this.driver.position.set(-0.45, 0, 0.32);
    this.body.add(this.driver);
    const add = (size: V3, pos: V3, material: THREE.Material, radius = 0.04) =>
      this.rbox(size, pos, material, radius, this.driver);

    add([0.44, 0.38, 0.26], [0, 2.0, 0.05], shirt, 0.08); // torso
    add([0.09, 0.09, 0.56], [-0.2, 2.03, -0.28], shirt); // arms reaching to the wheel
    add([0.09, 0.09, 0.56], [0.2, 2.03, -0.28], shirt);
    add([0.08, 0.08, 0.08], [-0.15, 2.0, -0.57], skin); // hands
    add([0.08, 0.08, 0.08], [0.15, 2.0, -0.57], skin);
    this.mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.07, 10), skin, [0, 2.22, 0.03], this.driver); // neck
    this.mesh(new THREE.SphereGeometry(0.115, 20, 14), skin, [0, 2.29, 0.02], this.driver);
    this.mesh(new THREE.SphereGeometry(0.12, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, [0, 2.305, 0.035], this.driver);
  }

  // ---------------------------------------------------------------- wheels

  /** @param side -1 for a left wheel, +1 for a right wheel (rim faces outward) */
  private createWheel(side: number): THREE.Group {
    const { rubber, rim, rimDark, chrome } = this.m;
    const { tire, tread } = getWheelGeometry();
    const wheel = new THREE.Group();
    this.mesh(tire, rubber, [0, 0, 0], wheel);
    this.mesh(tread, rubber, [0, 0, 0], wheel);

    this.mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.4, 24, 1, true).rotateZ(Math.PI / 2), rimDark, [0, 0, 0], wheel); // barrel
    this.mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.03, 24).rotateZ(Math.PI / 2), rimDark, [side * 0.12, 0, 0], wheel); // inner face
    this.mesh(new THREE.TorusGeometry(0.335, 0.03, 8, 32).rotateY(Math.PI / 2), rim, [side * 0.2, 0, 0], wheel); // beadlock ring
    for (let i = 0; i < 3; i++) {
      const spoke = this.mesh(new THREE.BoxGeometry(0.06, 0.62, 0.11), rim, [side * 0.16, 0, 0], wheel);
      spoke.rotation.x = (i / 3) * Math.PI; // three bars = six spokes
    }
    this.mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.08, 16).rotateZ(Math.PI / 2), rim, [side * 0.18, 0, 0], wheel); // hub
    this.mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12).rotateZ(Math.PI / 2), chrome, [side * 0.225, 0, 0], wheel); // cap
    return wheel;
  }

  // ---------------------------------------------------------------- helpers

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, position: V3, parent: THREE.Object3D = this.body) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private box(size: V3, position: V3, material: THREE.Material, parent?: THREE.Object3D) {
    return this.mesh(new THREE.BoxGeometry(...size), material, position, parent);
  }

  private rbox(size: V3, position: V3, material: THREE.Material, radius: number, parent?: THREE.Object3D) {
    const r = Math.min(radius, Math.min(...size) / 2 - 1e-3);
    return this.mesh(new RoundedBoxGeometry(size[0], size[1], size[2], 3, r), material, position, parent);
  }

  /** Extrudes a side profile of (z, y) points across the jeep's width. */
  private prism(profile: [number, number][], width: number, material: THREE.Material) {
    const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(-z, y)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false })
      .rotateY(Math.PI / 2)
      .translate(-width / 2, 0, 0);
    return this.mesh(geometry, material, [0, 0, 0]);
  }
}


/**
 * Replaces all meshes under `root` (except inside `keep` subtrees) with one
 * merged mesh per material, with every part's transform baked in.
 */
function mergeByMaterial(root: THREE.Object3D, keep: Set<THREE.Object3D>) {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const parts: THREE.Mesh[] = [];
  const visit = (object: THREE.Object3D) => {
    for (const child of object.children) {
      if (keep.has(child)) continue;
      if ((child as THREE.Mesh).isMesh) parts.push(child as THREE.Mesh);
      visit(child);
    }
  };
  visit(root);

  for (const part of parts) {
    const material = part.material as THREE.Material;
    let geometry = part.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, part.matrixWorld));
    if (geometry.index) geometry = geometry.toNonIndexed();
    // Keep only what every part has, so the merge is valid.
    for (const name of Object.keys(geometry.attributes)) if (name !== "position" && name !== "normal" && name !== "uv") geometry.deleteAttribute(name);
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    if (!geometry.attributes.uv) geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2));
    geometry.clearGroups();
    let list = buckets.get(material);
    if (!list) buckets.set(material, (list = []));
    list.push(geometry);
  }
  for (const part of parts) part.removeFromParent();
  // Drop groups left empty by the merge.
  for (const child of [...root.children]) if (!keep.has(child) && child.type === "Group" && child.children.length === 0) child.removeFromParent();

  for (const [material, geometries] of buckets) {
    const merged = mergeGeometries(geometries);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}
