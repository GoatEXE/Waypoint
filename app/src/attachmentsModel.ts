export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

const NATIVE_IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export const isImageType = (type: string) => NATIVE_IMAGES.has(type);

export interface FileLike { name: string; size: number; type: string }

export function acceptFiles<T extends FileLike>(current: number, files: T[]): { accepted: T[]; error: string } {
  const accepted: T[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (file.size > MAX_ATTACHMENT_BYTES) { problems.push(`${file.name || 'That file'} is over 10 MB.`); continue; }
    if (!file.size) { problems.push(`${file.name || 'That file'} is empty.`); continue; }
    if (current + accepted.length >= MAX_ATTACHMENTS) { problems.push(`You can attach up to ${MAX_ATTACHMENTS} files per message.`); break; }
    accepted.push(file);
  }
  return { accepted, error: problems.join(' ') };
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function pastedName(file: FileLike, index: number) {
  if (file.name && file.name !== 'image.png') return file.name;
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.startsWith('image/') ? file.type.slice(6).replace(/[^a-z0-9]/g, '') || 'png' : 'bin';
  return `pasted-${index + 1}.${ext}`;
}
