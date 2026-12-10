import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { badRequest, notFound } from './errors.js';

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 10;
export const ATTACHMENT_UPLOAD_MAX_BYTES = Math.ceil(ATTACHMENT_MAX_BYTES * 4 / 3) + 64 * 1024;

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const META_FILE = 'meta.json';
const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

export function sniffImageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}

export function safeFileName(name, imageType = '') {
  let clean = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]+/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (clean.length > 120) {
    const ext = path.extname(clean).slice(0, 12);
    clean = clean.slice(0, 120 - ext.length) + ext;
  }
  if (!clean) clean = imageType ? 'image' : 'file';
  if (imageType && path.extname(clean).toLowerCase() !== IMAGE_EXT[imageType] && !(imageType === 'image/jpeg' && /\.jpe?g$/i.test(clean))) clean += IMAGE_EXT[imageType];
  return clean;
}

export function isImageAttachment(attachment) {
  return Boolean(IMAGE_EXT[attachment?.type]);
}

export function publicAttachment(meta) {
  return { id: meta.id, name: meta.name, type: meta.type, size: meta.size };
}

export function normalizeStoredAttachments(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => ID_RE.test(String(item?.id || ''))).slice(0, ATTACHMENTS_PER_MESSAGE).map((item) => ({
    id: item.id,
    name: String(item.name || 'file').slice(0, 160),
    type: IMAGE_EXT[item.type] ? item.type : 'application/octet-stream',
    size: Number.isInteger(item.size) && item.size >= 0 ? item.size : 0,
  }));
}

export function attachmentPrompt(message, attachments) {
  const files = attachments.filter((item) => !isImageAttachment(item));
  const images = attachments.length - files.length;
  const text = message || (files.length ? 'Please look at the attached files.' : images > 1 ? 'Please look at these images.' : '');
  if (!files.length) return text;
  const lines = files.map((item) => `- ${item.name} (${formatSize(item.size)}): ${item.path}`);
  return `${text}\n\nAttached files, saved on this machine:\n${lines.join('\n')}`;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export class AttachmentStore {
  constructor(dir) {
    this.dir = dir;
  }

  async save(input = {}) {
    const data = typeof input.data === 'string' ? input.data : '';
    if (!data) throw badRequest('Attachment data is required.');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw badRequest('Attachment data must be base64.');
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length) throw badRequest('Attachment is empty.');
    if (bytes.length > ATTACHMENT_MAX_BYTES) throw badRequest('Attachments can be up to 10 MB each.', { maxBytes: ATTACHMENT_MAX_BYTES });
    const imageType = sniffImageType(bytes);
    const id = randomUUID();
    const name = safeFileName(input.name, imageType);
    const meta = { id, name, type: imageType || 'application/octet-stream', size: bytes.length, createdAt: new Date().toISOString() };
    const folder = path.join(this.dir, id);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, name), bytes, { mode: 0o600 });
    await fs.writeFile(path.join(folder, META_FILE), `${JSON.stringify(meta)}\n`, { mode: 0o600 });
    return publicAttachment(meta);
  }

  async get(id) {
    const value = String(id || '');
    if (!ID_RE.test(value)) throw notFound('Attachment not found.');
    try {
      const folder = path.join(this.dir, value);
      const meta = JSON.parse(await fs.readFile(path.join(folder, META_FILE), 'utf8'));
      const file = path.join(folder, safeFileName(meta.name, IMAGE_EXT[meta.type] ? meta.type : ''));
      if (meta.id !== value || path.dirname(file) !== folder) throw new Error('mismatch');
      return { ...publicAttachment(meta), path: file };
    } catch {
      throw notFound('Attachment not found.');
    }
  }

  async read(id) {
    const attachment = await this.get(id);
    try { return { attachment, bytes: await fs.readFile(attachment.path) }; }
    catch { throw notFound('Attachment not found.'); }
  }

  async resolve(ids) {
    if (ids == null) return [];
    if (!Array.isArray(ids)) throw badRequest('attachments must be a list of attachment ids.');
    const unique = [...new Set(ids.map(String))];
    if (unique.length > ATTACHMENTS_PER_MESSAGE) throw badRequest(`Attach up to ${ATTACHMENTS_PER_MESSAGE} files per message.`, { max: ATTACHMENTS_PER_MESSAGE });
    const resolved = [];
    for (const id of unique) {
      try { resolved.push(await this.get(id)); }
      catch { throw badRequest('An attachment is missing. Remove it and attach it again.'); }
    }
    return resolved;
  }
}
