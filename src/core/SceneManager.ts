import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { GAME_CONFIG } from "../config/game.config";
import { QUALITY } from "../config/quality";

/**
 * Scene, sky and lighting. The sky is a physically based atmosphere, and the
 * same sky is baked into an environment map so PBR materials get realistic
 * ambient light and reflections.
 */
export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  private readonly sky = new Sky();
  private readonly sunDirection = new THREE.Vector3();

  constructor(renderer: THREE.WebGLRenderer) {
    const { sky, render } = GAME_CONFIG;
    this.scene.fog = new THREE.FogExp2(sky.fogColor, QUALITY.fogDensity);

    // Atmosphere
    this.sunDirection.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - sky.sunElevation), THREE.MathUtils.degToRad(sky.sunAzimuth));
    const uniforms = this.sky.material.uniforms;
    uniforms.turbidity.value = sky.turbidity;
    uniforms.rayleigh.value = sky.rayleigh;
    uniforms.mieCoefficient.value = sky.mieCoefficient;
    uniforms.mieDirectionalG.value = sky.mieDirectionalG;
    uniforms.sunPosition.value.copy(this.sunDirection);
    this.sky.scale.setScalar(3000);
    this.scene.add(this.sky);

    // Image-based lighting baked from the sky
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.material.uniforms = THREE.UniformsUtils.clone(this.sky.material.uniforms);
    envSky.scale.setScalar(3000);
    envScene.add(envSky);
    this.scene.environment = pmrem.fromScene(envScene).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    // Soft sky/ground bounce on top of the environment
    this.scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x5b5236, 0.45));

    // Sun: shadow box follows the player, so it can stay small and sharp
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(QUALITY.shadowMapSize, QUALITY.shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const cam = this.sun.shadow.camera;
    cam.left = -render.shadowArea;
    cam.right = render.shadowArea;
    cam.top = render.shadowArea;
    cam.bottom = -render.shadowArea;
    cam.near = 1;
    cam.far = 400;
    this.scene.add(this.sun, this.sun.target);
  }

  add(...objects: THREE.Object3D[]) {
    this.scene.add(...objects);
  }

  /** Keeps the sky around the camera and the sun's shadow box around the player. */
  update(camera: THREE.Camera, focus: THREE.Vector3) {
    this.sky.position.copy(camera.position);
    // Snap the shadow box to whole shadow-map texels so shadows don't shimmer while driving.
    const { shadowArea } = GAME_CONFIG.render;
    const texel = (shadowArea * 2) / QUALITY.shadowMapSize;
    this.sun.target.position.set(Math.round(focus.x / texel) * texel, Math.round(focus.y / texel) * texel, Math.round(focus.z / texel) * texel);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDirection, 200);
  }
}
