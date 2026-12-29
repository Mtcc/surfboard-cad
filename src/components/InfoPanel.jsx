/**
 * InfoPanel - Right sidebar: Chat AI, Templates, Measurements, Export
 */

import { useState } from 'react';
import { TEMPLATE_LIST } from '../data/templates';
import { calculateVolume } from '../geometry/surfboardGeometry';
import ChatPanel from './ChatPanel';
import { Icon } from './Icon';
import { T, microLabel } from '../theme';
import { fixAll } from '../design/rules';
import { resolveZones } from '../geometry/bottomContour';
import { CONCAVE_TYPES } from '../data/concavePresets';
import { exportBoard } from '../export/exportBoard';
import { DEFAULT_CNC, CNC_LIMITS, checkCnc } from '../export/gcode';

// Guild Factor lookup: target volume = weight(kg) * GF
const GUILD_FACTORS = {
  beginner:     { lo: 0.60, hi: 0.70, label: 'Beginner' },
  intermediate: { lo: 0.44, hi: 0.52, label: 'Intermediate' },
  advanced:     { lo: 0.38, hi: 0.44, label: 'Advanced' },
  pro:          { lo: 0.34, hi: 0.38, label: 'Pro / Expert' },
};

function GuildFactorWidget({ volume }) {
  const [weightLbs, setWeightLbs] = useState(175);
  const [skill, setSkill] = useState('intermediate');

  const weightKg = weightLbs * 0.4536;
  const gf = GUILD_FACTORS[skill];
  const targetLo = weightKg * gf.lo;
  const targetHi = weightKg * gf.hi;
  const inRange = volume >= targetLo && volume <= targetHi;
  const tooLow  = volume < targetLo;

  return (
    <div style={{
      background: T.surface,
      border: `1px solid ${T.border}`,
      borderRadius: T.rLg, padding: '12px 13px', marginBottom: 16,
    }}>
      <div style={{ ...microLabel, marginBottom: 10 }}>
        Volume Fit (Guild Factor)
      </div>

      {/* Inputs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 3 }}>Weight (lbs)</div>
          <input
            type="number"
            value={weightLbs}
            min={80} max={300} step={5}
            onChange={e => setWeightLbs(Number(e.target.value))}
            style={{
              width: '100%', boxSizing: 'border-box',
              background: 'rgba(255,255,255,0.07)',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 5, color: '#fff', padding: '4px 7px',
              fontSize: 12, fontFamily: 'monospace',
            }}
          />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginBottom: 3 }}>Skill</div>
          <select
            value={skill}
            onChange={e => setSkill(e.target.value)}
            style={{
              width: '100%', background: 'rgba(255,255,255,0.07)',
              border: '1px solid rgba(255,255,255,0.14)', borderRadius: 5,
              color: '#fff', padding: '4px 7px', fontSize: 11, fontFamily: 'inherit',
            }}
          >
            {Object.entries(GUILD_FACTORS).map(([k, v]) => (
              <option key={k} value={k} style={{ background: '#0d1520' }}>{v.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Result */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
        <span style={{ fontSize: 11, color: T.textDim }}>
          Target: <strong style={{ color: T.text, fontWeight: 600 }}>{targetLo.toFixed(1)}–{targetHi.toFixed(1)}L</strong>
        </span>
        <span style={{
          fontSize: 11, fontWeight: 600,
          color: inRange ? T.positive : T.warn,
        }}>
          {inRange ? 'Good fit' : tooLow ? 'Too low (add volume)' : 'A bit high (more advanced)'}
        </span>
      </div>

      {/* Bar */}
      <div style={{ position: 'relative', height: 6, background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'visible' }}>
        {/* Target range band */}
        {(() => {
          const barMax = Math.max(targetHi * 1.3, volume * 1.15, 60);
          const lo = Math.min(targetLo / barMax, 1);
          const hi = Math.min(targetHi / barMax, 1);
          const cur = Math.min(volume / barMax, 1);
          return (
            <>
              <div style={{
                position: 'absolute', top: 0, height: '100%',
                left: `${lo * 100}%`, width: `${(hi - lo) * 100}%`,
                background: 'rgba(57,211,160,0.32)', borderRadius: 3,
              }} />
              <div style={{
                position: 'absolute', top: -3, width: 2, height: 12,
                left: `calc(${cur * 100}% - 1px)`,
                background: inRange ? T.positive : T.warn,
                borderRadius: 1,
              }} />
            </>
          );
        })()}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
        <span style={{ fontSize: 9.5, color: T.textMuted }}>{weightKg.toFixed(0)}kg × {gf.lo.toFixed(2)}</span>
        <span style={{ fontSize: 9.5, color: T.accentText }}>Current: {volume.toFixed(1)}L</span>
        <span style={{ fontSize: 9.5, color: T.textMuted }}>GF {gf.hi.toFixed(2)}</span>
      </div>
    </div>
  );
}

function formatLength(ft, extra) {
  return `${ft}'${(extra || 0)}"`;
}

function MeasurementRow({ label, value, unit, highlight }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      padding: '5px 0', borderBottom: `1px solid ${T.border}`,
    }}>
      <span style={{ fontSize: 12, color: T.textDim }}>{label}</span>
      <span style={{
        fontSize: 12.5, fontWeight: 600, fontFamily: T.mono,
        color: highlight ? T.positive : T.text,
      }}>
        {value}{unit && <span style={{ fontSize: 10, color: T.textFaint, marginLeft: 2 }}>{unit}</span>}
      </span>
    </div>
  );
}

export default function InfoPanel({ params, onChange, onLoad, issues }) {
  const [activeTab, setActiveTab] = useState('chat');

  const lengthIn = params.lengthFt * 12 + (params.lengthIn_extra || 0);
  const volume = (() => {
    try { return calculateVolume({ ...params, lengthIn }); } catch { return 0; }
  })();

  const tabs = [
    { id: 'chat',         label: 'AI Chat',    icon: 'chat' },
    { id: 'templates',    label: 'Templates',  icon: 'templates' },
    { id: 'measurements', label: 'Specs',      icon: 'specs' },
    { id: 'export',       label: 'Export',     icon: 'download' },
  ];

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* Tab bar */}
      <div style={{
        display: 'flex',
        borderBottom: `1px solid ${T.border}`,
        flexShrink: 0,
      }}>
        {tabs.map(tab => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                flex: 1,
                padding: '10px 2px 9px',
                border: 'none',
                background: 'none',
                cursor: 'pointer',
                fontSize: 9.5,
                fontWeight: 550,
                letterSpacing: '0.03em',
                color: active ? T.accentText : T.textFaint,
                borderBottom: active ? `2px solid ${T.accent}` : '2px solid transparent',
                marginBottom: -1,
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                transition: 'color 0.15s',
              }}
            >
              <Icon name={tab.icon} size={16} />
              <span>{tab.label}{tab.id === 'export' && issues.length > 0 && (
                <span style={{ color: issues.some(i => i.level === 'error') ? T.error : T.warn }}> ({issues.length})</span>
              )}</span>
            </button>
          );
        })}
      </div>

      {/* Tab content */}
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>

        {activeTab === 'chat' && (
          <ChatPanel
            params={params}
            onParamChange={onChange}
            apiKey=""
          />
        )}

        {activeTab === 'templates' && (
          <div style={{ overflowY: 'auto', padding: '12px 12px' }}>
            <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.3)', marginBottom: 12, lineHeight: 1.5 }}>
              Load a starting template and customize from there.
            </p>
            {TEMPLATE_LIST.map(template => (
              <button
                key={template.id}
                onClick={() => onLoad({
                  ...template.params,
                  boardType: template.boardType || template.id,
                })}
                style={{
                  width: '100%', textAlign: 'left',
                  background: T.surface,
                  border: `1px solid ${T.border}`,
                  borderRadius: T.rMd, padding: '10px 12px', marginBottom: 8,
                  cursor: 'pointer', color: T.text, transition: 'border-color 0.15s',
                }}
                onMouseEnter={e => e.currentTarget.style.borderColor = T.borderStrong}
                onMouseLeave={e => e.currentTarget.style.borderColor = T.border}
              >
                <div style={{ marginBottom: 3 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>{template.name}</span>
                </div>
                <div style={{ fontSize: 11, color: T.textFaint, lineHeight: 1.45, marginBottom: 7 }}>
                  {template.description}
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  {[
                    formatLength(template.params.lengthFt, template.params.lengthIn_extra),
                    `${template.params.widthIn}"`,
                    `${template.params.thicknessIn}"`,
                    template.params.tailShape,
                  ].map((v, i) => (
                    <span key={i} style={{ fontSize: 10.5, color: T.textDim, fontFamily: T.mono }}>{v}</span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        )}

        {activeTab === 'measurements' && (
          <div style={{ overflowY: 'auto', padding: '12px 14px' }}>
            {/* Volume hero */}
            <div style={{
              background: T.surface,
              border: `1px solid ${T.border}`,
              borderRadius: T.rLg, padding: '13px 14px',
              marginBottom: 16, textAlign: 'center',
            }}>
              <div style={{ ...microLabel, marginBottom: 4 }}>
                Volume (measured from the 3D shape)
              </div>
              <div style={{ fontSize: 30, fontWeight: 600, color: T.positive, fontFamily: T.mono, lineHeight: 1, letterSpacing: '-0.02em' }}>
                {volume.toFixed(1)}
                <span style={{ fontSize: 14, fontWeight: 500, marginLeft: 4, color: T.textDim }}>L</span>
              </div>
            </div>

            <GuildFactorWidget volume={volume} />

            {[
              {
                title: 'Core Dimensions',
                rows: [
                  ['Length', formatLength(params.lengthFt, params.lengthIn_extra), '', true],
                  ['Width', params.widthIn.toFixed(3), '"', true],
                  ['Thickness', params.thicknessIn.toFixed(3), '"', true],
                ],
              },
              {
                title: 'Outline',
                rows: [
                  ['Nose Width (12")', params.noseWidthIn.toFixed(3), '"'],
                  ['Wide Point', `${params.widePointIn.toFixed(2)}"`, ' from nose'],
                  ['Wide Point Width', params.widePointWidthIn.toFixed(3), '"'],
                  ['Tail Width (12")', params.tailWidthIn.toFixed(3), '"'],
                ],
              },
              {
                title: 'Rocker',
                rows: [
                  ['Nose Rocker', params.noseRockerIn.toFixed(3), '"'],
                  ['Tail Rocker', params.tailRockerIn.toFixed(3), '"'],
                  ['Entry Curve', params.entryRocker],
                  ['Exit Curve', params.exitRocker],
                ],
              },
              {
                title: 'Shape',
                rows: [
                  ['Rails', params.railType],
                  ['Bottom', [...new Set(resolveZones(params).map(z => CONCAVE_TYPES[z.type].label))].join(' / ')],
                  ['Tail Shape', params.tailShape],
                  ['Fin Setup', params.finConfig],
                  ['Deck Dome', params.deckDome],
                ],
              },
            ].map(section => (
              <div key={section.title} style={{ marginBottom: 16 }}>
                <div style={{ ...microLabel, marginBottom: 6 }}>
                  {section.title}
                </div>
                {section.rows.map(([label, value, unit, hi]) => (
                  <MeasurementRow key={label} label={label} value={value} unit={unit} highlight={hi} />
                ))}
              </div>
            ))}
          </div>
        )}

        {activeTab === 'export' && (
          <div style={{ overflowY: 'auto', padding: '12px 12px' }}>
            <DesignCheck params={params} issues={issues} onChange={onChange} />
            <ExportPanel key={JSON.stringify(params)} params={params} issues={issues} />
          </div>
        )}
      </div>
    </div>
  );
}

function DesignCheck({ params, issues, onChange }) {
  const card = {
    background: T.surface, borderRadius: T.rMd, padding: '10px 12px', marginBottom: 14,
    border: `1px solid ${issues.length ? T.borderStrong : 'rgba(57,211,160,0.3)'}`,
  };
  const small = {
    padding: '3px 9px', borderRadius: T.rSm, border: `1px solid ${T.accentBorder}`,
    background: T.accentSurface, color: T.accentText, fontSize: 11, cursor: 'pointer', flexShrink: 0,
  };
  if (!issues.length) {
    return <div style={{ ...card, fontSize: 12, color: T.positive }}>Design check passed</div>;
  }
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <span style={{ fontSize: 12.5, fontWeight: 600 }}>Design check</span>
        {issues.filter(i => i.patch).length > 1 && (
          <button style={small} onClick={() => onChange(fixAll(params))}>Fix all</button>
        )}
      </div>
      {issues.map(i => (
        <div key={i.title} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 0', borderTop: `1px solid ${T.border}` }}>
          <div style={{ flex: 1, fontSize: 11.5, lineHeight: 1.45 }}>
            <div style={{ color: i.level === 'error' ? T.error : T.warn }}>{i.level === 'error' ? 'Must fix: ' : ''}{i.title}</div>
            <div style={{ color: T.textDim }}>{i.detail}</div>
          </div>
          {i.patch && <button style={small} onClick={() => onChange({ ...params, ...i.patch })}>Fix</button>}
        </div>
      ))}
    </div>
  );
}

const CNC_FIELDS = [
  ['cutterDia', 'Ball-nose cutter', 'mm'], ['stepover', 'Stepover', 'mm'],
  ['depthPerPass', 'Depth per pass', 'mm'], ['safeZ', 'Safe height', 'mm'],
  ['feed', 'Cutting speed', 'mm/min'], ['plunge', 'Plunge speed', 'mm/min'], ['rpm', 'Spindle', 'rpm'],
];

// Machine settings outlive edits to the board
let savedCnc = DEFAULT_CNC;

function ExportPanel({ params, issues }) {
  const [status, setStatus] = useState(null); // { ok: boolean, text: string }
  const [accepted, setAccepted] = useState(false);
  const [simulate, setSimulate] = useState(false);
  const [cnc, setCnc] = useState(savedCnc);

  const blocked = issues.some(i => i.level === 'error');
  const needsOk = !blocked && issues.length > 0 && !accepted;
  const cncProblems = checkCnc(cnc);

  function doExport(opt) {
    setStatus({ ok: true, text: `Making ${opt.label}…` });
    // Let the message paint first: tool paths take a few seconds
    setTimeout(() => {
      try {
        const info = exportBoard(params, opt.id, cnc);
        setStatus({ ok: true, text: `${opt.label} downloaded.${info.blockL
          ? ` Needs a foam block at least ${info.blockL} x ${info.blockW} mm, exactly ${info.blockH} mm thick, and a cutter that reaches ${info.reach} mm. About ${Math.round(info.minutes)} min of cutting. Simulate it first.` : ''}` });
      } catch (err) {
        setStatus({ ok: false, text: err.message });
      }
    }, 30);
  }

  const files = [
    { id: 'stl', icon: 'cube', label: 'STL', desc: 'Closed 3D model in mm, for 3D printing or CAM software' },
    { id: 'dxf', icon: 'vector', label: 'DXF', desc: 'Full-size outline, side profile and cross sections in inches' },
    { id: 'json', icon: 'save', label: 'Design file', desc: 'Reload it here later' },
  ];
  const cuts = [
    { id: 'gcode-deck', icon: 'cpu', label: 'G-code: deck', desc: 'Run first' },
    { id: 'gcode-bottom', icon: 'cpu', label: 'G-code: bottom', desc: 'Run after flipping the block' },
  ];

  const button = (opt, off) => (
    <button
      key={opt.id}
      onClick={() => doExport(opt)}
      disabled={off}
      style={{
        width: '100%', textAlign: 'left', background: T.surface,
        border: `1px solid ${T.border}`, borderRadius: T.rMd, padding: '10px 12px', marginBottom: 8,
        cursor: off ? 'not-allowed' : 'pointer', color: T.text, opacity: off ? 0.4 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 3 }}>
        <span style={{ color: T.textDim, display: 'flex' }}><Icon name={opt.icon} size={16} /></span>
        <span style={{ fontSize: 12.5, fontWeight: 600 }}>{opt.label}</span>
      </div>
      <div style={{ fontSize: 11, color: T.textDim, paddingLeft: 25 }}>{opt.desc}</div>
    </button>
  );
  const tick = (value, set, text) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 11.5, color: T.text, lineHeight: 1.45, margin: '4px 0 12px', cursor: 'pointer' }}>
      <input type="checkbox" checked={value} onChange={e => set(e.target.checked)} style={{ accentColor: T.accent, marginTop: 2 }} />
      <span>{text}</span>
    </label>
  );

  return (
    <div>
      {blocked && <p style={{ fontSize: 11.5, color: T.error, marginBottom: 12 }}>Fix the items marked Must fix to turn on STL, DXF and G-code.</p>}
      {!blocked && issues.length > 0 && tick(accepted, setAccepted, 'I meant to go outside the normal range')}
      {files.map(f => button(f, f.id !== 'json' && (blocked || needsOk)))}

      <div style={{ ...microLabel, margin: '16px 0 8px' }}>CNC foam cutting</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
        {CNC_FIELDS.map(([key, label, unit]) => (
          <label key={key} style={{ fontSize: 10.5, color: T.textDim }}>
            {label} ({unit})
            <input
              type="number"
              value={Number.isFinite(cnc[key]) ? cnc[key] : ''}
              min={CNC_LIMITS[key][0]} max={CNC_LIMITS[key][1]}
              onChange={e => { savedCnc = { ...cnc, [key]: parseFloat(e.target.value) }; setCnc(savedCnc); }}
              style={{
                width: '100%', boxSizing: 'border-box', marginTop: 3, background: 'rgba(255,255,255,0.07)',
                border: `1px solid ${T.borderStrong}`, borderRadius: 5, color: '#fff', padding: '4px 7px', fontSize: 12, fontFamily: T.mono,
              }}
            />
          </label>
        ))}
      </div>
      {cncProblems.map(t => <div key={t} style={{ fontSize: 11, color: T.error, marginBottom: 6 }}>{t}</div>)}
      {tick(simulate, setSimulate, 'I will run this in a CNC simulator before cutting. It has not been tested on a real machine.')}
      {cuts.map(c => button(c, blocked || needsOk || !simulate || cncProblems.length > 0))}

      {status && (
        <div role="status" style={{
          marginTop: 10, padding: '8px 12px', borderRadius: T.rSm, background: T.surface,
          border: `1px solid ${status.ok ? 'rgba(57,211,160,0.3)' : 'rgba(255,95,95,0.3)'}`,
          fontSize: 12, lineHeight: 1.45, color: status.ok ? T.positive : T.error,
        }}>
          {status.text}
        </div>
      )}
    </div>
  );
}
