import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useReducedMotion, type MotionValue } from "motion/react";
import { mountScene } from "./engine";
import { FOV } from "./landscape";

// Where the hero's name sits, measured by Hero.tsx in px from the hero's top-left corner
export interface TitleWord {
    text: string
    x: number   // left edge of the word's first letter
    y: number   // the word's baseline
}
export interface HeroLayout {
    width: number
    height: number
    horizon: number   // the name's last baseline: the lake's horizon
    fontSize: number
    words: TitleWord[]
}

interface LakeProps {
    progress: MotionValue<number>          // 0 → 1 as the hero scrolls away
    lift: MotionValue<number>              // how far the hero copy has lifted (px, negative is up)
    layout: MotionValue<HeroLayout | null>
    className?: string
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// One full-screen pass. Everything is in CSS px with y running down. "Sky space" is the hero as laid out
// before any scroll: the whole world lifts with the copy, so the name always stands on the horizon.
// The sky is a function, so the lake reflects it by evaluating the same function at the mirrored point.
const fragmentShader = /* glsl */ `
  precision highp float;
  uniform vec2 uRes;
  uniform float uHz;
  uniform float uTime;
  uniform float uShift;
  uniform float uSway;
  uniform vec2 uPointer;
  uniform float uHover;
  uniform float uCalm;
  uniform vec2 uMoon;
  uniform float uMoonR;
  uniform float uMoonIn;
  uniform float uStarsIn;
  uniform sampler2D uTitle;
  uniform vec4 uTitleRect;
  uniform vec2 uTitleOffset;
  uniform float uTitleAlpha;
  varying vec2 vUv;

  const vec3 VOID = vec3(0.016, 0.012, 0.039);    // #04030a, the page
  const vec3 HIGH = vec3(0.039, 0.051, 0.149);    // #0a0d26
  const vec3 HORIZ = vec3(0.094, 0.125, 0.290);   // #18204a, the glow just above the horizon

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise1(float x) {
    float i = floor(x), f = fract(x);
    return mix(hash(vec2(i, 1.7)), hash(vec2(i + 1.0, 1.7)), f * f * (3.0 - 2.0 * f));
  }
  float fbm1(float x) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise1(x); x *= 2.1; a *= 0.5; }
    return v / 0.94;
  }
  float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }

  // one star at most per cell, kept clear of the cell's edges so neighbours never need checking
  float stars(vec2 p, float cell, float keep, float speed) {
    vec2 c = floor(p / cell);
    float h = hash(c);
    if (h < keep) return 0.0;
    vec2 pos = (vec2(hash(c + 3.1), hash(c + 7.7)) * 0.6 + 0.2) * cell;
    float size = mix(0.5, 1.5, pow(hash(c + 11.3), 3.0));
    float d = length(p - c * cell - pos);
    float twinkle = 0.6 + 0.4 * sin(uTime * speed * (0.6 + hash(c + 5.0) * 1.6) + h * 40.0);
    return smoothstep(size + 0.8, size * 0.3, d) * twinkle * (0.35 + 0.65 * hash(c + 9.0));
  }

  // inWater: the lake shows the moon's light and its path, not a second, wobbling disc
  vec3 sky(vec2 p, float inWater) {
    float t = clamp(p.y / uHz, 0.0, 1.0);
    vec3 col = t < 0.7 ? mix(VOID, HIGH, t / 0.7) : mix(HIGH, HORIZ, (t - 0.7) / 0.3);
    float s = stars(p, 15.0, 0.9, 1.0) + stars(p + vec2(37.0, 11.0), 41.0, 0.93, 1.3) * 1.4;
    col += vec3(0.87, 0.91, 1.0) * s * uStarsIn * smoothstep(uHz, uHz * 0.55, p.y);

    // the moon, with faint maria, and the light it throws on the haze around it
    vec2 m = p - uMoon;
    float d = length(m);
    float edge = max(d - uMoonR, 0.0);
    col += vec3(0.7, 0.76, 0.95) * (exp(-edge / (uMoonR * 2.2)) * 0.22 + exp(-edge / (uMoonR * 9.0)) * 0.06) * uMoonIn;
    vec3 moon = vec3(0.93, 0.95, 1.0) * (1.0 - 0.07 * smoothstep(0.45, 0.8, noise2(m / uMoonR * 1.6 + 4.0)));
    col = mix(col, moon, smoothstep(uMoonR + 1.0, uMoonR - 1.0, d) * uMoonIn * (1.0 - inWater));

    // the far shore: low, rounded Blue Ridge hills across the water, their tops catching the moon
    float hill = uHz - (fbm1(p.x / uRes.x * 5.0 + 2.0) * 0.75 + 0.25) * uRes.y * 0.035;
    vec3 shore = mix(vec3(0.08, 0.1, 0.2), vec3(0.025, 0.024, 0.06), smoothstep(hill, hill + 2.5, p.y));
    col = mix(col, shore, smoothstep(hill - 0.6, hill + 0.6, p.y));
    return col;
  }

  float title(vec2 p) {
    vec2 uv = (p - uTitleRect.xy) / (uTitleRect.zw - uTitleRect.xy);
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
    return texture2D(uTitle, vec2(uv.x, 1.0 - uv.y)).a;
  }

  void main() {
    vec2 frag = vec2(vUv.x, 1.0 - vUv.y) * uRes;
    vec2 p = frag + vec2(uSway, uShift);
    vec3 col;
    if (p.y < uHz) {
      col = sky(p, 0.0);
    } else {
      float d = p.y - uHz;
      float k = clamp(d / max(uRes.y + uShift - uHz, 1.0), 0.0, 1.0);   // 0 at the horizon, 1 at the frame's bottom
      // long, slow swells that grow toward the viewer, plus a ring where the pointer touches the water
      float amp = (1.0 + k * 6.0) * uCalm;
      float dx = sin(d * 0.16 / (0.3 + k) + uTime * 1.6) * amp + sin(p.x * 0.013 + d * 0.05 - uTime * 0.7) * k * 4.0 * uCalm;
      float r = length((frag - uPointer) * vec2(1.0, 3.5));
      float ring = sin(r * 0.12 - uTime * 5.0) * exp(-r / 90.0) * uHover;
      dx += ring * 7.0;
      float dy = sin(d * 0.21 + uTime * 1.1) * k * 2.0 * uCalm;
      vec2 src = vec2(p.x + dx, uHz - d * 1.02 - dy);
      col = sky(src, 1.0);
      // the name's reflection, following the name as the mouse shifts it, fading as it goes down
      float fade = exp(-d / (uTitleRect.w - uTitleRect.y));
      col = mix(col, vec3(0.92, 0.92, 0.98), title(src - vec2(uSway, 0.0) - uTitleOffset) * 0.6 * fade * uTitleAlpha);
      // water is darker than the sky it reflects, more so toward the viewer
      col = col * mix(0.55, 0.1, pow(k, 0.6)) + vec3(0.012, 0.01, 0.03);
      // the moon's path: a soft column and glints that flicker along it
      float band = exp(-pow((p.x - uMoon.x) / (6.0 + k * uRes.x * 0.07), 2.0));
      // each glint is a thin, soft-ended dash that lives a moment and goes
      vec2 g = vec2((p.x + sin(d * 0.3 + uTime) * 3.0) / (10.0 + k * 22.0), d / (2.2 + k * 3.0));
      vec2 cell = floor(g), f = fract(g);
      float on = smoothstep(0.82, 0.95, hash(cell + floor(uTime * 3.0) * vec2(1.3, 7.1)));
      float shape = smoothstep(0.0, 0.35, f.x) * smoothstep(1.0, 0.65, f.x) * smoothstep(0.0, 0.5, f.y) * smoothstep(1.0, 0.5, f.y);
      col += vec3(0.9, 0.93, 1.0) * band * (on * shape * 0.45 + 0.05) * (1.0 - k * 0.6) * uMoonIn;
      col += vec3(0.85, 0.9, 1.0) * max(ring, 0.0) * 0.05;
      col += HORIZ * 0.25 * exp(-d / 6.0);   // haze where the water meets the shore
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

// The hero's night: a still lake under a starry sky. The name stands on the horizon and the water
// reflects it, the moon, its path and the far shore. Moving the mouse stirs the water; on load the
// water settles from a swell to calm. The world lifts with the hero copy as the page scrolls.
export default function Lake({ progress, lift, layout, className }: LakeProps) {
    const ref = useRef<HTMLDivElement>(null);
    const reduce = useReducedMotion() ?? false;

    useEffect(() => {
        const container = ref.current;
        if (!container) return;

        const pointer = { x: 0, y: 0, nx: 0, ny: 0, last: -10 };
        function onMove(e: PointerEvent) {
            if (e.pointerType !== "mouse" || !container) return;
            const r = container.getBoundingClientRect();
            pointer.x = e.clientX - r.left;
            pointer.y = e.clientY - r.top;
            pointer.nx = e.clientX / window.innerWidth - 0.5;
            pointer.ny = e.clientY / window.innerHeight - 0.5;
            pointer.last = performance.now();
        }
        if (!reduce) window.addEventListener("pointermove", onMove, { passive: true });

        let unsubscribe = () => {};
        const dispose = mountScene(container, FOV, reduce, ({ scene, invalidate }) => {
            const titleCanvas = document.createElement("canvas");
            const titleTexture = new THREE.CanvasTexture(titleCanvas);
            titleTexture.generateMipmaps = false;
            titleTexture.minFilter = THREE.LinearFilter;

            const uniforms = {
                uRes: { value: new THREE.Vector2(1, 1) },
                uHz: { value: 400 },
                uTime: { value: 0 },
                uShift: { value: 0 },
                uSway: { value: 0 },
                uPointer: { value: new THREE.Vector2(-9999, -9999) },
                uHover: { value: 0 },
                uCalm: { value: 1 },
                uMoon: { value: new THREE.Vector2(0, 0) },
                uMoonR: { value: 18 },
                uMoonIn: { value: 0 },
                uStarsIn: { value: 0 },
                uTitle: { value: titleTexture },
                uTitleRect: { value: new THREE.Vector4(0, 0, 1, 1) },
                uTitleOffset: { value: new THREE.Vector2(0, 0) },
                uTitleAlpha: { value: 0 },
            };
            const quad = new THREE.Mesh(
                new THREE.PlaneGeometry(2, 2),
                new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false }),
            );
            quad.frustumCulled = false;
            scene.add(quad);

            // The name, drawn once per layout into a texture that only the reflection reads
            let drawn: HeroLayout | null = null;
            function drawTitle(l: HeroLayout) {
                drawn = l;
                const fs = l.fontSize;
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                const ctx = titleCanvas.getContext("2d")!;
                const font = `700 ${fs}px "Funnel Display", sans-serif`;
                ctx.font = font;
                const widths = l.words.map((w) => ctx.measureText(w.text).width);
                const x0 = Math.min(...l.words.map((w) => w.x)) - fs * 0.3;
                const y0 = Math.min(...l.words.map((w) => w.y)) - fs * 1.1;
                const x1 = Math.max(...l.words.map((w, i) => w.x + widths[i])) + fs * 0.3;
                const y1 = Math.max(...l.words.map((w) => w.y)) + fs * 0.35;
                titleCanvas.width = Math.max(1, Math.ceil((x1 - x0) * dpr));
                titleCanvas.height = Math.max(1, Math.ceil((y1 - y0) * dpr));
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                ctx.font = font;
                ctx.letterSpacing = `${-0.03 * fs}px`;   // the title's tracking
                ctx.textBaseline = "alphabetic";
                ctx.fillStyle = "#fff";
                l.words.forEach((w) => ctx.fillText(w.text, w.x - x0, w.y - y0));
                titleTexture.dispose();   // the canvas changed size, so the GPU copy is rebuilt
                titleTexture.needsUpdate = true;
                uniforms.uTitleRect.value.set(x0, y0, x1, y1);
            }

            let width = 1;
            let height = 1;
            function place() {
                const l = layout.get();
                const hz = l ? l.horizon : height * 0.55;
                uniforms.uHz.value = hz;
                // the moon sits high on the right, clear of the centred copy on any screen
                const narrow = width < 720;
                uniforms.uMoon.value.set(width * (narrow ? 0.8 : 0.79), hz * (narrow ? 0.26 : 0.3));
                uniforms.uMoonR.value = narrow ? 11 : Math.min(22, Math.max(14, height * 0.021));
                if (l && l !== drawn) drawTitle(l);
            }
            unsubscribe = layout.on("change", () => {
                place();
                invalidate();
            });

            const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
            const look = { x: 0, y: 0 };
            let hover = 0;
            return {
                resize(w, h) {
                    width = w;
                    height = h;
                    uniforms.uRes.value.set(w, h);
                    place();
                },
                update(time, delta) {
                    // reduced motion shows the settled lake with the finished title
                    const t = reduce ? 10 : time;
                    uniforms.uTime.value = reduce ? 0 : time;
                    uniforms.uCalm.value = reduce ? 0.6 : 1 + 2.4 * (1 - ease(t / 3));
                    uniforms.uStarsIn.value = ease(t / 1.5);
                    uniforms.uMoonIn.value = ease((t - 0.4) / 1.2);
                    // the reflection appears as the letters rise, and fades as the copy does on scroll
                    uniforms.uTitleAlpha.value = ease((t - 0.6) / 1.6) * Math.max(0, 1 - progress.get() / 0.75);
                    uniforms.uShift.value = -lift.get();

                    // follow the name's mouse shift (Hero.tsx moves it up to 22px across, 12px down)
                    const k = Math.min(1, delta * 3);
                    look.x += (pointer.nx - look.x) * k;
                    look.y += (pointer.ny - look.y) * k;
                    uniforms.uTitleOffset.value.set(look.x * 22, look.y * 12);
                    uniforms.uSway.value = look.x * -6;

                    // a moving mouse stirs the water, which settles a moment after it stops
                    const active = !reduce && performance.now() - pointer.last < 1200 ? 1 : 0;
                    hover += (active - hover) * Math.min(1, delta * 2.5);
                    uniforms.uHover.value = hover;
                    uniforms.uPointer.value.set(pointer.x, pointer.y);
                },
                dispose() {
                    titleTexture.dispose();
                },
            };
        });

        return () => {
            unsubscribe();
            window.removeEventListener("pointermove", onMove);
            dispose();
        };
    }, [progress, lift, layout, reduce]);

    return <div ref={ref} className={className} aria-hidden />;
}
