export interface ShaderPreset {
  id: string;
  name: string;
  description: string;
  code: string;
}

export const SHADER_PRESETS: ShaderPreset[] = [
  {
    id: "obsidian-liquid",
    name: "Obsidian Liquid",
    description: "Dark refractive caustics with Fresnel edge shimmer",
    code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / max(iResolution.y, 1.0);

  float t = iTime * 0.45;
  vec2 mouseN = (iMouse.xy / max(iResolution.xy, vec2(1.0))) - 0.5;
  float bass = max(u_audio, u_bands.x);

  // Fluid domain warp
  vec2 q = p;
  for (int i = 0; i < 3; i++) {
    float fi = float(i) + 1.0;
    q += vec2(
      sin(q.y * (2.6 * fi) + t * (1.1 + 0.2 * fi)),
      cos(q.x * (2.4 * fi) - t * (0.9 + 0.15 * fi))
    ) * (0.11 / fi);
  }

  float wave = 0.5 + 0.5 * sin(q.x * 4.5 + q.y * 3.8 - t * 1.6);
  float caustic = pow(wave, 3.2) * (0.14 + 0.22 * bass + 0.10 * u_expanded);

  // Subtle pointer specular highlight
  float mDist = length((uv - 0.5) - mouseN * 0.75);
  float spec = exp(-mDist * 4.2) * (0.10 + 0.14 * u_hover);

  // Edge Fresnel glow
  vec2 edge = abs(uv - 0.5) * 2.0;
  float rim = smoothstep(0.55, 1.0, max(edge.x, edge.y));

  vec3 base = vec3(0.032, 0.036, 0.048);
  vec3 col = base
    + u_accent * (caustic * 0.85 + rim * (0.09 + 0.14 * max(u_audio, u_bands.z)))
    + vec3(0.75, 0.86, 1.0) * (spec + rim * 0.045);

  fragColor = vec4(col, 0.94);
}`,
  },
  {
    id: "aurora-silk",
    name: "Audio Silk Wave",
    description: "Harmonic velvet ribbons reactive to system audio bands",
    code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = uv * 2.0 - 1.0;
  p.x *= iResolution.x / max(iResolution.y, 1.0);

  float t = iTime * 0.65;
  vec3 col = vec3(0.028, 0.031, 0.042);

  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float band = i == 0 ? u_bands.x : (i == 1 ? u_bands.y : (i == 2 ? u_bands.z : u_bands.w));
    float energy = 0.25 + max(u_audio, band * 1.15) * 1.15 + u_expanded * 0.15;
    float freq = 1.6 + fi * 0.75;
    float amp = (0.18 + 0.14 * max(u_audio, band)) / (1.0 + fi * 0.35);
    float yOff = sin(p.x * freq + t * (0.8 + fi * 0.22) + fi * 1.3) * amp;
    float d = abs(p.y - yOff * 1.5);
    float glow = 0.028 / (d + 0.035);
    vec3 tint = mix(u_accent, vec3(0.38, 0.78, 0.98), fi / 3.0);
    col += tint * glow * 0.14 * energy;
  }

  // Vignette for crisp text legibility
  float vig = smoothstep(1.45, 0.2, length(p * vec2(0.55, 0.85)));
  col = mix(vec3(0.024, 0.026, 0.035), col, 0.55 + 0.45 * vig);

  fragColor = vec4(col, 0.95);
}`,
  },
  {
    id: "carbon-prism",
    name: "Carbon Prism Rim",
    description: "Stealth carbon weave with iridescent border light",
    code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 center = uv - 0.5;
  float angle = atan(center.y, center.x);

  // Micro carbon weave
  float weave = sin(fragCoord.x * 0.85) * sin(fragCoord.y * 0.85);
  vec3 carbon = vec3(0.035, 0.038, 0.046) + weave * 0.006;

  // Anisotropic iridescent rim
  vec2 box = abs(center) * 2.0;
  float border = smoothstep(0.72, 1.0, max(box.x, box.y));
  float phase = angle + iTime * 0.75 + u_audio * 1.4;
  vec3 prism = 0.5 + 0.5 * cos(phase + vec3(0.0, 2.094, 4.188));
  prism = mix(prism, u_accent, 0.45);

  float pulse = 0.14 + 0.12 * u_hover + 0.18 * max(u_audio, u_bands.w);
  vec3 col = carbon + prism * border * pulse;

  fragColor = vec4(col, 0.96);
}`,
  },
  {
    id: "stealth-oled",
    name: "Stealth Matte",
    description: "Ultra-clean obsidian surface with hairline rim",
    code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 edge = abs(uv - 0.5) * 2.0;
  float rim = smoothstep(0.86, 1.0, max(edge.x, edge.y));
  float grad = mix(0.048, 0.025, uv.y);
  vec3 col = vec3(grad, grad * 1.03, grad * 1.12);
  col += mix(vec3(0.65, 0.72, 0.85), u_accent, 0.4) * rim * (0.07 + 0.06 * u_hover);
  fragColor = vec4(col, 0.96);
}`,
  },
  {
    id: "glass",
    name: "Glass",
    description: "Sleek translucent optical glass with specular edge bevel",
    code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 center = uv - 0.5;
  vec2 edge = abs(center) * 2.0;
  float rim = smoothstep(0.76, 1.0, max(edge.x, edge.y));

  float sweep = abs((uv.x * 0.62 + uv.y) - (0.76 + 0.14 * sin(iTime * 0.5)));
  float sheen = smoothstep(0.36, 0.0, sweep);

  vec2 mouseN = iMouse.xy / max(iResolution.xy, vec2(1.0));
  float spec = exp(-length(uv - mouseN) * 4.5) * (0.14 * u_hover);
  float glow = exp(-length(center * vec2(1.0, 1.8)) * 2.4) * (0.10 + 0.16 * u_audio);

  vec3 tint = mix(vec3(0.055, 0.07, 0.10), u_accent * 0.50, 0.18 + glow);
  vec3 col = tint + vec3(0.86, 0.92, 1.0) * (sheen * 0.12 + spec + rim * 0.22);
  float alpha = clamp(0.22 + rim * 0.26 + sheen * 0.07 + spec * 0.16 + u_expanded * 0.02, 0.19, 0.52);
  fragColor = vec4(col, alpha);
}`,
  },
  {
    id: "pitch-black",
    name: "Pitch Black",
    description: "Pure #000000 OLED black with zero glow or tint",
    code: `void main() {
  fragColor = vec4(0.0, 0.0, 0.0, 1.0);
}`,
  },
  {
    id: "neon-pulse",
    name: "Neon Beat Halo",
    description: "Concentric beat rings pulsing live to bass, mid & treble bands",
    code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / max(iResolution.y, 1.0);

  float bass = u_bands.x;
  float mid = (u_bands.y + u_bands.z) * 0.5;
  float treble = u_bands.w;

  float d = length(p * vec2(0.75, 1.15));
  float ring1 = exp(-abs(d - (0.35 + bass * 0.45)) * 12.0) * (0.25 + bass * 1.4);
  float ring2 = exp(-abs(d - (0.65 + mid * 0.38)) * 10.0) * (0.18 + mid * 1.2);

  vec2 edge = abs(uv - 0.5) * 2.0;
  float rim = smoothstep(0.68, 1.0, max(edge.x, edge.y));
  float sweep = 0.5 + 0.5 * sin(uv.x * 6.0 - iTime * 1.8);

  vec3 base = vec3(0.025, 0.028, 0.04);
  vec3 c1 = u_accent;
  vec3 c2 = vec3(0.95, 0.42, 0.78);
  vec3 col = base
    + c1 * (ring1 * 0.65 + rim * (0.12 + treble * 0.55))
    + c2 * (ring2 * 0.50 + rim * sweep * bass * 0.35);

  fragColor = vec4(col, 0.96);
}`,
  },
];

export const CUSTOM_SHADER_TEMPLATE = `// Paste any Shadertoy mainImage(...) or custom GLSL here!
// Uniforms: iTime, iResolution, iMouse, u_expanded, u_audio, u_bands (vec4: bass, lowMid, highMid, treble),
//           u_hover, u_timer, u_accent, u_blend

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float wave = 0.5 + 0.5 * sin(uv.x * 8.0 - iTime * 2.0 + sin(uv.y * 5.0 + iTime));
  vec3 col = mix(vec3(0.03, 0.035, 0.05), u_accent * 0.45, wave * (0.25 + 0.5 * max(u_audio, u_bands.x)));
  fragColor = vec4(col, 0.95);
}`;

const VERTEX_SHADER_300 = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

export function resolvePresetId(id: string): string {
  if (id === "custom") return "custom";
  if (id === "translucent-glass" || id === "clear-crystal") return "glass";
  if (SHADER_PRESETS.some((p) => p.id === id)) return id;
  return SHADER_PRESETS[0].id;
}

export function buildFragmentShaderSource(userCode: string): string {
  const trimmed = userCode.trim();
  if (trimmed.startsWith("#version 300 es")) {
    return trimmed;
  }

  const cleaned = trimmed
    .replace(/^#version\s+100\s*/m, "")
    .replace(/\bgl_FragColor\b/g, "fragColor")
    .replace(/\btexture2D\b/g, "texture");

  const hasMainImage = /void\s+mainImage\s*\(/.test(cleaned);
  const hasMain = /void\s+main\s*\(/.test(cleaned);

  const header = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform float u_time;
uniform float iTime;
uniform vec2 u_resolution;
uniform vec3 iResolution;
uniform vec2 u_mouse;
uniform vec4 iMouse;
uniform float u_expanded;
uniform float u_audio;
uniform vec4 u_bands;
uniform float u_hover;
uniform float u_timer;
uniform vec3 u_accent;
uniform float u_notch_mode;
uniform float u_alpha;
uniform float u_blend;
`;

  if (hasMainImage) {
    return `${header}
${cleaned}

void main() {
  vec4 col = vec4(0.03, 0.035, 0.05, 0.95);
  mainImage(col, v_uv * u_resolution);
  vec3 stealthBase = vec3(0.032, 0.036, 0.048);
  fragColor = vec4(
    mix(stealthBase, col.rgb, clamp(u_blend, 0.0, 1.0)),
    col.a * clamp(u_alpha, 0.15, 1.0)
  );
}`;
  }

  if (hasMain) {
    return `${header}
${cleaned}`;
  }

  return `${header}
void main() {
  fragColor = vec4(0.03, 0.035, 0.05, 0.95);
}`;
}

export function getVertexShaderSource(): string {
  return VERTEX_SHADER_300;
}
