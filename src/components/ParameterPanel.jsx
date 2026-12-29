/**
 * ParameterPanel — Left sidebar with all surfboard controls
 * Features: validation indicators (green/yellow/red),
 * guarded slider ranges, collapsible sections.
 */

import { useState, useCallback } from 'react';
import { validateParam, BOARD_CONSTRAINTS } from '../data/constraints';
import { getBoard, NOSE_STATIONS, TAIL_STATIONS, STATION_LIMIT } from '../geometry/boardModel';
import { sliderLimits } from '../design/rules';
import { Icon } from './Icon';
import { T, microLabel } from '../theme';

// ─── Status indicator dot ────────────────────────────────────────────────────
const STATUS_COLOR = {
  ok:   T.positive,
  warn: T.warn,
  error: T.error,
};

function StatusDot({ status, message }) {
  const [hovered, setHovered] = useState(false);
  if (status === 'ok') return null;
  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          width: 6, height: 6, borderRadius: '50%',
          background: STATUS_COLOR[status],
          marginLeft: 6, cursor: 'help', flexShrink: 0,
        }}
      />
      {hovered && message && (
        <div style={{
          position: 'absolute', bottom: '130%', left: 0,
          background: '#161a22',
          border: `1px solid ${T.borderStrong}`,
          borderRadius: T.rSm, padding: '7px 10px',
          fontSize: 11, color: T.text,
          whiteSpace: 'nowrap', zIndex: 100,
          boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
          maxWidth: 240, lineHeight: 1.45,
          minWidth: 160,
        }}>
          {message}
        </div>
      )}
    </div>
  );
}

// ─── Slider control ──────────────────────────────────────────────────────────
function Slider({ label, value, min, max, step, unit, onChange, displayValue, status, statusMsg, disabled }) {
  const display = displayValue !== undefined ? displayValue : `${value}${unit || ''}`;
  return (
    <div style={{ marginBottom: 11 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ fontSize: 11.5, color: disabled ? T.textFaint : T.textDim }}>
            {label}
          </span>
          <StatusDot status={status || 'ok'} message={statusMsg} />
        </div>
        <span style={{
          fontSize: 12, fontWeight: 600, fontFamily: T.mono,
          color: STATUS_COLOR[status] || T.text,
        }}>
          {display}
        </span>
      </div>
      <div style={{ position: 'relative' }}>
        <input
          type="range"
          min={min} max={max} step={step}
          value={Math.min(max, Math.max(min, value))}
          onChange={e => !disabled && onChange(parseFloat(e.target.value))}
          disabled={disabled}
          style={{
            width: '100%',
            accentColor: STATUS_COLOR[status] || T.accent,
            opacity: disabled ? 0.4 : 1,
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        />
      </div>
    </div>
  );
}

// ─── Select control ──────────────────────────────────────────────────────────
function Select({ label, value, options, onChange }) {
  return (
    <div style={{ marginBottom: 11 }}>
      <div style={{ marginBottom: 4 }}>
        <span style={{ fontSize: 11.5, color: T.textDim }}>{label}</span>
      </div>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{
          width: '100%', background: T.surface,
          border: `1px solid ${T.border}`, borderRadius: T.rSm,
          color: T.text, padding: '6px 8px', fontSize: 12, fontFamily: 'inherit',
        }}
      >
        {options.map(([val, lbl]) => (
          <option key={val} value={val} style={{ background: T.bg }}>{lbl}</option>
        ))}
      </select>
    </div>
  );
}

// ─── Collapsible section ─────────────────────────────────────────────────────
function Section({ title, children, defaultOpen = true, badge }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ marginBottom: 16 }}>
      <div
        onClick={() => setOpen(o => !o)}
        style={{
          ...microLabel,
          color: T.textDim,
          borderBottom: `1px solid ${T.border}`,
          paddingBottom: 7, marginBottom: open ? 11 : 0,
          cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          {title}
          {badge && <span style={{ marginLeft: 7, width: 6, height: 6, borderRadius: '50%', background: badge.color, display: 'inline-block' }} />}
        </span>
        <span style={{ color: T.textMuted, display: 'flex' }}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
        </span>
      </div>
      {open && <div>{children}</div>}
    </div>
  );
}

// ─── Board type indicator ─────────────────────────────────────────────────────
function BoardTypeTag({ boardType, constraints }) {
  if (!constraints) return null;
  return (
    <div style={{
      fontSize: 10, fontWeight: 600, textTransform: 'uppercase',
      letterSpacing: '0.08em', color: T.accentText,
      background: T.accentSurface,
      border: `1px solid ${T.accentBorder}`,
      borderRadius: T.rSm, padding: '3px 9px', display: 'inline-block',
      marginBottom: 13,
    }}>
      {constraints.label || boardType}
    </div>
  );
}

// Parameter → ideal view mapping
const PARAM_VIEW_MAP = {
  // Rocker params → side view
  noseRockerIn: 'side',
  tailRockerIn: 'side',
  rockerType: 'side',
  entryRocker: 'side',
  exitRocker: 'side',

  // Concave zones → concave view (underneath)
  concaveZones: 'concave',

  // Rail params → rails view (angled)
  railType: 'rails',
  railApex: 'rails',

  // Thickness params → side or rails view
  noseThicknessIn: 'side',
  tailThicknessIn: 'side',
  deckDome: 'rails',

  // Tail shape → tail view
  tailShape: 'tail',
  swallowDepthIn: 'tail',

  // Nose shape → nose view
  noseShape: 'nose',

  // Outline params → top view
  widePointIn: 'top',
  noseWidthIn: 'top',
  widePointWidthIn: 'top',
  noseWidth1: 'top',
  noseWidth3: 'top',
  noseWidth6: 'top',
  noseWidth9: 'top',
  noseWidth18: 'top',
  noseWidth24: 'top',
  tailWidthIn: 'top',
  tailWidth1: 'top',
  tailWidth3: 'top',
  tailWidth6: 'top',
  tailWidth9: 'top',
  tailWidth18: 'top',
  tailWidth24: 'top',
};

// ─── Main panel ──────────────────────────────────────────────────────────────
export default function ParameterPanel({ params, onChange, onViewChange, guard, onGuardChange }) {
  const L = params.lengthFt * 12 + (params.lengthIn_extra || 0);
  const boardType = params.boardType;
  const C = BOARD_CONSTRAINTS[boardType];
  const lim = sliderLimits(params, guard);
  const board = getBoard(params);

  // Change a param, auto-switch view, and check for suggestions
  const set = useCallback((key, value) => {
    const next = { ...params, [key]: value };
    onChange(next);

    // Auto-switch to ideal view for this parameter
    if (onViewChange && PARAM_VIEW_MAP[key]) {
      onViewChange(PARAM_VIEW_MAP[key]);
    }
  }, [params, onChange, onViewChange]);

  // Alias for outline params (no longer needs special handling)
  const setOutline = set;

  // Validate a param for this board type
  const v = (key, value) => validateParam(boardType, key, value, params);

  const wvWP = v('widePointIn', params.widePointIn);
  const wvNose = v('noseWidthIn', params.noseWidthIn);
  const wvTail = v('tailWidthIn', params.tailWidthIn);
  const wvWidth = v('widthIn', params.widthIn);
  const wvNR = v('noseRockerIn', params.noseRockerIn);
  const wvTR = v('tailRockerIn', params.tailRockerIn);
  const wvThick = v('thicknessIn', params.thicknessIn);

  // Count warnings/errors for section badges
  const outlineBadge = [wvWP, wvNose, wvTail].some(w => w.status === 'error') ? { text: '●', color: '#ff5555' }
                     : [wvWP, wvNose, wvTail].some(w => w.status === 'warn')  ? { text: '●', color: '#f0c040' }
                     : null;

  const formatLength = (ft, extra) => `${ft}'${extra || 0}"`;

  // Wide point position as percentage display
  const wpPct = L > 0 ? (params.widePointIn / L * 100).toFixed(0) : '–';

  // Ideal wide point range for this board type
  const wpIdealRange = C?.widePointPct
    ? `Ideal: ${(C.widePointPct.ideal[0]*100).toFixed(0)}–${(C.widePointPct.ideal[1]*100).toFixed(0)}% from nose`
    : '';

  return (
    <div style={{
      height: '100%', overflowY: 'auto', padding: '14px 13px',
      boxSizing: 'border-box',
    }}>
      <BoardTypeTag boardType={boardType} constraints={C} />

      <label style={{
        display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer',
        fontSize: 11.5, color: T.textDim, lineHeight: 1.45, marginBottom: 14,
      }}>
        <input type="checkbox" checked={guard} onChange={e => onGuardChange(e.target.checked)} style={{ accentColor: T.accent, marginTop: 2 }} />
        <span>
          <span style={{ color: T.text, fontWeight: 600 }}>Guardrails</span><br />
          {guard ? 'Sliders stay in the normal range for this board.' : 'Wide ranges on. Check the Export tab before you build.'}
        </span>
      </label>

      {/* ── CORE DIMENSIONS ─────────────────────────────────────── */}
      <Section title="Core Dimensions">
        <Slider
          label="Length"
          value={L}
          min={lim.lengthIn.min} max={lim.lengthIn.max} step={0.5}
          displayValue={formatLength(params.lengthFt, params.lengthIn_extra)}
          onChange={v => {
            const ft = Math.floor(v / 12);
            onChange({ ...params, lengthFt: ft, lengthIn_extra: v - ft * 12 });
          }}
        />
        <Slider
          label="Width"
          value={params.widthIn}
          min={lim.widthIn.min} max={lim.widthIn.max} step={0.01}
          displayValue={`${params.widthIn.toFixed(2)}"`}
          status={wvWidth.status}
          statusMsg={wvWidth.message}
          onChange={v => set('widthIn', v)}
        />
        <Slider
          label="Thickness"
          value={params.thicknessIn}
          min={lim.thicknessIn.min} max={lim.thicknessIn.max} step={0.01}
          displayValue={`${params.thicknessIn.toFixed(2)}"`}
          status={wvThick.status}
          statusMsg={wvThick.message}
          onChange={v => set('thicknessIn', v)}
        />
      </Section>

      {/* ── OUTLINE SHAPE ───────────────────────────────────────── */}
      <Section title="Outline Shape" badge={outlineBadge}>
        <Slider
          label="Wide Point"
          value={params.widePointIn}
          min={lim.widePointIn.min} max={lim.widePointIn.max} step={0.01}
          displayValue={`${params.widePointIn.toFixed(2)}" (${wpPct}% from nose)`}
          status={wvWP.status}
          statusMsg={wvWP.message || wpIdealRange}
          onChange={v => setOutline('widePointIn', v)}
        />
        <Slider
          label={'Nose width (12")'}
          value={params.noseWidthIn}
          min={lim.noseWidthIn.min} max={lim.noseWidthIn.max} step={0.01}
          displayValue={`${params.noseWidthIn.toFixed(2)}"`}
          status={wvNose.status}
          statusMsg={wvNose.message}
          onChange={v => setOutline('noseWidthIn', v)}
        />
        <Slider
          label={'Tail width (12")'}
          value={params.tailWidthIn}
          min={lim.tailWidthIn.min} max={lim.tailWidthIn.max} step={0.01}
          displayValue={`${params.tailWidthIn.toFixed(2)}"`}
          status={wvTail.status}
          statusMsg={wvTail.message}
          onChange={v => setOutline('tailWidthIn', v)}
        />
      </Section>

      {/* ── OUTLINE STATIONS ────────────────────────────────────── */}
      <Section title="Outline Stations" defaultOpen={false}>
        <div style={{
          fontSize: 10, color: 'rgba(255,255,255,0.35)', marginBottom: 8, lineHeight: 1.5,
        }}>
          Fine-tune single points. Each can move {STATION_LIMIT * 100}% either way, so the outline stays smooth.
        </div>
        {[['Nose', 'noseWidth', NOSE_STATIONS], ['Tail', 'tailWidth', TAIL_STATIONS]].map(([end, prefix, stations]) => (
          <div key={end} style={{ marginBottom: 10 }}>
            {stations.map(st => {
              const key = `${prefix}${st}`, x = end === 'Nose' ? st : L - st;
              const fair = 2 * board.fairHalfWidth(x), val = 2 * board.halfWidth(x);
              return (
                <Slider
                  key={key}
                  label={`${end} ${st}"`}
                  value={val}
                  min={fair * (1 - STATION_LIMIT)} max={Math.min(params.widthIn, fair * (1 + STATION_LIMIT))} step={0.01}
                  displayValue={`${val.toFixed(2)}"`}
                  onChange={v => setOutline(key, v)}
                />
              );
            })}
          </div>
        ))}
        <button
          onClick={() => {
            const next = { ...params };
            [...NOSE_STATIONS.map(st => `noseWidth${st}`), ...TAIL_STATIONS.map(st => `tailWidth${st}`)].forEach(k => { delete next[k]; });
            onChange(next);
          }}
          style={{ width: '100%', padding: '7px 10px', borderRadius: T.rSm, border: `1px solid ${T.border}`, background: T.surface, color: T.textDim, fontSize: 11.5, cursor: 'pointer' }}
        >
          Reset stations
        </button>
      </Section>

      {/* ── ROCKER ──────────────────────────────────────────────── */}
      <Section title="Rocker" defaultOpen={false}>
        <div style={{
          fontSize: 10.5, color: 'rgba(255,255,255,0.32)', marginBottom: 9, lineHeight: 1.5,
        }}>
          Rocker = height of nose/tail tip above a flat reference, measured upright.
        </div>
        <Slider
          label="Nose rocker"
          value={params.noseRockerIn}
          min={lim.noseRockerIn.min} max={lim.noseRockerIn.max} step={0.01}
          displayValue={`${params.noseRockerIn.toFixed(2)}"`}
          status={wvNR.status}
          statusMsg={wvNR.message}
          onChange={v => set('noseRockerIn', v)}
        />
        <Slider
          label="Tail rocker"
          value={params.tailRockerIn}
          min={lim.tailRockerIn.min} max={lim.tailRockerIn.max} step={0.01}
          displayValue={`${params.tailRockerIn.toFixed(2)}"`}
          status={wvTR.status}
          statusMsg={wvTR.message}
          onChange={v => set('tailRockerIn', v)}
        />
        <Select
          label="Rocker Type"
          value={params.rockerType || 'continuous'}
          options={[['continuous','Continuous — smooth curve, responsive'],['staged','Staged — flat middle, flip & kick']]}
          onChange={v => set('rockerType', v)}
        />
        <Select
          label="Entry Curve"
          value={params.entryRocker}
          options={[['flat','Flat — late flip, speed'],['moderate','Moderate — balanced'],['aggressive','Aggressive — early flip, steep drops']]}
          onChange={v => set('entryRocker', v)}
        />
        <Select
          label="Exit Curve"
          value={params.exitRocker}
          options={[['flat','Flat — late kick, drive'],['moderate','Moderate — balanced'],['aggressive','Aggressive — early kick, pivoty']]}
          onChange={v => set('exitRocker', v)}
        />
      </Section>

      {/* ── FOIL & THICKNESS ────────────────────────────────────── */}
      <Section title="Foil & Thickness" defaultOpen={false}>
        <Slider
          label="Nose Thickness"
          value={params.noseThicknessIn}
          min={lim.noseThicknessIn.min} max={lim.noseThicknessIn.max} step={0.01}
          displayValue={`${params.noseThicknessIn.toFixed(2)}"`}
          onChange={v => set('noseThicknessIn', v)}
        />
        <Slider
          label="Tail Thickness"
          value={params.tailThicknessIn}
          min={lim.tailThicknessIn.min} max={lim.tailThicknessIn.max} step={0.01}
          displayValue={`${params.tailThicknessIn.toFixed(2)}"`}
          onChange={v => set('tailThicknessIn', v)}
        />
        <Select
          label="Deck dome"
          value={params.deckDome}
          options={[['flat','Flat'],['low','Low dome'],['medium','Medium dome'],['high','High dome']]}
          onChange={v => set('deckDome', v)}
        />
      </Section>

      {/* ── BOTTOM CONTOUR ──────────────────────────────────────────── */}
      <Section title="Bottom Contour" defaultOpen={false}>
        <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)', marginBottom: 10, lineHeight: 1.5 }}>
          Define concave zones directly in the 3D view. Click the button below to switch to concave view and edit zones.
        </div>
        <button
          onClick={() => onViewChange && onViewChange('concave')}
          style={{
            width: '100%',
            padding: '10px 14px',
            borderRadius: T.rSm,
            border: `1px solid ${T.accentBorder}`,
            background: T.accentSurface,
            color: T.accentText,
            fontSize: 11.5,
            fontWeight: 550,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <Icon name="layers" size={15} />
          Edit Concave Zones in 3D View
        </button>
      </Section>

      {/* ── RAILS ────────────────────────────────────────────────── */}
      <Section title="Rails" defaultOpen={false}>
        <Select
          label="Rail type"
          value={params.railType}
          options={[
            ['soft',   'Soft — forgiving, good for small surf'],
            ['50/50',  '50/50 — balanced, classic'],
            ['down',   'Down — more hold in steep waves'],
            ['pinched','Pinched — big wave performance'],
            ['tucked', 'Tucked under — sharp release, speed'],
          ]}
          onChange={v => set('railType', v)}
        />
        <Select
          label="Rail apex height"
          value={params.railApex}
          options={[['high','High — soft/longboard'],['medium','Medium — all-round'],['low','Low — performance/gun']]}
          onChange={v => set('railApex', v)}
        />
      </Section>

      {/* ── NOSE, TAIL & FINS ─────────────────────────────────────── */}
      <Section title="Nose, Tail & Fins" defaultOpen={false}>
        <Select
          label="Nose shape"
          value={params.noseShape || 'round'}
          options={[
            ['round',       'Round — stable, easy paddle, forgiving'],
            ['pointedRound','Pointed Round — balanced, versatile'],
            ['pointed',     'Pointed — precision, high performance'],
            ['asymmetrical','Asymmetrical — custom, experimental'],
          ]}
          onChange={v => set('noseShape', v)}
        />
        <Select
          label="Tail shape"
          value={params.tailShape}
          options={[
            ['squash',       'Squash — most common, versatile'],
            ['roundPin',     'Round Pin — all-rounder, step-ups'],
            ['round',        'Round — smooth, flowing turns'],
            ['pin',          'Pin — big wave hold'],
            ['square',       'Square — longboard classic'],
            ['roundedSquare','Rounded Square — blend of square & squash'],
            ['swallow',      'Swallow — drive + release in small surf'],
            ['fish',         'Fish Tail — retro twin-fin, wide & loose'],
            ['diamond',      'Diamond — angular, specialty'],
            ['bat',          'Bat — aggressive wings, loose'],
            ['wingedSwallow','Winged Swallow — swallow with wing bumps'],
            ['wingedSquash', 'Winged Squash — squash with wing bumps'],
            ['wingedRound',  'Winged Round — round with wing bumps'],
            ['roundedDiamond','Rounded Diamond — softer diamond'],
          ]}
          onChange={v => set('tailShape', v)}
        />
        {['swallow', 'fish', 'wingedSwallow'].includes(params.tailShape) && (
          <Slider
            label="Swallow Depth"
            value={params.swallowDepthIn}
            min={lim.swallowDepthIn.min} max={lim.swallowDepthIn.max} step={0.01}
            displayValue={`${params.swallowDepthIn.toFixed(2)}"`}
            status={v('swallowDepthIn', params.swallowDepthIn).status}
            statusMsg={v('swallowDepthIn', params.swallowDepthIn).message}
            onChange={val => set('swallowDepthIn', val)}
          />
        )}
        <Select
          label="Fin configuration"
          value={params.finConfig}
          options={[
            ['single', 'Single fin'],
            ['twin',   'Twin fin'],
            ['thruster','Thruster (3-fin)'],
            ['quad',   'Quad'],
            ['2+1',    '2+1'],
            ['5fin',   '5-Fin'],
          ]}
          onChange={v => set('finConfig', v)}
        />
      </Section>

      {/* ── CONSTRAINT GUIDE ─────────────────────────────────────── */}
      {C && (
        <Section title="Design Guide" defaultOpen={false}>
          <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.38)', lineHeight: 1.7 }}>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Board type:</span> {C.label}</div>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Length range:</span> {Math.floor(C.lengthIn.ideal[0]/12)}'{C.lengthIn.ideal[0]%12}" – {Math.floor(C.lengthIn.ideal[1]/12)}'{C.lengthIn.ideal[1]%12}"</div>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Width range:</span> {C.widthIn.ideal[0]}–{C.widthIn.ideal[1]}"</div>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Wide point:</span> {(C.widePointPct.ideal[0]*100).toFixed(0)}–{(C.widePointPct.ideal[1]*100).toFixed(0)}% from nose</div>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Nose rocker:</span> {C.noseRockerIn.ideal[0]}–{C.noseRockerIn.ideal[1]}"</div>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Tail rocker:</span> {C.tailRockerIn.ideal[0]}–{C.tailRockerIn.ideal[1]}"</div>
            <div><span style={{ color: 'rgba(255,255,255,0.55)' }}>Volume:</span> {C.volumeL.ideal[0]}–{C.volumeL.ideal[1]}L</div>
          </div>
          <div style={{ marginTop: 10, fontSize: 10, display: 'flex', gap: 12, color: T.textDim }}>
            <span><span style={{ color: T.positive }}>●</span> Ideal</span>
            <span><span style={{ color: T.warn }}>●</span> Unusual</span>
            <span><span style={{ color: T.error }}>●</span> Out of range</span>
          </div>
        </Section>
      )}
    </div>
  );
}
