// The Export button in the top bar: the map as a picture for documentation, an SVG or a PNG, light or dark, both with a
// transparent background (export.ts draws it). Saved as a file the browser downloads; nothing leaves this machine.
import { useEffect, useMemo, useRef, useState } from 'react';
import { exportSvg, type ExportTheme } from './export';
import type { CheckReport, CodeMap } from './types';
import type { Splits } from './layout';
import { versionsOf, type Version } from './views';

/** `version`: the version on show on the page (Before / After, or a proposal's), offered first. */
type Props = { mapId: string; map: CodeMap; report: CheckReport | null; added: readonly string[]; version: Version | null; splits?: Splits | null };

/**
 * Hand the browser a file to save. The link is never put on the page: a click on a link in the page goes through the
 * app's own link handling (nav.ts), which must not treat a download as moving to another page.
 */
function save(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * An SVG drawn into a PNG at twice its size, background left transparent. Loaded as a data URL: the page's security
 * policy lets images come only from itself or `data:`.
 */
async function pngOf(svg: string): Promise<Blob> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("The picture couldn't be drawn."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(img.naturalWidth * scale);
  canvas.height = Math.ceil(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error("This browser can't draw the picture.");
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture couldn't be saved."))), 'image/png'));
}

export function ExportMenu({ mapId, map, report, added, version, splits = null }: Props) {
  const [open, setOpen] = useState(false);
  // On a map with versions, which one to export: the one on show, until another is picked here.
  const versions = useMemo(() => versionsOf(map, report), [map, report]);
  const onShow = versions.find((v) => version && v.version.when === version.when && v.version.plan === version.plan) ?? versions.find((v) => v.id === 'both') ?? versions[0];
  const [pick, setPick] = useState<string | null>(null);
  const chosen = versions.find((v) => v.id === pick) ?? onShow;
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // Clicking anywhere else, or Escape, closes the menu.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const run = async (format: 'svg' | 'png', theme: ExportTheme) => {
    setBusy(true);
    setProblem(null);
    try {
      const checkedOn = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      // Ways through switched off on the page are left out of the picture too (drawn as shadows).
      const off = version?.off?.length ? { off: version.off } : {};
      const drawn = chosen ? { version: { ...chosen.version, ...off } } : version?.off?.length ? { version: { when: 'both' as const, plan: 'both' as const, ...off } } : {};
      const svg = await exportSvg(map, report, new Set(added), { theme, notes, checkedOn, ...drawn }, splits);
      const which = chosen && versions.length > 1 ? `-${chosen.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : '';
      const name = `${mapId}${which}${theme === 'dark' ? '-dark' : ''}.${format}`;
      save(name, format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await pngOf(svg));
      setOpen(false);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="export" ref={box}>
      <button className="pill-btn" aria-expanded={open} aria-haspopup="menu" title="Save this map as a picture for documentation" onClick={() => {
        // Each time it opens, it starts from the version on show.
        if (!open) setPick(null);
        setOpen(!open);
      }}>
        Export
      </button>
      {open && (
        <div className="export-menu" role="menu">
          <p className="export-note">A picture of the map, with a transparent background. Labels with no room are numbered and listed under it.</p>
          {versions.length > 1 && chosen && (
            <div className="export-row">
              <span className="export-theme">Version</span>
              <div className="seg" role="group" aria-label="Which version to export">
                {versions.map((v) => (
                  <button key={v.id} className={v.id === chosen.id ? 'seg-btn on' : 'seg-btn'} aria-pressed={v.id === chosen.id} title={v.title} onClick={() => setPick(v.id)}>{v.label}</button>
                ))}
              </div>
            </div>
          )}
          {(['light', 'dark'] as const).map((theme) => (
            <div className="export-row" key={theme}>
              <span className="export-theme">{theme === 'light' ? 'For light pages' : 'For dark pages'}</span>
              <button className="pill-btn small" role="menuitem" disabled={busy} onClick={() => void run('svg', theme)}>SVG</button>
              <button className="pill-btn small" role="menuitem" disabled={busy} onClick={() => void run('png', theme)}>PNG</button>
            </div>
          ))}
          <label className="export-notes">
            <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Add each box's explanation under the map
          </label>
          {problem && <p className="export-problem">{problem}</p>}
        </div>
      )}
    </div>
  );
}
