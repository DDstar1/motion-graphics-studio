import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const bucket = required('CLOUDFLARE_R2_BUCKET');
const client = new S3Client({
  endpoint: required('CLOUDFLARE_S3_API_ENDPOINT'),
  region: 'auto',
  forcePathStyle: true,
  credentials: {
    accessKeyId: required('CLOUDFLARE_ACCESS_KEY_ID'),
    secretAccessKey: required('CLOUDFLARE_SECRET_ACCESS_KEY'),
  },
});
const key = `videos/_upload-check/${crypto.randomUUID()}.mp4`;
try {
  const signed = await getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: 'video/mp4' }), { expiresIn: 60 });
  const uploaded = await fetch(signed, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: new Uint8Array([0, 0, 0, 1]) });
  if (!uploaded.ok) throw new Error(`Signed upload failed with HTTP ${uploaded.status}`);
  const object = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (object.ContentLength !== 4) throw new Error('Uploaded object size was incorrect');
  console.log('Private R2 signed upload and read verified.');
  const legacyHeader = await fetch(signed, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'x-upsert': 'false' }, body: new Uint8Array([0, 0, 0, 2]) });
  console.log(`Existing worker upload header: HTTP ${legacyHeader.status}`);
} finally {
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
