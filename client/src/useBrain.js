import { useEffect, useRef } from 'react';
import { mount } from './design/brain.js';

// Mounts the particle brain on a canvas and tears it down on unmount.
// `options` is read once, at mount time, as in the original design.
export function useBrain(canvasRef, options, onReady) {
  const apiRef = useRef(null);
  useEffect(() => {
    const api = mount(canvasRef.current, options);
    apiRef.current = api;
    onReady?.(api);
    return () => api.destroy?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return apiRef;
}
