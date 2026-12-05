import { Move, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { FormError } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import {
  clampOffset,
  clampZoom,
  cropToDataUrl,
  frameSize,
  placement,
  ZOOM_MAX,
  ZOOM_MIN,
} from './logoCrop.js';

const SHAPES = [
  ['original', 'Original'],
  ['square', 'Square'],
  ['wide', 'Wide'],
];

// A light checkerboard, so transparent parts of the logo show as transparent.
const CHECKER = {
  backgroundColor: '#ffffff',
  backgroundImage:
    'linear-gradient(45deg,#e2e8f0 25%,transparent 25%),linear-gradient(-45deg,#e2e8f0 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e2e8f0 75%),linear-gradient(-45deg,transparent 75%,#e2e8f0 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0,0 8px,8px -8px,-8px 0',
};

/**
 * Preview of a new logo before it is used: pick the frame shape, zoom and drag the picture
 * until the part you want is inside the frame, then use it. Only what is inside the frame is
 * kept. Arrow keys move the picture and + / − zoom when the frame has focus.
 */
export function LogoCropDialog({ source, onClose, onApply }) {
  const imageRef = useRef(null);
  const stageRef = useRef(null);
  const drag = useRef(null);
  const [natural, setNatural] = useState(null);
  const [shape, setShape] = useState('original');
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState(null);

  const width = natural?.width ?? 1;
  const height = natural?.height ?? 1;
  const frame = frameSize({ shape, width, height });
  const box = placement({ frame, width, height, zoom, offset });
  const geometry = { frame, width, height };

  const moveTo = (next, z = zoom) => setOffset(clampOffset({ ...geometry, zoom: z, offset: next }));
  const zoomTo = (value) => {
    const z = clampZoom(value);
    setZoom(z);
    setOffset((current) => clampOffset({ ...geometry, zoom: z, offset: current }));
  };

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  const onWheel = useEffectEvent((event) => {
    event.preventDefault();
    zoomTo(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
  });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, []);

  function apply() {
    setError(null);
    try {
      onApply(cropToDataUrl({ image: imageRef.current, frame, zoom, offset }));
    } catch (err) {
      setError(err.message || 'The logo could not be cropped.');
    }
  }

  function onKeyDown(event) {
    const step = event.shiftKey ? 20 : 4;
    const moves = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[event.key]) {
      event.preventDefault();
      const [dx, dy] = moves[event.key];
      moveTo({ x: offset.x + dx, y: offset.y + dy });
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomTo(zoom * 1.1);
    } else if (event.key === '-') {
      event.preventDefault();
      zoomTo(zoom / 1.1);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Crop your logo"
      description="Drag the picture to move it and zoom until your logo fills the frame. Only what is inside the frame is kept."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply} disabled={!natural}>
            Use this logo
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          label="Frame shape"
          model="radio"
          size="sm"
          options={SHAPES}
          value={shape}
          onChange={(next) => {
            setShape(next);
            setOffset({ x: 0, y: 0 });
          }}
        />

        <div className="flex justify-center rounded-xl bg-slate-100 p-4 dark:bg-white/5">
          <div
            ref={stageRef}
            role="application"
            aria-label="Crop area. Drag or use the arrow keys to move the logo, + and − to zoom."
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              drag.current = { x: event.clientX, y: event.clientY, from: offset };
            }}
            onPointerMove={(event) => {
              if (!drag.current) return;
              const { x, y, from } = drag.current;
              moveTo({ x: from.x + event.clientX - x, y: from.y + event.clientY - y });
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            className="relative cursor-grab touch-none overflow-hidden rounded-lg shadow-sm ring-2 ring-brand-500 select-none focus:outline-none focus-visible:ring-4 active:cursor-grabbing"
            style={{ width: frame.width, height: frame.height, ...CHECKER }}
          >
            <img
              ref={imageRef}
              src={source}
              alt="Logo being cropped"
              draggable={false}
              onLoad={(event) => {
                const img = event.currentTarget;
                setNatural({
                  width: img.naturalWidth || 1,
                  height: img.naturalHeight || 1,
                });
              }}
              onError={() => setError('This picture could not be opened. Try a PNG or JPEG file.')}
              className="pointer-events-none absolute max-w-none"
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => zoomTo(zoom / 1.2)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
          >
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <input
            type="range"
            aria-label="Zoom"
            min={ZOOM_MIN}
            max={ZOOM_MAX}
            step={0.01}
            value={zoom}
            onChange={(e) => zoomTo(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-brand-600"
          />
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => zoomTo(zoom * 1.2)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
          >
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="w-12 text-right text-xs text-muted tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setZoom(1);
              setOffset({ x: 0, y: 0 });
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Button>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <Move className="h-3.5 w-3.5" aria-hidden="true" />
          Drag to move, scroll or use the slider to zoom. Empty parts of the frame stay transparent.
        </p>
        <FormError message={error} />
      </div>
    </Modal>
  );
}
