/**
 * Lightweight zero-dependency WebGL optical lens post-processor for the Infinite Poster Wall.
 *
 * Optimizations & visual polish:
 * - Restrained spherical dome curvature (max 0.13) so wide overviews feel subtly curved, never fish-eye.
 * - Uses `texSubImage2D` after initial allocation to avoid per-frame GPU texture reallocations.
 * - Subtle velocity-reactive center offset gives flick-panning tactile physical depth.
 */

const VERTEX_SHADER_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `
precision highp float;
uniform sampler2D uTex;
uniform float uCurvature;
uniform float uVignette;
uniform vec2 uVelocityShift;
varying vec2 vUv;

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);

  // Restrained spherical dome lens: guaranteed srcUv inside [0, 1] at all 4 corners (r2 == 0.5)
  float scale = (1.0 + uCurvature * r2) / (1.0 + uCurvature * 0.5);
  vec2 srcUv = 0.5 + d * scale;

  // Subtle velocity-reactive micro-parallax at the periphery (clamped safely inside [0, 1])
  float edgeWeight = clamp(r2 * 1.4, 0.0, 0.5);
  srcUv = clamp(srcUv + uVelocityShift * edgeWeight, 0.001, 0.999);

  vec4 color = texture2D(uTex, srcUv);

  // Delicate peripheral depth shading (max ~7% at extreme corners)
  float dim = 1.0 - clamp((r2 - 0.18) * uVignette, 0.0, 0.075);
  gl_FragColor = vec4(color.rgb * dim, color.a);
}
`;

/**
 * Exact screen-to-source UV mapping matching the GLSL fragment shader.
 */
export function mapCurvedScreenToSource(
  screenX: number,
  screenY: number,
  vpW: number,
  vpH: number,
  curvature: number,
): { readonly srcX: number; readonly srcY: number } {
  if (curvature <= 0.0005 || vpW <= 0 || vpH <= 0) {
    return { srcX: screenX, srcY: screenY };
  }
  const u = screenX / vpW;
  const v = screenY / vpH;
  const dx = u - 0.5;
  const dy = v - 0.5;
  const r2 = dx * dx + dy * dy;
  const scale = (1 + curvature * r2) / (1 + curvature * 0.5);
  return {
    srcX: (0.5 + dx * scale) * vpW,
    srcY: (0.5 + dy * scale) * vpH,
  };
}

/**
 * Computes restrained, zoom-progressive curvature strength:
 * - 3..7 cols: 0.0 (pure flat detail inspection)
 * - 7..40 cols: smooth ease up to 0.13 (subtle editorial curved wall, never exaggerated)
 */
export function computeOpticalCurvature(eqCols: number, isInfinite: boolean): number {
  if (!isInfinite || eqCols <= 7) return 0;
  const t = Math.min(1, Math.max(0, (eqCols - 7) / 26));
  const smooth = t * t * (3 - 2 * t);
  return smooth * 0.13;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export class WebGLCurvedLens {
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly buffer: WebGLBuffer;
  private readonly uCurvatureLoc: WebGLUniformLocation | null;
  private readonly uVignetteLoc: WebGLUniformLocation | null;
  private readonly uVelocityShiftLoc: WebGLUniformLocation | null;
  private texWidth = 0;
  private texHeight = 0;
  private disposed = false;

  private constructor(
    gl: WebGLRenderingContext,
    program: WebGLProgram,
    texture: WebGLTexture,
    buffer: WebGLBuffer,
  ) {
    this.gl = gl;
    this.program = program;
    this.texture = texture;
    this.buffer = buffer;
    this.uCurvatureLoc = gl.getUniformLocation(program, "uCurvature");
    this.uVignetteLoc = gl.getUniformLocation(program, "uVignette");
    this.uVelocityShiftLoc = gl.getUniformLocation(program, "uVelocityShift");
  }

  public static create(canvas: HTMLCanvasElement): WebGLCurvedLens | null {
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) return null;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    if (!buffer || !texture) {
      if (buffer) gl.deleteBuffer(buffer);
      if (texture) gl.deleteTexture(texture);
      gl.deleteProgram(program);
      return null;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    // biome-ignore lint/correctness/useHookAtTopLevel: WebGLRenderingContext.useProgram is not a React hook
    gl.useProgram(program);
    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    return new WebGLCurvedLens(gl, program, texture, buffer);
  }

  public present(
    sourceCanvas: HTMLCanvasElement,
    curvature: number,
    velShiftX = 0,
    velShiftY = 0,
  ): void {
    if (this.disposed) return;
    const gl = this.gl;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGLRenderingContext.useProgram is not a React hook
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);

    // Reuse allocated GPU texture storage via texSubImage2D when dimensions are unchanged
    if (this.texWidth !== sourceCanvas.width || this.texHeight !== sourceCanvas.height) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      this.texWidth = sourceCanvas.width;
      this.texHeight = sourceCanvas.height;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    }

    gl.uniform1f(this.uCurvatureLoc, curvature);
    gl.uniform1f(this.uVignetteLoc, curvature > 0.005 ? curvature * 1.4 : 0);
    gl.uniform2f(this.uVelocityShiftLoc, velShiftX, velShiftY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gl.deleteTexture(this.texture);
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteProgram(this.program);
  }
}
