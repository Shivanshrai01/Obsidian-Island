import React, { useEffect, useRef } from "react";
import {
  buildFragmentShaderSource,
  getVertexShaderSource,
} from "./shaderLibrary";

export interface ShaderUniforms {
  expanded: number;
  audio: number;
  bands: [number, number, number, number];
  hover: number;
  timerProgress: number;
  accentRgb: [number, number, number];
  notchMode: number;
  alpha: number;
  blend: number;
}

interface ShaderCanvasProps {
  fragmentCode: string;
  uniformsRef: React.MutableRefObject<ShaderUniforms>;
  onCompileError?: (err: string | null) => void;
  onContextUnavailable?: () => void;
  paused?: boolean;
  staticRevision?: number;
  className?: string;
}

export const ShaderCanvas: React.FC<ShaderCanvasProps> = ({
  fragmentCode,
  uniformsRef,
  onCompileError,
  onContextUnavailable,
  paused = false,
  staticRevision = 0,
  className = "",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mouseRef = useRef<[number, number, number]>([0, 0, 0]);
  const fragmentCodeRef = useRef(fragmentCode);
  fragmentCodeRef.current = fragmentCode;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const glStateRef = useRef<{
    gl: WebGL2RenderingContext;
    program: WebGLProgram | null;
    vao: WebGLVertexArrayObject | null;
    vbo: WebGLBuffer | null;
    locs: Record<string, WebGLUniformLocation | null>;
    compileProgram: (src: string) => void;
    drawNow: (now: number) => void;
    syncLoop: () => void;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: "default",
    });
    if (!gl) {
      onContextUnavailable?.();
      return;
    }

    const start = performance.now();
    let rafId = 0;
    let lastDraw = 0;

    const initBuffers = () => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );
      return { vao, vbo };
    };

    const compileProgram = (src: string) => {
      const state = glStateRef.current;
      if (!state || gl.isContextLost()) return;

      const compile = (type: number, shaderSrc: string) => {
        const sh = gl.createShader(type);
        if (!sh) return { shader: null, error: "Unable to create shader" };
        gl.shaderSource(sh, shaderSrc);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(sh) || "Shader compile error";
          gl.deleteShader(sh);
          return { shader: null, error: log };
        }
        return { shader: sh, error: null };
      };

      const vertRes = compile(gl.VERTEX_SHADER, getVertexShaderSource());
      if (!vertRes.shader) {
        onCompileError?.(vertRes.error);
        return;
      }

      const fragRes = compile(gl.FRAGMENT_SHADER, buildFragmentShaderSource(src));
      if (!fragRes.shader) {
        gl.deleteShader(vertRes.shader);
        onCompileError?.(fragRes.error);
        return;
      }

      const prog = gl.createProgram();
      if (!prog) {
        gl.deleteShader(vertRes.shader);
        gl.deleteShader(fragRes.shader);
        onCompileError?.("Unable to link shader program");
        return;
      }

      gl.attachShader(prog, vertRes.shader);
      gl.attachShader(prog, fragRes.shader);
      gl.linkProgram(prog);
      gl.deleteShader(vertRes.shader);
      gl.deleteShader(fragRes.shader);

      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(prog) || "Shader link error";
        gl.deleteProgram(prog);
        onCompileError?.(log);
        return;
      }

      const posLoc = gl.getAttribLocation(prog, "a_pos");
      gl.bindVertexArray(state.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, state.vbo);
      if (posLoc >= 0) {
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      }

      if (state.program) {
        gl.deleteProgram(state.program);
      }

      const uniformNames = [
        "u_time",
        "iTime",
        "u_resolution",
        "iResolution",
        "u_mouse",
        "iMouse",
        "u_expanded",
        "u_audio",
        "u_bands",
        "u_hover",
        "u_timer",
        "u_accent",
        "u_notch_mode",
        "u_alpha",
        "u_blend",
      ];
      const locs: Record<string, WebGLUniformLocation | null> = {};
      for (const name of uniformNames) {
        locs[name] = gl.getUniformLocation(prog, name);
      }

      state.program = prog;
      state.locs = locs;
      onCompileError?.(null);
      state.drawNow(performance.now());
    };

    const drawNow = (now: number) => {
      const state = glStateRef.current;
      if (!state || !state.program || gl.isContextLost()) return;
      lastDraw = now;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(2, Math.round(rect.width * dpr));
      const targetH = Math.max(2, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const u = uniformsRef.current;
      const { program, locs } = state;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(program);
      gl.bindVertexArray(state.vao);

      const t = (now - start) / 1000;
      const [mx, my, md] = mouseRef.current;

      if (locs.u_time) gl.uniform1f(locs.u_time, t);
      if (locs.iTime) gl.uniform1f(locs.iTime, t);
      if (locs.u_resolution)
        gl.uniform2f(locs.u_resolution, canvas.width, canvas.height);
      if (locs.iResolution)
        gl.uniform3f(locs.iResolution, canvas.width, canvas.height, 1);
      if (locs.u_mouse) gl.uniform2f(locs.u_mouse, mx * dpr, (rect.height - my) * dpr);
      if (locs.iMouse)
        gl.uniform4f(
          locs.iMouse,
          mx * dpr,
          (rect.height - my) * dpr,
          md ? mx * dpr : 0,
          md ? (rect.height - my) * dpr : 0
        );
      if (locs.u_expanded) gl.uniform1f(locs.u_expanded, u.expanded);
      if (locs.u_audio) gl.uniform1f(locs.u_audio, u.audio);
      if (locs.u_bands)
        gl.uniform4f(locs.u_bands, u.bands[0], u.bands[1], u.bands[2], u.bands[3]);
      if (locs.u_hover) gl.uniform1f(locs.u_hover, u.hover);
      if (locs.u_timer) gl.uniform1f(locs.u_timer, u.timerProgress);
      if (locs.u_accent)
        gl.uniform3f(locs.u_accent, u.accentRgb[0], u.accentRgb[1], u.accentRgb[2]);
      if (locs.u_notch_mode) gl.uniform1f(locs.u_notch_mode, u.notchMode);
      if (locs.u_alpha) gl.uniform1f(locs.u_alpha, u.alpha);
      if (locs.u_blend) gl.uniform1f(locs.u_blend, u.blend);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const render = (now: number) => {
      if (pausedRef.current) {
        rafId = 0;
        return;
      }
      const state = glStateRef.current;
      if (state && state.program) {
        const u = uniformsRef.current;
        const active =
          u.expanded > 0.01 || u.hover > 0.01 || u.audio > 0.015 || u.timerProgress > 0;
        if (active || now - lastDraw >= 95) {
          drawNow(now);
        }
      }
      rafId = requestAnimationFrame(render);
    };

    const syncLoop = () => {
      if (pausedRef.current) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        drawNow(performance.now());
      } else if (!rafId) {
        drawNow(performance.now());
        rafId = requestAnimationFrame(render);
      }
    };

    const { vao, vbo } = initBuffers();
    glStateRef.current = {
      gl,
      program: null,
      vao,
      vbo,
      locs: {},
      compileProgram,
      drawNow,
      syncLoop,
    };
    compileProgram(fragmentCodeRef.current);
    syncLoop();

    const resizeObs = new ResizeObserver(() => {
      glStateRef.current?.drawNow(performance.now());
    });
    resizeObs.observe(canvas);

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    const onContextRestored = () => {
      const state = glStateRef.current;
      if (!state) return;
      const fresh = initBuffers();
      state.vao = fresh.vao;
      state.vbo = fresh.vbo;
      state.program = null;
      compileProgram(fragmentCodeRef.current);
      state.syncLoop();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    const handleMove = (e: MouseEvent) => {
      if (pausedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      mouseRef.current = [
        e.clientX - rect.left,
        e.clientY - rect.top,
        e.buttons & 1 ? 1 : 0,
      ];
    };
    window.addEventListener("mousemove", handleMove, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      window.removeEventListener("mousemove", handleMove);
      if (glStateRef.current?.program) {
        gl.deleteProgram(glStateRef.current.program);
      }
      if (glStateRef.current?.vbo) gl.deleteBuffer(glStateRef.current.vbo);
      if (glStateRef.current?.vao) gl.deleteVertexArray(glStateRef.current.vao);
      glStateRef.current = null;
    };
  }, [onCompileError]);

  useEffect(() => {
    glStateRef.current?.compileProgram(fragmentCode);
  }, [fragmentCode]);

  useEffect(() => {
    glStateRef.current?.syncLoop();
  }, [paused]);

  useEffect(() => {
    if (pausedRef.current) {
      glStateRef.current?.drawNow(performance.now());
    }
  }, [staticRevision]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
      }}
    />
  );
};
