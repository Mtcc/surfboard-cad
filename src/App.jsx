import { useState, useMemo } from 'react';
import Viewport3D from './components/Viewport3D';
import ParameterPanel from './components/ParameterPanel';
import InfoPanel from './components/InfoPanel';
import { Icon } from './components/Icon';
import { T } from './theme';
// Wave engine + physics parked for now — files retained under components/WaveEngine and physics/
import { TEMPLATES } from './data/templates';
import { calculateVolume } from './geometry/surfboardGeometry';

// Default to performance shortboard
const DEFAULT_PARAMS = {
  ...TEMPLATES.performanceShortboard.params,
  boardType: 'performanceShortboard',
  lengthIn: TEMPLATES.performanceShortboard.params.lengthFt * 12 + TEMPLATES.performanceShortboard.params.lengthIn_extra,
};

export default function App() {
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [activeView, setActiveView] = useState('perspective');

  const handleParamChange = (newParams) => {
    const lengthIn = newParams.lengthFt * 12 + (newParams.lengthIn_extra || 0);
    const updated = { ...newParams, lengthIn };

    // Dependent parameters: when max width changes, scale nose/tail proportionally
    const oldMaxWidth = params.widePointWidthIn || params.widthIn;
    const newMaxWidth = newParams.widePointWidthIn ?? newParams.widthIn;

    // If max width changed, scale dependent width params
    if (newMaxWidth && oldMaxWidth && newMaxWidth !== oldMaxWidth) {
      const scale = newMaxWidth / oldMaxWidth;

      // Scale nose width (maintain ratio)
      if (params.noseWidthIn && !newParams._noseWidthManual) {
        updated.noseWidthIn = parseFloat((params.noseWidthIn * scale).toFixed(2));
      }

      // Scale tail width (maintain ratio)
      if (params.tailWidthIn && !newParams._tailWidthManual) {
        updated.tailWidthIn = parseFloat((params.tailWidthIn * scale).toFixed(2));
      }
    }

    // Keep widthIn and widePointWidthIn in sync (they're both "max width")
    if (newParams.widthIn !== undefined && newParams.widthIn !== params.widthIn) {
      updated.widePointWidthIn = newParams.widthIn;
    } else if (newParams.widePointWidthIn !== undefined && newParams.widePointWidthIn !== params.widePointWidthIn) {
      updated.widthIn = newParams.widePointWidthIn;
    }

    // Scale wide point position when length changes
    const oldLength = params.lengthFt * 12 + (params.lengthIn_extra || 0);
    if (lengthIn !== oldLength && oldLength > 0) {
      const wpRatio = params.widePointIn / oldLength;
      updated.widePointIn = Math.round(lengthIn * wpRatio);
    }

    setParams(updated);
  };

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
            { label: 'Width', value: `${params.widthIn}"` },
            { label: 'Thickness', value: `${params.thicknessIn}"` },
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
          <button
            onClick={() => {
              const json = JSON.stringify(params, null, 2);
              const blob = new Blob([json], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'surfboard_design.json';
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
                    handleParamChange(p);
                  } catch {
                    alert('Invalid design file');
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
            <ParameterPanel params={params} onChange={handleParamChange} onViewChange={setActiveView} />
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
        </div>

        {/* Right panel - templates, specs, export */}
        <div style={{
          width: 280,
          flexShrink: 0,
          borderLeft: '1px solid rgba(255,255,255,0.08)',
          overflow: 'hidden',
        }}>
          <InfoPanel params={params} onChange={handleParamChange} />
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
