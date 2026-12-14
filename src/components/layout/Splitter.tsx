import { useEffect, useRef } from "react";

/** 可拖拽的垂直分隔条：以 rAF 合批并向父组件报告增量位移 dx */
export function Splitter({ onResize }: { onResize: (dx: number) => void }) {
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    cleanupRef.current?.();
  }, []);

  const handleDown = (e: React.MouseEvent) => {
    e.preventDefault();
    cleanupRef.current?.();

    let lastX = e.clientX;
    let pendingDx = 0;
    let rafId: number | null = null;

    const flush = () => {
      rafId = null;
      if (pendingDx !== 0) {
        const dx = pendingDx;
        pendingDx = 0;
        onResizeRef.current(dx);
      }
    };

    const move = (ev: MouseEvent) => {
      pendingDx += ev.clientX - lastX;
      lastX = ev.clientX;
      if (rafId === null) {
        rafId = requestAnimationFrame(flush);
      }
    };

    const cleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pendingDx !== 0) {
        const dx = pendingDx;
        pendingDx = 0;
        onResizeRef.current(dx);
      }
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", cleanup);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (cleanupRef.current === cleanup) {
        cleanupRef.current = null;
      }
    };

    cleanupRef.current = cleanup;
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", cleanup);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  return <div className="splitter" onMouseDown={handleDown} />;
}
