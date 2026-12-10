import * as THREE from "three";
import { QUALITY } from "../../config/quality";
import { WORLD_CONFIG } from "../../config/world.config";
import { createDirtTexture, createGrassTexture, createMacroNoise, createRockTexture, createSnowTexture } from "./textures";

export interface SurfaceTextures {
  grass: ReturnType<typeof createGrassTexture>;
  dirt: ReturnType<typeof createDirtTexture>;
  rock: ReturnType<typeof createRockTexture>;
  snow: ReturnType<typeof createSnowTexture>;
  noise: THREE.Texture;
}

export function createSurfaceTextures(): SurfaceTextures {
  return {
    grass: createGrassTexture(),
    dirt: createDirtTexture(),
    rock: createRockTexture(),
    snow: createSnowTexture(),
    noise: createMacroNoise(),
  };
}

/**
 * Splat-blended terrain: grass on gentle ground (darker under forest),
 * triplanar rock on steep faces, dirt on the road and bare slopes, sand at
 * the waterline and snow on the peaks. Two texture scales and a macro
 * noise hide repetition; detail normals fade out with distance.
 */
export function createTerrainMaterial(textures: SurfaceTextures): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      tGrass: { value: textures.grass.color },
      tGrassN: { value: textures.grass.normal },
      tDirt: { value: textures.dirt.color },
      tDirtN: { value: textures.dirt.normal },
      tRock: { value: textures.rock.color },
      tRockN: { value: textures.rock.normal },
      tSnow: { value: textures.snow.color },
      tNoise: { value: textures.noise },
      uSnowLine: { value: WORLD_CONFIG.snowLine },
      uWater: { value: WORLD_CONFIG.waterLevel },
    });

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec2 surf;
        varying vec2 vSurf;
        varying vec3 vWPos;
        varying vec3 vWNormal;`,
      )
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
        vSurf = surf;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D tGrass, tGrassN, tDirt, tDirtN, tRock, tRockN, tSnow, tNoise;
        uniform float uSnowLine, uWater;
        varying vec2 vSurf;
        varying vec3 vWPos;
        varying vec3 vWNormal;
        vec3 unpackN(vec4 t) { return t.xyz * 2.0 - 1.0; }`,
      )
      .replace(
        "#include <map_fragment>",
        `
        vec3 wn = normalize(vWNormal);
        vec2 wp = vWPos.xz;
        float macro = texture2D(tNoise, wp * 0.0021).r;
        float slope = 1.0 - wn.y;
        vec2 gUv = wp * 0.2;
        vec2 dUv = wp * 0.24;
        vec3 bw = pow(abs(wn), vec3(6.0));
        bw /= dot(bw, vec3(1.0));
        vec3 rp = vWPos * 0.085;
      #ifdef SIMPLE_TERRAIN
        // Phones: one lookup per layer, rock projected on its two steep axes, no detail normals.
        float macro2 = macro;
        vec3 grass = texture2D(tGrass, gUv).rgb;
        vec3 dirt = texture2D(tDirt, dUv).rgb;
        vec2 sideW = bw.xz / max(bw.x + bw.z, 1e-4);
        vec3 rock = texture2D(tRock, rp.zy).rgb * sideW.x + texture2D(tRock, rp.xy).rgb * sideW.y;
        vec3 grassN = vec3(0.0), dirtN = vec3(0.0), rockPert = vec3(0.0);
      #else
        float macro2 = texture2D(tNoise, wp * 0.012 + 0.37).r;
        vec3 grass = mix(texture2D(tGrass, gUv).rgb, texture2D(tGrass, wp * 0.043 + 0.5).rgb, 0.45);
        vec3 grassN = unpackN(texture2D(tGrassN, gUv));
        vec3 dirt = mix(texture2D(tDirt, dUv).rgb, texture2D(tDirt, wp * 0.061 + 0.21).rgb, 0.35);
        vec3 dirtN = unpackN(texture2D(tDirtN, dUv));
        vec3 rock = texture2D(tRock, rp.zy).rgb * bw.x + texture2D(tRock, rp.xz).rgb * bw.y + texture2D(tRock, rp.xy).rgb * bw.z;
        vec3 rnx = unpackN(texture2D(tRockN, rp.zy));
        vec3 rny = unpackN(texture2D(tRockN, rp.xz));
        vec3 rnz = unpackN(texture2D(tRockN, rp.xy));
        vec3 rockPert = vec3(0.0, rnx.y, rnx.x) * bw.x + vec3(rny.x, 0.0, rny.y) * bw.y + vec3(rnz.x, rnz.y, 0.0) * bw.z;
      #endif
        grass *= mix(vec3(0.9, 1.0, 0.86), vec3(1.2, 1.07, 0.74), smoothstep(0.42, 0.78, macro));
        grass *= mix(1.06, 0.82, macro2);
        grass = mix(grass, grass * vec3(0.6, 0.66, 0.52) + vec3(0.035, 0.026, 0.014), vSurf.y * 0.85);
        rock *= mix(0.82, 1.12, macro2);

        vec3 snow = texture2D(tSnow, wp * 0.15).rgb;

        float rockW = smoothstep(0.3, 0.46, slope + (macro - 0.5) * 0.2);
        float snowW = smoothstep(uSnowLine - 12.0, uSnowLine + 18.0, vWPos.y + (macro - 0.5) * 70.0) * (1.0 - smoothstep(0.5, 0.72, slope));
        float sandW = 1.0 - smoothstep(uWater + 0.4, uWater + 2.2, vWPos.y);
        float bareW = smoothstep(0.17, 0.3, slope + (macro2 - 0.5) * 0.15) * (1.0 - rockW) * 0.75;
        float roadW = max(vSurf.x, 0.0);
        float skirtW = clamp(-vSurf.x, 0.0, 1.0);

        vec3 col = grass;
        vec3 pert = vec3(grassN.x, 0.0, grassN.y) * 0.4;
        float dirtW = max(sandW, bareW);
        col = mix(col, dirt * vec3(1.05, 1.0, 0.9), dirtW);
        pert = mix(pert, vec3(dirtN.x, 0.0, dirtN.y), dirtW);
        col = mix(col, rock, rockW);
        pert = mix(pert, rockPert * 1.3, rockW);
        col = mix(col, dirt * vec3(1.02, 0.98, 0.94), roadW);
        pert = mix(pert, vec3(dirtN.x, 0.0, dirtN.y) * 0.8, roadW);
        col = mix(col, snow, snowW);
        col = mix(col, rock * 0.55, smoothstep(0.0, 0.3, skirtW));
        pert *= 1.0 - snowW * 0.7;
        pert *= 1.0 - smoothstep(50.0, 220.0, length(vWPos - cameraPosition));
        vec3 terrainN = normalize(wn + pert);
        float terrainRough = mix(mix(0.93, 0.98, roadW), 0.5, snowW);
        diffuseColor.rgb *= col;`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = roughness * terrainRough;")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = normalize((viewMatrix * vec4(terrainN, 0.0)).xyz);`,
      );
  };
  if (QUALITY.simpleTerrain) material.defines = { SIMPLE_TERRAIN: "" };
  material.customProgramCacheKey = () => (QUALITY.simpleTerrain ? "terrain-v1-simple" : "terrain-v1");
  return material;
}
