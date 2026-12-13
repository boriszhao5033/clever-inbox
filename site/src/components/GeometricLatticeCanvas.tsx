import { useEffect, useRef } from "react";

interface Point {
  x: number;
  y: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Pulse {
  distance: number;
  speed: number;
  tone: number;
}

interface Track {
  points: Point[];
  length: number;
  pulses: Pulse[];
}

type ShapeKind = "envelope" | "hex" | "octa";

interface SceneShape {
  kind: ShapeKind;
  x: number;
  y: number;
  size: number;
  depth: number;
  rotation: number;
  spin: number;
  phase: number;
  tone: number;
}

interface Palette {
  background: string;
  grid: string;
  gridBright: string;
  line: string;
  accent: string;
  accentRgb: string;
  green: string;
  greenRgb: string;
  neutralRgb: string;
}

function readPalette(): Palette {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  return dark
    ? {
        background: "#0a0e15",
        grid: "rgba(148, 163, 184, 0.075)",
        gridBright: "rgba(148, 163, 184, 0.16)",
        line: "rgba(148, 163, 184, 0.26)",
        accent: "#1d7afc",
        accentRgb: "29, 122, 252",
        green: "#10b981",
        greenRgb: "16, 185, 129",
        neutralRgb: "148, 163, 184",
      }
    : {
        background: "#f6f8fc",
        grid: "rgba(15, 23, 42, 0.055)",
        gridBright: "rgba(15, 23, 42, 0.12)",
        line: "rgba(71, 85, 105, 0.24)",
        accent: "#1a6ef0",
        accentRgb: "26, 110, 240",
        green: "#059669",
        greenRgb: "5, 150, 105",
        neutralRgb: "71, 85, 105",
      };
}

function rgba(rgb: string, alpha: number): string {
  return `rgba(${rgb}, ${alpha})`;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function segmentDistance(px: number, py: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(px - a.x, py - a.y);
  let t = ((px - a.x) * dx + (py - a.y) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function samplePolyline(points: Point[], distance: number): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  const first = points[0];
  if (first === undefined) return { x: 0, y: 0 };
  let remaining = Math.max(0, distance);
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (start === undefined || end === undefined) break;
    const segmentLength = Math.hypot(end.x - start.x, end.y - start.y);
    if (remaining <= segmentLength && segmentLength > 0) {
      const ratio = remaining / segmentLength;
      return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
    }
    remaining -= segmentLength;
  }
  const last = points[points.length - 1];
  return last ?? first;
}

function trackAt(points: Point[], distance: number, total: number): Point {
  const wrapped = total > 0 ? ((distance % total) + total) % total : 0;
  return samplePolyline(points, wrapped);
}

export function GeometricLatticeCanvas(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const element = canvasRef.current;
    if (element === null) return undefined;
    const canvas: HTMLCanvasElement = element;
    const context = canvas.getContext("2d");
    if (context === null) return undefined;
    const ctx: CanvasRenderingContext2D = context;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let frame = 0;
    let running = false;
    let visible = true;
    let lastTime = 0;
    let palette = readPalette();
    const mouse = { x: 0, y: 0, has: false };
    const spring = { x: 0, y: 0, vx: 0, vy: 0 };
    const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = reducedQuery.matches;
    let tracks: Track[] = [];
    let shapes: SceneShape[] = [];
    const random = mulberry32(20261110);

    function buildScene(): void {
      tracks = [];
      const trackCount = 8;
      for (let index = 0; index < trackCount; index += 1) {
        const points: Point[] = [];
        let x = -60 + random() * (width + 120);
        let y = -40 + random() * (height + 80);
        points.push({ x, y });
        const steps = 4 + Math.floor(random() * 3);
        for (let step = 0; step < steps; step += 1) {
          const length = 90 + random() * 190;
          const mode = Math.floor(random() * 3);
          if (mode === 0) {
            x += (random() > 0.5 ? 1 : -1) * length;
          } else if (mode === 1) {
            y += (random() > 0.5 ? 1 : -1) * length;
          } else {
            const direction = random() > 0.5 ? 1 : -1;
            x += direction * length;
            y += direction * length * (random() > 0.5 ? 1 : -1);
          }
          points.push({ x, y });
        }
        let total = 0;
        for (let index = 0; index < points.length - 1; index += 1) {
          const a = points[index];
          const b = points[index + 1];
          if (a !== undefined && b !== undefined) total += Math.hypot(b.x - a.x, b.y - a.y);
        }
        const pulses: Pulse[] = [];
        const pulseCount = 1 + Math.floor(random() * 2);
        for (let pulseIndex = 0; pulseIndex < pulseCount; pulseIndex += 1) {
          pulses.push({
            distance: random() * total,
            speed: 0.028 + random() * 0.05,
            tone: random(),
          });
        }
        tracks.push({ points, length: total, pulses });
      }

      const shapeCount = 20;
      const kinds: readonly ShapeKind[] = ["envelope", "hex", "octa"];
      shapes = [];
      for (let index = 0; index < shapeCount; index += 1) {
        const kind = kinds[index % kinds.length] ?? "envelope";
        shapes.push({
          kind,
          x: 0.06 + random() * 0.9,
          y: 0.08 + random() * 0.84,
          size: 18 + random() * 26,
          depth: 0.35 + random() * 0.65,
          rotation: random() * Math.PI * 2,
          spin: (random() > 0.5 ? 1 : -1) * (0.00006 + random() * 0.00016),
          phase: random() * Math.PI * 2,
          tone: random(),
        });
      }
    }

    function resize(): void {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildScene();
      if (reduced) drawFrame(0, true);
    }

    function drawGrid(): void {
      const spacing = 56;
      ctx.lineWidth = 1;
      for (let x = spacing; x < width; x += spacing) {
        ctx.strokeStyle = palette.grid;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, height);
        ctx.stroke();
      }
      for (let y = spacing; y < height; y += spacing) {
        ctx.strokeStyle = palette.grid;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(width, Math.round(y) + 0.5);
        ctx.stroke();
      }
      const radius = 118;
      for (let x = spacing; x < width; x += spacing * 3) {
        for (let y = spacing; y < height; y += spacing * 3) {
          const distance = Math.hypot(x - mouse.x, y - mouse.y);
          const glow = mouse.has ? Math.max(0, 1 - distance / radius) : 0;
          const size = 3 + glow * 3;
          ctx.strokeStyle = glow > 0.01 ? rgba(palette.accentRgb, 0.2 + glow * 0.62) : palette.gridBright;
          ctx.lineWidth = glow > 0.2 ? 1.2 : 1;
          ctx.beginPath();
          ctx.moveTo(x - size, y);
          ctx.lineTo(x + size, y);
          ctx.moveTo(x, y - size);
          ctx.lineTo(x, y + size);
          ctx.stroke();
          if (glow > 0.35) {
            ctx.fillStyle = rgba(palette.accentRgb, glow * 0.55);
            ctx.beginPath();
            ctx.arc(x, y, 1.4 + glow * 1.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    function drawTracks(time: number): void {
      for (const track of tracks) {
        let proximity = 0;
        if (mouse.has) {
          for (let index = 0; index < track.points.length - 1; index += 1) {
            const a = track.points[index];
            const b = track.points[index + 1];
            if (a === undefined || b === undefined) continue;
            proximity = Math.max(proximity, Math.max(0, 1 - segmentDistance(mouse.x, mouse.y, a, b) / 150));
          }
        }
        ctx.strokeStyle = proximity > 0.05 ? rgba(palette.accentRgb, 0.2 + proximity * 0.5) : palette.line;
        ctx.lineWidth = proximity > 0.05 ? 1.25 : 1;
        ctx.beginPath();
        for (let index = 0; index < track.points.length; index += 1) {
          const point = track.points[index];
          if (point === undefined) continue;
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();

        for (const pulse of track.pulses) {
          const head = trackAt(track.points, pulse.distance, track.length);
          const useGreen = pulse.tone > 0.68;
          const rgb = useGreen ? palette.greenRgb : palette.accentRgb;
          for (let tail = 12; tail >= 0; tail -= 1) {
            const point = trackAt(track.points, pulse.distance - tail * 5.5, track.length);
            const alpha = (1 - tail / 13) * (0.5 + proximity * 0.4);
            ctx.fillStyle = rgba(rgb, alpha * 0.42);
            ctx.beginPath();
            ctx.arc(point.x, point.y, 0.8 + (1 - tail / 13) * 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
          const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, 16);
          glow.addColorStop(0, rgba(rgb, 0.5));
          glow.addColorStop(1, rgba(rgb, 0));
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(head.x, head.y, 16, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = rgba(rgb, 0.92);
          ctx.beginPath();
          ctx.arc(head.x, head.y, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
        void time;
      }
    }

    interface Projector {
      centerX: number;
      centerY: number;
      scale: number;
      tiltX: number;
      tiltY: number;
    }

    function project(point: Vec3, view: Projector): Point {
      const cosY = Math.cos(view.tiltY);
      const sinY = Math.sin(view.tiltY);
      const cosX = Math.cos(view.tiltX);
      const sinX = Math.sin(view.tiltX);
      const rotatedX = point.x * cosY + point.z * sinY;
      const rotatedZ = -point.x * sinY + point.z * cosY;
      const rotatedY = point.y * cosX - rotatedZ * sinX;
      const depth = point.y * sinX + rotatedZ * cosX;
      const perspective = 1 / (1 + depth * 0.16);
      return {
        x: view.centerX + rotatedX * view.scale * perspective,
        y: view.centerY + rotatedY * view.scale * perspective,
      };
    }

    function drawPolyline(points: readonly Point[], color: string, lineWidth: number): void {
      if (points.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      const firstPoint = points[0];
      if (firstPoint === undefined) return;
      ctx.moveTo(firstPoint.x, firstPoint.y);
      for (let index = 1; index < points.length; index += 1) {
        const point = points[index];
        if (point !== undefined) ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }

    function drawEnvelope(view: Projector, rgb: string, alpha: number): void {
      const w = 1.15;
      const h = 0.82;
      const d = 0.68;
      const corners: Record<string, Vec3> = {
        a: { x: -w, y: -h, z: d },
        b: { x: w, y: -h, z: d },
        c: { x: w, y: h, z: d },
        e: { x: -w, y: h, z: d },
        f: { x: -w, y: -h, z: -d },
        g: { x: w, y: -h, z: -d },
        i: { x: w, y: h, z: -d },
        j: { x: -w, y: h, z: -d },
      };
      const projected: Record<string, Point> = {};
      for (const key of Object.keys(corners)) {
        const corner = corners[key];
        if (corner !== undefined) projected[key] = project(corner, view);
      }
      const color = rgba(rgb, alpha);
      const front = ["a", "b", "c", "e"];
      for (let index = 0; index < front.length; index += 1) {
        const start = projected[front[index] ?? ""];
        const end = projected[front[(index + 1) % front.length] ?? ""];
        if (start !== undefined && end !== undefined) drawPolyline([start, end], color, 1);
      }
      const links: readonly [string, string][] = [
        ["a", "f"],
        ["b", "g"],
        ["c", "i"],
        ["e", "j"],
        ["f", "g"],
        ["g", "i"],
        ["i", "j"],
        ["j", "f"],
      ];
      for (const [from, to] of links) {
        const start = projected[from];
        const end = projected[to];
        if (start !== undefined && end !== undefined) drawPolyline([start, end], rgba(rgb, alpha * 0.72), 0.9);
      }
      const topLeft = projected["a"];
      const topRight = projected["b"];
      const bottomLeft = projected["e"];
      const bottomRight = projected["c"];
      if (topLeft !== undefined && topRight !== undefined && bottomLeft !== undefined && bottomRight !== undefined) {
        const center = project({ x: 0, y: 0.08, z: d }, view);
        drawPolyline([topLeft, center, topRight], rgba(rgb, alpha * 1.15), 1.05);
        drawPolyline([center, bottomLeft], rgba(rgb, alpha * 0.55), 0.85);
        drawPolyline([center, bottomRight], rgba(rgb, alpha * 0.55), 0.85);
      }
    }

    function drawHex(view: Projector, rgb: string, alpha: number): void {
      const color = rgba(rgb, alpha);
      for (const radiusFactor of [1, 0.64]) {
        const ring: Point[] = [];
        for (let index = 0; index <= 6; index += 1) {
          const angle = (Math.PI / 3) * index;
          ring.push(project({ x: Math.cos(angle) * radiusFactor, y: Math.sin(angle) * radiusFactor, z: 0 }, view));
        }
        drawPolyline(ring, color, radiusFactor === 1 ? 1.1 : 0.8);
      }
      ctx.fillStyle = rgba(rgb, alpha * 1.2);
      for (let index = 0; index < 6; index += 1) {
        const angle = (Math.PI / 3) * index;
        for (const radius of [0.42, 0.82]) {
          const point = project({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, z: 0 }, view);
          ctx.beginPath();
          ctx.arc(point.x, point.y, 1.25, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function drawOcta(view: Projector, rgb: string, alpha: number): void {
      const color = rgba(rgb, alpha);
      const top = project({ x: 0, y: -1, z: 0 }, view);
      const bottom = project({ x: 0, y: 1, z: 0 }, view);
      const equator: Point[] = [];
      for (let index = 0; index < 4; index += 1) {
        const angle = (Math.PI / 2) * index;
        equator.push(project({ x: Math.cos(angle), y: 0, z: Math.sin(angle) }, view));
      }
      for (let index = 0; index < equator.length; index += 1) {
        const current = equator[index];
        const next = equator[(index + 1) % equator.length];
        if (current === undefined || next === undefined) continue;
        drawPolyline([top, current], color, 1);
        drawPolyline([bottom, current], rgba(rgb, alpha * 0.8), 1);
        drawPolyline([current, next], rgba(rgb, alpha * 0.7), 0.9);
      }
      ctx.fillStyle = rgba(rgb, alpha * 1.4);
      for (const point of [top, bottom, ...equator]) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function drawShapes(time: number): void {
      for (const shape of shapes) {
        const baseX = shape.x * width;
        const baseY = shape.y * height;
        const parallaxX = spring.x * (16 + shape.depth * 30);
        const parallaxY = spring.y * (11 + shape.depth * 22);
        const dx = mouse.x - baseX;
        const dy = mouse.y - baseY;
        const distance = Math.hypot(dx, dy);
        const magnet = mouse.has ? Math.max(0, 1 - distance / 190) : 0;
        const centerX = baseX + parallaxX + dx * magnet * 0.075;
        const centerY = baseY + parallaxY + dy * magnet * 0.075;
        const scale = shape.size * (0.68 + shape.depth * 0.52);
        const tiltY = shape.rotation + spring.x * 0.42 * shape.depth + magnet * 0.18;
        const tiltX = -0.42 - spring.y * 0.26 * shape.depth + Math.sin(time * 0.00018 + shape.phase) * 0.06;
        const view: Projector = { centerX, centerY, scale, tiltX, tiltY };
        const rgb = shape.tone > 0.74 ? palette.greenRgb : shape.tone > 0.22 ? palette.accentRgb : palette.neutralRgb;
        const alpha = (0.2 + shape.depth * 0.4) * (0.78 + magnet * 0.5);
        if (shape.kind === "envelope") drawEnvelope(view, rgb, alpha);
        else if (shape.kind === "hex") drawHex(view, rgb, alpha);
        else drawOcta(view, rgb, alpha);
        if (magnet > 0.12) {
          ctx.fillStyle = rgba(palette.accentRgb, magnet * 0.12);
          ctx.beginPath();
          ctx.arc(centerX, centerY, 3 + magnet * 4, 0, Math.PI * 2);
          ctx.fill();
        }
        shape.rotation += shape.spin * 16;
      }
    }

    function drawFrame(_time: number, staticFrame: boolean): void {
      ctx.clearRect(0, 0, width, height);
      drawGrid();
      if (!staticFrame) drawTracks(_time);
      else {
        ctx.strokeStyle = palette.line;
        ctx.lineWidth = 1;
        for (const track of tracks) {
          const points = track.points;
          if (points.length < 2) continue;
          ctx.beginPath();
          const firstPoint = points[0];
          if (firstPoint === undefined) continue;
          ctx.moveTo(firstPoint.x, firstPoint.y);
          for (let index = 1; index < points.length; index += 1) {
            const point = points[index];
            if (point !== undefined) ctx.lineTo(point.x, point.y);
          }
          ctx.stroke();
        }
      }
      drawShapes(_time);
    }

    function step(deltaMs: number): void {
      const factor = Math.min(2.4, deltaMs / 16.6667);
      const targetX = mouse.has ? Math.max(-1, Math.min(1, (mouse.x / width - 0.5) * 2)) : 0;
      const targetY = mouse.has ? Math.max(-1, Math.min(1, (mouse.y / height - 0.5) * 2)) : 0;
      spring.vx = (spring.vx + (targetX - spring.x) * 0.055 * factor) * Math.pow(0.86, factor);
      spring.vy = (spring.vy + (targetY - spring.y) * 0.055 * factor) * Math.pow(0.86, factor);
      spring.x += spring.vx * factor;
      spring.y += spring.vy * factor;
      for (const track of tracks) {
        for (const pulse of track.pulses) {
          pulse.distance += pulse.speed * deltaMs;
          if (track.length > 0 && pulse.distance > track.length) pulse.distance -= track.length;
        }
      }
    }

    function loop(now: number): void {
      if (!running) return;
      const delta = Math.min(48, Math.max(0, now - lastTime));
      lastTime = now;
      step(delta);
      drawFrame(now, false);
      frame = window.requestAnimationFrame(loop);
    }

    function start(): void {
      if (running || reduced || !visible || document.hidden) return;
      running = true;
      lastTime = performance.now();
      frame = window.requestAnimationFrame(loop);
    }

    function stop(): void {
      running = false;
      window.cancelAnimationFrame(frame);
    }

    function onPointerMove(event: PointerEvent): void {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) {
        mouse.x = x;
        mouse.y = y;
        mouse.has = true;
      } else {
        mouse.has = false;
      }
    }

    function onPointerLeave(): void {
      mouse.has = false;
    }

    function onVisibilityChange(): void {
      if (document.hidden) stop();
      else if (visible) start();
    }

    function onReducedMotionChange(): void {
      reduced = reducedQuery.matches;
      if (reduced) {
        stop();
        drawFrame(0, true);
      } else {
        start();
      }
    }

    const resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(canvas);
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        visible = entry?.isIntersecting ?? false;
        if (visible) start();
        else stop();
      },
      { threshold: 0.01 },
    );
    intersectionObserver.observe(canvas);
    const themeObserver = new MutationObserver(() => {
      palette = readPalette();
      if (reduced) drawFrame(0, true);
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    reducedQuery.addEventListener("change", onReducedMotionChange);

    resize();
    if (reduced) drawFrame(0, true);
    else start();

    return () => {
      stop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      themeObserver.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      reducedQuery.removeEventListener("change", onReducedMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className="ci-hero-canvas" data-testid="hero-lattice-canvas" aria-hidden="true" />;
}