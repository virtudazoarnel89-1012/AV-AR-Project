"use client";

// Full-screen animated background behind every page. Cards stay solid on top, it never takes clicks,
// it pauses when the tab is hidden, holds a still frame when the device asks for reduced motion,
// and it's hidden when printing (SOAs and reports stay white).
import { useEffect, useRef, useState } from "react";
import { LIVE_FRAGMENT, LIVE_EVENT, readLive, type LiveSetting } from "@/lib/live-backgrounds";

const VS = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

export default function LiveBackground() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [setting, setSetting] = useState<LiveSetting>({ scene: "off", level: "subtle" });
  const [dark, setDark] = useState(true);

  useEffect(() => {
    setSetting(readLive());
    const onChange = (e: Event) => setSetting((e as CustomEvent<LiveSetting>).detail);
    window.addEventListener(LIVE_EVENT, onChange);
    const watch = new MutationObserver(() => setDark(document.documentElement.classList.contains("dark")));
    setDark(document.documentElement.classList.contains("dark"));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => { window.removeEventListener(LIVE_EVENT, onChange); watch.disconnect(); };
  }, []);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || setting.scene === "off") return;
    const gl = cv.getContext("webgl", { antialias: false, powerPreference: "low-power" });
    if (!gl) return; // very old browser: no background, app works as normal
    const sh = (t: number, s: string) => { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const pr = gl.createProgram()!;
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, LIVE_FRAGMENT)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return;
    gl.useProgram(pr);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(pr, "R"), uT = gl.getUniformLocation(pr, "T"), uS = gl.getUniformLocation(pr, "S");

    // Draw at reduced resolution (it's a soft background) to save battery; Lively is sharper and smoother.
    const scale = setting.level === "lively" ? 0.6 : 0.4;
    const minGap = setting.level === "lively" ? 1000 / 45 : 1000 / 24;
    const size = () => { cv.width = Math.max(1, Math.round(innerWidth * scale)); cv.height = Math.max(1, Math.round(innerHeight * scale)); gl.viewport(0, 0, cv.width, cv.height); };
    size(); addEventListener("resize", size);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sceneNo = setting.scene === "aurora" ? 0 : 1;
    const t0 = performance.now(); let raf = 0, last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || now - last < minGap) return;
      last = now;
      gl.uniform2f(uR, cv.width, cv.height); gl.uniform1f(uT, still ? 20 : (now - t0) / 1000); gl.uniform1f(uS, sceneNo);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (still) cancelAnimationFrame(raf);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", size); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
  }, [setting]);

  if (setting.scene === "off") return null;
  // Night scenes: stronger on dark themes, lighter on light themes so text stays readable.
  const opacity = setting.level === "lively" ? (dark ? 0.9 : 0.55) : (dark ? 0.55 : 0.3);
  return <canvas ref={ref} aria-hidden="true" className="no-print live-bg" style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", zIndex: 0, pointerEvents: "none", opacity }} />;
}
