
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = path.resolve(__dirname, '..', 'uploads');

const BUCKET = process.env.SUPABASE_BUCKET || 'proposals';
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase =
  process.env.SUPABASE_URL && supabaseKey
    ? createClient(process.env.SUPABASE_URL, supabaseKey, { auth: { persistSession: false } })
    : null;

export const storageMode = supabase ? `Supabase Storage (bucket "${BUCKET}")` : 'local folder server/uploads/proposals';

function safeName(original) {
  const base = path.basename(original || 'proposal');
  return base.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-150);
}


export async function saveProposalFile(file) {
  const fileName = `${Date.now()}_${safeName(file.originalname)}`;

  if (supabase) {
    const { error } = await supabase.storage.from(BUCKET).upload(fileName, file.buffer, {
      contentType: file.mimetype || 'application/octet-stream',
      upsert: false,
    });
    if (error) throw new Error(`Supabase Storage upload failed: ${error.message}`);
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(fileName);
    return data.publicUrl;
  }

  const dir = path.join(UPLOADS_DIR, 'proposals');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, fileName), file.buffer);
  return `/uploads/proposals/${fileName}`;
}
