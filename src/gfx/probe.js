// probe.js — krátká zkouška, jak rychlá je grafika; běží jen při prvním spuštění
// a vybere výchozí stupeň kvality (pace.js ho pak podle skutečného běhu doladí).
// Název karty nestačí: Safari hlásí na všem „Apple GPU“.
const SIDE = 256

/**
 * Trvá asi 0,1 s. Plátno i s grafikou si hra nechá, druhé by se zakládalo zbytečně.
 * @returns { canvas, speed } speed = miliardy kroků (čtení textury + pár výpočtů) za vteřinu, 0 = kreslí procesor
 */
export function probe(ms = 80) {
  const canvas = document.createElement('canvas')
  // totéž nastavení jako WebGLRenderer ve world.js — podruhé už se změnit nedá
  const gl = canvas.getContext('webgl2', { alpha: true, depth: true, stencil: false, antialias: false, powerPreference: 'high-performance' })
  if (!gl) return { speed: 0 }
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  if (/swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))) return { canvas, speed: 0 }
  return { canvas, speed: measure(gl, ms) }
}

export function measure(gl, ms) {
  const prog = gl.createProgram(), del = []
  for (const [type, src] of [[gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }'],
    // každé čtení textury závisí na předchozím výsledku, ať se smyčka nedá zkrátit ani předpovědět
    [gl.FRAGMENT_SHADER, `precision highp float; uniform sampler2D t; uniform int n; out vec4 o;
      void main() {
        vec2 p = gl_FragCoord.xy / ${SIDE}.0; vec4 v = vec4(p, p.yx);
        for (int i = 0; i < n; i++) {
          vec4 q = texture(t, p + v.xy * 0.31);
          v = v * 0.9 + q.zwxy * (0.2 + abs(v.yxwz)); v /= 1.0 + dot(v, v) * 0.1; p = fract(p * 1.37 + v.zw * 0.05);
        }
        o = v;
      }`]]) {
    const s = gl.createShader(type); gl.shaderSource(s, '#version 300 es\n' + src); gl.compileShader(s); gl.attachShader(prog, s); del.push(s)
  }
  gl.linkProgram(prog); gl.useProgram(prog)
  const tex = gl.createTexture(), rt = gl.createTexture(), fb = gl.createFramebuffer(), vao = gl.createVertexArray(), px = new Uint8Array(SIDE * SIDE * 4)
  for (let i = 0, s = 7; i < px.length; i++) px[i] = (s = s * 16807 % 2147483647) & 255
  for (const [t, data] of [[rt, null], [tex, px]]) {
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, SIDE, SIDE, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0)
  gl.viewport(0, 0, SIDE, SIDE); gl.bindVertexArray(vao)
  const N = gl.getUniformLocation(prog, 'n')
  const run = n => { const t = performance.now(); gl.uniform1i(N, n); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t }
  run(1) // překlad a nahrání se nepočítá
  const t0 = performance.now(), idle = Math.min(run(0), run(0), run(0)) // samotné čekání na odpověď
  let n = 8, best = 0
  do { // grafika si takt zvyšuje až pod zátěží → platí nejrychlejší pokus; pod 6 ms je měření hrubé (Safari počítá po 1 ms)
    const d = run(n) - idle
    if (d < 6 && n < 4096) n *= 4
    else best = Math.max(best, SIDE * SIDE * n / Math.max(d, 1) / 1e6)
  } while (performance.now() - t0 < ms || !best)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null)
  gl.deleteFramebuffer(fb); gl.deleteVertexArray(vao); gl.deleteTexture(tex); gl.deleteTexture(rt); for (const s of del) gl.deleteShader(s); gl.deleteProgram(prog)
  return best
}
