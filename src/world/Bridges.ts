import * as CANNON from "cannon-es";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GROUP } from "../core/collision";
import type { PhysicsWorld } from "../core/PhysicsWorld";
import { createRandom } from "../utils/random";
import type { WorldGen } from "./gen/WorldGen";

const DECK_WIDTH = 5.6;
const PLANK_GAP = 0.46;
const UP = new THREE.Vector3(0, 1, 0);

/** Procedural weathered-wood texture: long grain, knots and darker plank edges. */
function createWoodTexture(): THREE.Texture {
  const random = createRandom(301);
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#7a5a3c";
  ctx.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 220; i++) {
    const x = random() * 128;
    const shade = 80 + random() * 70;
    ctx.strokeStyle = `rgba(${shade},${shade * 0.74},${shade * 0.5},0.45)`;
    ctx.lineWidth = 0.5 + random() * 1.8;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    for (let y = 0; y <= 512; y += 32) ctx.lineTo(x + Math.sin(y * 0.02 + i) * 2.5, y);
    ctx.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const x = random() * 128, y = random() * 512;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 6);
    g.addColorStop(0, "rgba(40,26,14,0.9)");
    g.addColorStop(1, "rgba(40,26,14,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - 8, y - 8, 16, 16);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

interface PathPoint {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

/**
 * Wooden plank bridges over every gorge and gap on the road: rickety planks,
 * stringers, rope rails on posts and trestle legs where the ground is close.
 * Each deck segment and rail is a static physics box.
 */
export function createBridges(gen: WorldGen, physics: PhysicsWorld): THREE.Group {
  const group = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ map: createWoodTexture(), roughness: 0.88, color: 0xd8c8b0 });
  const darkWood = new THREE.MeshStandardMaterial({ map: wood.map, roughness: 0.9, color: 0x8a7258 });
  const rope = new THREE.MeshStandardMaterial({ color: 0xa48a60, roughness: 1 });
  const road = gen.road;
  const random = createRandom(gen.seed + 99);

  let i = 0;
  while (i < road.count - 1) {
    if (!road.isBridgeSegment(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < road.count - 1 && road.isBridgeSegment(j)) j++;
    group.add(buildBridge(gen, i, j, physics, wood, darkWood, rope, random));
    i = j + 1;
  }
  return group;
}

function frameAt(gen: WorldGen, d: number, from: number, to: number, out: PathPoint): PathPoint {
  const road = gen.road;
  let k = from;
  while (k < to - 1 && road.distance[k + 1] < d) k++;
  const len = road.distance[k + 1] - road.distance[k] || 1;
  const t = THREE.MathUtils.clamp((d - road.distance[k]) / len, 0, 1);
  out.position.set(
    road.xs[k] + (road.xs[k + 1] - road.xs[k]) * t,
    road.hs[k] + (road.hs[k + 1] - road.hs[k]) * t,
    road.zs[k] + (road.zs[k + 1] - road.zs[k]) * t,
  );
  const forward = new THREE.Vector3(road.xs[k + 1] - road.xs[k], road.hs[k + 1] - road.hs[k], road.zs[k + 1] - road.zs[k]).normalize();
  const right = new THREE.Vector3().crossVectors(UP, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, right);
  out.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward));
  return out;
}

function buildBridge(gen: WorldGen, from: number, to: number, physics: PhysicsWorld, wood: THREE.Material, darkWood: THREE.Material, rope: THREE.Material, random: () => number): THREE.Group {
  const road = gen.road;
  const group = new THREE.Group();
  const start = road.distance[from];
  const end = road.distance[to];
  const length = end - start;
  const frame: PathPoint = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  const matrix = new THREE.Matrix4();
  const offset = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const jitter = new THREE.Quaternion();
  const euler = new THREE.Euler();

  // Planks
  const plankCount = Math.floor(length / PLANK_GAP);
  const planks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wood, plankCount);
  const color = new THREE.Color();
  for (let p = 0; p < plankCount; p++) {
    frameAt(gen, start + (p + 0.5) * PLANK_GAP, from, to, frame);
    jitter.setFromEuler(euler.set((random() - 0.5) * 0.03, (random() - 0.5) * 0.05, (random() - 0.5) * 0.02));
    q.copy(frame.quaternion).multiply(jitter);
    offset.set((random() - 0.5) * 0.15, -0.07 + (random() - 0.5) * 0.03, 0).applyQuaternion(frame.quaternion);
    scale.set(DECK_WIDTH + (random() - 0.5) * 0.3, 0.12, PLANK_GAP * 0.86);
    planks.setMatrixAt(p, matrix.compose(frame.position.clone().add(offset), q, scale));
    const shade = 0.7 + random() * 0.45;
    planks.setColorAt(p, color.setRGB(shade, shade * 0.95, shade * 0.9));
  }
  planks.castShadow = true;
  planks.receiveShadow = true;
  planks.computeBoundingSphere();
  group.add(planks);

  // Stringers, posts and trestle legs, merged into one mesh.
  const beams: THREE.BufferGeometry[] = [];
  const ropes: THREE.BufferGeometry[] = [];
  const addBox = (sx: number, sy: number, sz: number, local: THREE.Vector3, f: PathPoint, target: THREE.BufferGeometry[]) => {
    const geometry = new THREE.BoxGeometry(sx, sy, sz);
    const pos = local.clone().applyQuaternion(f.quaternion).add(f.position);
    geometry.applyMatrix4(matrix.compose(pos, f.quaternion, scale.set(1, 1, 1)));
    target.push(geometry);
  };

  const segLen = 4;
  const segments = Math.max(1, Math.round(length / segLen));
  const postTops: THREE.Vector3[][] = [[], []];
  const railBases: THREE.Vector3[][] = [[], []];
  for (let s = 0; s <= segments; s++) {
    const d = start + (length * s) / segments;
    frameAt(gen, d, from, to, frame);
    if (s < segments) {
      const mid = start + (length * (s + 0.5)) / segments;
      const mf = frameAt(gen, mid, from, to, { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });
      for (const x of [-2.3, 0, 2.3]) addBox(0.26, 0.3, length / segments + 0.1, new THREE.Vector3(x, -0.3, 0), mf, beams);
      frameAt(gen, d, from, to, frame);
    }
    const endPost = s === 0 || s === segments;
    const postHeight = endPost ? 2.1 : 1.25;
    for (const [side, x] of [[0, -DECK_WIDTH / 2 - 0.12], [1, DECK_WIDTH / 2 + 0.12]] as const) {
      addBox(0.2, postHeight + 0.4, 0.2, new THREE.Vector3(x, postHeight / 2 - 0.3, 0), frame, beams);
      postTops[side].push(new THREE.Vector3(x, postHeight - 0.2, 0).applyQuaternion(frame.quaternion).add(frame.position));
      railBases[side].push(new THREE.Vector3(x, 0, 0).applyQuaternion(frame.quaternion).add(frame.position));
      // Trestle legs down to the ground where it isn't too deep.
      const legBase = new THREE.Vector3(x, -0.4, 0).applyQuaternion(frame.quaternion).add(frame.position);
      const ground = gen.baseHeight(legBase.x, legBase.z);
      const drop = legBase.y - ground;
      if (drop > 0.5 && drop < 16) {
        const leg = new THREE.CylinderGeometry(0.14, 0.18, drop + 0.6, 6);
        leg.translate(legBase.x, legBase.y - drop / 2 - 0.3, legBase.z);
        beams.push(leg);
      }
    }
  }
  addDeckPhysics(gen, physics, from, to, start, length, railBases);

  // Rope rails between post tops (two strands per side), with a slight sag.
  for (const tops of postTops) {
    for (let k = 0; k < tops.length - 1; k++) {
      for (const dy of [0, -0.55]) {
        const a = tops[k].clone().setY(tops[k].y + dy);
        const b = tops[k + 1].clone().setY(tops[k + 1].y + dy);
        const mid = a.clone().lerp(b, 0.5);
        mid.y -= 0.12;
        for (const [p0, p1] of [[a, mid], [mid, b]]) {
          const len = p0.distanceTo(p1);
          const cyl = new THREE.CylinderGeometry(0.035, 0.035, len, 5, 1, true);
          cyl.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, p1.clone().sub(p0).normalize()));
          cyl.translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2);
          ropes.push(cyl);
        }
      }
    }
  }
  const beamMesh = new THREE.Mesh(mergeGeometries(beams.map((g) => (g.index ? g.toNonIndexed() : g)))!, darkWood);
  beamMesh.castShadow = true;
  beamMesh.receiveShadow = true;
  group.add(beamMesh);
  if (ropes.length) {
    const ropeMesh = new THREE.Mesh(mergeGeometries(ropes.map((g) => (g.index ? g.toNonIndexed() : g)))!, rope);
    ropeMesh.castShadow = true;
    group.add(ropeMesh);
  }
  beams.forEach((g) => g.dispose());
  ropes.forEach((g) => g.dispose());
  return group;
}

/**
 * Deck physics, as one compound static body per bridge: short boxes spanning
 * exact chords of the centre line (so bends leave no gaps or ledges), plus
 * rail boxes running post to post.
 */
function addDeckPhysics(gen: WorldGen, physics: PhysicsWorld, from: number, to: number, start: number, length: number, railBases: THREE.Vector3[][]) {
  // The deck is ground (touched by the jeep's ground spheres); the rails are ordinary obstacles.
  const body = new CANNON.Body({ mass: 0, collisionFilterGroup: GROUP.DEFAULT | GROUP.GROUND });
  const origin = frameAt(gen, start, from, to, { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }).position.clone();
  body.position.set(origin.x, origin.y, origin.z);
  const pieces = Math.max(1, Math.round(length / 2));
  const a: PathPoint = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  const b: PathPoint = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  for (let k = 0; k < pieces; k++) {
    frameAt(gen, start + (length * k) / pieces, from, to, a);
    frameAt(gen, start + (length * (k + 1)) / pieces, from, to, b);
    addBoxBetween(body, origin, a.position, b.position, DECK_WIDTH / 2 + 0.25, 0.25, -0.26, 0.1, GROUP.GROUND);
  }
  for (const bases of railBases) {
    for (let k = 0; k < bases.length - 1; k++) addBoxBetween(body, origin, bases[k], bases[k + 1], 0.1, 0.5, 0.45, 0);
  }
  body.updateAABB();
  physics.addBody(body);
}

/** Adds a box from p0 to p1 (centre line) to a compound body; `yOffset` along its up axis, `extra` on each end. */
function addBoxBetween(body: CANNON.Body, origin: THREE.Vector3, p0: THREE.Vector3, p1: THREE.Vector3, halfWidth: number, halfHeight: number, yOffset: number, extra: number, group: number = GROUP.DEFAULT) {
  const forward = p1.clone().sub(p0);
  const len = forward.length();
  if (len < 1e-3) return;
  forward.divideScalar(len);
  const right = new THREE.Vector3().crossVectors(UP, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, right);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward));
  const center = p0.clone().add(p1).multiplyScalar(0.5).addScaledVector(up, yOffset).sub(origin);
  const box = new CANNON.Box(new CANNON.Vec3(halfWidth, halfHeight, len / 2 + extra));
  box.collisionFilterGroup = group;
  body.addShape(
    box,
    new CANNON.Vec3(center.x, center.y, center.z),
    new CANNON.Quaternion(q.x, q.y, q.z, q.w),
  );
}
