import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import Viewport3D from './components/Viewport3D';
import ParameterPanel from './components/ParameterPanel';
import InfoPanel from './components/InfoPanel';
import { Icon } from './components/Icon';
import { T } from './theme';
// Wave engine + physics parked for now — files retained under components/WaveEngine and physics/
import { TEMPLATES } from './data/templates';
import { calculateVolume } from './geometry/surfboardGeometry';
import { applyEdit, constrain, checkDesign } from './design/rules';
import { buildJSON, fileBase } from './export/exportBoard';

// Default to performance shortboard
const DEFAULT_PARAMS = constrain({
  ...TEMPLATES.performanceShortboard.params,
  boardType: 'performanceShortboard',
}).params;

export default function App() {
  // past / future hold whole boards, so undo always lands on a sound design
  const [history, setHistory] = useState({ past: [], params: DEFAULT_PARAMS, future: [] });
  const [activeView, setActiveView] = useState('perspective');
  const [guard, setGuard] = useState(true);
  const [notice, setNotice] = useState(null);
  const lastEdit = useRef(0);
  const { params } = history;

  // `fresh` starts a new undo step; otherwise quick successive edits (a slider
  // being dragged) share one step.
  const commit = useCallback(({ params: next, notes }, fresh) => {
    const now = Date.now(), newStep = fresh || now - lastEdit.current > 500;
    lastEdit.current = fresh ? 0 : now;
    setHistory(h => ({ past: newStep ? [...h.past, h.params].slice(-100) : h.past, params: next, future: [] }));
    setNotice(notes.length ? { text: notes.slice(0, 3).join('. ') + (notes.length > 3 ? `, and ${notes.length - 3} more` : '') } : null);
  }, []);

  const handleParamChange = (next) => commit(applyEdit(params, next));
  // Whole boards (templates, files) are taken as they are, never scaled from the current one
  const loadBoard = useCallback((next) => commit(constrain(next), true), [commit]);

  const undo = useCallback(() => {
    lastEdit.current = 0; setNotice(null);
    setHistory(h => (h.past.length ? { past: h.past.slice(0, -1), params: h.past[h.past.length - 1], future: [h.params, ...h.future] } : h));
  }, []);
  const redo = useCallback(() => {
    lastEdit.current = 0; setNotice(null);
    setHistory(h => (h.future.length ? { past: [...h.past, h.params], params: h.future[0], future: h.future.slice(1) } : h));
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
      if (e.target?.tagName === 'TEXTAREA' || ['text', 'password', 'number'].includes(e.target?.type)) return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const issues = useMemo(() => checkDesign(params), [params]);

  // Derived measurements for header bar
  const volume = useMemo(() => {
    try {
      return calculateVolume(params);
    } catch {
      return 0;
    }
  }, [params]);

  const lengthLabel = `${params.lengthFt}'${(params.lengthIn_extra || 0).toString()}"`;

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      background: T.bg,
      color: T.text,
      fontFamily: T.sans,
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
    }}>
      {/* Header */}
      <header style={{
        height: 52,
        background: T.bgPanel,
        borderBottom: `1px solid ${T.border}`,
        display: 'flex',
        alignItems: 'center',
        padding: '0 20px',
        flexShrink: 0,
        gap: 24,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span style={{ color: T.accentText, display: 'flex' }}><Icon name="board" size={18} /></span>
          <span style={{ fontWeight: 650, fontSize: 14.5, letterSpacing: '-0.01em', color: T.text }}>
            Surfboard<span style={{ color: T.textDim, fontWeight: 500 }}>&nbsp;CAD</span>
          </span>
          <span style={{
            fontSize: 9,
            fontWeight: 600,
            background: T.surface,
            color: T.textFaint,
            padding: '2px 6px',
            borderRadius: 4,
            letterSpacing: '0.09em',
            border: `1px solid ${T.border}`,
            marginLeft: 2,
          }}>BETA</span>
        </div>

        <div style={{ flex: 1 }} />

        {/* Quick stats */}
        <div style={{ display: 'flex', gap: 22, alignItems: 'center' }}>
          {[
            { label: 'Length', value: lengthLabel },
            { label: 'Width', value: `${+params.widthIn.toFixed(2)}"` },
            { label: 'Thickness', value: `${+params.thicknessIn.toFixed(2)}"` },
            { label: 'Volume', value: `${volume.toFixed(1)}L`, highlight: true },
          ].map(({ label, value, highlight }) => (
            <div key={label} style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 8.5, color: T.textFaint, textTransform: 'uppercase', letterSpacing: '0.11em', marginBottom: 1 }}>{label}</div>
              <div style={{
                fontSize: 13,
                fontWeight: 600,
                fontFamily: T.mono,
                color: highlight ? T.positive : T.text,
              }}>{value}</div>
            </div>
          ))}
        </div>

        <div style={{ flex: 1 }} />

        {/* Save / Load */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={undo} disabled={!history.past.length} title="Undo (Ctrl+Z)" style={{ ...btnStyle, opacity: history.past.length ? 1 : 0.4 }}>Undo</button>
          <button onClick={redo} disabled={!history.future.length} title="Redo (Ctrl+Shift+Z)" style={{ ...btnStyle, opacity: history.future.length ? 1 : 0.4 }}>Redo</button>
          <button
            onClick={() => {
              const url = URL.createObjectURL(new Blob([buildJSON(params)], { type: 'application/json' }));
              const a = document.createElement('a');
              a.href = url;
              a.download = `${fileBase(params)}.json`;
              a.click();
            }}
            style={btnStyle}
          >
            Save
          </button>
          <label style={{ ...btnStyle, cursor: 'pointer' }}>
            Load
            <input
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = evt => {
                  try {
                    const data = JSON.parse(evt.target.result);
                    const p = data.params || data;
                    if (!p || typeof p !== 'object' || p.lengthFt == null || (p.widthIn ?? p.widePointWidthIn) == null) throw new Error();
                    loadBoard(p);
                  } catch {
                    setNotice({ error: true, text: 'That file is not a Surfboard CAD design. Your current board was not changed.' });
                  }
                };
                reader.readAsText(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </header>

      {/* Main layout */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        {/* Left panel - parameters */}
        <div style={{
          width: 260,
          flexShrink: 0,
          borderRight: '1px solid rgba(255,255,255,0.08)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}>
          <div style={{
            padding: '10px 14px 6px',
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            fontSize: 10,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.1em',
            color: 'rgba(255,255,255,0.3)',
          }}>
            Parameters
          </div>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <ParameterPanel params={params} onChange={handleParamChange} onViewChange={setActiveView} guard={guard} onGuardChange={setGuard} />
          </div>
        </div>

        {/* Center - 3D viewport */}
        <div style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
          <Viewport3D
            params={params}
            activeView={activeView}
            onViewChange={setActiveView}
            onParamsChange={handleParamChange}
          />
          {notice && (
            <div role="status" style={{
              position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 20,
              maxWidth: 420, padding: '8px 13px', borderRadius: T.rMd, fontSize: 12, lineHeight: 1.45,
              background: 'rgba(12,15,20,0.94)', color: T.text,
              border: `1px solid ${notice.error ? T.error : T.warn}`,
            }}>{notice.text}</div>
          )}
        </div>

        {/* Right panel - templates, specs, export */}
        <div style={{
          width: 280,
          flexShrink: 0,
          borderLeft: '1px solid rgba(255,255,255,0.08)',
          overflow: 'hidden',
        }}>
          <InfoPanel params={params} onChange={handleParamChange} onLoad={loadBoard} issues={issues} />
        </div>
      </div>
    </div>
  );
}

const btnStyle = {
  padding: '5px 13px',
  borderRadius: T.rSm,
  border: `1px solid ${T.border}`,
  background: T.surface,
  color: T.textDim,
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 550,
  display: 'inline-flex',
  alignItems: 'center',
};
