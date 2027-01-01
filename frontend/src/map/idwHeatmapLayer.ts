import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl';
import {
  buildCorridorMaskGrid,
  buildRampLut256,
  computePaddedCorridorBounds,
  METRIC_MAX_VALUE,
  sampleRampRGBA,
  type CorridorBounds,
} from './corridorMath';
import { computeHeatmapRiskGrid } from '../domain/riskEngine';
import type { CorridorHeatmap, HeatmapMetric, RouteOption, ThemeMode } from '../types/api';

const MAX_SHADER_STATIONS = 160;
const MASK_W = 192;
const MASK_H = 120;

export interface HeatmapRenderData {
  bounds: CorridorBounds;
  stationLon: Float32Array;
  stationLat: Float32Array;
  stationCount: number;
  hours: number;
  mask: Uint8Array;
  windGrid: Float32Array;
  rainGrid: Float32Array;
  snowGrid: Float32Array;
  riskGrid: Float32Array;
}

export function prepareHeatmapData(
  heatmap: CorridorHeatmap,
  routes: RouteOption[],
  loadWeightLb: number
): HeatmapRenderData {
  const nRaw = heatmap.stations.lon.length;
  const n = Math.min(nRaw, MAX_SHADER_STATIONS);
  const hours = heatmap.hours;
  const bounds = computePaddedCorridorBounds(routes, heatmap.bounds, 48);
  const mask = buildCorridorMaskGrid(routes, bounds, MASK_W, MASK_H, 28, 46);

  const stationLon = new Float32Array(n);
  const stationLat = new Float32Array(n);
  const windGrid = new Float32Array(n * hours);
  const rainGrid = new Float32Array(n * hours);
  const snowGrid = new Float32Array(n * hours);

  for (let i = 0; i < n; i++) {
    stationLon[i] = heatmap.stations.lon[i];
    stationLat[i] = heatmap.stations.lat[i];
    const wArr = heatmap.stations.wind_mph[i] ?? [];
    const rArr = heatmap.stations.rain_in_hr[i] ?? [];
    const sArr = heatmap.stations.snow_in_hr[i] ?? [];
    const off = i * hours;
    for (let h = 0; h < hours; h++) {
      windGrid[off + h] = Math.max(0, wArr[h] ?? 0);
      rainGrid[off + h] = Math.max(0, rArr[h] ?? 0);
      snowGrid[off + h] = Math.max(0, sArr[h] ?? 0);
    }
  }

  const fullRisk = computeHeatmapRiskGrid(heatmap, loadWeightLb);
  const riskGrid = nRaw <= MAX_SHADER_STATIONS ? fullRisk : fullRisk.subarray(0, n * hours);

  return {
    bounds,
    stationLon,
    stationLat,
    stationCount: n,
    hours,
    mask,
    windGrid,
    rainGrid,
    snowGrid,
    riskGrid,
  };
}

function packMetricTexture(grid: Float32Array, stationCount: number, hours: number, metric: HeatmapMetric): Uint8Array {
  const maxVal = METRIC_MAX_VALUE[metric];
  // Texture layout: width = stationCount, height = hours (RGBA8 so universally supported everywhere!)
  const tex = new Uint8Array(Math.max(1, stationCount) * Math.max(1, hours) * 4);
  for (let s = 0; s < stationCount; s++) {
    const off = s * hours;
    for (let h = 0; h < hours; h++) {
      const norm = Math.max(0, Math.min(1, grid[off + h] / maxVal));
      const byte = Math.round(norm * 255);
      const px = (h * stationCount + s) * 4;
      tex[px] = byte;
      tex[px + 1] = byte;
      tex[px + 2] = byte;
      tex[px + 3] = 255;
    }
  }
  return tex;
}

function lngToMercX(lng: number): number {
  return (lng + 180) / 360;
}

function latToMercY(lat: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
uniform mat4 u_matrix;
uniform vec4 u_mercBounds; // minX, minY(top), maxX, maxY(bottom)

void main() {
  v_uv = a_pos;
  float mx = mix(u_mercBounds.x, u_mercBounds.z, a_pos.x);
  float my = mix(u_mercBounds.y, u_mercBounds.w, a_pos.y);
  gl_Position = u_matrix * vec4(mx, my, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_maskTex;
uniform sampler2D u_dataTex;
uniform sampler2D u_lutTex;
uniform int u_stationCount;
uniform int u_hours;
uniform float u_timeMix;
uniform vec4 u_geoBounds; // minLon, maxLat, maxLon, minLat
uniform float u_lonScale; // miles per deg lon at midLat
uniform vec2 u_stations[${MAX_SHADER_STATIONS}];

void main() {
  float maskAlpha = texture(u_maskTex, v_uv).r;
  if (maskAlpha < 0.01 || u_stationCount <= 0) {
    discard;
  }

  float lon = mix(u_geoBounds.x, u_geoBounds.z, v_uv.x);
  float lat = mix(u_geoBounds.y, u_geoBounds.w, v_uv.y);

  float tClamped = clamp(u_timeMix, 0.0, float(u_hours - 1));
  float h0 = floor(tClamped);
  float h1 = min(float(u_hours - 1), h0 + 1.0);
  float f = tClamped - h0;
  float row0 = (h0 + 0.5) / float(u_hours);
  float row1 = (h1 + 0.5) / float(u_hours);

  float wSum = 0.0;
  float vSum = 0.0;
  float epsSq = 64.0;      // 8 mi smoothing kernel
  float maxDistSq = 4900.0; // 70 mi cutoff radius

  for (int i = 0; i < ${MAX_SHADER_STATIONS}; i++) {
    if (i >= u_stationCount) break;
    vec2 s = u_stations[i];
    float dx = (lon - s.x) * u_lonScale;
    float dy = (lat - s.y) * 69.0467;
    float d2 = dx * dx + dy * dy;
    if (d2 > maxDistSq) continue;

    float w = 1.0 / pow(d2 + epsSq, 1.25);
    float u = (float(i) + 0.5) / float(u_stationCount);
    float val0 = texture(u_dataTex, vec2(u, row0)).r;
    float val1 = texture(u_dataTex, vec2(u, row1)).r;
    float val = mix(val0, val1, f);

    wSum += w;
    vSum += w * val;
  }

  if (wSum < 1e-7) {
    discard;
  }

  float normVal = clamp(vSum / wSum, 0.0, 1.0);
  vec4 color = texture(u_lutTex, vec2(normVal, 0.5));
  float alpha = color.a * maskAlpha * 0.88;
  if (alpha < 0.008) {
    discard;
  }
  fragColor = vec4(color.rgb * alpha, alpha);
}
`;

/**
 * Controller for the WebGL2 IDW CustomLayerInterface.
 * Exposes O(1) uniform scrubbing (`setTime`) with zero React re-renders!
 */
export class IdwWebGLController {
  public readonly id = 'spotter-corridor-idw-layer';
  private map: MapLibreMap | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private maskTex: WebGLTexture | null = null;
  private dataTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private data: HeatmapRenderData | null = null;
  private metric: HeatmapMetric = 'risk';
  private theme: ThemeMode = 'light';
  private timeHour = 0;
  private dirtyData = true;
  private dirtyMask = true;
  private dirtyLut = true;
  public failed = false;

  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('[IDW Shader] compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  public createLayer(): CustomLayerInterface {
    const self = this;
    return {
      id: self.id,
      type: 'custom',
      renderingMode: '2d',
      onAdd(map, glRaw) {
        self.map = map;
        const isWebGL2 =
          typeof WebGL2RenderingContext !== 'undefined' &&
          glRaw instanceof WebGL2RenderingContext;
        if (!isWebGL2) {
          self.failed = true;
          return;
        }
        const gl = glRaw as WebGL2RenderingContext;
        self.gl = gl;

        const vs = self.compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
        const fs = self.compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
        if (!vs || !fs) {
          self.failed = true;
          return;
        }

        const prog = gl.createProgram();
        if (!prog) {
          self.failed = true;
          return;
        }
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          console.warn('[IDW Shader] link error:', gl.getProgramInfoLog(prog));
          self.failed = true;
          return;
        }
        self.program = prog;
        gl.deleteShader(vs);
        gl.deleteShader(fs);

        // Full quad in UV space [0..1]
        const quad = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
        const vao = gl.createVertexArray();
        const vbo = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
        const posLoc = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);
        self.vao = vao;

        self.uniforms = {
          u_matrix: gl.getUniformLocation(prog, 'u_matrix'),
          u_mercBounds: gl.getUniformLocation(prog, 'u_mercBounds'),
          u_geoBounds: gl.getUniformLocation(prog, 'u_geoBounds'),
          u_maskTex: gl.getUniformLocation(prog, 'u_maskTex'),
          u_dataTex: gl.getUniformLocation(prog, 'u_dataTex'),
          u_lutTex: gl.getUniformLocation(prog, 'u_lutTex'),
          u_stationCount: gl.getUniformLocation(prog, 'u_stationCount'),
          u_hours: gl.getUniformLocation(prog, 'u_hours'),
          u_timeMix: gl.getUniformLocation(prog, 'u_timeMix'),
          u_lonScale: gl.getUniformLocation(prog, 'u_lonScale'),
          u_stations: gl.getUniformLocation(prog, 'u_stations[0]'),
        };

        self.maskTex = gl.createTexture();
        self.dataTex = gl.createTexture();
        self.lutTex = gl.createTexture();
        self.dirtyMask = true;
        self.dirtyData = true;
        self.dirtyLut = true;
      },
      render(_glRaw, args: any) {
        if (self.failed || !self.gl || !self.program || !self.vao || !self.data) return;
        const gl = self.gl;
        const data = self.data;
        if (data.stationCount === 0) return;

        // Handle both MapLibre v5 mat4 or CustomRenderMethodInput object cleanly
        const matrix: Float32Array | number[] =
          args && args.defaultProjectionData && args.defaultProjectionData.mainMatrix
            ? args.defaultProjectionData.mainMatrix
            : args;
        if (!matrix || matrix.length < 16) return;

        gl.useProgram(self.program);

        // Upload mask texture if dirty
        if (self.dirtyMask && self.maskTex) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, self.maskTex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.R8,
            MASK_W,
            MASK_H,
            0,
            gl.RED,
            gl.UNSIGNED_BYTE,
            data.mask
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          self.dirtyMask = false;
        }

        // Upload metric data texture if dirty
        if (self.dirtyData && self.dataTex) {
          const grid =
            self.metric === 'risk'
              ? data.riskGrid
              : self.metric === 'wind'
              ? data.windGrid
              : self.metric === 'rain'
              ? data.rainGrid
              : data.snowGrid;
          const packed = packMetricTexture(grid, data.stationCount, data.hours, self.metric);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, self.dataTex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            data.stationCount,
            data.hours,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            packed
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          self.dirtyData = false;
        }

        // Upload LUT color ramp texture if dirty
        if (self.dirtyLut && self.lutTex) {
          const lut = buildRampLut256(self.metric, self.theme);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, self.lutTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          self.dirtyLut = false;
        }

        // Bind textures
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, self.maskTex);
        gl.uniform1i(self.uniforms.u_maskTex, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, self.dataTex);
        gl.uniform1i(self.uniforms.u_dataTex, 1);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, self.lutTex);
        gl.uniform1i(self.uniforms.u_lutTex, 2);

        const b = data.bounds;
        gl.uniformMatrix4fv(self.uniforms.u_matrix, false, matrix);
        gl.uniform4f(
          self.uniforms.u_mercBounds,
          lngToMercX(b.minLon),
          latToMercY(b.maxLat),
          lngToMercX(b.maxLon),
          latToMercY(b.minLat)
        );
        gl.uniform4f(self.uniforms.u_geoBounds, b.minLon, b.maxLat, b.maxLon, b.minLat);

        const midLat = (b.minLat + b.maxLat) / 2;
        const lonScale = Math.max(10, Math.cos((midLat * Math.PI) / 180) * 69.0467);
        gl.uniform1f(self.uniforms.u_lonScale, lonScale);
        gl.uniform1i(self.uniforms.u_stationCount, data.stationCount);
        gl.uniform1i(self.uniforms.u_hours, data.hours);
        gl.uniform1f(self.uniforms.u_timeMix, self.timeHour);

        const stFlat = new Float32Array(MAX_SHADER_STATIONS * 2);
        for (let i = 0; i < data.stationCount; i++) {
          stFlat[i * 2] = data.stationLon[i];
          stFlat[i * 2 + 1] = data.stationLat[i];
        }
        gl.uniform2fv(self.uniforms.u_stations, stFlat);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(self.vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      },
      onRemove() {
        const gl = self.gl;
        if (gl) {
          if (self.maskTex) gl.deleteTexture(self.maskTex);
          if (self.dataTex) gl.deleteTexture(self.dataTex);
          if (self.lutTex) gl.deleteTexture(self.lutTex);
          if (self.vao) gl.deleteVertexArray(self.vao);
          if (self.program) gl.deleteProgram(self.program);
        }
        self.map = null;
        self.gl = null;
      },
    };
  }

  public setData(data: HeatmapRenderData) {
    this.data = data;
    this.dirtyMask = true;
    this.dirtyData = true;
    this.map?.triggerRepaint();
  }

  public updateRiskGrid(riskGrid: Float32Array) {
    if (!this.data) return;
    this.data.riskGrid = riskGrid;
    if (this.metric === 'risk') {
      this.dirtyData = true;
      this.map?.triggerRepaint();
    }
  }

  public setMetric(metric: HeatmapMetric) {
    if (this.metric === metric) return;
    this.metric = metric;
    this.dirtyData = true;
    this.dirtyLut = true;
    this.map?.triggerRepaint();
  }

  public setTheme(theme: ThemeMode) {
    if (this.theme === theme) return;
    this.theme = theme;
    this.dirtyLut = true;
    this.map?.triggerRepaint();
  }

  public setTime(hour: number) {
    this.timeHour = hour;
    this.map?.triggerRepaint();
  }
}

/**
 * Ultra-fast CPU CanvasSource IDW fallback (precomputed sparse neighbor weights!)
 * Produces an identical feathered continuous corridor heat swath if WebGL2 shader fails.
 */
export class IdwCanvasFallback {
  public readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly width = 200;
  private readonly height = 128;
  private readonly imgData: ImageData;
  private data: HeatmapRenderData | null = null;
  private metric: HeatmapMetric = 'risk';
  private theme: ThemeMode = 'light';
  private timeHour = 0;

  // Sparse precomputed weights per active pixel inside mask
  private activePixels: Int32Array = new Int32Array(0);
  private neighborIdx: Int32Array = new Int32Array(0);
  private neighborW: Float32Array = new Float32Array(0);
  private readonly K = 6;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not create 2D context for heatmap fallback');
    this.ctx = ctx;
    this.imgData = ctx.createImageData(this.width, this.height);
  }

  public getCoordinates(): [[number, number], [number, number], [number, number], [number, number]] {
    const b = this.data?.bounds ?? { minLon: -112.5, minLat: 38.5, maxLon: -104, maxLat: 42.3 };
    return [
      [b.minLon, b.maxLat],
      [b.maxLon, b.maxLat],
      [b.maxLon, b.minLat],
      [b.minLon, b.minLat],
    ];
  }

  public setData(data: HeatmapRenderData) {
    this.data = data;
    const midLat = (data.bounds.minLat + data.bounds.maxLat) / 2;
    const lonScale = Math.max(10, Math.cos((midLat * Math.PI) / 180) * 69.0467);
    const n = data.stationCount;
    const K = Math.min(this.K, n);

    const active: number[] = [];
    const indices: number[] = [];
    const weights: number[] = [];
    const bestD = new Float32Array(K);
    const bestI = new Int32Array(K);

    for (let y = 0; y < this.height; y++) {
      const my = Math.min(MASK_H - 1, Math.round((y / (this.height - 1)) * (MASK_H - 1)));
      const lat = data.bounds.maxLat - (y / (this.height - 1)) * (data.bounds.maxLat - data.bounds.minLat);
      for (let x = 0; x < this.width; x++) {
        const mx = Math.min(MASK_W - 1, Math.round((x / (this.width - 1)) * (MASK_W - 1)));
        const mAlpha = data.mask[my * MASK_W + mx];
        if (mAlpha < 3) continue;

        const lon = data.bounds.minLon + (x / (this.width - 1)) * (data.bounds.maxLon - data.bounds.minLon);
        bestD.fill(4900);
        bestI.fill(-1);

        for (let s = 0; s < n; s++) {
          const dx = (lon - data.stationLon[s]) * lonScale;
          const dy = (lat - data.stationLat[s]) * 69.0467;
          const d2 = dx * dx + dy * dy;
          if (d2 >= bestD[K - 1]) continue;
          let pos = K - 1;
          while (pos > 0 && d2 < bestD[pos - 1]) {
            bestD[pos] = bestD[pos - 1];
            bestI[pos] = bestI[pos - 1];
            pos--;
          }
          bestD[pos] = d2;
          bestI[pos] = s;
        }

        let wSum = 0;
        const rowW: number[] = [];
        for (let k = 0; k < K; k++) {
          if (bestI[k] < 0) {
            rowW.push(0);
          } else {
            const w = 1 / Math.pow(bestD[k] + 64, 1.25);
            rowW.push(w);
            wSum += w;
          }
        }
        if (wSum <= 0) continue;

        active.push(y * this.width + x);
        for (let k = 0; k < K; k++) {
          indices.push(bestI[k]);
          weights.push(rowW[k] / wSum);
        }
      }
    }

    this.activePixels = Int32Array.from(active);
    this.neighborIdx = Int32Array.from(indices);
    this.neighborW = Float32Array.from(weights);
    this.renderFrame();
  }

  public updateRiskGrid(riskGrid: Float32Array) {
    if (!this.data) return;
    this.data.riskGrid = riskGrid;
    if (this.metric === 'risk') this.renderFrame();
  }

  public setMetric(metric: HeatmapMetric) {
    this.metric = metric;
    this.renderFrame();
  }

  public setTheme(theme: ThemeMode) {
    this.theme = theme;
    this.renderFrame();
  }

  public setTime(hour: number) {
    this.timeHour = hour;
    this.renderFrame();
  }

  public renderFrame() {
    const data = this.data;
    if (!data) return;
    const pixels = this.imgData.data;
    pixels.fill(0);

    const grid =
      this.metric === 'risk'
        ? data.riskGrid
        : this.metric === 'wind'
        ? data.windGrid
        : this.metric === 'rain'
        ? data.rainGrid
        : data.snowGrid;

    const hours = data.hours;
    const tClamped = Math.max(0, Math.min(hours - 1, this.timeHour));
    const h0 = Math.floor(tClamped);
    const h1 = Math.min(hours - 1, h0 + 1);
    const frac = tClamped - h0;
    const K = Math.min(this.K, data.stationCount);

    for (let i = 0; i < this.activePixels.length; i++) {
      const pIdx = this.activePixels[i];
      const base = i * K;
      let val = 0;
      for (let k = 0; k < K; k++) {
        const s = this.neighborIdx[base + k];
        if (s < 0) continue;
        const off = s * hours;
        const v = grid[off + h0] + frac * (grid[off + h1] - grid[off + h0]);
        val += v * this.neighborW[base + k];
      }

      const [r, g, b, a] = sampleRampRGBA(this.metric, val, this.theme);
      if (a <= 0) continue;
      const y = Math.floor(pIdx / this.width);
      const x = pIdx - y * this.width;
      const mx = Math.min(MASK_W - 1, Math.round((x / (this.width - 1)) * (MASK_W - 1)));
      const my = Math.min(MASK_H - 1, Math.round((y / (this.height - 1)) * (MASK_H - 1)));
      const maskFade = data.mask[my * MASK_W + mx] / 255;

      const o = pIdx * 4;
      pixels[o] = r;
      pixels[o + 1] = g;
      pixels[o + 2] = b;
      pixels[o + 3] = Math.round(a * maskFade * 0.88);
    }

    this.ctx.putImageData(this.imgData, 0, 0);
  }
}
