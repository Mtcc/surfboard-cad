/**
 * MasterScale — persistent overall-dimensions panel, fixed to the top-right of
 * the viewport. Always visible, never moves with the camera. Collapsible.
 */

import { useState, memo } from 'react';
import { sampleBoard, boardLength, fmtFtIn, fmtIn2 } from '../measure';
import { calculateVolume } from '../geometry/surfboardGeometry';
import { Icon } from './Icon';
import { T, microLabel } from '../theme';

// memo: params is stable across viewport hover re-renders, so the geometry
// sampling here only re-runs on actual parameter changes.
export const MasterScale = memo(function MasterScale({ params }) {
  const [open, setOpen] = useState(true);

  const L = boardLength(params);
  const g = sampleBoard(params);
  const volume = (() => { try { return calculateVolume(params); } catch { return 0; } })();

  const rows = [
    ['Length', fmtFtIn(L)],
    ['Width', fmtIn2(params.widthIn)],
    ['Nose 12"', fmtIn2(g.widthAt(12))],
    ['Tail 12"', fmtIn2(g.widthAt(L - 12))],
    ['Thickness', fmtIn2(params.thicknessIn)],
    ['Nose rocker', fmtIn2(g.rockerAt(0))],
    ['Tail rocker', fmtIn2(g.rockerAt(L))],
    ['Volume', `${volume.toFixed(1)}L`, true],
  ];

  return (
    <div style={{
      position: 'absolute', top: 12, right: 14, zIndex: 6,
      minWidth: open ? 168 : undefined,
      background: 'rgba(12,15,20,0.82)',
      border: `1px solid ${T.border}`,
      borderRadius: T.rMd,
      backdropFilter: 'blur(12px)',
      overflow: 'hidden',
    }}>
      <div
        onClick={() => setOpen(o => !o)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 10, padding: '7px 10px', cursor: 'pointer',
          borderBottom: open ? `1px solid ${T.border}` : 'none',
        }}
      >
        <span style={microLabel}>Master Scale</span>
        <span style={{ color: T.textMuted, display: 'flex' }}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
        </span>
      </div>

      {open && (
        <div style={{ padding: '6px 10px 8px' }}>
          {rows.map(([label, value, hi]) => (
            <div key={label} style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
              gap: 16, padding: '3px 0',
            }}>
              <span style={{ fontSize: 11, color: T.textDim }}>{label}</span>
              <span style={{
                fontSize: 12, fontWeight: 600, fontFamily: T.mono,
                color: hi ? T.positive : T.text,
              }}>{value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
