import { useRef, useState } from 'react';
import { CheckIcon, PlusIcon } from '@primer/octicons-react';
import type { Project } from '../api';
import { errorText } from '../runtimeHealth';

const palette = ['#a593f4', '#6eabff', '#55cbe8', '#67c3b0', '#90d17c', '#efad70', '#ed8484', '#e492ce'];
const colorNames = ['Violet', 'Blue', 'Cyan', 'Teal', 'Green', 'Orange', 'Red', 'Pink'];
export function defaultColor(id: string) {
  return palette[Array.from(id).reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0, 0) % palette.length];
}

export function ProjectMarker({ marker }: { marker: string }) {
  return marker.startsWith('data:image/png;base64,')
    ? <img className="project-marker" alt="" src={marker} />
    : <i className="project-marker" style={{ backgroundColor: marker }} />;
}

export function ProjectLabel({ project }: { project: Project }) {
  const marker = project.appearance || defaultColor(project.id);
  return <span className="project-label">
    <ProjectMarker marker={marker} />
    <span className="ellipsis">{project.name}</span>
  </span>;
}

async function thumbnail(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 10 * 1024 * 1024)
    throw new Error('Choose a PNG, JPEG, WebP or GIF up to 10 MB.');
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 44;
    const side = Math.min(image.width, image.height);
    canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 44, 44);
    return canvas.toDataURL('image/png');
  } finally { image.close(); }
}

export const initialProjectColor = palette[5];

type AppearanceProps = {
  marker: string;
  onChange: (value: string) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (error: string) => void;
  creating?: boolean;
  fallback?: string;
};

export function ProjectAppearance({ marker, onChange, busy, setBusy, setError, creating, fallback = initialProjectColor }: AppearanceProps) {
  const file = useRef<HTMLInputElement>(null);
  const [color, setColor] = useState(marker.startsWith('#') ? marker : fallback);
  const photo = marker.startsWith('data:') ? marker : null;
  function chooseColor(value: string) {
    setColor(value);
    onChange(value);
    setError('');
  }
  async function upload(image: File) {
    setBusy(true);
    setError('');
    try { onChange(await thumbnail(image)); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <>
    <div className="project-caption">{creating ? 'Color' : 'Label color'}</div>
    <div className="project-palette" role="group" aria-label="Project color">
      {palette.map((value, index) =>
        <button type="button" key={value} disabled={busy} aria-label={colorNames[index]} aria-pressed={value === marker}
          style={{ backgroundColor: value }} onClick={() => chooseColor(value)}>
          {value === marker && <CheckIcon />}
        </button>)}
      <label title="Custom color">
        <PlusIcon />
        <input type="color" aria-label="Custom color" disabled={busy} value={color} onChange={e => chooseColor(e.target.value)} />
      </label>
    </div>
    <div className="project-caption">{creating ? 'Image' : 'Project image'}</div>
    <div className="project-image-actions">
      {creating && photo && <img className="project-thumb" alt="" src={photo} />}
      <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => {
        const selected = e.target.files?.[0];
        if (selected) void upload(selected);
        e.target.value = '';
      }} />
      <button type="button" className="project-upload" disabled={busy} onClick={() => file.current?.click()}>{creating && photo ? 'Replace image' : 'Upload image'}</button>
      {(!creating || photo) && <button type="button" disabled={busy} onClick={() => chooseColor(color)}>Remove image</button>}
    </div>
  </>;
}
