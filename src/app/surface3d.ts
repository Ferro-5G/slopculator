import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  OrthographicCamera, Scene, WebGLRenderer,
} from 'three';
import { cameraFrame, type OrbitView, type Scene3D } from '../ui/scene3d';

/** One scene per open viewer. No animation loop, lights, textures or external assets. */
export function createSurface(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.up.set(0, 0, 1);
  const fill = new MeshBasicMaterial({ side: DoubleSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const wire = new LineBasicMaterial({ color: '#0b1537', transparent: true, opacity: 0.4 });
  const mesh = new Mesh(new BufferGeometry(), fill);
  const edges = new LineSegments(new BufferGeometry(), wire);
  scene.add(mesh, edges);
  let current: Scene3D | undefined;

  function setGeometry(plot: Scene3D) {
    const vertices: number[] = [], colors: number[] = [], lines: number[] = [];
    const ink = new Color();
    for (const layer of plot.layers) for (const { corners, color } of layer.faces) {
      ink.set(color);
      for (const i of [0, 1, 2, 0, 2, 3]) {
        vertices.push(...layer.vertices[corners[i]]);
        colors.push(ink.r, ink.g, ink.b);
      }
      for (const i of [0, 1, 1, 2, 2, 3, 3, 0]) lines.push(...layer.vertices[corners[i]]);
    }
    mesh.geometry.dispose();
    edges.geometry.dispose();
    mesh.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(vertices, 3))
      .setAttribute('color', new Float32BufferAttribute(colors, 3));
    edges.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(lines, 3));
    current = plot;
  }

  return {
    draw(plot: Scene3D, view: OrbitView, width: number, height: number, dpr: number) {
      if (plot !== current) setGeometry(plot);
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
      const { scale, eye } = cameraFrame(view, width, height);
      camera.right = width / (2 * scale);
      camera.left = -camera.right;
      camera.top = height / (2 * scale);
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      camera.position.set(...eye).multiplyScalar(5);
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    },
    dispose() {
      mesh.geometry.dispose();
      edges.geometry.dispose();
      fill.dispose();
      wire.dispose();
      renderer.dispose();
    },
  };
}
